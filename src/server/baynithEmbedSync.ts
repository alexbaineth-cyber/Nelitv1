import { Channel, CHANNELS_DATA } from '../data/channels.ts';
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
  logo?: string;
  category?: string;
  language?: string;
  description?: string;
  embed_url?: string;
}

interface EmbedSyncCache {
  syncedAt: string | null;
  lastAttemptAt: number;
  embedsByChannelId: Record<string, string>;
  extraChannels: Channel[];
}

const cache: EmbedSyncCache = {
  syncedAt: null,
  lastAttemptAt: 0,
  embedsByChannelId: {},
  extraChannels: []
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

function sanitizeHttpsUrl(raw?: string): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function normalizeToken(value?: string): string {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, '');
}

function mapCategory(rawCategory?: string): string[] {
  const c = String(rawCategory || '').toLowerCase();
  if (c.includes('sport')) return ['sport', 'entertainment'];
  if (c.includes('movie') || c.includes('cinema')) return ['movies', 'entertainment'];
  if (c.includes('kid') || c.includes('cartoon')) return ['kids', 'entertainment'];
  if (c.includes('news')) return ['news'];
  if (c.includes('music')) return ['music', 'entertainment'];
  if (c.includes('doc')) return ['documentary', 'entertainment'];
  return ['entertainment'];
}

function mapLanguage(rawLang?: string): string {
  const l = String(rawLang || '').toLowerCase();
  if (l.includes('sw')) return 'sw';
  return 'en';
}

function toSafeExtraChannel(item: BaynithCatalogItem, embedUrl: string, idx: number): Channel {
  const rawName = String(item.name || item.title || '').trim();
  const safeIdPart = String(item.id || normalizeToken(rawName) || idx).replace(/[^a-zA-Z0-9_-]/g, '');
  const logo = sanitizeHttpsUrl(item.logo);
  return {
    id: `baynith-auto-${safeIdPart}`,
    name: rawName,
    description: String(item.description || `${rawName} live stream`).trim().slice(0, 180),
    streamUrl: embedUrl,
    tokenizedUrl: embedUrl,
    embedUrl,
    streamFormat: 'embed',
    thumbnailUrl: logo,
    category: mapCategory(item.category),
    language: mapLanguage(item.language),
    isActive: true,
    isOnline: true,
    isMaintenance: false,
    isAdult: false,
    order: 200 + idx,
    viewerCount: 0,
    totalViews: 0,
    requiredPackages: ['vip'],
    encryptionType: 'none',
    isAzam: false,
    bandwidthSaverSupported: false
  };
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
      const existingNames = new Set(CHANNELS_DATA.map((ch) => normalizeToken(ch.name)));
      const nextEmbeds: Record<string, string> = {};
      const nextExtras: Channel[] = [];
      const seenExtraKeys = new Set<string>();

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
          const rawName = String(item.name || item.title || '').trim();
          const key = normalizeToken(rawName);
          if (rawName && key && !existingNames.has(key) && !seenExtraKeys.has(key)) {
            seenExtraKeys.add(key);
            nextExtras.push(toSafeExtraChannel(item, embedUrl, nextExtras.length));
          }
        }
      }

      if (Object.keys(nextEmbeds).length > 0 || nextExtras.length > 0) {
        cache.embedsByChannelId = nextEmbeds;
        cache.extraChannels = nextExtras;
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

export function startBaynithEmbedSync(): void {
  void syncBaynithEmbedCatalog(true).catch(() => {});
  setInterval(() => {
    void syncBaynithEmbedCatalog(true).catch(() => {});
  }, SYNC_TTL_MS);
}

export function getSyncedBaynithEmbedUrl(channelId: string): string | null {
  return cache.embedsByChannelId[channelId] || null;
}

export function getBaynithExtraChannels(): Channel[] {
  return cache.extraChannels;
}

export function getBaynithEmbedSnapshot() {
  return {
    catalogUrl: BAYNITH_EMBED_CATALOG_URL,
    syncedAt: cache.syncedAt,
    count: Object.keys(cache.embedsByChannelId).length,
    embeds: { ...cache.embedsByChannelId },
    extraChannels: [...cache.extraChannels]
  };
}
