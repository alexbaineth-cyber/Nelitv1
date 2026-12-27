import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type { CaptionLangCode, VodItem } from '../types/vod.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const TRANSLATION_CACHE_PATH = path.join(DATA_DIR, 'vod-translations.json');
const CAPTIONS_CACHE_PATH = path.join(DATA_DIR, 'vod-captions.json');

const CHINESE_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const LANGUAGE_NAMES: Record<CaptionLangCode, string> = {
  en: 'English',
  sw: 'Swahili',
  fr: 'French',
  es: 'Spanish',
  pt: 'Portuguese',
  ar: 'Arabic',
  zh: 'Chinese (Simplified)',
  hi: 'Hindi',
  ko: 'Korean',
  de: 'German',
};

export interface CachedTranslation {
  titleEn: string;
  titleSw?: string;
  synopsisEn?: string;
  synopsisSw?: string;
  updatedAt: number;
}

let translationCache: Record<string, CachedTranslation> = {};
let captionsCache: Record<string, string> = {};
let translationDirty = false;
let captionsDirty = false;
let translationFlushTimer: ReturnType<typeof setTimeout> | null = null;
let captionsFlushTimer: ReturnType<typeof setTimeout> | null = null;
let cacheLoaded = false;

let geminiClient: GoogleGenAI | null = null;
let geminiCircuitUntil = 0;
let geminiCircuitLogged = false;
let activeBatchPromise: Promise<Map<string, CachedTranslation>> | null = null;
let lastTranslateDiag = 'idle';

function tripGeminiCircuit(status: number, msg: string, context: string): void {
  const lower = msg.toLowerCase();
  const isDailyLimit =
    lower.includes('per day') ||
    lower.includes('daily') ||
    lower.includes('500 requests per') ||
    lower.includes('quota');
  const durationMs =
    status === 429 ? (isDailyLimit ? 60 * 60_000 : 2 * 60_000) : 30_000;
  geminiCircuitUntil = Math.max(geminiCircuitUntil, Date.now() + durationMs);
  if (!geminiCircuitLogged) {
    geminiCircuitLogged = true;
    const mins = Math.round(durationMs / 60_000);
    console.warn(
      `[NeliTv Translate] Pausing Gemini calls for ${mins || 1}m after ${context} (${status}): ${msg.slice(0, 120)}`
    );
  }
}

function resetGeminiCircuitLogIfOpen(): void {
  if (Date.now() >= geminiCircuitUntil && geminiCircuitLogged) {
    geminiCircuitLogged = false;
  }
}

export function getLastTranslateDiag(): string {
  return lastTranslateDiag;
}

function parseJsonSafe<T>(raw: string): T | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {}
    }
    return null;
  }
}

const inflightTranslations = new Map<string, Promise<CachedTranslation | null>>();
const backgroundQueue: Array<{ key: string; title: string; synopsis: string }> = [];
const queuedKeys = new Set<string>();
let backgroundRunning = false;

function ensureDataDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {
    // non-fatal on read-only environments
  }
}

function loadCachesOnce(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(TRANSLATION_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TRANSLATION_CACHE_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        translationCache = parsed as Record<string, CachedTranslation>;
      }
    }
  } catch {
    translationCache = {};
  }
  try {
    if (fs.existsSync(CAPTIONS_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CAPTIONS_CACHE_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        captionsCache = parsed as Record<string, string>;
      }
    }
  } catch {
    captionsCache = {};
  }
}

function scheduleTranslationFlush(): void {
  if (translationDirty) return;
  translationDirty = true;
  if (translationFlushTimer) clearTimeout(translationFlushTimer);
  translationFlushTimer = setTimeout(() => {
    translationDirty = false;
    ensureDataDir();
    const entries = Object.entries(translationCache);
    if (entries.length > 25000) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      translationCache = Object.fromEntries(entries.slice(0, 22000));
    }
    fs.promises
      .writeFile(TRANSLATION_CACHE_PATH, JSON.stringify(translationCache), 'utf-8')
      .catch(() => {});
  }, 1200);
}

function scheduleCaptionsFlush(): void {
  if (captionsDirty) return;
  captionsDirty = true;
  if (captionsFlushTimer) clearTimeout(captionsFlushTimer);
  captionsFlushTimer = setTimeout(() => {
    captionsDirty = false;
    ensureDataDir();
    const keys = Object.keys(captionsCache);
    if (keys.length > 1200) {
      for (const k of keys.slice(0, keys.length - 1000)) {
        delete captionsCache[k];
      }
    }
    fs.promises
      .writeFile(CAPTIONS_CACHE_PATH, JSON.stringify(captionsCache), 'utf-8')
      .catch(() => {});
  }, 2000);
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return geminiClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || '').trim());
}

