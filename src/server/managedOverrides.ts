import fs from 'fs';
import path from 'path';
import { Channel } from '../data/channels.ts';

export interface SyncedStreamCandidate {
  url: string;
  format: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string>;
  sourceUrl: string;
  title?: string;
}

export interface ChannelLinkOverride {
  channelId: string;
  streamUrl?: string;
  backupUrls?: string[];
  streamFormat?: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string>;
  preferProxy?: boolean;
  isActive?: boolean;
  updatedAt: string;
}

export interface ManagedOverridesState {
  version: number;
  updatedAt: string;
  globalCdnHost: string;
  globalToken: string;
  m3uSyncSources: string[];
  lastM3uSyncAt?: string;
  lastM3uMatchedCount?: number;
  lastM3uError?: string | null;
  syncedCandidates: Record<string, SyncedStreamCandidate[]>;
  channelOverrides: Record<string, ChannelLinkOverride>;
}

export interface ResolvedStreamCandidate {
  url: string;
  format: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string>;
  source: 'manual-primary' | 'manual-backup' | 'm3u-sync' | 'default-cdn';
  cooledDown: boolean;
  healthyVerified?: boolean;
}

const DATA_DIR = fs.existsSync('/tmp') && (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)
  ? path.join('/tmp', 'nelitv-data')
  : path.join(process.cwd(), 'data');

const OVERRIDES_FILE = path.join(DATA_DIR, 'neli_managed_overrides.json');

// Core Azam bouquet + managed channels requested for app.nelitv.com remote link/token resolution
export const MANAGED_AZAM_CHANNEL_IDS = new Set<string>([
  'R17JUvbCEzu2eTbjnE74', // Azam Sports 1 HD
  'f74ba826-f031-4e64-9ec1-f7ffa4e6ec0f', // Azam Sports 2 HD
  '1c976127-e8a4-4bd6-8e73-5da0edce369b', // Azam Sports 3 HD
  '244bcd50-b3bf-4d5e-8419-08cc7bad1a7c', // Azam Sports 4 HD
  'azam-sports-5-hd', // Azam Sports 5 HD
  'c405ae74-c4c5-4842-9f26-130ce380b307', // Azam One
  '008ffe6e-a30f-4ed1-9ddb-4033dde18576', // Azam Two
  'f56ca8c1-3d3f-4dd2-8d9d-b0b54b559f6e', // Sinema Zetu
  'd7b415f7-d024-4c7f-a570-653367e8dc5c', // UTV
  '4f36f2d1-ff7f-467b-b4f2-6f303263f28b', // KIX Movies
  '80e54146-1d9b-4c91-8f71-de0ea4866833', // Wasafi TV
  'bba104f4-f5ac-41c9-aa36-7af71aaa1993', // Crown TV
  'mbc-2', // MBC 2
  '101e9c3f-de90-47fb-a69c-342be8a0bb80', // ZBC
  'b502217f-a9d0-4aef-99e6-8a784adedc65' // ZBC 2
]);

const DEFAULT_STATE: ManagedOverridesState = {
  version: 1,
  updatedAt: '2026-12-07T00:00:00.000Z',
  globalCdnHost: '',
  globalToken: '',
  m3uSyncSources: [],
  syncedCandidates: {},
  channelOverrides: {}
};

// In-memory auto-failover health state: tracks cooled-down URLs & verified healthy URLs
const URL_COOLDOWN_MS = 3 * 60 * 1000;
const HEALTHY_VERIFIED_TTL_MS = 10 * 60 * 1000;
const failedUrlCooldownMap = new Map<string, { until: number; reason: string }>();
const healthyUrlVerifiedMap = new Map<string, { at: number; status: number }>();

export function detectStreamFormatFromUrl(
  url: string,
  fallback: 'dash' | 'hls' | 'mp4' | 'embed' = 'dash'
): 'dash' | 'hls' | 'mp4' {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('.m3u8') || lower.includes('/hls/')) return 'hls';
  if (lower.includes('.mpd') || lower.includes('/dash/')) return 'dash';
  if (lower.includes('.mp4')) return 'mp4';
  return fallback === 'embed' ? 'dash' : fallback;
}

