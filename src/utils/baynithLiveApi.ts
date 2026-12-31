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
  '6b2f215e19088d6c3f28acd0', // Sinema Zetu
  '6b2f215e19088d6c3f28acd1', // Crown TV
  '6b2f215e19088d6c3f28acd2', // UTV
  '6b2f215e19088d6c3f28acd4', // Nickelodeon
  '6b2f26af9a76aa2080abb3c5', // Baby Shark TV
  '6a5c847f5f426877ab84428e', // POP Animation Network
  '6a5c84416754cf3355e678af', // Tiny PoP
  '6a5c84241473ab37053aede5', // Catholic TV
  '6a5c83b92923102bc1be6243', // Tom and Jerry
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
  clearKeys?: Record<string, string>;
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

// Session-only in-memory cache for channel list (never persisted to localStorage)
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

const AZAM_NAME_TO_BACKEND_ID: Array<[RegExp, string]> = [
  [/\bazam\s*one\b/i, '6b2f1f250e11253066120051'],
  [/\bazam\s*two\b/i, '6b2f1f250e11253066120052'],
  [/\bazam\s*sports?\s*1\b/i, '6b2f1f250e11253066120053'],
  [/\bazam\s*sports?\s*2\b/i, '6b2f1f250e11253066120054'],
  [/\bazam\s*sports?\s*3\b/i, '6b2f1f250e11253066120055'],
  [/\bazam\s*sports?\s*4\b/i, '6b2f1f250e11253066120056'],
  [/\bazam\s*sports?\s*5\b/i, '6b2f1f250e11253066120057'],
  [/\bsinema\s*zetu\b/i, '6b2f215e19088d6c3f28acd0'],
  [/\bcrown\s*tv\b/i, '6b2f215e19088d6c3f28acd1'],
  [/\butv\b/i, '6b2f215e19088d6c3f28acd2'],
  [/\bnickelodeon\b/i, '6b2f215e19088d6c3f28acd4'],
];

/**
 * Extracts a backend live channel ID from a Channel object without using slow embeds.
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

  const name = typeof channel.name === 'string' ? channel.name.trim() : '';
  if (name) {
    for (const [re, id] of AZAM_NAME_TO_BACKEND_ID) {
      if (re.test(name)) return id;
    }
  }

  return null;
}

/**
 * Fetches the live channel catalog from our Express backend (/api/live/channels)
 * merged with upstream metadata (session-only memory cache).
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
      const merged = new Map<string, BaynithChannelEntry>();

      // Prefer our fast backend (/api/live/channels powered by GitHub raw JSON)
      try {
        const localResp = await fetch('/api/live/channels', {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        });
        if (localResp.ok) {
          const localJson = await localResp.json();
          const items: BaynithChannelEntry[] = Array.isArray(localJson?.channels)
            ? localJson.channels
            : [];
          for (const it of items) {
            if (it.id) merged.set(it.id, it);
          }
        }
      } catch {}

      // Only query slow upstream if our backend returned nothing
      if (merged.size === 0) {
        try {
          const upstreamResp = await fetch(`${BAYNITH_API_BASE}?path=/123/channels`, {
            headers: { Accept: 'application/json' },
          });
          if (upstreamResp.ok) {
            const upJson = await upstreamResp.json();
            const items: BaynithChannelEntry[] = Array.isArray(upJson?.channels)
              ? upJson.channels
              : [];
            for (const it of items) {
              if (!it.id) continue;
              merged.set(it.id, {
                ...it,
                title: it.title || it.name || 'Live Channel',
              });
            }
          }
        } catch {}
      }

      const result = Array.from(merged.values());
      if (result.length > 0) {
        sessionChannelsCache = result;
      }
      return result;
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
  if (trimmed.startsWith('/api/')) return trimmed;
  if (trimmed.startsWith('/')) return `${BAYNITH_ORIGIN}${trimmed}`;
  return `${BAYNITH_ORIGIN}/${trimmed}`;
}

function normalizeTicketResponse(data: any): BaynithPlaybackTicket {
  const streamType = String(data?.stream_type || '').toLowerCase() === 'hls' ? 'hls' : 'dash';
  const manifestUrl = typeof data?.manifest_url === 'string' ? data.manifest_url.trim() : '';
  const streamUrl = typeof data?.stream_url === 'string' ? data.stream_url.trim() : '';
  const kid = typeof data?.kid === 'string' ? data.kid.trim() : '';
  const clearKey = typeof data?.clear_key === 'string' ? data.clear_key.trim() : '';
  const clearKeys: Record<string, string> =
    data?.clearKeys && typeof data.clearKeys === 'object' ? { ...data.clearKeys } : {};
  if (kid && clearKey && !clearKeys[kid]) {
    clearKeys[kid] = clearKey;
  }
  const expiresIn = Number(data?.expires_in) > 0 ? Number(data.expires_in) : 3600;
  const renewAfter =
    Number(data?.renew_after) > 0
      ? Number(data.renew_after)
      : Math.max(60, Math.floor(expiresIn * 0.9));

  if (streamUrl) preconnectOrigin(streamUrl);

  return {
    stream_url: streamUrl,
    stream_type: streamType,
    kid,
    clear_key: clearKey,
    clearKeys,
    expires_in: expiresIn,
    renew_after: renewAfter,
    manifest_url: manifestUrl,
    relay: Boolean(data?.relay),
    resolvedManifestUrl: resolveAbsoluteManifestUrl(manifestUrl),
  };
}

/**
 * Resolves live playback URL & ClearKey DRM ticket from our Express backend (/api/live/play) first
 * for instant pre-warmed startup (<10ms), falling back cleanly to the upstream server API.
 * Never persists stream URLs or keys to localStorage or disk.
 */
export async function resolveBaynithPlayback(
  channelId: string,
  options?: { fresh?: boolean; signal?: AbortSignal }
): Promise<BaynithPlaybackTicket> {
  const cleanId = channelId.trim();
  const freshParam = options?.fresh ? '&fresh=1' : '';

  // 1) Fast local Express backend (/api/live/play)
  try {
    const localResp = await fetch(
      `/api/live/play?channel=${encodeURIComponent(cleanId)}${freshParam}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: options?.signal,
      }
    );
    if (localResp.ok) {
      const data = await localResp.json();
      const ticket = normalizeTicketResponse(data);
      if (ticket.stream_url || ticket.resolvedManifestUrl) {
        return ticket;
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    // fall through to direct upstream API
  }

  // 2) Fallback: direct Baynith TV server API
  preconnectOrigin(BAYNITH_ORIGIN);
  const params = new URLSearchParams({
    path: '/api/v1/live/play',
    channel: cleanId,
  });
  const url = `${BAYNITH_API_BASE}?${params.toString()}${freshParam}`;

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
      throw new BaynithApiError(502, 'The streaming server is temporarily busy.');
    }
    throw new BaynithApiError(resp.status, `Unable to start stream (error ${resp.status}).`);
  }

  const data = await resp.json();
  return normalizeTicketResponse(data);
}
