import fs from 'node:fs';
import path from 'node:path';
import type { VodContentType, VodEpisode, VodItem, VodSeason } from '../types/vod.ts';
import { applyCachedTranslation, enqueueBackgroundTranslation } from './vodTranslation.ts';
import { applyCachedTmdb } from './vodTmdb.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const CATALOG_CACHE_PATH = path.join(DATA_DIR, 'vod-catalog-cache.json');

const DEFAULT_RAW_MOVIES_URL =
  'https://raw.githubusercontent.com/baynith1/Nelitv/refs/heads/main/movie.json';
const WORKER_CATALOG_URL =
  'https://neliplay-catalog.aibaynith.workers.dev/catalog.json';

/**
 * Exact Hongniu API endpoints preserving the upstream `/at/josn/` quirk
 * and automatic XML fallback domains.
 */
const HONGNIU_ENDPOINTS: Array<{ url: string; format: 'json' | 'xml' }> = [
  { url: 'https://www.hongniuzy2.com/api.php/provide/vod/from/hnm3u8/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy3.com/api.php/provide/vod/from/hnm3u8/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy2.com/api.php/provide/vod/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy2.com/api.php/provide/vod/at/xml/', format: 'xml' },
  { url: 'https://www.hongniuzy2.com/api.php/provide/vod/from/hnyun/at/xml/', format: 'xml' },
  { url: 'https://www.hongniuziyuan.net/api.php/provide/vod/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy.net/api.php/provide/vod/at/josn/', format: 'json' },
  { url: 'https://www.hongniuziyuan.com/api.php/provide/vod/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy.com/api.php/provide/vod/at/josn/', format: 'json' },
  { url: 'https://www.hongniuzy.tv/api.php/provide/vod/at/josn/', format: 'json' },
];

export interface HongniuCategoryPreset {
  t?: number;
  pg?: number;
  contentType: VodContentType;
  kind?: 'movie' | 'series';
  aspectRatio?: '16:9' | '9:16';
  ageRating?: string;
  isAdult?: boolean;
  genreLabel: string;
}

