import type { Express, Request, Response } from 'express';

const UPSTREAM_ORIGIN = 'https://baynith-tv.base44.app';
const UPSTREAM_API_BASE = `${UPSTREAM_ORIGIN}/functions/serverApi`;

export interface ServerLiveChannelConfig {
  id: string;
  name: string;
  streamFormat: 'dash' | 'hls';
  streamUrl: string;
  clearKeys: Record<string, string>;
}

/**
 * Authoritative server-side live channel catalog provided by the app owner.
 * Stored strictly on the Express backend (never bundled into frontend JS or localStorage).
 */
export const LIVE_BACKEND_CHANNELS: ServerLiveChannelConfig[] = [
  {
    id: '6b2f1f250e11253066120051',
    name: 'Azam One',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.tFT13Z9HWbxvwBpWwvCoOw.1798245684/live/eds/AzamOne/DASH/AzamOne.mpd',
    clearKeys: {
      b5cbe1bb5acf3c7f9995be428245cfcd: '89f1188a11e5e000d4443eb27ca378e1',
    },
  },
  {
    id: '6b2f1f250e11253066120052',
    name: 'Azam Two',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.fP7OVVtn6MxLjYOey0avGg.1798245713/live/eds/AzamTwo/DASH/AzamTwo.mpd',
    clearKeys: {
      '18f515fd536b3e728e9844e77d9f0fa8': 'c96dfd9b65560f87a1a95b8aeda0432d',
    },
  },
  {
    id: '6b2f1f250e11253066120053',
    name: 'Azam Sport 1',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.mzf111LeUaeGt0IknyR1Sw.1798245173/live/eds/AzamSport1/DASH/AzamSport1.mpd',
    clearKeys: {
      c31df1600afc33799ecac543331803f2: 'dd2101530e222f545997d4c553787f85',
    },
  },
  {
    id: '6b2f1f250e11253066120054',
    name: 'Azam Sport 2',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.Mp_JgmWk9x13pji0bU9wug.1798245356/live/eds/AzamSport2/DASH/AzamSport2.mpd',
    clearKeys: {
      '739e7499125b31cc9948da8057b84cf9': '1b7d44d798c351acc02f33ddfbb7682a',
    },
  },
  {
    id: '6b2f1f250e11253066120055',
    name: 'Azam Sport 3',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.dWiJBumRyBHBbv7uLMo_cw.1798245397/live/eds/AzamSport3/DASH/AzamSport3.mpd',
    clearKeys: {
      '2f12d7b889de381a9fb5326ca3aa166d': '51c2d733a54306fdf89acd4c9d4f6005',
    },
  },
  {
    id: '6b2f1f250e11253066120056',
    name: 'Azam Sport 4',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.VEFOu5qtne1jZbaK6N28SQ.1798245569/live/eds/AzamSport4/DASH/AzamSport4.mpd',
    clearKeys: {
      fbcac74e355b3b5d9b6cbc56c7597dbf: '5f980e872b378d88b46f656a806205c3',
    },
  },
  {
    id: '6b2f1f250e11253066120057',
    name: 'Azam Sport 5',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.5BbQ6uG5aBFhDqW6cMDtJA.1798245604/live/eds/AzamSports5/DASH/AzamSports5.mpd',
    clearKeys: {},
  },
  {
    id: '6b2f215e19088d6c3f28acd0',
    name: 'Sinema Zetu',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.NTb8wCMvlaCsz-OJ7xkaVg.1798245646/live/eds/SinemaZetu/DASH/SinemaZetu.mpd',
    clearKeys: {
      d628ae37a8f0336b970f250d9699461e: '1194c3d60bb494aabe9114ca46c2738e',
    },
  },
  {
    id: '6b2f215e19088d6c3f28acd1',
    name: 'Crown TV',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.nzAJPv8shPT5BLS3XmXtKw.1798245778/live/eds/CrownTv/DASH/CrownTv.mpd',
    clearKeys: {
      e3eb6e0656ec3c22aa308aaa3f82c565: 'a7634d6defd2c255135095c45bc442fb',
    },
  },
  {
    id: '6b2f215e19088d6c3f28acd2',
    name: 'UTV',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.GXsuQWEAFaPYVYwStggVBg.1798245739/live/eds/UTV/DASH/UTV.mpd',
    clearKeys: {
      '31b8fc6289fe3ca698588a59d845160c': 'f8c4e73f419cb80db3bdf4a974e31894',
    },
  },
  {
    id: '6b2f215e19088d6c3f28acd4',
    name: 'Nickelodeon',
    streamFormat: 'dash',
    streamUrl:
      'https://clver.store/cdn77-stream/s.ZbjaJXSDIvVU5Z6FLR0bvg.1798245850/live/eds/Nickelodeon/DASH/Nickelodeon.mpd',
    clearKeys: {},
  },
  {
    id: '6b2f26af9a76aa2080abb3c5',
    name: 'Baby Shark TV',
    streamFormat: 'hls',
    streamUrl: '',
    clearKeys: {},
  },
  {
    id: '6a5c847f5f426877ab84428e',
    name: 'POP Animation Network',
    streamFormat: 'hls',
    streamUrl: 'https://narrative-popkids-rakuten.amagi.tv/1080p/index.m3u8',
    clearKeys: {},
  },
  {
    id: '6a5c84416754cf3355e678af',
    name: 'Tiny PoP',
    streamFormat: 'hls',
    streamUrl:
      'https://amg01753-narrativeuk-amg01753c1-rakuten-uk-2339.playouts.now.amagi.tv/1080p/index.m3u8',
    clearKeys: {},
  },
  {
    id: '6a5c84241473ab37053aede5',
    name: 'Catholic TV',
    streamFormat: 'hls',
    streamUrl:
      'https://catholictvhd-lh.akamaized.net/hls/live/2043390/CTVLiveHD/playlist_1.m3u8',
    clearKeys: {},
  },
  {
    id: '6a5c83b92923102bc1be6243',
    name: 'Tom and Jerry',
    streamFormat: 'hls',
    streamUrl:
      'https://live20.bozztv.com/giatvplayout7/giatv-208314/tracks-v1a1/mono.ts.m3u8',
    clearKeys: {},
  },
];