export function getTranslationCacheCount(): number {
  loadCachesOnce();
  return Object.keys(translationCache).length;
}

export function containsChinese(text?: string | null): boolean {
  if (!text) return false;
  return CHINESE_CHAR_RE.test(text);
}

/**
 * Strips noisy Chinese/English edition tags (e.g. `(原声版)`, `(普通话版)`, `(HD)`)
 * so identical movies share cache entries and match TMDB accurately.
 */
export function cleanTitleForTranslation(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(
      /[（(【\[][^）)】\]]*(原声|普通话|国语|粤语|中字|双语|字幕|版|修复|加长|未删减|导演|HD|4K|1080p|720p|TS|TC|CAM|BD|DVD|VIP|完结|更新)[^）)】\]]*[）)】\]]/gi,
      ' '
    )
    .replace(/\b(hd|4k|1080p|720p|cam|ts|tc|bd|dvd|sub|dub|eng|raw)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeTranslationKey(title: string, synopsis?: string): string {
  return `${title.trim()}||${(synopsis || '').trim().slice(0, 80)}`;
}

async function runGeminiInteraction(
  client: GoogleGenAI,
  params: {
    system_instruction: string;
    input: string;
    schema?: Record<string, any>;
  }
) {
  const interactionPayload: any = {
    model: 'gemini-3.5-flash-lite',
    system_instruction: params.system_instruction,
    input: params.input,
    generation_config: {
      thinking_level: 'minimal',
    },
    store: false,
  };
  if (params.schema) {
    interactionPayload.response_format = {
      type: 'text',
      mime_type: 'application/json',
      schema: params.schema,
    };
  }
  return client.interactions.create(interactionPayload);
}

async function callGeminiTranslate(
  title: string,
  synopsis: string
): Promise<CachedTranslation | null> {
  if (Date.now() < geminiCircuitUntil) return null;
  const client = getGeminiClient();
  if (!client) return null;

  const schema = {
    type: 'object',
    properties: {
      titleEn: { type: 'string' },
      titleSw: { type: 'string' },
      synopsisEn: { type: 'string' },
      synopsisSw: { type: 'string' },
    },
    required: ['titleEn'],
  };

  try {
    const cleaned = cleanTitleForTranslation(title) || title;
    const prompt = [
      `Title: ${cleaned}`,
      synopsis ? `Synopsis: ${synopsis.slice(0, 420)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await runGeminiInteraction(client, {
      system_instruction:
        'Translate the given movie/series/anime/short drama title and optional synopsis into the official/natural English title (matching TMDB naming when it is a known movie or series) and Swahili. Strip edition labels like Original/Mandarin/HD. Return concise JSON with no commentary.',
      input: prompt,
      schema,
    });

    const raw = (interaction.output_text || '').trim();
    if (!raw) return null;
    const parsed = parseJsonSafe<Partial<CachedTranslation>>(raw);
    if (!parsed?.titleEn || typeof parsed.titleEn !== 'string') return null;

    return {
      titleEn: parsed.titleEn.trim(),
      titleSw: typeof parsed.titleSw === 'string' ? parsed.titleSw.trim() : undefined,
      synopsisEn:
        typeof parsed.synopsisEn === 'string' ? parsed.synopsisEn.trim() : undefined,
      synopsisSw:
        typeof parsed.synopsisSw === 'string' ? parsed.synopsisSw.trim() : undefined,
      updatedAt: Date.now(),
    };
  } catch (err: any) {
    const status = err?.status || err?.statusCode || 0;
    const msg = String(err?.message || '');
    if (status === 429 || status >= 500) {
      tripGeminiCircuit(status, msg, 'single');
    }
    return null;
  }
}

/**
 * Translates up to 25 Chinese movie/series titles in ONE single Gemini JSON request.
 * Stores results under both raw and cleaned titles for maximum cache reuse.
 */
export async function translateTitlesBatch(
  rawTitles: string[]
): Promise<Map<string, CachedTranslation>> {
  loadCachesOnce();
  resetGeminiCircuitLogIfOpen();
  const output = new Map<string, CachedTranslation>();
  if (!isGeminiConfigured() || Date.now() < geminiCircuitUntil) return output;

  const uniqueCleaned = new Map<string, string[]>();
  for (const raw of rawTitles) {
    const trimmed = raw.trim();
    if (!trimmed || !containsChinese(trimmed)) continue;
    const cleaned = cleanTitleForTranslation(trimmed) || trimmed;
    const cached = translationCache[cleaned] || translationCache[trimmed];
    if (cached && cached.titleEn && !containsChinese(cached.titleEn)) {
      output.set(trimmed, cached);
      output.set(cleaned, cached);
      continue;
    }
    const list = uniqueCleaned.get(cleaned) || [];
    list.push(trimmed);
    uniqueCleaned.set(cleaned, list);
  }

  const pending = Array.from(uniqueCleaned.keys()).slice(0, 12);
  if (pending.length === 0) return output;

  // Single-flight guard: avoid firing parallel Gemini batches that exhaust rate limits
  if (activeBatchPromise) {
    return output;
  }

  const client = getGeminiClient();
  if (!client) return output;

  const schema = {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            i: { type: 'number' },
            en: { type: 'string' },
          },
          required: ['i', 'en'],
        },
      },
    },
    required: ['items'],
  };

  const startedAt = Date.now();
  lastTranslateDiag = `calling:${pending.length}`;

  const runPromise = (async () => {
    try {
      const numbered = pending.map((t, idx) => `${idx}: ${t}`).join('\n');
      const interaction = await runGeminiInteraction(client, {
        system_instruction:
          'Translate each numbered Chinese movie/series/anime/short-drama title into its exact official English title (matching TMDB/IMDb naming when known). Never include Chinese characters in "en". Return JSON only.',
        input: numbered,
        schema,
      });

      const elapsed = Date.now() - startedAt;
      const raw = (interaction.output_text || '').trim();
      if (!raw) {
        lastTranslateDiag = `empty:${elapsed}ms`;
        return output;
      }
      const parsed = parseJsonSafe<{
        items?: Array<{ i: number; en: string }>;
      }>(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        lastTranslateDiag = `bad_json:${elapsed}ms`;
        return output;
      }

      let translatedCount = 0;
      const now = Date.now();
      for (const entry of parsed.items) {
        const idx = Number(entry?.i);
        const en = typeof entry?.en === 'string' ? entry.en.trim() : '';
        if (!Number.isInteger(idx) || idx < 0 || idx >= pending.length || !en) continue;
        if (containsChinese(en)) continue;
        const cleaned = pending[idx];
        const existing = translationCache[cleaned];
        const record: CachedTranslation = {
          ...existing,
          titleEn: en,
          updatedAt: now,
        };
        translationCache[cleaned] = record;
        output.set(cleaned, record);

        const rawAliases = uniqueCleaned.get(cleaned) || [];
        for (const alias of rawAliases) {
          translationCache[alias] = record;
          output.set(alias, record);
        }
        translatedCount++;
      }
      lastTranslateDiag = `ok:${translatedCount}/${pending.length}:${elapsed}ms`;
      if (translatedCount > 0) scheduleTranslationFlush();
    } catch (err: any) {
      const status = err?.status || err?.statusCode || 0;
      const elapsed = Date.now() - startedAt;
      const msg = String(err?.message || '');
      lastTranslateDiag = `err:${status}:${elapsed}ms:${msg.slice(0, 80)}`;
      if (status === 429 || status >= 500) {
        tripGeminiCircuit(status, msg, 'batch');
      } else {
        console.warn('[NeliTv Translate] batch error:', lastTranslateDiag);
      }
    } finally {
      activeBatchPromise = null;
    }
    return output;
  })();

  activeBatchPromise = runPromise;
  return runPromise;
}

export function getCachedTranslation(title: string, synopsis?: string): CachedTranslation | null {
  loadCachesOnce();
  const trimmed = title.trim();
  const cleaned = cleanTitleForTranslation(trimmed);
  const key = makeTranslationKey(trimmed, synopsis);
  return (
    translationCache[key] ||
    translationCache[trimmed] ||
    (cleaned ? translationCache[cleaned] : undefined) ||
    null
  );
}

export function applyCachedTranslation(item: VodItem): VodItem {
  loadCachesOnce();
  const sourceTitle = item.originalTitle || item.title;
  const sourceSynopsis = item.originalSynopsis || item.synopsis || '';
  const cached = getCachedTranslation(sourceTitle, sourceSynopsis);
  if (!cached) return item;

  const titleNeedsReplace = containsChinese(item.title) || !item.translated;
  const synopsisNeedsReplace = containsChinese(item.synopsis) || !item.synopsis;

  return {
    ...item,
    originalTitle: sourceTitle,
    originalSynopsis: sourceSynopsis || item.originalSynopsis,
    title:
      titleNeedsReplace && cached.titleEn && !containsChinese(cached.titleEn)
        ? cached.titleEn
        : item.title,
    titleSw: cached.titleSw || item.titleSw,
    synopsis:
      synopsisNeedsReplace && cached.synopsisEn && !containsChinese(cached.synopsisEn)
        ? cached.synopsisEn
        : item.synopsis,
    synopsisSw: cached.synopsisSw || item.synopsisSw,
    translated: Boolean(
      item.translated || (cached.titleEn && !containsChinese(cached.titleEn))
    ),
  };
}

export async function translateTextPair(
  title: string,
  synopsis = ''
): Promise<CachedTranslation | null> {
  loadCachesOnce();
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const cleaned = cleanTitleForTranslation(cleanTitle) || cleanTitle;
  const key = makeTranslationKey(cleanTitle, synopsis);
  if (translationCache[key] && (!synopsis || translationCache[key].synopsisEn)) {
    return translationCache[key];
  }

  const existing = inflightTranslations.get(key);
  if (existing) return existing;

  const task = callGeminiTranslate(cleanTitle, synopsis)
    .then((result) => {
      if (result) {
        translationCache[key] = result;
        translationCache[cleanTitle] = result;
        translationCache[cleaned] = result;
        scheduleTranslationFlush();
      }
      return result;
    })
    .finally(() => {
      inflightTranslations.delete(key);
    });

  inflightTranslations.set(key, task);
  return task;
}

export function enqueueBackgroundTranslation(item: VodItem): void {
  loadCachesOnce();
  if (!isGeminiConfigured()) return;
  const sourceTitle = item.originalTitle || item.title;
  const sourceSynopsis = item.originalSynopsis || item.synopsis || '';
  if (!containsChinese(sourceTitle) && !containsChinese(sourceSynopsis)) return;

  const cleaned = cleanTitleForTranslation(sourceTitle) || sourceTitle;
  const key = makeTranslationKey(cleaned, sourceSynopsis);
  if (translationCache[cleaned] && !containsChinese(translationCache[cleaned].titleEn)) {
    return;
  }
  if (queuedKeys.has(key) || backgroundQueue.length > 400) return;

  queuedKeys.add(key);
  backgroundQueue.push({ key, title: sourceTitle, synopsis: sourceSynopsis });
  void drainBackgroundQueue();
}

async function drainBackgroundQueue(): Promise<void> {
  if (backgroundRunning) return;
  backgroundRunning = true;
  try {
    while (backgroundQueue.length > 0) {
      if (Date.now() < geminiCircuitUntil) break;
      const chunk = backgroundQueue.splice(0, 12);
      for (const job of chunk) queuedKeys.delete(job.key);
      const titles = chunk.map((j) => j.title);
      await translateTitlesBatch(titles);
      await new Promise((r) => setTimeout(r, 250));
    }
  } finally {
    backgroundRunning = false;
  }
}

/**
 * Translates a slice of items using fast SINGLE-CALL batch Gemini translation
 * within a strict inline deadline so catalog/rails/search stay snappy.
 */
export async function translateItemsBounded(
  items: VodItem[],
  budgetMs = 3000,
  maxInline = 24
): Promise<VodItem[]> {
  loadCachesOnce();
  const hydrated = items.map(applyCachedTranslation);

  if (!isGeminiConfigured()) return hydrated;

  const needsTitleTranslation = hydrated.filter((it) => containsChinese(it.title));
  const needsSynopsisOnly = hydrated.filter(
    (it) => !containsChinese(it.title) && containsChinese(it.synopsis)
  );

  // Single item detail page: translate both title and synopsis together
  if (items.length === 1 && (needsTitleTranslation.length === 1 || needsSynopsisOnly.length === 1)) {
    const target = hydrated[0];
    const srcTitle = target.originalTitle || target.title;
    const srcSynopsis = target.originalSynopsis || target.synopsis || '';
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), budgetMs));
    const res = await Promise.race([translateTextPair(srcTitle, srcSynopsis), timeout]);
    if (!res) return hydrated;
    return [
      {
        ...target,
        originalTitle: srcTitle,
        originalSynopsis: srcSynopsis || target.originalSynopsis,
        title: res.titleEn && !containsChinese(res.titleEn) ? res.titleEn : target.title,
        titleSw: res.titleSw || target.titleSw,
        synopsis: res.synopsisEn || target.synopsis,
        synopsisSw: res.synopsisSw || target.synopsisSw,
        translated: true,
      },
    ];
  }

  if (needsTitleTranslation.length === 0) return hydrated;

  const inlineBatch = needsTitleTranslation.slice(0, maxInline);
  for (const bg of needsTitleTranslation.slice(maxInline)) {
    enqueueBackgroundTranslation(bg);
  }

  const timeoutPromise = new Promise<'timeout'>((resolve) =>
    setTimeout(() => resolve('timeout'), budgetMs)
  );

  const batchPromise = translateTitlesBatch(
    inlineBatch.map((it) => it.originalTitle || it.title)
  );

  const race = await Promise.race([batchPromise, timeoutPromise]);
  if (race === 'timeout') {
    for (const it of inlineBatch) enqueueBackgroundTranslation(it);
    return hydrated;
  }

  return hydrated.map((it) => {
    const src = (it.originalTitle || it.title).trim();
    const cleaned = cleanTitleForTranslation(src) || src;
    const tr = race.get(src) || race.get(cleaned);
    if (!tr || !tr.titleEn) return it;
    return {
      ...it,
      originalTitle: src,
      title: containsChinese(it.title) ? tr.titleEn : it.title,
      titleSw: tr.titleSw || it.titleSw,
      translated: true,
    };
  });
}

function formatVttTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.000`;
}

function buildFallbackVtt(item: VodItem, lang: CaptionLangCode): string {
  const title = lang === 'sw' && item.titleSw ? item.titleSw : item.title;
  const synopsis =
    (lang === 'sw' && item.synopsisSw ? item.synopsisSw : item.synopsis) ||
    `${title} (${item.genre})`;
  const sentences = synopsis
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);

  const lines = ['WEBVTT', ''];
  lines.push('00:00:01.000 --> 00:00:06.000');
  lines.push(`${title}`);
  lines.push('');

  let cursor = 7;
  for (const sentence of sentences) {
    lines.push(`${formatVttTime(cursor)} --> ${formatVttTime(cursor + 6)}`);
    lines.push(sentence);
    lines.push('');
    cursor += 7;
  }

  return lines.join('\n');
}

export async function generateCaptionsVtt(
  item: VodItem,
  lang: CaptionLangCode
): Promise<string> {
  loadCachesOnce();
  const cacheKey = `${item.id}:${lang}`;
  if (captionsCache[cacheKey]) {
    return captionsCache[cacheKey];
  }

  const client = getGeminiClient();
  if (!client || Date.now() < geminiCircuitUntil) {
    return buildFallbackVtt(item, lang);
  }

  const targetLang = LANGUAGE_NAMES[lang] || 'English';
  const schema = {
    type: 'object',
    properties: {
      cues: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            startSec: { type: 'number' },
            endSec: { type: 'number' },
            text: { type: 'string' },
          },
          required: ['startSec', 'endSec', 'text'],
        },
      },
    },
    required: ['cues'],
  };

  try {
    const prompt = [
      `Language: ${targetLang}`,
      `Title: ${item.title}`,
      item.originalTitle && item.originalTitle !== item.title
        ? `Original Title: ${item.originalTitle}`
        : '',
      `Genre: ${item.genre}`,
      `Type: ${item.contentType}`,
      item.synopsis ? `Synopsis: ${item.synopsis.slice(0, 450)}` : '',
      'Create 6 concise intro caption cues summarizing the premise, characters, and mood for the opening minute of playback (0 to 50 seconds).',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await client.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction: `You generate clean, concise WebVTT opening-summary subtitle cues strictly in ${targetLang}. Keep each cue under 80 characters.`,
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    });

    const raw = (interaction.output_text || '').trim();
    const parsed = JSON.parse(raw) as {
      cues?: Array<{ startSec: number; endSec: number; text: string }>;
    };

    if (!Array.isArray(parsed.cues) || parsed.cues.length === 0) {
      return buildFallbackVtt(item, lang);
    }

    const vttLines = ['WEBVTT', ''];
    for (const cue of parsed.cues.slice(0, 12)) {
      const start = Math.max(0, Number(cue.startSec) || 0);
      const end = Math.max(start + 2, Number(cue.endSec) || start + 5);
      const text = String(cue.text || '').replace(/\r?\n/g, ' ').trim();
      if (!text) continue;
      vttLines.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`);
      vttLines.push(text);
      vttLines.push('');
    }

    const vtt = vttLines.join('\n');
    captionsCache[cacheKey] = vtt;
    scheduleCaptionsFlush();
    return vtt;
  } catch (err: any) {
    const status = err?.status || err?.statusCode || 0;
    if (status === 429 || status >= 500) {
      tripGeminiCircuit(status, String(err?.message || ''), 'captions');
    }
    return buildFallbackVtt(item, lang);
  }
}
