import { Channel, CHANNELS_DATA } from '../data/channels.ts';
import {
  SyncedStreamCandidate,
  detectStreamFormatFromUrl,
  getChannelMatchAliases,
  getManagedOverridesState,
  getOrderedCandidatesForChannel,
  isManagedAzamChannel,
  recordStreamCandidateFailure,
  recordStreamCandidateHealthy,
  saveM3uSyncResults
} from './managedOverrides.ts';
import { safeFetchWithRedirectValidation } from './ssrfGuard.ts';

export interface ParsedPlaylistEntry {
  title: string;
  tvgId?: string;
  tvgName?: string;
  url: string;
  format: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string>;
}

function parseClearKeyValue(rawVal: string): Record<string, string> | undefined {
  const clean = String(rawVal || '').trim();
  if (!clean) return undefined;

  // Format 1: hexkid:hexkey (comma-separated pairs supported)
  if (!clean.startsWith('{') && clean.includes(':')) {
    const map: Record<string, string> = {};
    for (const part of clean.split(',')) {
      const [kid, key] = part.split(':').map((s) => s.trim().toLowerCase());
      if (kid && key && /^[0-9a-f]{16,64}$/.test(kid) && /^[0-9a-f]{16,64}$/.test(key)) {
        map[kid] = key;
      }
    }
    return Object.keys(map).length > 0 ? map : undefined;
  }

  // Format 2: JSON { "keys": [ { "kty":"oct", "kid":"...", "k":"..." } ] } or { "kidHex": "keyHex" }
  try {
    const obj = JSON.parse(clean);
    if (obj && Array.isArray(obj.keys)) {
      const map: Record<string, string> = {};
      for (const k of obj.keys) {
        if (k?.kid && k?.k) {
          const kidHex = Buffer.from(String(k.kid), 'base64url').toString('hex').toLowerCase();
          const keyHex = Buffer.from(String(k.k), 'base64url').toString('hex').toLowerCase();
          if (kidHex && keyHex) map[kidHex] = keyHex;
        }
      }
      return Object.keys(map).length > 0 ? map : undefined;
    }
    if (obj && typeof obj === 'object') {
      const map: Record<string, string> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && /^[0-9a-f]+$/i.test(k) && /^[0-9a-f]+$/i.test(v)) {
          map[k.toLowerCase()] = v.toLowerCase();
        }
      }
      return Object.keys(map).length > 0 ? map : undefined;
    }
  } catch {}
  return undefined;
}

export function parseM3uOrJsonPlaylist(rawText: string): ParsedPlaylistEntry[] {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return [];

  // JSON array or { data: [...] } / { channels: [...] }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.data)
        ? parsed.data
        : Array.isArray(parsed?.channels)
        ? parsed.channels
        : [];
      const entries: ParsedPlaylistEntry[] = [];
      for (const item of list) {
        const url = String(item?.directUrl || item?.streamUrl || item?.url || '').trim();
        const title = String(item?.name || item?.title || '').trim();
        if (!url || !/^https?:\/\//i.test(url) || !title) continue;
        entries.push({
          title,
          tvgId: typeof item?.id === 'string' ? item.id : undefined,
          url,
          format: detectStreamFormatFromUrl(url, item?.streamFormat === 'hls' ? 'hls' : 'dash'),
          clearKeys: item?.clearKeys && typeof item.clearKeys === 'object' ? item.clearKeys : undefined
        });
      }
      return entries;
    } catch {
      return [];
    }
  }

  // Standard #EXTM3U parsing
  const lines = trimmed.split(/\r?\n/);
  const entries: ParsedPlaylistEntry[] = [];
  let currentTitle = '';
  let currentTvgId = '';
  let currentTvgName = '';
  let currentClearKeys: Record<string, string> | undefined = undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/i);
      const tvgNameMatch = line.match(/tvg-name="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      currentTvgId = tvgIdMatch ? tvgIdMatch[1].trim() : '';
      currentTvgName = tvgNameMatch ? tvgNameMatch[1].trim() : '';
      currentTitle = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : currentTvgName || currentTvgId;
      continue;
    }

    if (line.startsWith('#KODIPROP:inputstream.adaptive.license_key=')) {
      const val = line.slice('#KODIPROP:inputstream.adaptive.license_key='.length);
      currentClearKeys = parseClearKeyValue(val) || currentClearKeys;
      continue;
    }

    if (line.startsWith('#')) continue;

    if (/^https?:\/\//i.test(line)) {
      entries.push({
        title: currentTitle || currentTvgName || currentTvgId || 'Stream',
        tvgId: currentTvgId || undefined,
        tvgName: currentTvgName || undefined,
        url: line,
        format: detectStreamFormatFromUrl(line, 'dash'),
        clearKeys: currentClearKeys
      });
      currentTitle = '';
      currentTvgId = '';
      currentTvgName = '';
      currentClearKeys = undefined;
    }
  }

  return entries;
}