function normalizeUrlList(urls?: string[]): string[] {
  if (!Array.isArray(urls)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean || !/^https?:\/\//i.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function loadOverridesFromDisk(): ManagedOverridesState {
  try {
    if (fs.existsSync(OVERRIDES_FILE)) {
      const raw = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf-8'));
      if (raw && typeof raw === 'object') {
        return {
          version: Number(raw.version) || 1,
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : DEFAULT_STATE.updatedAt,
          globalCdnHost: typeof raw.globalCdnHost === 'string' ? raw.globalCdnHost.trim().replace(/\/+$/, '') : '',
          globalToken: typeof raw.globalToken === 'string' ? raw.globalToken.trim().replace(/^(?:tok_)+/, '') : '',
          m3uSyncSources: normalizeUrlList(raw.m3uSyncSources),
          lastM3uSyncAt: typeof raw.lastM3uSyncAt === 'string' ? raw.lastM3uSyncAt : undefined,
          lastM3uMatchedCount: typeof raw.lastM3uMatchedCount === 'number' ? raw.lastM3uMatchedCount : undefined,
          lastM3uError: typeof raw.lastM3uError === 'string' ? raw.lastM3uError : null,
          syncedCandidates:
            raw.syncedCandidates && typeof raw.syncedCandidates === 'object' ? raw.syncedCandidates : {},
          channelOverrides:
            raw.channelOverrides && typeof raw.channelOverrides === 'object' ? raw.channelOverrides : {}
        };
      }
    }
  } catch {}
  return { ...DEFAULT_STATE, m3uSyncSources: [], syncedCandidates: {}, channelOverrides: {} };
}

let overridesState: ManagedOverridesState = loadOverridesFromDisk();

function saveOverridesToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overridesState, null, 2), 'utf-8');
  } catch (err: any) {
    console.warn('[ManagedOverrides] Could not persist to disk:', err?.message || err);
  }
}

export function getManagedOverridesState(): ManagedOverridesState {
  return overridesState;
}

export function updateGlobalManagedOverride(input: {
  globalCdnHost?: string;
  globalToken?: string;
}): ManagedOverridesState {
  const cleanHost = (input.globalCdnHost ?? overridesState.globalCdnHost).trim().replace(/\/+$/, '');
  const cleanToken = (input.globalToken ?? overridesState.globalToken).trim().replace(/^(?:tok_)+/, '');
  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    globalCdnHost: cleanHost,
    globalToken: cleanToken
  };
  saveOverridesToDisk();
  return overridesState;
}

export function updateM3uSyncSources(sources: string[]): ManagedOverridesState {
  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    m3uSyncSources: normalizeUrlList(sources)
  };
  saveOverridesToDisk();
  return overridesState;
}

export function saveM3uSyncResults(input: {
  syncedCandidates: Record<string, SyncedStreamCandidate[]>;
  matchedCount: number;
  error?: string | null;
}): ManagedOverridesState {
  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    lastM3uSyncAt: new Date().toISOString(),
    lastM3uMatchedCount: input.matchedCount,
    lastM3uError: input.error ?? null,
    syncedCandidates: input.syncedCandidates
  };
  saveOverridesToDisk();
  return overridesState;
}

export function upsertChannelManagedOverride(input: {
  channelId: string;
  streamUrl?: string;
  backupUrls?: string[] | null;
  streamFormat?: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string> | null;
  preferProxy?: boolean | null;
  isActive?: boolean;
  clear?: boolean;
}): ManagedOverridesState {
  const id = String(input.channelId || '').trim();
  if (!id) return overridesState;

  const nextOverrides = { ...overridesState.channelOverrides };
  if (input.clear) {
    delete nextOverrides[id];
  } else {
    const prev = nextOverrides[id] || { channelId: id, updatedAt: new Date().toISOString() };
    const cleanUrl = typeof input.streamUrl === 'string' ? input.streamUrl.trim() : prev.streamUrl;
    const cleanBackups =
      input.backupUrls === null
        ? undefined
        : Array.isArray(input.backupUrls)
        ? normalizeUrlList(input.backupUrls).filter((u) => u !== cleanUrl)
        : prev.backupUrls;
    const cleanClearKeys =
      input.clearKeys === null
        ? undefined
        : input.clearKeys && Object.keys(input.clearKeys).length > 0
        ? input.clearKeys
        : prev.clearKeys;

    const record: ChannelLinkOverride = {
      channelId: id,
      ...(cleanUrl ? { streamUrl: cleanUrl } : {}),
      ...(cleanBackups && cleanBackups.length > 0 ? { backupUrls: cleanBackups } : {}),
      ...(input.streamFormat ? { streamFormat: input.streamFormat } : prev.streamFormat ? { streamFormat: prev.streamFormat } : {}),
      ...(cleanClearKeys ? { clearKeys: cleanClearKeys } : {}),
      ...(typeof input.preferProxy === 'boolean'
        ? { preferProxy: input.preferProxy }
        : input.preferProxy === null
        ? {}
        : typeof prev.preferProxy === 'boolean'
        ? { preferProxy: prev.preferProxy }
        : {}),
      ...(typeof input.isActive === 'boolean'
        ? { isActive: input.isActive }
        : typeof prev.isActive === 'boolean'
        ? { isActive: prev.isActive }
        : {}),
      updatedAt: new Date().toISOString()
    };

    if (
      !record.streamUrl &&
      (!record.backupUrls || record.backupUrls.length === 0) &&
      !record.clearKeys &&
      typeof record.preferProxy !== 'boolean' &&
      !record.streamFormat &&
      typeof record.isActive !== 'boolean'
    ) {
      delete nextOverrides[id];
    } else {
      nextOverrides[id] = record;
    }
  }

  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    channelOverrides: nextOverrides
  };
  saveOverridesToDisk();
  return overridesState;
}