const CHANNEL_MAP = new Map<string, ServerLiveChannelConfig>(
  LIVE_BACKEND_CHANNELS.map((ch) => [ch.id, ch])
);

interface ResolvedLiveTicket {
  id: string;
  name: string;
  stream_type: 'dash' | 'hls';
  stream_url: string;
  manifest_url: string;
  kid: string;
  clear_key: string;
  clearKeys: Record<string, string>;
  expires_in: number;
  renew_after: number;
  relay: boolean;
  source: 'local_backend' | 'upstream_live';
  cachedAt: number;
  validUntil: number;
}

// RAM-only ticket cache (never persisted to disk or localStorage)
const ticketCache = new Map<string, ResolvedLiveTicket>();
const inflightResolutions = new Map<string, Promise<ResolvedLiveTicket | null>>();

/**
 * Checks whether a CDN77 signed URL contains a Unix expiry timestamp that is expired or near expiry.
 */
function isCdn77UrlExpired(url: string): boolean {
  if (!url) return true;
  const match = url.match(/\/s\.[^/]+\.(\d{10})\//);
  if (!match) return false;
  const expSec = Number(match[1]);
  if (!Number.isFinite(expSec)) return false;
  return expSec <= Math.floor(Date.now() / 1000) + 120;
}

function extractFirstKeyPair(clearKeys: Record<string, string>): { kid: string; clear_key: string } {
  const entries = Object.entries(clearKeys || {}).filter(([k, v]) => Boolean(k && v));
  if (entries.length === 0) return { kid: '', clear_key: '' };
  return { kid: entries[0][0], clear_key: entries[0][1] };
}

function toPublicManifestUrl(channelId: string, rawManifest?: string): string {
  const trimmed = (rawManifest || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${UPSTREAM_ORIGIN}${trimmed}`;
  return `/api/live/manifest?channel=${encodeURIComponent(channelId)}`;
}

async function fetchUpstreamTicket(
  channelId: string,
  localCfg?: ServerLiveChannelConfig,
  fresh = false
): Promise<ResolvedLiveTicket | null> {
  const params = new URLSearchParams({
    path: '/api/v1/live/play',
    channel: channelId,
  });
  const url = `${UPSTREAM_API_BASE}?${params.toString()}${fresh ? '&fresh=1' : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = await resp.json();

    const streamType: 'dash' | 'hls' =
      String(data?.stream_type || localCfg?.streamFormat || 'dash').toLowerCase() === 'hls'
        ? 'hls'
        : 'dash';
    const streamUrl = typeof data?.stream_url === 'string' ? data.stream_url.trim() : '';
    const upstreamKid = typeof data?.kid === 'string' ? data.kid.trim() : '';
    const upstreamKey = typeof data?.clear_key === 'string' ? data.clear_key.trim() : '';

    // Merge ClearKeys: prefer fresh upstream key, fall back to server config keys
    const mergedKeys: Record<string, string> = { ...(localCfg?.clearKeys || {}) };
    if (upstreamKid && upstreamKey) {
      mergedKeys[upstreamKid] = upstreamKey;
    }
    const primary = extractFirstKeyPair(mergedKeys);

    const expiresIn = Number(data?.expires_in) > 0 ? Number(data.expires_in) : 3600;
    const renewAfter =
      Number(data?.renew_after) > 0
        ? Number(data.renew_after)
        : Math.max(60, Math.floor(expiresIn * 0.9));

    const manifestUrl = toPublicManifestUrl(channelId, data?.manifest_url);
    const now = Date.now();

    return {
      id: channelId,
      name: String(data?.channel?.name || localCfg?.name || 'Live Channel'),
      stream_type: streamType,
      stream_url: streamUrl || localCfg?.streamUrl || '',
      manifest_url: manifestUrl,
      kid: upstreamKid || primary.kid,
      clear_key: upstreamKey || primary.clear_key,
      clearKeys: mergedKeys,
      expires_in: expiresIn,
      renew_after: renewAfter,
      relay: Boolean(data?.relay),
      source: 'upstream_live',
      cachedAt: now,
      validUntil: now + Math.max(60, Math.min(renewAfter, expiresIn - 120)) * 1000,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildLocalTicket(cfg: ServerLiveChannelConfig): ResolvedLiveTicket {
  const { kid, clear_key } = extractFirstKeyPair(cfg.clearKeys);
  const now = Date.now();
  return {
    id: cfg.id,
    name: cfg.name,
    stream_type: cfg.streamFormat,
    stream_url: cfg.streamUrl,
    manifest_url: '',
    kid,
    clear_key,
    clearKeys: { ...cfg.clearKeys },
    expires_in: 3600,
    renew_after: 3240,
    relay: false,
    source: 'local_backend',
    cachedAt: now,
    validUntil: now + 30 * 60_000,
  };
}

async function resolveLiveChannel(
  channelId: string,
  fresh = false
): Promise<ResolvedLiveTicket | null> {
  const cleanId = channelId.trim();
  const cfg = CHANNEL_MAP.get(cleanId);
  const now = Date.now();

  // 1) Serve instantly from RAM cache if valid and not forced fresh
  if (!fresh) {
    const cached = ticketCache.get(cleanId);
    if (cached && cached.validUntil > now && cached.stream_url) {
      return cached;
    }
  }

  // 2) For static non-expiring local HLS streams (Amagi, Akamaized, BozzTV), serve immediately (<2ms)
  if (!fresh && cfg && cfg.streamFormat === 'hls' && cfg.streamUrl && !isCdn77UrlExpired(cfg.streamUrl)) {
    const local = buildLocalTicket(cfg);
    ticketCache.set(cleanId, local);
    return local;
  }

  // 3) For local non-expired DASH streams, serve immediately when valid
  if (!fresh && cfg && cfg.streamFormat === 'dash' && cfg.streamUrl && !isCdn77UrlExpired(cfg.streamUrl)) {
    const local = buildLocalTicket(cfg);
    ticketCache.set(cleanId, local);
    return local;
  }

  // 4) Single-flight refresh from upstream server when URL is expired, empty, or fresh=1
  const existing = inflightResolutions.get(cleanId);
  if (existing && !fresh) return existing;

  const task = (async () => {
    const live = await fetchUpstreamTicket(cleanId, cfg, fresh);
    if (live && (live.stream_url || live.manifest_url)) {
      ticketCache.set(cleanId, live);
      return live;
    }
    // Fallback to stored backend entry if upstream is momentarily unreachable
    if (cfg && cfg.streamUrl) {
      return buildLocalTicket(cfg);
    }
    return null;
  })().finally(() => {
    inflightResolutions.delete(cleanId);
  });

  inflightResolutions.set(cleanId, task);
  return task;
}

/**
 * Silently pre-warms DASH tickets in RAM on server boot & every 25m so channel switches
 * respond in <10ms instead of waiting ~4s for upstream cold resolution.
 */
function startLiveTicketPrewarmer(): void {
  const warmAll = async () => {
    const targets = LIVE_BACKEND_CHANNELS.filter(
      (ch) => ch.streamFormat === 'dash' || !ch.streamUrl
    );
    for (let i = 0; i < targets.length; i += 3) {
      const batch = targets.slice(i, i + 3);
      await Promise.all(
        batch.map((ch) => resolveLiveChannel(ch.id, false).catch(() => null))
      );
    }
  };

  setTimeout(() => void warmAll(), 1500);
  setInterval(() => void warmAll(), 25 * 60_000);
}

export function registerLiveBackendRoutes(app: Express): void {
  // List all backend-configured live channels (no ClearKey secrets leaked in list response)
  app.get('/api/live/channels', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      count: LIVE_BACKEND_CHANNELS.length,
      channels: LIVE_BACKEND_CHANNELS.map((ch) => ({
        id: ch.id,
        name: ch.name,
        title: ch.name,
        streamFormat: ch.streamFormat,
        stream_type: ch.streamFormat,
        hasClearKey: Object.keys(ch.clearKeys).length > 0,
        available: Boolean(ch.streamUrl || ch.id),
      })),
    });
  });

  // Resolve playback URL + ClearKey ticket for any channel ID (instant RAM cache + auto-refresh)
  app.get('/api/live/play', async (req: Request, res: Response) => {
    const channelId = String(req.query.channel || '').trim();
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';

    if (!channelId || !/^[a-f0-9]{24}$/i.test(channelId)) {
      res.status(400).json({ error: 'Invalid or missing channel ID' });
      return;
    }

    const ticket = await resolveLiveChannel(channelId, fresh);
    if (!ticket) {
      res.status(404).json({ error: 'Channel stream is currently unavailable' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      id: ticket.id,
      name: ticket.name,
      stream_type: ticket.stream_type,
      stream_url: ticket.stream_url,
      manifest_url: ticket.manifest_url,
      kid: ticket.kid,
      clear_key: ticket.clear_key,
      clearKeys: ticket.clearKeys,
      expires_in: Math.max(60, Math.floor((ticket.validUntil - Date.now()) / 1000)),
      renew_after: ticket.renew_after,
      relay: ticket.relay,
      source: ticket.source,
    });
  });

  // Optional same-origin DASH ClearKey manifest proxy
  app.get('/api/live/manifest', async (req: Request, res: Response) => {
    const channelId = String(req.query.channel || '').trim();
    if (!channelId || !/^[a-f0-9]{24}$/i.test(channelId)) {
      res.status(400).send('Invalid channel ID');
      return;
    }
    try {
      const upstreamUrl = `${UPSTREAM_API_BASE}?path=${encodeURIComponent('/api/v1/manifest')}&channel=${encodeURIComponent(channelId)}&mode=clearkey`;
      const resp = await fetch(upstreamUrl, {
        method: 'GET',
        headers: { Accept: 'application/dash+xml, application/xml, */*' },
      });
      if (!resp.ok) {
        res.status(resp.status).send('Manifest unavailable');
        return;
      }
      const xml = await resp.text();
      res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(xml);
    } catch {
      res.status(502).send('Manifest proxy error');
    }
  });

  startLiveTicketPrewarmer();
}