function matchManagedChannelForEntry(entry: ParsedPlaylistEntry, managedChannels: Channel[]): Channel | null {
  const rawProbes = [entry.tvgId, entry.tvgName, entry.title]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => v.trim());

  // Also extract stable base64 suffix from rotating IDs like "afrozstream:<hex>_<base64>"
  const expanded: string[] = [];
  for (const val of rawProbes) {
    expanded.push(val);
    const underscoreIdx = val.indexOf('_');
    if (underscoreIdx > 0 && underscoreIdx < val.length - 1) {
      expanded.push(val.slice(underscoreIdx + 1));
    }
  }

  const probes = expanded.map((v) => v.toLowerCase());
  const compactProbes = probes.map((p) => p.replace(/[^a-z0-9]/g, ''));

  for (const ch of managedChannels) {
    const aliases = getChannelMatchAliases(ch);
    const aliasSet = new Set(aliases.map((a) => a.toLowerCase().trim()));
    const compactAliasSet = new Set(aliases.map((a) => a.toLowerCase().replace(/[^a-z0-9]/g, '')));

    for (const p of probes) {
      if (p === ch.id.toLowerCase() || aliasSet.has(p)) {
        return ch;
      }
    }
    for (const cp of compactProbes) {
      if (cp && compactAliasSet.has(cp)) {
        return ch;
      }
    }
  }
  return null;
}

let lastAutoSyncAttemptAt = 0;
let inFlightM3uSync: Promise<ReturnType<typeof getManagedOverridesState>> | null = null;
const M3U_AUTO_SYNC_TTL_MS = 10 * 60 * 1000;

