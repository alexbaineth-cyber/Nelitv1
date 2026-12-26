import { CHANNELS_DATA } from '../data/channels.ts';
import { getChannelMatchAliases, isManagedAzamChannel } from './managedOverrides.ts';

export const BAYNITH_EMBED_CATALOG_URL =
  process.env.BAYNITH_EMBED_CATALOG_URL ||
  'https://baynith-tv.base44.app/functions/serverApi?path=/123/channels';

const ALLOWED_EMBED_HOST = new URL(BAYNITH_EMBED_CATALOG_URL).hostname.toLowerCase();
const SYNC_TTL_MS = 5 * 60 * 1000;

interface BaynithCatalogItem {
  id?: string;
  name?: string;
  title?: string;
  embed_url?: string;
}

interface EmbedSyncCache {
  syncedAt: string | null;
  lastAttemptAt: number;
  embedsByChannelId: Record<string, string>;
  unmatched: Array<{ id: string; name: string; embedUrl: string }>;
}

const cache: EmbedSyncCache = {
  syncedAt: null,
  lastAttemptAt: 0,
  embedsByChannelId: {},
  unmatched: []
};

let inFlight: Promise<EmbedSyncCache> | null = null;

function sanitizeEmbedUrl(raw?: string): string | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== ALLOWED_EMBED_HOST) return null;
    if (!/^\/embed(?:-live|-tv)?\//.test(parsed.pathname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeToken(value?: string): string {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Syncs ONLY iframe embed_url entries from the configured Baynith catalog endpoint.
 * Never calls playback_endpoint and never reads or stores DRM keys/tokens.
 */
export async function syncBaynithEmbedCatalog(force = false): Promise<EmbedSyncCache> {
  const now = Date.now();
  if (!force && cache.lastAttemptAt > 0 && now - cache.lastAttemptAt < SYNC_TTL_MS) {
    return cache;
  }
  if (inFlight) return inFlight;

  cache.lastAttemptAt = now;
  inFlight = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const resp = await fetch(BAYNITH_EMBED_CATALOG_URL, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'NeliTv-Server/2.0'
        },
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!resp.ok) return cache;
      const data = await resp.json();
      const items: BaynithCatalogItem[] = Array.isArray(data?.channels) ? data.channels : [];

      const managedChannels = CHANNELS_DATA.filter((ch) => isManagedAzamChannel(ch));
      const nextEmbeds: Record<string, string> = {};
      const nextUnmatched: Array<{ id: string; name: string; embedUrl: string }> = [];

      for (const item of items) {
        const embedUrl = sanitizeEmbedUrl(item.embed_url);
        if (!embedUrl) continue;

        const probes = [item.name, item.title].map(normalizeToken).filter(Boolean);
        let matchedId: string | null = null;

        for (const ch of managedChannels) {
          const aliases = getChannelMatchAliases(ch).map(normalizeToken).filter(Boolean);
          if (probes.some((p) => aliases.includes(p))) {
            matchedId = ch.id;
            break;
          }
        }

        if (matchedId) {
          nextEmbeds[matchedId] = embedUrl;
        } else {
          nextUnmatched.push({
            id: String(item.id || ''),
            name: String(item.name || item.title || ''),
            embedUrl
          });
        }
      }

      if (Object.keys(nextEmbeds).length > 0) {
        cache.embedsByChannelId = nextEmbeds;
        cache.unmatched = nextUnmatched;
        cache.syncedAt = new Date().toISOString();
      }
    } catch {
      // Keep last known good embed URLs on transient network failures
    } finally {
      inFlight = null;
    }
    return cache;
  })();

  return inFlight;
}

export function getSyncedBaynithEmbedUrl(channelId: string): string | null {
  return cache.embedsByChannelId[channelId] || null;
}

export function getBaynithEmbedSnapshot() {
  return {
    catalogUrl: BAYNITH_EMBED_CATALOG_URL,
    syncedAt: cache.syncedAt,
    count: Object.keys(cache.embedsByChannelId).length,
    embeds: { ...cache.embedsByChannelId },
    unmatched: [...cache.unmatched]
  };
}