const HONGNIU_BOOT_CATEGORIES: HongniuCategoryPreset[] = [
  { pg: 1, contentType: 'movie', genreLabel: 'Latest' },
  { pg: 2, contentType: 'movie', genreLabel: 'Latest' },
  { t: 5, pg: 1, contentType: 'movie', kind: 'movie', genreLabel: 'Action' },
  { t: 18, pg: 1, contentType: 'series', kind: 'series', genreLabel: 'K-Drama' },
  { t: 44, pg: 1, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Modern Short Drama' },
  { t: 46, pg: 1, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Romance Short Drama' },
  { t: 43, pg: 1, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Costume Short Drama' },
  { t: 36, pg: 1, contentType: 'anime', kind: 'series', genreLabel: 'Chinese Anime' },
  { t: 37, pg: 1, contentType: 'anime', kind: 'series', genreLabel: 'Japanese Anime' },
  { t: 20, pg: 1, contentType: 'anime', kind: 'movie', genreLabel: 'Anime Movie' },
  { t: 21, pg: 1, contentType: 'series', ageRating: '18+', isAdult: true, genreLabel: 'Adult Theme (18+)' },
];

const domainCircuitUntil = new Map<string, number>();

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface CatalogState {
  items: VodItem[];
  byId: Map<string, VodItem>;
  githubCount: number;
  workerCount: number;
  hongniuCount: number;
  lastRefreshMs: number;
  refreshing: boolean;
}

const catalogState: CatalogState = {
  items: [],
  byId: new Map(),
  githubCount: 0,
  workerCount: 0,
  hongniuCount: 0,
  lastRefreshMs: 0,
  refreshing: false,
};

let warmCacheLoaded = false;

function ensureDataDir(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch {}
}

function stripHtml(input?: string): string {
  if (!input) return '';
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function detectFormat(url: string): 'hls' | 'mp4' | 'unknown' {
  const lower = url.toLowerCase();
  if (lower.includes('.m3u8')) return 'hls';
  if (lower.includes('.mp4') || lower.includes('.webm') || lower.includes('.mov')) return 'mp4';
  return 'unknown';
}

function sanitizeHttpUrl(raw?: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  return '';
}

function buildSeasonsFromEpisodes(episodes: VodEpisode[]): VodSeason[] {
  const bySeason = new Map<number, VodEpisode[]>();
  for (const ep of episodes) {
    const s = ep.seasonNumber || 1;
    const list = bySeason.get(s) || [];
    list.push(ep);
    bySeason.set(s, list);
  }
  return Array.from(bySeason.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, eps]) => ({
      seasonNumber,
      label: `Season ${seasonNumber}`,
      episodes: eps.sort((a, b) => a.episodeNumber - b.episodeNumber),
    }));
}

/**
 * Parses Hongniu's `vod_play_url` (and multi-source `$$$` splits) by splitting
 * episodes on `#` and `label$url` on `$`, prioritizing `.m3u8` HLS streams.
 */
export function parsePlayUrl(rawPlayUrl: string, rawPlayFrom = '', itemId = 'vod'): VodEpisode[] {
  if (!rawPlayUrl || typeof rawPlayUrl !== 'string') return [];

  const sourceGroups = rawPlayUrl.split('$$$');
  const fromGroups = rawPlayFrom ? rawPlayFrom.split('$$$') : [];

  const parsedGroups: Array<{ isHlsPreferred: boolean; episodes: VodEpisode[] }> = [];

  for (let g = 0; g < sourceGroups.length; g++) {
    const groupText = sourceGroups[g].trim();
    if (!groupText) continue;
    const fromLabel = (fromGroups[g] || '').toLowerCase();

    const rawEpisodes = groupText.split('#').map((seg) => seg.trim()).filter(Boolean);
    const episodes: VodEpisode[] = [];

    for (let i = 0; i < rawEpisodes.length; i++) {
      const entry = rawEpisodes[i];
      const dollarIdx = entry.indexOf('$');
      let label = `Ep ${i + 1}`;
      let urlCandidate = entry;

      if (dollarIdx !== -1) {
        label = entry.slice(0, dollarIdx).trim() || label;
        urlCandidate = entry.slice(dollarIdx + 1).trim();
      }

      const streamUrl = sanitizeHttpUrl(urlCandidate);
      if (!streamUrl) continue;

      const format = detectFormat(streamUrl);
      // Only include playable direct media streams (m3u8/mp4) or valid http urls when no others exist
      episodes.push({
        id: `${itemId}-ep-${i + 1}`,
        title: label,
        episodeNumber: i + 1,
        seasonNumber: 1,
        streamUrl,
        format,
      });
    }

    if (episodes.length === 0) continue;
    const hasM3u8 = episodes.some((e) => e.format === 'hls');
    const isHlsPreferred = hasM3u8 || fromLabel.includes('m3u8') || fromLabel.includes('hnm3u8');
    parsedGroups.push({ isHlsPreferred, episodes });
  }

  if (parsedGroups.length === 0) return [];

  // Prioritize HLS (.m3u8) source group with the most episodes
  parsedGroups.sort((a, b) => {
    if (a.isHlsPreferred !== b.isHlsPreferred) return a.isHlsPreferred ? -1 : 1;
    const aHlsCount = a.episodes.filter((e) => e.format === 'hls').length;
    const bHlsCount = b.episodes.filter((e) => e.format === 'hls').length;
    if (aHlsCount !== bHlsCount) return bHlsCount - aHlsCount;
    return b.episodes.length - a.episodes.length;
  });

  return parsedGroups[0].episodes;
}

function classifyHongniuItem(
  typeId: number,
  typeName: string,
  preset?: HongniuCategoryPreset
): {
  contentType: VodContentType;
  kind: 'movie' | 'series';
  aspectRatio: '16:9' | '9:16' | '2:3';
  ageRating?: string;
  isAdult: boolean;
  genre: string;
} {
  if (preset) {
    return {
      contentType: preset.contentType,
      kind: preset.kind || (preset.contentType === 'movie' ? 'movie' : 'series'),
      aspectRatio: preset.aspectRatio || (preset.contentType === 'short_drama' ? '9:16' : '2:3'),
      ageRating: preset.ageRating,
      isAdult: Boolean(preset.isAdult || typeId === 21),
      genre: preset.genreLabel,
    };
  }

  const lowerType = (typeName || '').toLowerCase();

  // Midnight / 18+
  if (
    typeId === 21 ||
    lowerType.includes('伦理') ||
    lowerType.includes('福利') ||
    lowerType.includes('adult') ||
    lowerType.includes('18+') ||
    lowerType.includes('midnight')
  ) {
    return {
      contentType: 'series',
      kind: 'movie',
      aspectRatio: '2:3',
      ageRating: '18+',
      isAdult: true,
      genre: 'Adult Theme (18+)',
    };
  }

  // Short Dramas
  if (
    typeId === 43 ||
    typeId === 44 ||
    typeId === 46 ||
    lowerType.includes('短剧') ||
    lowerType.includes('short')
  ) {
    const genre =
      typeId === 46
        ? 'Romance Short Drama'
        : typeId === 43
        ? 'Costume Short Drama'
        : 'Modern Short Drama';
    return {
      contentType: 'short_drama',
      kind: 'series',
      aspectRatio: '9:16',
      isAdult: false,
      genre,
    };
  }

  // Anime
  if (
    typeId === 36 ||
    typeId === 37 ||
    typeId === 20 ||
    lowerType.includes('动漫') ||
    lowerType.includes('动画') ||
    lowerType.includes('anime')
  ) {
    const genre =
      typeId === 20
        ? 'Anime Movie'
        : typeId === 37
        ? 'Japanese Anime'
        : typeId === 36
        ? 'Chinese Anime'
        : 'Anime';
    return {
      contentType: 'anime',
      kind: typeId === 20 ? 'movie' : 'series',
      aspectRatio: '2:3',
      isAdult: false,
      genre,
    };
  }

  // Series / K-Drama / TV
  if (
    typeId === 18 ||
    (typeId >= 13 && typeId <= 19) ||
    lowerType.includes('剧') ||
    lowerType.includes('series') ||
    lowerType.includes('drama') ||
    lowerType.includes('综艺')
  ) {
    const genre = typeId === 18 ? 'K-Drama' : stripHtml(typeName) || 'Series';
    return {
      contentType: 'series',
      kind: 'series',
      aspectRatio: '2:3',
      isAdult: false,
      genre,
    };
  }

  // Default: Movie
  const genre =
    typeId === 5
      ? 'Action'
      : stripHtml(typeName) || 'Movie';
  return {
    contentType: 'movie',
    kind: 'movie',
    aspectRatio: '2:3',
    isAdult: false,
    genre,
  };
}

function mapHongniuRawRecord(raw: any, preset?: HongniuCategoryPreset): VodItem | null {
  const vodId = String(raw.vod_id ?? raw.id ?? '').trim();
  const rawTitle = stripHtml(String(raw.vod_name ?? raw.name ?? ''));
  if (!vodId || !rawTitle) return null;

  const id = `hn-${vodId}`;
  const playUrl = String(raw.vod_play_url ?? raw.playUrl ?? '');
  const playFrom = String(raw.vod_play_from ?? '');
  const episodes = parsePlayUrl(playUrl, playFrom, id);
  if (episodes.length === 0) return null;

  const typeId = Number(raw.type_id ?? raw.tid ?? 0) || 0;
  const typeName = stripHtml(String(raw.type_name ?? raw.type ?? ''));
  const cls = classifyHongniuItem(typeId, typeName, preset);

  const posterUrl = sanitizeHttpUrl(raw.vod_pic ?? raw.pic ?? raw.poster);
  const yearMatch = String(raw.vod_year ?? raw.year ?? '').match(/\d{4}/);
  const year = yearMatch ? yearMatch[0] : undefined;
  const synopsis = stripHtml(String(raw.vod_blurb ?? raw.vod_content ?? raw.des ?? ''));
  const area = stripHtml(String(raw.vod_area ?? raw.area ?? '')) || undefined;
  const language = stripHtml(String(raw.vod_lang ?? raw.lang ?? '')) || undefined;
  const remarks = stripHtml(String(raw.vod_remarks ?? raw.note ?? '')) || undefined;
  const updatedAt = stripHtml(String(raw.vod_time ?? raw.last ?? '')) || undefined;

  const hlsFirst = episodes.find((e) => e.format === 'hls') || episodes[0];
  const seasons = episodes.length > 1 ? buildSeasonsFromEpisodes(episodes) : undefined;

  const baseItem: VodItem = {
    id,
    sourceId: vodId,
    source: 'hongniu',
    contentType: cls.contentType,
    kind: episodes.length > 3 && cls.contentType !== 'movie' ? 'series' : cls.kind,
    title: rawTitle,
    originalTitle: rawTitle,
    synopsis: synopsis || undefined,
    originalSynopsis: synopsis || undefined,
    posterUrl: posterUrl || undefined,
    backdropUrl: posterUrl || undefined,
    year,
    genres: [cls.genre],
    genre: cls.genre,
    ageRating: cls.ageRating,
    isAdult: cls.isAdult,
    aspectRatio: cls.aspectRatio,
    area,
    language,
    remarks,
    episodes,
    seasons,
    streamUrl: hlsFirst.streamUrl,
    updatedAt,
  };

  return applyCachedTmdb(applyCachedTranslation(baseItem));
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match ? stripHtml(match[1]) : '';
}

function parseHongniuXml(xmlText: string): any[] {
  const records: any[] = [];
  const videoRegex = /<video>([\s\S]*?)<\/video>/gi;
  let match: RegExpExecArray | null;
  while ((match = videoRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const id = extractXmlTag(block, 'id');
    const name = extractXmlTag(block, 'name');
    if (!id || !name) continue;

    const ddRegex = /<dd[^>]*flag="([^"]*)"[^>]*>([\s\S]*?)<\/dd>/gi;
    const playUrls: string[] = [];
    const playFroms: string[] = [];
    let ddMatch: RegExpExecArray | null;
    while ((ddMatch = ddRegex.exec(block)) !== null) {
      playFroms.push(stripHtml(ddMatch[1]));
      playUrls.push(ddMatch[2].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());
    }

    records.push({
      vod_id: id,
      vod_name: name,
      type_id: extractXmlTag(block, 'tid'),
      type_name: extractXmlTag(block, 'type'),
      vod_pic: extractXmlTag(block, 'pic'),
      vod_year: extractXmlTag(block, 'year'),
      vod_area: extractXmlTag(block, 'area'),
      vod_lang: extractXmlTag(block, 'lang'),
      vod_remarks: extractXmlTag(block, 'note'),
      vod_blurb: extractXmlTag(block, 'des'),
      vod_time: extractXmlTag(block, 'last'),
      vod_play_from: playFroms.join('$$$'),
      vod_play_url: playUrls.join('$$$'),
    });
  }
  return records;
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/xml, application/xml, text/plain, */*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function queryHongniu(
  params: Record<string, string | number>,
  timeoutMs = 7000
): Promise<any[]> {
  const qs = new URLSearchParams();
  qs.set('ac', 'videolist');
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v) !== '') {
      qs.set(k, String(v));
    }
  }
  const queryStr = qs.toString();
  const now = Date.now();

  for (const endpoint of HONGNIU_ENDPOINTS) {
    const until = domainCircuitUntil.get(endpoint.url) || 0;
    if (now < until) continue;

    const fullUrl = `${endpoint.url}?${queryStr}`;
    try {
      const resp = await fetchWithTimeout(fullUrl, timeoutMs);
      if (resp.status === 429 || resp.status >= 500) {
        domainCircuitUntil.set(endpoint.url, Date.now() + 30_000);
        continue;
      }
      if (!resp.ok) continue;

      const text = await resp.text();
      const trimmed = text.trim();
      if (!trimmed) continue;

      // Auto-detect XML even if a JSON domain returned XML
      if (endpoint.format === 'xml' || trimmed.startsWith('<?xml') || trimmed.startsWith('<rss')) {
        const xmlItems = parseHongniuXml(trimmed);
        if (xmlItems.length > 0) return xmlItems;
        continue;
      }

      const json = JSON.parse(trimmed);
      if (Array.isArray(json?.list) && json.list.length > 0) {
        return json.list;
      }
      if (Array.isArray(json?.list) && params.wd) {
        // Explicit empty search result from healthy endpoint
        return [];
      }
    } catch {
      domainCircuitUntil.set(endpoint.url, Date.now() + 15_000);
    }
  }

  return [];
}

function normalizeExternalRecord(
  raw: any,
  source: 'github' | 'worker',
  index: number
): VodItem | null {
  if (!raw || typeof raw !== 'object') return null;

  const title = stripHtml(String(raw.title ?? raw.name ?? raw.vod_name ?? ''));
  if (!title) return null;

  const rawId = String(raw.id ?? raw.vod_id ?? raw.tmdbId ?? `${source}-${index}`).trim();
  const id = rawId.startsWith(`${source}-`) ? rawId : `${source}-${rawId}`;

  // Determine contentType
  const rawType = String(raw.contentType ?? raw.type ?? raw.category ?? '').toLowerCase();
  const rawGenre = stripHtml(String(raw.genre ?? raw.type_name ?? ''));
  const lowerGenre = rawGenre.toLowerCase();
  const isAdult =
    Boolean(raw.isAdult) ||
    raw.ageRating === '18+' ||
    rawType.includes('midnight') ||
    rawType.includes('18+') ||
    rawType.includes('adult') ||
    lowerGenre.includes('18+') ||
    lowerGenre.includes('adult');

  let contentType: VodContentType = 'movie';
  if (rawType === 'short_drama' || rawType.includes('short') || lowerGenre.includes('short drama')) {
    contentType = 'short_drama';
  } else if (rawType === 'anime' || rawType.includes('anim') || lowerGenre.includes('anime')) {
    contentType = 'anime';
  } else if (
    rawType === 'series' ||
    rawType === 'tv' ||
    rawType.includes('drama') ||
    (Array.isArray(raw.episodes) && raw.episodes.length > 1)
  ) {
    contentType = 'series';
  }

  // Extract episodes / stream URL
  let episodes: VodEpisode[] = [];
  if (Array.isArray(raw.episodes) && raw.episodes.length > 0) {
    episodes = raw.episodes
      .map((ep: any, epIdx: number): VodEpisode | null => {
        const epUrl = sanitizeHttpUrl(ep.streamUrl ?? ep.url ?? ep.src ?? ep.m3u8 ?? ep.file);
        if (!epUrl) return null;
        return {
          id: String(ep.id ?? `${id}-ep-${epIdx + 1}`),
          title: stripHtml(String(ep.title ?? ep.name ?? `Ep ${epIdx + 1}`)),
          episodeNumber: Number(ep.episodeNumber ?? ep.episode ?? epIdx + 1) || epIdx + 1,
          seasonNumber: Number(ep.seasonNumber ?? ep.season ?? 1) || 1,
          streamUrl: epUrl,
          format: detectFormat(epUrl),
        };
      })
      .filter((e: VodEpisode | null): e is VodEpisode => e !== null);
  } else if (typeof raw.vod_play_url === 'string' && raw.vod_play_url.trim()) {
    episodes = parsePlayUrl(raw.vod_play_url, String(raw.vod_play_from ?? ''), id);
  } else if (Array.isArray(raw.seasons) && raw.seasons.length > 0) {
    for (const s of raw.seasons) {
      const sNum = Number(s.seasonNumber ?? s.season ?? 1) || 1;
      const eps = Array.isArray(s.episodes) ? s.episodes : [];
      for (let ei = 0; ei < eps.length; ei++) {
        const ep = eps[ei];
        const epUrl = sanitizeHttpUrl(ep.streamUrl ?? ep.url ?? ep.src ?? ep.m3u8);
        if (!epUrl) continue;
        episodes.push({
          id: String(ep.id ?? `${id}-s${sNum}-ep${ei + 1}`),
          title: stripHtml(String(ep.title ?? ep.name ?? `S${sNum} Ep ${ei + 1}`)),
          episodeNumber: Number(ep.episodeNumber ?? ep.episode ?? ei + 1) || ei + 1,
          seasonNumber: sNum,
          streamUrl: epUrl,
          format: detectFormat(epUrl),
        });
      }
    }
  }

  const directStream = sanitizeHttpUrl(
    raw.streamUrl ?? raw.stream_url ?? raw.url ?? raw.m3u8 ?? raw.hlsUrl ?? raw.videoUrl ?? raw.video
  );
  if (episodes.length === 0 && directStream) {
    episodes = [
      {
        id: `${id}-ep-1`,
        title: contentType === 'movie' ? 'Full Movie' : 'Ep 1',
        episodeNumber: 1,
        seasonNumber: 1,
        streamUrl: directStream,
        format: detectFormat(directStream),
      },
    ];
  }

  if (episodes.length === 0) return null;

  const hlsFirst = episodes.find((e) => e.format === 'hls') || episodes[0];
  const posterUrl = sanitizeHttpUrl(raw.posterUrl ?? raw.poster ?? raw.vod_pic ?? raw.image ?? raw.thumbnail);
  const backdropUrl = sanitizeHttpUrl(raw.backdropUrl ?? raw.backdrop ?? raw.banner) || posterUrl;

  const genresArr: string[] = Array.isArray(raw.genres)
    ? raw.genres.map((g: any) => stripHtml(String(g))).filter(Boolean)
    : rawGenre
    ? rawGenre.split(/[,/|]+/).map((g) => g.trim()).filter(Boolean)
    : [isAdult ? 'Adult Theme (18+)' : contentType === 'short_drama' ? 'Short Drama' : contentType === 'anime' ? 'Anime' : contentType === 'series' ? 'Series' : 'Movie'];

  const yearMatch = String(raw.year ?? raw.releaseYear ?? raw.vod_year ?? '').match(/\d{4}/);
  const ratingNum = Number(raw.rating ?? raw.vote_average ?? 0);

  const item: VodItem = {
    id,
    sourceId: rawId,
    source,
    contentType,
    kind: raw.kind === 'movie' || raw.kind === 'series'
      ? raw.kind
      : contentType === 'movie'
      ? 'movie'
      : 'series',
    title,
    originalTitle: stripHtml(String(raw.originalTitle ?? title)),
    titleSw: raw.titleSw ? stripHtml(String(raw.titleSw)) : undefined,
    synopsis: stripHtml(String(raw.synopsis ?? raw.description ?? raw.overview ?? raw.vod_blurb ?? '')) || undefined,
    originalSynopsis: stripHtml(String(raw.originalSynopsis ?? raw.synopsis ?? raw.description ?? '')) || undefined,
    synopsisSw: raw.synopsisSw ? stripHtml(String(raw.synopsisSw)) : undefined,
    posterUrl: posterUrl || undefined,
    backdropUrl: backdropUrl || undefined,
    year: yearMatch ? yearMatch[0] : undefined,
    rating: Number.isFinite(ratingNum) && ratingNum > 0 ? Number(ratingNum.toFixed(1)) : undefined,
    genres: genresArr.length > 0 ? genresArr : ['Movie'],
    genre: genresArr[0] || 'Movie',
    ageRating: isAdult ? '18+' : raw.ageRating ? String(raw.ageRating) : undefined,
    isAdult,
    aspectRatio:
      raw.aspectRatio === '9:16' || contentType === 'short_drama'
        ? '9:16'
        : raw.aspectRatio === '16:9'
        ? '16:9'
        : '2:3',
    area: raw.area ? stripHtml(String(raw.area)) : undefined,
    language: raw.language ? stripHtml(String(raw.language)) : undefined,
    remarks: raw.remarks ? stripHtml(String(raw.remarks)) : undefined,
    duration: raw.duration ? stripHtml(String(raw.duration)) : undefined,
    trailerUrl: sanitizeHttpUrl(raw.trailerUrl) || undefined,
    tmdbId: Number(raw.tmdbId) || undefined,
    episodes,
    seasons: episodes.length > 1 ? buildSeasonsFromEpisodes(episodes) : undefined,
    streamUrl: hlsFirst.streamUrl,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : undefined,
  };

  return applyCachedTmdb(applyCachedTranslation(item));
}

function extractArrayFromJson(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'movies', 'catalog', 'videos', 'data', 'list', 'results']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

async function fetchGithubCatalog(): Promise<VodItem[]> {
  const rawUrl = (process.env.RAW_MOVIES_JSON_URL || DEFAULT_RAW_MOVIES_URL).trim();
  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) return [];
  try {
    const resp = await fetchWithTimeout(rawUrl, 10_000);
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = extractArrayFromJson(json);
    const items: VodItem[] = [];
    for (let i = 0; i < list.length; i++) {
      const normalized = normalizeExternalRecord(list[i], 'github', i);
      if (normalized) items.push(normalized);
    }
    return items;
  } catch {
    return [];
  }
}

async function fetchWorkerCatalog(): Promise<VodItem[]> {
  try {
    const resp = await fetchWithTimeout(WORKER_CATALOG_URL, 10_000);
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = extractArrayFromJson(json);
    const items: VodItem[] = [];
    for (let i = 0; i < list.length; i++) {
      const normalized = normalizeExternalRecord(list[i], 'worker', i);
      if (normalized) items.push(normalized);
    }
    return items;
  } catch {
    return [];
  }
}

async function fetchHongniuCatalog(): Promise<VodItem[]> {
  const results = await Promise.all(
    HONGNIU_BOOT_CATEGORIES.map(async (preset) => {
      const query: Record<string, string | number> = { pg: preset.pg || 1 };
      if (preset.t !== undefined) query.t = preset.t;
      const rawList = await queryHongniu(query, 7500);
      const mapped: VodItem[] = [];
      for (const raw of rawList) {
        const item = mapHongniuRawRecord(raw, preset);
        if (item) mapped.push(item);
      }
      return mapped;
    })
  );
  return results.flat();
}

export async function searchHongniuLive(keyword: string): Promise<VodItem[]> {
  const trimmed = keyword.trim();
  if (!trimmed) return [];
  const rawList = await queryHongniu({ wd: trimmed, pg: 1 }, 6000);
  const mapped: VodItem[] = [];
  for (const raw of rawList) {
    const item = mapHongniuRawRecord(raw);
    if (item) mapped.push(item);
  }
  return mapped;
}

export function loadWarmCatalogCache(): void {
  if (warmCacheLoaded) return;
  warmCacheLoaded = true;
  try {
    if (!fs.existsSync(CATALOG_CACHE_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(CATALOG_CACHE_PATH, 'utf-8'));
    if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
      const hydrated = (parsed.items as VodItem[]).map((it) =>
        applyCachedTmdb(applyCachedTranslation(it))
      );
      catalogState.items = hydrated;
      catalogState.byId = new Map(hydrated.map((it) => [it.id, it]));
      catalogState.githubCount = Number(parsed.githubCount || 0);
      catalogState.workerCount = Number(parsed.workerCount || 0);
      catalogState.hongniuCount = Number(parsed.hongniuCount || 0);
      catalogState.lastRefreshMs = Number(parsed.lastRefreshMs || 0);
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistCatalogCache(): void {
  ensureDataDir();
  const payload = {
    items: catalogState.items.slice(0, 2500),
    githubCount: catalogState.githubCount,
    workerCount: catalogState.workerCount,
    hongniuCount: catalogState.hongniuCount,
    lastRefreshMs: catalogState.lastRefreshMs,
  };
  fs.promises
    .writeFile(CATALOG_CACHE_PATH, JSON.stringify(payload), 'utf-8')
    .catch(() => {});
}

function deduplicateItems(lists: VodItem[][]): VodItem[] {
  const seen = new Map<string, VodItem>();
  for (const list of lists) {
    for (const item of list) {
      const key = item.id;
      if (!seen.has(key)) {
        seen.set(key, item);
      }
    }
  }
  return Array.from(seen.values());
}

export async function refreshCatalog(force = false): Promise<CatalogState> {
  loadWarmCatalogCache();

  const age = Date.now() - catalogState.lastRefreshMs;
  if (!force && catalogState.items.length > 0 && age < 10 * 60_000) {
    return catalogState;
  }
  if (catalogState.refreshing) {
    return catalogState;
  }

  catalogState.refreshing = true;
  try {
    const [githubItems, workerItems, hongniuItems] = await Promise.all([
      fetchGithubCatalog(),
      fetchWorkerCatalog(),
      fetchHongniuCatalog(),
    ]);

    const merged = deduplicateItems([githubItems, workerItems, hongniuItems]);

    if (merged.length > 0) {
      catalogState.items = merged;
      catalogState.byId = new Map(merged.map((it) => [it.id, it]));
      catalogState.githubCount = githubItems.length;
      catalogState.workerCount = workerItems.length;
      catalogState.hongniuCount = hongniuItems.length;
      catalogState.lastRefreshMs = Date.now();
      persistCatalogCache();

      // Queue a small batch of Chinese titles for background Gemini translation
      for (const item of merged.slice(0, 40)) {
        enqueueBackgroundTranslation(item);
      }
    }
  } catch (err: any) {
    console.error('[NeliTv VOD] Catalog refresh error:', err?.message || err);
  } finally {
    catalogState.refreshing = false;
  }

  return catalogState;
}

export function getCatalogSnapshot(): {
  items: VodItem[];
  githubCount: number;
  workerCount: number;
  hongniuCount: number;
  lastRefreshMs: number;
  stale: boolean;
} {
  loadWarmCatalogCache();
  const stale = Date.now() - catalogState.lastRefreshMs > 10 * 60_000;
  // Re-apply latest cached translations/TMDB cheaply
  const items = catalogState.items.map((it) =>
    applyCachedTmdb(applyCachedTranslation(it))
  );
  return {
    items,
    githubCount: catalogState.githubCount,
    workerCount: catalogState.workerCount,
    hongniuCount: catalogState.hongniuCount,
    lastRefreshMs: catalogState.lastRefreshMs,
    stale,
  };
}

export function findVodItemById(id: string): VodItem | null {
  loadWarmCatalogCache();
  const direct = catalogState.byId.get(id);
  if (direct) return applyCachedTmdb(applyCachedTranslation(direct));
  return null;
}

export function upsertDynamicItems(items: VodItem[]): void {
  for (const item of items) {
    if (!catalogState.byId.has(item.id)) {
      catalogState.byId.set(item.id, item);
      catalogState.items.push(item);
    }
  }
}

export async function fetchHongniuCategoryPage(
  category: 'movie' | 'series' | 'short_drama' | 'anime' | 'midnight',
  page: number
): Promise<VodItem[]> {
  const presets: Record<typeof category, HongniuCategoryPreset[]> = {
    movie: [{ t: 5, pg: page, contentType: 'movie', kind: 'movie', genreLabel: 'Action' }],
    series: [{ t: 18, pg: page, contentType: 'series', kind: 'series', genreLabel: 'K-Drama' }],
    short_drama: [
      { t: 44, pg: page, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Modern Short Drama' },
      { t: 46, pg: page, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Romance Short Drama' },
      { t: 43, pg: page, contentType: 'short_drama', kind: 'series', aspectRatio: '9:16', genreLabel: 'Costume Short Drama' },
    ],
    anime: [
      { t: 36, pg: page, contentType: 'anime', kind: 'series', genreLabel: 'Chinese Anime' },
      { t: 37, pg: page, contentType: 'anime', kind: 'series', genreLabel: 'Japanese Anime' },
      { t: 20, pg: page, contentType: 'anime', kind: 'movie', genreLabel: 'Anime Movie' },
    ],
    midnight: [
      { t: 21, pg: page, contentType: 'series', ageRating: '18+', isAdult: true, genreLabel: 'Adult Theme (18+)' },
    ],
  };

  const chosen = presets[category] || [];
  const results = await Promise.all(
    chosen.map(async (preset) => {
      const raw = await queryHongniu({ t: preset.t!, pg: page }, 6500);
      return raw
        .map((r) => mapHongniuRawRecord(r, preset))
        .filter((it): it is VodItem => it !== null);
    })
  );
  const flat = results.flat();
  upsertDynamicItems(flat);
  return flat;
}