export async function syncM3uSourcesIntoOverrides(force = false): Promise<{
  state: ReturnType<typeof getManagedOverridesState>;
  fetchedSources: number;
  matchedChannels: number;
  errors: string[];
}> {
  const currentState = getManagedOverridesState();
  const sources = currentState.m3uSyncSources || [];
  if (sources.length === 0) {
    if (Object.keys(currentState.syncedCandidates || {}).length > 0) {
      const next = saveM3uSyncResults({ syncedCandidates: {}, matchedCount: 0, error: null });
      return { state: next, fetchedSources: 0, matchedChannels: 0, errors: [] };
    }
    return { state: currentState, fetchedSources: 0, matchedChannels: 0, errors: [] };
  }

  const now = Date.now();
  if (!force && now - lastAutoSyncAttemptAt < M3U_AUTO_SYNC_TTL_MS) {
    return {
      state: currentState,
      fetchedSources: sources.length,
      matchedChannels: currentState.lastM3uMatchedCount || 0,
      errors: currentState.lastM3uError ? [currentState.lastM3uError] : []
    };
  }

  if (inFlightM3uSync) {
    const s = await inFlightM3uSync;
    return {
      state: s,
      fetchedSources: sources.length,
      matchedChannels: s.lastM3uMatchedCount || 0,
      errors: s.lastM3uError ? [s.lastM3uError] : []
    };
  }

  lastAutoSyncAttemptAt = now;
  const managedChannels = CHANNELS_DATA.filter((ch) => isManagedAzamChannel(ch));
  const collected: Record<string, SyncedStreamCandidate[]> = {};
  const errors: string[] = [];
  let fetchedSources = 0;

  inFlightM3uSync = (async () => {
    for (const srcUrl of sources) {
      try {
        const { response } = await safeFetchWithRedirectValidation(srcUrl, {
          method: 'GET',
          timeoutMs: 7500,
          headers: {
            Accept: 'text/plain, application/json, application/vnd.apple.mpegurl, */*',
            'User-Agent': 'NeliTv-Server/2.0'
          }
        });
        if (!response.ok) {
          errors.push(`${srcUrl} -> HTTP ${response.status}`);
          continue;
        }
        const text = await response.text();
        fetchedSources++;
        const entries = parseM3uOrJsonPlaylist(text);
        for (const entry of entries) {
          const matched = matchManagedChannelForEntry(entry, managedChannels);
          if (!matched) continue;
          if (!collected[matched.id]) collected[matched.id] = [];
          if (!collected[matched.id].some((x) => x.url === entry.url)) {
            collected[matched.id].push({
              url: entry.url,
              format: entry.format,
              clearKeys: entry.clearKeys,
              sourceUrl: srcUrl,
              title: entry.title
            });
          }
        }
      } catch (err: any) {
        errors.push(`${srcUrl} -> ${err?.message || 'Fetch error'}`);
      }
    }

    const matchedCount = Object.keys(collected).length;
    return saveM3uSyncResults({
      syncedCandidates: collected,
      matchedCount,
      error: errors.length > 0 ? errors.join('; ') : null
    });
  })().finally(() => {
    inFlightM3uSync = null;
  });

  const updated = await inFlightM3uSync;
  return {
    state: updated,
    fetchedSources,
    matchedChannels: Object.keys(collected).length,
    errors
  };
}

export async function probeSingleStreamUrl(url: string, timeoutMs = 3200): Promise<{ ok: boolean; status: number }> {
  try {
    const headRes = await safeFetchWithRedirectValidation(url, {
      method: 'HEAD',
      timeoutMs,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      }
    });
    if (headRes.response.ok) {
      return { ok: true, status: headRes.response.status };
    }
    if (headRes.response.status === 405 || headRes.response.status === 403) {
      const getRes = await safeFetchWithRedirectValidation(url, {
        method: 'GET',
        timeoutMs,
        headers: {
          Range: 'bytes=0-128',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
        }
      });
      return { ok: getRes.response.ok || getRes.response.status === 206, status: getRes.response.status };
    }
    return { ok: false, status: headRes.response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function probeAllManagedAzamChannels(
  buildDefaultUrlForChannel: (ch: Channel) => string,
  tokenizeUrlFn?: (url: string) => string
): Promise<Array<{
  channelId: string;
  name: string;
  activeUrl: string | null;
  activeSource: string | null;
  healthy: boolean;
  testedCount: number;
}>> {
  const managed = CHANNELS_DATA.filter((ch) => isManagedAzamChannel(ch));

  const results = await Promise.all(
    managed.map(async (ch) => {
      const defaultUrl = buildDefaultUrlForChannel(ch);
      const candidates = getOrderedCandidatesForChannel(ch, defaultUrl, ch.streamFormat, tokenizeUrlFn);
      let activeUrl: string | null = null;
      let activeSource: string | null = null;
      let testedCount = 0;

      for (const cand of candidates) {
        testedCount++;
        const probe = await probeSingleStreamUrl(cand.url, 2800);
        if (probe.ok) {
          recordStreamCandidateHealthy(cand.url, probe.status);
          activeUrl = cand.url;
          activeSource = cand.source;
          break;
        } else {
          recordStreamCandidateFailure(cand.url, `HTTP ${probe.status}`);
        }
      }

      return {
        channelId: ch.id,
        name: ch.name,
        activeUrl: activeUrl || candidates[0]?.url || null,
        activeSource: activeSource || candidates[0]?.source || null,
        healthy: Boolean(activeUrl),
        testedCount
      };
    })
  );

  return results;
}
