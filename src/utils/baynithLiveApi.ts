import type { Channel } from '../data/channels.ts';

export const BAYNITH_ORIGIN = 'https://baynith-tv.base44.app';
export const BAYNITH_API_BASE = `${BAYNITH_ORIGIN}/functions/serverApi`;

export const KNOWN_BAYNITH_CHANNEL_IDS = new Set<string>([
  '6b2f1f250e11253066120051', // Azam One
  '6b2f1f250e11253066120052', // Azam Two
  '6b2f1f250e11253066120053', // Azam Sport 1
  '6b2f1f250e11253066120054', // Azam Sport 2
  '6b2f1f250e11253066120055', // Azam Sport 3
  '6b2f1f250e11253066120056', // Azam Sport 4
  '6b2f1f250e11253066120057', // Azam Sport 5
]);

export interface BaynithChannelEntry {
  id: string;
  title: string;
  name?: string;
  logo?: string;
  category?: string;
  language?: string;
  description?: string;
  stream_type?: 'dash' | 'hls' | string;
  playback_endpoint?: string;
  stream_url?: string;
}

export interface BaynithPlaybackTicket {
  stream_url: string;
  stream_type: 'dash' | 'hls';
  kid: string;
  clear_key: string;
  expires_in: number;
  renew_after: number;
  manifest_url: string;
  relay: boolean;
  resolvedManifestUrl: string;
}

export class BaynithApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'BaynithApiError';
  }
}

// Session-only in-memory cache for /123/channels (never persisted to localStorage)
let sessionChannelsCache: BaynithChannelEntry[] | null = null;
let sessionChannelsPromise: Promise<BaynithChannelEntry[]> | null = null;
const preconnectedOrigins = new Set<string>();

/**
 * Injects a lightweight <link rel="preconnect"> for the given origin once per session
 * to shave DNS/TLS latency on first frame.
 */
export function preconnectOrigin(rawUrl: string): void {
  if (typeof document === 'undefined' || !rawUrl) return;
  try {
    const origin = new URL(rawUrl).origin;
    if (!origin.startsWith('http') || preconnectedOrigins.has(origin)) return;
    preconnectedOrigins.add(origin);

    const pre = document.createElement('link');
    pre.rel = 'preconnect';
    pre.href = origin;
    pre.crossOrigin = 'anonymous';
    document.head.appendChild(pre);

    const dns = document.createElement('link');
    dns.rel = 'dns-prefetch';
    dns.href = origin;
    document.head.appendChild(dns);
  } catch {}
}

/**
 * Warms connection to the Baynith TV server origin on hover/interaction.
 */
export function warmBaynithConnection(): void {
  preconnectOrigin(BAYNITH_ORIGIN);
}

/**
 * Extracts a Baynith TV server channel ID from a Channel object without using embeds or hardcoded stream URLs.
 */
export function extractBaynithChannelId(channel?: Partial<Channel> | null): string | null {
  if (!channel) return null;

  const candidates = [channel.id, channel.embedUrl, channel.streamUrl, channel.tokenizedUrl];
  for (const raw of candidates) {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val) continue;

    if (KNOWN_BAYNITH_CHANNEL_IDS.has(val) || /^[a-f0-9]{24}$/i.test(val)) {
      return val;
    }

    const autoMatch = val.match(/^baynith-auto-([a-f0-9]{24})$/i);
    if (autoMatch) return autoMatch[1];

    const embedMatch = val.match(/baynith-tv\.base44\.app\/embed-live\/([a-f0-9]{24})/i);
    if (embedMatch) return embedMatch[1];

    const apiMatch = val.match(/[?&]channel=([a-f0-9]{24})/i);
    if (apiMatch) return apiMatch[1];
  }

  return null;
}

/**
 * Fetches the live channel catalog from the Baynith TV server.
 * Cached in memory for the current session only.
 */
export async function fetchBaynithChannels(force = false): Promise<BaynithChannelEntry[]> {
  preconnectOrigin(BAYNITH_ORIGIN);
  if (!force && sessionChannelsCache) {
    return sessionChannelsCache;
  }
  if (!force && sessionChannelsPromise) {
    return sessionChannelsPromise;
  }

  const req = (async () => {
    try {
      const resp = await fetch(`${BAYNITH_API_BASE}?path=/123/channels`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        throw new BaynithApiError(resp.status, `Channel list unavailable (${resp.status})`);
      }
      const data = await resp.json();
      const raw: BaynithChannelEntry[] = Array.isArray(data?.channels) ? data.channels : [];
      sessionChannelsCache = raw;
      return raw;
    } finally {
      sessionChannelsPromise = null;
    }
  })();

  sessionChannelsPromise = req;
  return req;
}

function resolveAbsoluteManifestUrl(manifestUrl: string): string {
  const trimmed = (manifestUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${BAYNITH_ORIGIN}${trimmed}`;
  return `${BAYNITH_ORIGIN}/${trimmed}`;
}

/**
 * Resolves live playback URL, stream_type, and ClearKey DRM ticket at runtime.
 * Never persists stream URLs or keys to localStorage or disk.
 */
export async function resolveBaynithPlayback(
  channelId: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<BaynithPlaybackTicket> {
  preconnectOrigin(BAYNITH_ORIGIN);
  const cleanId = channelId.trim();
  const params = new URLSearchParams({
    path: '/api/v1/live/play',
    channel: cleanId,
  });
  const url = `${BAYNITH_API_BASE}?${params.toString()}${options?.fresh ? '&fresh=1' : ''}`;

  const resp = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: options?.signal,
  });

  if (!resp.ok) {
    if (resp.status === 404) {
      throw new BaynithApiError(404, 'This channel is currently unavailable on the server.');
    }
    if (resp.status === 403) {
      throw new BaynithApiError(403, 'Access to this channel was refused by the server.');
    }
    if (resp.status === 502 || resp.status >= 500) {
      throw new BaynithApiError(resp.status, 'The streaming server is temporarily busy.');
    }
    throw new BaynithApiError(resp.status, `Unable to start stream (error ${resp.status}).`);
  }

  const data = await resp.json();
  const streamType = String(data?.stream_type || '').toLowerCase() === 'hls' ? 'hls' : 'dash';
  const manifestUrl = typeof data?.manifest_url === 'string' ? data.manifest_url.trim() : '';
  const streamUrl = typeof data?.stream_url === 'string' ? data.stream_url.trim() : '';
  const kid = typeof data?.kid === 'string' ? data.kid.trim() : '';
  const clearKey = typeof data?.clear_key === 'string' ? data.clear_key.trim() : '';
  const expiresIn = Number(data?.expires_in) > 0 ? Number(data.expires_in) : 3600;
  const renewAfter = Number(data?.renew_after) > 0 ? Number(data.renew_after) : Math.max(60, Math.floor(expiresIn * 0.9));

  // Preconnect to resolved CDN host right away so segments start downloading immediately
  if (streamUrl) preconnectOrigin(streamUrl);

  return {
    stream_url: streamUrl,
    stream_type: streamType,
    kid,
    clear_key: clearKey,
    expires_in: expiresIn,
    renew_after: renewAfter,
    manifest_url: manifestUrl,
    relay: Boolean(data?.relay),
    resolvedManifestUrl: resolveAbsoluteManifestUrl(manifestUrl),
  };
}