export function recordStreamCandidateFailure(url: string, reason = 'upstream-error'): void {
  const clean = String(url || '').trim();
  if (!clean) return;
  healthyUrlVerifiedMap.delete(clean);
  failedUrlCooldownMap.set(clean, { until: Date.now() + URL_COOLDOWN_MS, reason });
}

export function recordStreamCandidateHealthy(url: string, status = 200): void {
  const clean = String(url || '').trim();
  if (!clean) return;
  failedUrlCooldownMap.delete(clean);
  healthyUrlVerifiedMap.set(clean, { at: Date.now(), status });
}

export function isUrlInFailoverCooldown(url: string): boolean {
  const entry = failedUrlCooldownMap.get(String(url || '').trim());
  if (!entry) return false;
  if (entry.until <= Date.now()) {
    failedUrlCooldownMap.delete(String(url || '').trim());
    return false;
  }
  return true;
}

export function isUrlVerifiedHealthy(url: string): boolean {
  const entry = healthyUrlVerifiedMap.get(String(url || '').trim());
  if (!entry) return false;
  if (Date.now() - entry.at > HEALTHY_VERIFIED_TTL_MS) {
    healthyUrlVerifiedMap.delete(String(url || '').trim());
    return false;
  }
  return true;
}

export function getOrderedCandidatesForChannel(
  ch: Channel,
  defaultResolvedUrl: string,
  defaultFormat: 'dash' | 'hls' | 'mp4' | 'embed',
  tokenizeUrlFn?: (url: string) => string
): ResolvedStreamCandidate[] {
  const normalizedFallback: 'dash' | 'hls' | 'mp4' = defaultFormat === 'embed' ? 'dash' : defaultFormat;
  const ov = overridesState.channelOverrides[ch.id];
  const synced = overridesState.syncedCandidates[ch.id] || [];
  const rawList: Array<Omit<ResolvedStreamCandidate, 'cooledDown' | 'healthyVerified'>> = [];
  const seen = new Set<string>();

  const pushCandidate = (
    rawUrl: string | undefined,
    format: 'dash' | 'hls' | 'mp4' | 'embed',
    source: ResolvedStreamCandidate['source'],
    clearKeys?: Record<string, string>
  ) => {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return;
    const finalUrl = tokenizeUrlFn ? tokenizeUrlFn(trimmed) : trimmed;
    if (!finalUrl || seen.has(finalUrl)) return;
    seen.add(finalUrl);
    rawList.push({
      url: finalUrl,
      format:
        ov?.streamFormat && source === 'manual-primary'
          ? ov.streamFormat
          : detectStreamFormatFromUrl(finalUrl, format === 'embed' ? normalizedFallback : format),
      clearKeys: clearKeys || ov?.clearKeys || ch.clearKeys,
      source
    });
  };

  if (ov?.streamUrl) {
    pushCandidate(ov.streamUrl, ov.streamFormat || normalizedFallback, 'manual-primary', ov.clearKeys);
  }
  for (const bUrl of ov?.backupUrls || []) {
    pushCandidate(bUrl, normalizedFallback, 'manual-backup', ov?.clearKeys);
  }
  for (const syn of synced) {
    pushCandidate(syn.url, syn.format || normalizedFallback, 'm3u-sync', syn.clearKeys);
  }
  pushCandidate(defaultResolvedUrl, normalizedFallback, 'default-cdn', ov?.clearKeys || ch.clearKeys);

  const annotated: ResolvedStreamCandidate[] = rawList.map((item) => ({
    ...item,
    cooledDown: isUrlInFailoverCooldown(item.url),
    healthyVerified: isUrlVerifiedHealthy(item.url)
  }));

  // Auto-failover ranking: non-cooled-down healthy URLs first, then non-cooled-down URLs in priority order, then cooled-down last
  annotated.sort((a, b) => {
    if (a.cooledDown !== b.cooledDown) return a.cooledDown ? 1 : -1;
    if (a.healthyVerified !== b.healthyVerified) return a.healthyVerified ? -1 : 1;
    return 0;
  });

  return annotated;
}

export function isManagedAzamChannel(ch: Channel): boolean {
  return MANAGED_AZAM_CHANNEL_IDS.has(ch.id);
}

export function getChannelMatchAliases(ch: Channel): string[] {
  const baseName = ch.name.toLowerCase().trim();
  const compact = baseName.replace(/[^a-z0-9]/g, '');
  const aliases = new Set<string>([baseName, compact]);

  const mapById: Record<string, string[]> = {
    R17JUvbCEzu2eTbjnE74: [
      'azam sports 1', 'azam sport 1', 'azam sports 1 hd', 'azam sport 1 hd', 'azamsport1', 'azamsports1hd', 'as1',
      'QXphbVNwb3J0czFIRA',
      'afrozstream:4fdaba8d_QXphbVNwb3J0czFIRA', '4fdaba8d_QXphbVNwb3J0czFIRA',
      'afrozstream:c5a00fe3_QXphbVNwb3J0czFIRA', 'c5a00fe3_QXphbVNwb3J0czFIRA'
    ],
    'f74ba826-f031-4e64-9ec1-f7ffa4e6ec0f': [
      'azam sports 2', 'azam sport 2', 'azam sports 2 hd', 'azam sport 2 hd', 'azamsport2', 'as2',
      'QXphbVNwb3J0Mg',
      'afrozstream:edf317aa_QXphbVNwb3J0Mg', 'edf317aa_QXphbVNwb3J0Mg',
      'afrozstream:137730cc_QXphbVNwb3J0Mg', '137730cc_QXphbVNwb3J0Mg'
    ],
    '1c976127-e8a4-4bd6-8e73-5da0edce369b': [
      'azam sports 3', 'azam sport 3', 'azam sports 3 hd', 'azam sport 3 hd', 'azamsport3', 'as3',
      'QXphbVNwb3J0Mw',
      'afrozstream:4da51e2e_QXphbVNwb3J0Mw', '4da51e2e_QXphbVNwb3J0Mw',
      'afrozstream:6d98ab6d_QXphbVNwb3J0Mw', '6d98ab6d_QXphbVNwb3J0Mw'
    ],
    '244bcd50-b3bf-4d5e-8419-08cc7bad1a7c': [
      'azam sports 4', 'azam sport 4', 'azam sports 4 hd', 'azam sport 4 hd', 'azamsport4', 'as4',
      'QXphbVNwb3J0NA',
      'afrozstream:9baf1f9f_QXphbVNwb3J0NA', '9baf1f9f_QXphbVNwb3J0NA',
      'afrozstream:500e5fc9_QXphbVNwb3J0NA', '500e5fc9_QXphbVNwb3J0NA'
    ],
    'azam-sports-5-hd': [
      'azam sports 5', 'azam sport 5', 'azam sports 5 hd', 'azam sport 5 hd', 'azamsport5', 'as5',
      'QXphbVNwb3J0NQ',
      'afrozstream:b1858d4f_QXphbVNwb3J0NQ', 'b1858d4f_QXphbVNwb3J0NQ',
      'afrozstream:7eefba2c_QXphbVNwb3J0NQ', '7eefba2c_QXphbVNwb3J0NQ'
    ],
    'c405ae74-c4c5-4842-9f26-130ce380b307': [
      'azam one', 'azam 1', 'azamone', 'azam tv 1',
      'QXphbU9uZQ',
      'afrozstream:b31ecbbf_QXphbU9uZQ', 'b31ecbbf_QXphbU9uZQ',
      'afrozstream:b8236d71_QXphbU9uZQ', 'b8236d71_QXphbU9uZQ'
    ],
    '008ffe6e-a30f-4ed1-9ddb-4033dde18576': [
      'azam two', 'azam 2', 'azamtwo', 'azam tv 2',
      'QXphbVR3bw',
      'afrozstream:50220c4e_QXphbVR3bw', '50220c4e_QXphbVR3bw',
      'afrozstream:f19550ca_QXphbVR3bw', 'f19550ca_QXphbVR3bw'
    ],
    'f56ca8c1-3d3f-4dd2-8d9d-b0b54b559f6e': [
      'sinema zetu', 'sinemazetu', 'sinema',
      'U2luZW1hWmV0dQ',
      'afrozstream:639f3109_U2luZW1hWmV0dQ', '639f3109_U2luZW1hWmV0dQ',
      'afrozstream:6010575e_U2luZW1hWmV0dQ', '6010575e_U2luZW1hWmV0dQ'
    ],
    'd7b415f7-d024-4c7f-a570-653367e8dc5c': [
      'utv', 'azam utv',
      'VVRW',
      'afrozstream:90a44de9_VVRW', '90a44de9_VVRW',
      'afrozstream:21167c12_VVRW', '21167c12_VVRW'
    ],
    '4f36f2d1-ff7f-467b-b4f2-6f303263f28b': [
      'kix', 'kix movie', 'kixmovie', 'kix movies', 'kixmovies', 'kix hd',
      'S0lYTW92aWVz',
      'afrozstream:4f71a650_S0lYTW92aWVz', '4f71a650_S0lYTW92aWVz',
      'afrozstream:25c538c4_S0lYTW92aWVz', '25c538c4_S0lYTW92aWVz'
    ],
    '80e54146-1d9b-4c91-8f71-de0ea4866833': [
      'wasafi', 'wasafi tv', 'wasafitv', 'wsafi',
      'V2FzYWZpVFY',
      'afrozstream:0f8c82f2_V2FzYWZpVFY', '0f8c82f2_V2FzYWZpVFY',
      'afrozstream:240695e0_V2FzYWZpVFY', '240695e0_V2FzYWZpVFY'
    ],
    'bba104f4-f5ac-41c9-aa36-7af71aaa1993': [
      'crown', 'crown tv', 'crowntv',
      'Q3Jvd25UVg',
      'afrozstream:938df4d9_Q3Jvd25UVg', '938df4d9_Q3Jvd25UVg',
      'afrozstream:928c099b_Q3Jvd25UVg', '928c099b_Q3Jvd25UVg'
    ],
    'mbc-2': [
      'mbc2', 'mbc 2', 'mbc two',
      'TUJDMg',
      'afrozstream:b440645f_TUJDMg', 'b440645f_TUJDMg',
      'afrozstream:1809a281_TUJDMg', '1809a281_TUJDMg'
    ],
    '101e9c3f-de90-47fb-a69c-342be8a0bb80': [
      'zbc', 'zbc 1', 'zbc tv', 'zbctv',
      'WkJDVFY', 'WkJD',
      'afrozstream:746e8324_WkJDVFY', '746e8324_WkJDVFY',
      'afrozstream:d438ef0d_WkJDVFY', 'd438ef0d_WkJDVFY',
      'afrozstream:f1924fb8_WkJD', 'f1924fb8_WkJD',
      'afrozstream:74c822e5_WkJD', '74c822e5_WkJD'
    ],
    'b502217f-a9d0-4aef-99e6-8a784adedc65': [
      'zbc 2', 'zbc2',
      'WkJDMg',
      'afrozstream:9a7cac9e_WkJDMg', '9a7cac9e_WkJDMg',
      'afrozstream:7b7fcc34_WkJDMg', '7b7fcc34_WkJDMg'
    ]
  };

  for (const item of mapById[ch.id] || []) {
    aliases.add(item);
  }
  return Array.from(aliases).filter(Boolean);
}

export function isCustomOverrideHostAllowed(hostname: string): boolean {
  const lower = String(hostname || '').toLowerCase().trim();
  if (!lower) return false;
  const checkUrlHost = (urlStr: string): boolean => {
    try {
      const uh = new URL(urlStr).hostname.toLowerCase();
      return lower === uh || lower.endsWith('.' + uh);
    } catch {
      return false;
    }
  };
  if (overridesState.globalCdnHost && checkUrlHost(overridesState.globalCdnHost)) {
    return true;
  }
  for (const ov of Object.values(overridesState.channelOverrides)) {
    if (ov.streamUrl && checkUrlHost(ov.streamUrl)) return true;
    for (const bUrl of ov.backupUrls || []) {
      if (checkUrlHost(bUrl)) return true;
    }
  }
  for (const list of Object.values(overridesState.syncedCandidates)) {
    for (const syn of list) {
      if (syn.url && checkUrlHost(syn.url)) return true;
    }
  }
  return false;
}
