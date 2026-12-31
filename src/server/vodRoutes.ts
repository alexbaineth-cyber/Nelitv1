import type { Express, Request, Response } from 'express';
import { Readable } from 'node:stream';
import type { CaptionLangCode, VodItem, VodSearchResponse } from '../types/vod.ts';
import { CHANNELS_DATA } from '../data/channels.ts';
import { assertSafeProxyUrl, rewriteHlsManifest } from './vodSecurity.ts';
import {
  applyCachedTranslation,
  containsChinese,
  generateCaptionsVtt,
  getLastTranslateDiag,
  getTranslationCacheCount,
  isGeminiConfigured,
  translateItemsBounded,
} from './vodTranslation.ts';
import {
  applyCachedTmdb,
  enrichVodItemWithTmdb,
  getTmdbCacheCount,
  isTmdbConfigured,
  isTmdbPoster,
  lookupTmdb,
} from './vodTmdb.ts';
import {
  autoTranslateAndEnrichItems,
  fetchHongniuCategoryPage,
  fetchHongniuEpisodesForId,
  fetchWorkerMeta,
  findVodItemById,
  getCatalogSnapshot,
  isBackgroundEnrichRunning,
  loadWarmCatalogCache,
  refreshCatalog,
  searchHongniuLive,
  searchWorkerEdge,
  startBackgroundEnrichment,
  updateCatalogItemsInPlace,
  upsertDynamicItems,
} from './vodSources.ts';
import { neliAiKnowledge, type FirebaseMovieItem } from './neliAiBrain.ts';

function isSwahiliOrNarratedItem(item: VodItem): boolean {
  const haystack = `${item.language || ''} ${item.area || ''} ${item.title || ''} ${item.remarks || ''} ${(item.genres || []).join(' ')} ${(item.countries || []).join(' ')}`;
  if (/swahili|kiswahili|tafsiri|bongo|tanzania/i.test(haystack)) return true;
  if (item.source === 'github' && /for my country/i.test(item.title || '')) return true;
  if (item.id.startsWith('fb-') && Boolean(item.titleSw || /dj\s/i.test(item.title || ''))) return true;
  return false;
}

function mapFirebaseMovieToVod(fb: FirebaseMovieItem): VodItem | null {
  if (!fb || !fb.title || !fb.streamUrl) return null;
  const posterUrl = fb.posterPath
    ? fb.posterPath.startsWith('http')
      ? fb.posterPath
      : `https://image.tmdb.org/t/p/w500${fb.posterPath.startsWith('/') ? '' : '/'}${fb.posterPath}`
    : undefined;
  const backdropUrl = fb.backdropPath
    ? fb.backdropPath.startsWith('http')
      ? fb.backdropPath
      : `https://image.tmdb.org/t/p/w1280${fb.backdropPath.startsWith('/') ? '' : '/'}${fb.backdropPath}`
    : posterUrl;
  const genres = Array.isArray(fb.genres) && fb.genres.length > 0 ? fb.genres : ['Drama'];
  const id = `fb-${fb.id}`;
  const isSw = Boolean(fb.narrated || /sw|swahili|kiswahili/i.test(fb.narrationLanguage || fb.originalLanguage || ''));
  return {
    id,
    sourceId: fb.id,
    source: 'github',
    contentType: fb.type === 'series' ? 'series' : 'movie',
    kind: fb.type === 'series' ? 'series' : 'movie',
    title: fb.title,
    originalTitle: fb.originalTitle,
    synopsis: fb.overview || undefined,
    posterUrl,
    backdropUrl,
    year: fb.year ? String(fb.year) : undefined,
    rating: fb.rating || undefined,
    genres,
    genre: genres[0] || 'Drama',
    language: isSw ? 'sw' : fb.originalLanguage || 'en',
    area: isSw ? 'Tanzania' : undefined,
    aspectRatio: '2:3',
    streamUrl: fb.streamUrl,
    episodes: [
      {
        id: `${id}-ep-1`,
        title: fb.title,
        episodeNumber: 1,
        seasonNumber: 1,
        streamUrl: fb.streamUrl,
        format: fb.streamUrl.toLowerCase().includes('.m3u8') ? 'hls' : 'mp4',
      },
    ],
  };
}

function getMergedCatalogWithFirebase(baseItems: VodItem[]): VodItem[] {
  const fbAll = [...neliAiKnowledge.getMovies(), ...neliAiKnowledge.getSeries()];
  if (fbAll.length === 0) return baseItems;
  const seenIds = new Set(baseItems.map((it) => it.id));
  const seenTitles = new Set(baseItems.map((it) => (it.title || '').toLowerCase().replace(/\s+/g, ' ').trim()));
  const extras: VodItem[] = [];
  for (const fb of fbAll) {
    const mapped = mapFirebaseMovieToVod(fb);
    if (!mapped) continue;
    const normTitle = mapped.title.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenIds.has(mapped.id) || (normTitle && seenTitles.has(normTitle))) continue;
    seenIds.add(mapped.id);
    if (normTitle) seenTitles.add(normTitle);
    extras.push(mapped);
  }
  return extras.length > 0 ? [...baseItems, ...extras] : baseItems;
}

function globalDiscoveryScore(it: VodItem): number {
  const yearNum = Number.parseInt(it.year || '0', 10) || 0;
  const hasEnglish = !containsChinese(it.title);
  const tmdbPoster = isTmdbPoster(it.posterUrl);
  const tmdbBackdrop = Boolean(it.backdropUrl && isTmdbPoster(it.backdropUrl));
  const isSw = isSwahiliOrNarratedItem(it);
  return (
    (hasEnglish ? 45 : -60) +
    (tmdbPoster ? 32 : 0) +
    (tmdbBackdrop ? 16 : 0) +
    (it.tmdbId ? 14 : 0) +
    (it.synopsis ? 6 : 0) +
    (yearNum >= 2026 ? 24 : yearNum === 2025 ? 16 : yearNum >= 2022 ? 8 : 0) +
    (it.rating ? Math.min(10, it.rating) * 1.8 : 0) +
    (it.source === 'worker' ? 8 : 0) +
    // Never artificially promote Swahili/narrated items above international releases
    (isSw ? -18 : 0)
  );
}

/**
 * Gently interleaves Swahili/narrated items at most `maxRatio` (default 15%),
 * letting international/English/global movies fill >=85% of every showcase list.
 */
function applySwahiliCap(items: VodItem[], maxRatio = 0.15): VodItem[] {
  const nonSw: VodItem[] = [];
  const sw: VodItem[] = [];
  for (const it of items) {
    if (isSwahiliOrNarratedItem(it)) sw.push(it);
    else nonSw.push(it);
  }
  if (sw.length === 0 || nonSw.length === 0) return items;

  const allowedSw = Math.max(0, Math.floor((nonSw.length * maxRatio) / (1 - maxRatio)));
  if (allowedSw === 0) return nonSw;

  const cappedSw = sw.slice(0, allowedSw);
  const out: VodItem[] = [];
  const step = Math.max(5, Math.round(nonSw.length / cappedSw.length));
  let sIdx = 0;
  for (let i = 0; i < nonSw.length; i++) {
    out.push(nonSw[i]);
    if ((i + 1) % step === 0 && sIdx < cappedSw.length) {
      out.push(cappedSw[sIdx++]);
    }
  }
  while (sIdx < cappedSw.length) {
    out.push(cappedSw[sIdx++]);
  }
  return out;
}

const VALID_CAPTION_LANGS = new Set<CaptionLangCode>([
  'en',
  'sw',
  'fr',
  'es',
  'pt',
  'ar',
  'zh',
  'hi',
  'ko',
  'de',
]);

// --- Bounded LRU Cache (2000 entries) with 10-minute stale-while-revalidate window ---
interface CacheEntry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

class LruCache<T> {
  private readonly maxEntries: number;
  private readonly map = new Map<string, CacheEntry<T>>();

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  get(key: string): { entry: CacheEntry<T>; state: 'fresh' | 'stale' } | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    const now = Date.now();
    if (now > entry.staleUntil) {
      this.map.delete(key);
      return null;
    }
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return {
      entry,
      state: now <= entry.freshUntil ? 'fresh' : 'stale',
    };
  }

  set(key: string, value: T, freshTtlMs: number, staleTtlMs: number): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    const now = Date.now();
    this.map.set(key, {
      value,
      freshUntil: now + freshTtlMs,
      staleUntil: now + freshTtlMs + staleTtlMs,
    });
  }
}

const searchLru = new LruCache<VodSearchResponse>(2000);
const inflightSearches = new Map<string, Promise<VodSearchResponse>>();
let activeUpstreamSearches = 0;
const MAX_CONCURRENT_UPSTREAM_SEARCHES = 25;

const CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
};

function matchesContentType(item: VodItem, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (!ct || ct === 'all') {
    return !item.isAdult && item.ageRating !== '18+';
  }
  if (ct === 'midnight' || ct === '18+' || ct === 'adult') {
    return Boolean(item.isAdult || item.ageRating === '18+');
  }
  if (item.isAdult || item.ageRating === '18+') return false;
  if (ct === 'movie') return item.contentType === 'movie';
  if (ct === 'series') return item.contentType === 'series';
  if (ct === 'short_drama' || ct === 'shorts') return item.contentType === 'short_drama';
  if (ct === 'anime') return item.contentType === 'anime';
  return true;
}

function matchesGenre(item: VodItem, genre: string): boolean {
  if (!genre || genre.toLowerCase() === 'all') return true;
  const target = genre.toLowerCase();
  return (
    item.genre.toLowerCase().includes(target) ||
    item.genres.some((g) => g.toLowerCase().includes(target))
  );
}

function matchesQuery(item: VodItem, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    item.title.toLowerCase().includes(needle) ||
    Boolean(item.originalTitle && item.originalTitle.toLowerCase().includes(needle)) ||
    Boolean(item.titleSw && item.titleSw.toLowerCase().includes(needle)) ||
    item.genre.toLowerCase().includes(needle) ||
    item.genres.some((g) => g.toLowerCase().includes(needle)) ||
    Boolean(item.synopsis && item.synopsis.toLowerCase().includes(needle)) ||
    Boolean(item.area && item.area.toLowerCase().includes(needle))
  );
}

function matchLiveTvChannels(q: string) {
  const needle = q.toLowerCase().trim();
  const list = needle
    ? CHANNELS_DATA.filter(
        (ch) =>
          ch.name.toLowerCase().includes(needle) ||
          ch.description.toLowerCase().includes(needle) ||
          ch.category.some((c) => c.toLowerCase().includes(needle)) ||
          (ch.currentProgram && ch.currentProgram.toLowerCase().includes(needle))
      )
    : CHANNELS_DATA.slice(0, 12);

  return list.slice(0, 24).map((ch) => ({
    id: ch.id,
    name: ch.name,
    thumbnailUrl: ch.thumbnailUrl,
    category: ch.category,
    description: ch.description,
    isAzam: ch.isAzam,
  }));
}

async function computeSearch(
  q: string,
  contentType: string,
  genre: string,
  page: number,
  limit: number,
  allowUpstream: boolean
): Promise<VodSearchResponse> {
  const snapshot = getCatalogSnapshot();
  if (snapshot.items.length === 0) {
    await refreshCatalog(true).catch(() => {});
  } else if (snapshot.stale) {
    void refreshCatalog(false);
  }

  const latest = getCatalogSnapshot();
  const localMatches = latest.items.filter(
    (item) =>
      matchesContentType(item, contentType) &&
      matchesGenre(item, genre) &&
      matchesQuery(item, q)
  );

  let degraded = false;
  let merged: VodItem[] = localMatches;

  if (q.trim().length >= 2 && allowUpstream) {
    if (activeUpstreamSearches >= MAX_CONCURRENT_UPSTREAM_SEARCHES) {
      degraded = true;
    } else {
      activeUpstreamSearches++;
      try {
        // Combine NeliPlay Worker Edge Search (121,474+ titles) AND Hongniu live search in parallel!
        const [workerItems, hongniuItems] = await Promise.all([
          searchWorkerEdge(q),
          searchHongniuLive(q),
        ]);
        const liveItems = [...workerItems, ...hongniuItems];
        if (liveItems.length > 0) {
          upsertDynamicItems(liveItems);
          const filteredLive = liveItems.filter(
            (item) => matchesContentType(item, contentType) && matchesGenre(item, genre)
          );
          const seen = new Set(localMatches.map((it) => it.id));
          merged = [...filteredLive];
          for (const li of localMatches) {
            if (!seen.has(li.id)) {
              seen.add(li.id);
              merged.push(li);
            }
          }
          // Deduplicate cleanly while prioritizing Worker TMDB-enriched matches
          const dedup = new Map<string, VodItem>();
          for (const it of merged) {
            if (!dedup.has(it.id)) dedup.set(it.id, it);
          }
          merged = Array.from(dedup.values());
        }
      } catch {
        degraded = true;
      } finally {
        activeUpstreamSearches = Math.max(0, activeUpstreamSearches - 1);
      }
    }
  }

  const total = merged.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * limit;
  const pageSlice = merged.slice(start, start + limit);

  // Batch translate Chinese titles to English & auto-match real TMDB posters inline
  const enrichedSlice = await autoTranslateAndEnrichItems(pageSlice, {
    translateBudgetMs: 2600,
    tmdbBudgetMs: 2800,
    maxItems: 24,
    concurrency: 6,
  });

  const liveTvMatches =
    contentType === 'all' || contentType === 'livetv' || contentType === ''
      ? matchLiveTvChannels(q)
      : [];

  return {
    success: true,
    query: q,
    contentType: contentType || 'all',
    genre: genre || 'All',
    items: enrichedSlice,
    total,
    page: safePage,
    limit,
    totalPages,
    liveTvMatches,
    degraded: degraded || undefined,
  };
}

export function registerVodRoutes(app: Express): void {
  // Warm disk cache immediately; only spawn background intervals on persistent servers (not Vercel serverless)
  loadWarmCatalogCache();
  if (!process.env.VERCEL) {
    setTimeout(() => {
      void refreshCatalog(false);
    }, 500);
    setTimeout(() => {
      void startBackgroundEnrichment(15);
    }, 4000);

    // Background refresh every 15 minutes
    setInterval(() => {
      void refreshCatalog(false);
    }, 15 * 60_000).unref();

    // Gentle ongoing auto-translation & TMDB enrichment sweep every 5 minutes
    setInterval(() => {
      void startBackgroundEnrichment(10);
    }, 5 * 60_000).unref();
  }

  // 1. Health, category breakdown & NeliPlay Worker CDN meta (non-secret booleans & counts only)
  app.get('/api/vod/health', (_req: Request, res: Response) => {
    const snap = getCatalogSnapshot();
    const counts = { movie: 0, series: 0, short_drama: 0, anime: 0, midnight: 0 };
    let tmdbPosterCount = 0;
    let chineseTitleCount = 0;
    for (const it of snap.items) {
      if (it.isAdult || it.ageRating === '18+') counts.midnight++;
      else if (it.contentType === 'short_drama') counts.short_drama++;
      else if (it.contentType === 'anime') counts.anime++;
      else if (it.contentType === 'series') counts.series++;
      else counts.movie++;
      if (isTmdbPoster(it.posterUrl)) tmdbPosterCount++;
      if (containsChinese(it.title)) chineseTitleCount++;
    }
    res.set(CACHE_HEADERS).json({
      success: true,
      totalItems: snap.items.length,
      categoryCounts: counts,
      sources: {
        github: snap.githubCount,
        worker: snap.workerCount,
        workerShards: snap.workerShardCount,
        hongniu: snap.hongniuCount,
      },
      shardsLoaded: snap.shardsLoaded,
      workerMeta: snap.workerMeta,
      geminiConfigured: isGeminiConfigured(),
      tmdbConfigured: isTmdbConfigured(),
      enrichmentStats: {
        translationsCached: getTranslationCacheCount(),
        tmdbCached: getTmdbCacheCount(),
        tmdbPosterCount,
        chineseTitleCount,
        backgroundEnrichRunning: isBackgroundEnrichRunning(),
        lastTranslateStatus: getLastTranslateDiag(),
      },
      stale: snap.stale,
      activeUpstreamSearches,
      lastRefreshAt: snap.lastRefreshMs ? new Date(snap.lastRefreshMs).toISOString() : null,
    });
  });

  // 1b. Direct proxy to NeliPlay Worker CDN /meta.json + local counts
  app.get('/api/vod/meta', async (_req: Request, res: Response) => {
    const snap = getCatalogSnapshot();
    const meta = snap.workerMeta || (await fetchWorkerMeta());
    res.set(CACHE_HEADERS).json({
      success: true,
      cdnUrl: 'https://neliplay-catalog.aibaynith.workers.dev/',
      meta,
      loadedInMemory: snap.items.length,
      shardsLoaded: snap.shardsLoaded,
    });
  });

  // 1b-2. Force-pull fresh movies from ALL sources (GitHub, Worker CDN, Hongniu, Firebase neliplay)
  app.all('/api/vod/pull', async (_req: Request, res: Response) => {
    try {
      const before = getCatalogSnapshot().items.length;
      await Promise.allSettled([
        refreshCatalog(true),
        neliAiKnowledge.syncFirebaseCatalog(true),
      ]);
      const snap = getCatalogSnapshot();
      const mergedTotal = getMergedCatalogWithFirebase(snap.items).length;
      return res.json({
        success: true,
        beforeCount: before,
        afterCount: mergedTotal,
        added: Math.max(0, mergedTotal - before),
        sources: {
          github: snap.githubCount,
          worker: snap.workerCount,
          workerShards: snap.workerShardCount,
          hongniu: snap.hongniuCount,
          firebaseMovies: neliAiKnowledge.getMovies().length,
          firebaseSeries: neliAiKnowledge.getSeries().length,
        },
        workerMeta: snap.workerMeta || undefined,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Pull failed' });
    }
  });

  // 1c. Curated Netflix/NeliPlay-style horizontal rails & hero spotlight for Movies / Series / Anime / Midnight
  app.get('/api/vod/rails', async (req: Request, res: Response) => {
    try {
      const contentType = String(req.query.contentType || 'movie').toLowerCase().trim();
      let snap = getCatalogSnapshot();
      if (snap.items.length === 0) {
        await refreshCatalog(true).catch(() => {});
        snap = getCatalogSnapshot();
      } else if (snap.stale) {
        void refreshCatalog(false);
      }

      const allPool = getMergedCatalogWithFirebase(snap.items);
      const pool = allPool.filter((item) => {
        if (contentType === 'midnight') return Boolean(item.isAdult || item.ageRating === '18+');
        return matchesContentType(item, contentType);
      });

      const withPoster = pool.filter((it) => Boolean(it.posterUrl));
      const base = withPoster.length >= 16 ? withPoster : pool;

      // Hero spotlight: global English + TMDB backdrop + newest year (never over-promote Swahili)
      const heroCandidates = base
        .filter((it) => Boolean(it.backdropUrl || it.posterUrl) && Boolean(it.synopsis))
        .sort((a, b) => globalDiscoveryScore(b) - globalDiscoveryScore(a) || (b.year || '').localeCompare(a.year || ''));
      const rawHero = applySwahiliCap(heroCandidates.length >= 6 ? heroCandidates : base, 0.15).slice(0, 8);

      // Recommended: highest scored global/TMDB English mix with <=15% Swahili share
      const rawRecommended = applySwahiliCap(
        [...base].sort((a, b) => globalDiscoveryScore(b) - globalDiscoveryScore(a)),
        0.15
      ).slice(0, 16);

      // Most Watched (Top 10 ranked): global English/TMDB with rich episodes/ratings
      const rawMostWatched = applySwahiliCap(
        [...base].sort(
          (a, b) =>
            (isTmdbPoster(b.posterUrl) && !containsChinese(b.title) ? 1 : 0) -
              (isTmdbPoster(a.posterUrl) && !containsChinese(a.title) ? 1 : 0) ||
            (b.rating || 0) - (a.rating || 0) ||
            (b.episodes.length || 0) - (a.episodes.length || 0)
        ),
        0.15
      ).slice(0, 10);

      // Recently Added (newest year / date, favoring real TMDB posters & English titles)
      const rawRecentlyAdded = applySwahiliCap(
        [...base].sort(
          (a, b) =>
            (isTmdbPoster(b.posterUrl) && !containsChinese(b.title) ? 1 : 0) -
              (isTmdbPoster(a.posterUrl) && !containsChinese(a.title) ? 1 : 0) ||
            (b.year || '').localeCompare(a.year || '') ||
            (b.updatedAt || '').localeCompare(a.updatedAt || '')
        ),
        0.15
      ).slice(0, 16);

      // Top of the Week (high rating + TMDB enriched + variety offset)
      const weekPool = applySwahiliCap(
        [...base]
          .filter((it) => (it.rating || 0) >= 6 || Boolean(it.tmdbId) || isTmdbPoster(it.posterUrl))
          .sort((a, b) => globalDiscoveryScore(b) - globalDiscoveryScore(a)),
        0.15
      );
      const rawTopOfWeek = weekPool.length >= 24 ? weekPool.slice(12, 28) : base.slice(0, 16);

      // Genre rows (top 4 genres with >= 8 items)
      const byGenre = new Map<string, VodItem[]>();
      const sortedForGenres = applySwahiliCap(
        [...base].sort((a, b) => globalDiscoveryScore(b) - globalDiscoveryScore(a)),
        0.15
      );
      for (const it of sortedForGenres) {
        for (const g of it.genres) {
          if (!g || g === 'Movie' || g === 'Series' || g === 'Latest') continue;
          const list = byGenre.get(g) || [];
          if (list.length < 16) list.push(it);
          byGenre.set(g, list);
        }
      }
      const rawGenreRows = Array.from(byGenre.entries())
        .filter(([, list]) => list.length >= 8)
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 4);

      // Auto-translate any Chinese titles & fetch real TMDB posters across all visible rails!
      const uniqueVisible = new Map<string, VodItem>();
      for (const it of [...rawHero, ...rawRecommended, ...rawMostWatched, ...rawRecentlyAdded, ...rawTopOfWeek]) {
        if (!uniqueVisible.has(it.id)) uniqueVisible.set(it.id, it);
      }
      const needsEnrich = Array.from(uniqueVisible.values()).filter(
        (it) => containsChinese(it.title) || (!it.isAdult && it.ageRating !== '18+' && !isTmdbPoster(it.posterUrl))
      );
      if (needsEnrich.length > 0) {
        await autoTranslateAndEnrichItems(needsEnrich, {
          translateBudgetMs: 3600,
          tmdbBudgetMs: 3800,
          maxItems: 28,
          concurrency: 6,
        });
      }

      const resolveFresh = (list: VodItem[]) =>
        list.map((it) => applyCachedTmdb(applyCachedTranslation(findVodItemById(it.id) || it)));

      res.set('Cache-Control', 'public, max-age=20, s-maxage=60, stale-while-revalidate=120').json({
        success: true,
        contentType,
        hero: resolveFresh(rawHero),
        recommended: resolveFresh(rawRecommended),
        mostWatched: resolveFresh(rawMostWatched),
        recentlyAdded: resolveFresh(rawRecentlyAdded),
        topOfWeek: resolveFresh(rawTopOfWeek),
        genreRows: rawGenreRows.map(([genre, items]) => ({ genre, items: resolveFresh(items) })),
        total: pool.length,
        serverTotal: snap.workerMeta?.totalServerItems || 0,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to load rails' });
    }
  });

  // 2. Catalog listing by contentType tab with Genre, Country, Language, Year & Text filters
  app.get('/api/vod/catalog', async (req: Request, res: Response) => {
    try {
      const contentType = String(req.query.contentType || 'all').toLowerCase().trim();
      const genre = String(req.query.genre || 'All').trim();
      const country = String(req.query.country || 'All').trim();
      const language = String(req.query.language || 'All').trim();
      const year = String(req.query.year || 'All').trim();
      const q = String(req.query.q || '').trim();
      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(60, Math.max(1, Number.parseInt(String(req.query.limit || '24'), 10) || 24));
      const includeAdult = req.query.includeAdult === '1';

      let snap = getCatalogSnapshot();
      if (snap.items.length === 0) {
        await refreshCatalog(true).catch(() => {});
        snap = getCatalogSnapshot();
      } else if (snap.stale) {
        void refreshCatalog(false);
      }

      const allPool = getMergedCatalogWithFirebase(snap.items);
      const pool = allPool.filter((item) => {
        if (contentType === 'midnight') return Boolean(item.isAdult || item.ageRating === '18+');
        if (contentType === 'all' && includeAdult) return true;
        return matchesContentType(item, contentType);
      });

      let combinedPool = pool;
      if (
        page > 1 &&
        pool.length < page * limit &&
        (contentType === 'movie' ||
          contentType === 'series' ||
          contentType === 'short_drama' ||
          contentType === 'anime' ||
          contentType === 'midnight')
      ) {
        const extra = await fetchHongniuCategoryPage(contentType, page).catch(() => []);
        if (extra.length > 0) {
          const seen = new Set(combinedPool.map((it) => it.id));
          combinedPool = [...combinedPool];
          for (const ex of extra) {
            if (!seen.has(ex.id)) {
              seen.add(ex.id);
              combinedPool.push(ex);
            }
          }
        }
      }

      const genreCounts = new Map<string, number>();
      const countryCounts = new Map<string, number>();
      const languageCounts = new Map<string, number>();
      const yearCounts = new Map<string, number>();

      for (const it of combinedPool) {
        for (const g of it.genres) {
          if (g) genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
        }
        if (it.area) countryCounts.set(it.area, (countryCounts.get(it.area) || 0) + 1);
        if (it.language) languageCounts.set(it.language, (languageCounts.get(it.language) || 0) + 1);
        if (it.year && /^\d{4}$/.test(it.year)) yearCounts.set(it.year, (yearCounts.get(it.year) || 0) + 1);
      }

      const genres = [
        'All',
        ...Array.from(genreCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 16)
          .map(([g]) => g),
      ];
      const countries = [
        'All',
        ...Array.from(countryCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 20)
          .map(([c]) => c),
      ];
      const languages = [
        'All',
        ...Array.from(languageCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 16)
          .map(([l]) => l),
      ];
      const years = [
        'All',
        ...Array.from(yearCounts.keys())
          .sort((a, b) => b.localeCompare(a))
          .slice(0, 18),
      ];

      const lowerCountry = country.toLowerCase();
      const lowerLang = language.toLowerCase();

      const filtered = combinedPool.filter((it) => {
        if (!matchesGenre(it, genre)) return false;
        if (country && lowerCountry !== 'all') {
          const itemArea = (it.area || '').toLowerCase();
          if (itemArea !== lowerCountry && !itemArea.includes(lowerCountry)) return false;
        }
        if (language && lowerLang !== 'all') {
          const itemLang = (it.language || '').toLowerCase();
          if (itemLang !== lowerLang) return false;
        }
        if (year && year.toLowerCase() !== 'all' && it.year !== year) return false;
        if (q && !matchesQuery(it, q)) return false;
        return true;
      });

      // Rank browsing results by global freshness + TMDB quality (2026/2027 hits first!)
      // and cap Swahili/narrated share to 15% only. Keep exact search unfiltered.
      const ordered = q
        ? filtered
        : applySwahiliCap(
            [...filtered].sort((a, b) => globalDiscoveryScore(b) - globalDiscoveryScore(a)),
            0.15
          );

      const total = ordered.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const slice = ordered.slice((safePage - 1) * limit, safePage * limit);

      // Batch translate Chinese titles to English & auto-match real TMDB posters for this page slice
      const enrichedSlice = await autoTranslateAndEnrichItems(slice, {
        translateBudgetMs: 5500,
        tmdbBudgetMs: 4500,
        maxItems: 28,
        concurrency: 6,
      });

      res.set('Cache-Control', 'public, max-age=20, s-maxage=60, stale-while-revalidate=120').json({
        success: true,
        items: enrichedSlice,
        total,
        page: safePage,
        limit,
        totalPages,
        genres,
        countries,
        languages,
        years,
        sources: {
          github: snap.githubCount,
          worker: snap.workerCount,
          hongniu: snap.hongniuCount,
        },
        workerMeta: snap.workerMeta || undefined,
        shardsLoaded: snap.shardsLoaded,
        stale: snap.stale || undefined,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to load catalog',
        items: [],
      });
    }
  });

  // 3. Single VOD item detail (with Gemini translation + TMDB enrichment)
  app.get('/api/vod/item/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id) {
        return res.status(400).json({ success: false, error: 'Missing item id' });
      }

      let item = findVodItemById(id);
      if (!item) {
        await refreshCatalog(false).catch(() => {});
        item = findVodItemById(id);
      }
      if (!item) {
        return res.status(404).json({ success: false, error: 'Title not found' });
      }

      // If a series/anime/short drama only has 1 placeholder episode, fetch full episode list from Hongniu
      let hydratedItem = item;
      if (
        hydratedItem.episodes.length <= 1 &&
        hydratedItem.contentType !== 'movie' &&
        (hydratedItem.sourceId || hydratedItem.id)
      ) {
        const fullEps = await fetchHongniuEpisodesForId(
          hydratedItem.sourceId || hydratedItem.id,
          hydratedItem.id
        ).catch(() => []);
        if (fullEps.length > 1) {
          hydratedItem = {
            ...hydratedItem,
            episodes: fullEps,
            seasons: [
              {
                seasonNumber: 1,
                label: 'Season 1',
                episodes: fullEps,
              },
            ],
            streamUrl: (fullEps.find((e) => e.format === 'hls') || fullEps[0]).streamUrl,
          };
          upsertDynamicItems([hydratedItem]);
        }
      }

      // Translate Chinese title/synopsis first so TMDB lookup gets an accurate English match
      const [translated] = await translateItemsBounded(
        [applyCachedTranslation(hydratedItem)],
        3200,
        1
      );
      const enriched = await enrichVodItemWithTmdb(translated || hydratedItem);
      updateCatalogItemsInPlace([enriched]);

      const snap = getCatalogSnapshot();
      const rawRelated = snap.items
        .filter(
          (other) =>
            other.id !== enriched.id &&
            other.contentType === enriched.contentType &&
            Boolean(other.isAdult) === Boolean(enriched.isAdult)
        )
        .sort(
          (a, b) =>
            (isTmdbPoster(b.posterUrl) && !containsChinese(b.title) ? 1 : 0) -
            (isTmdbPoster(a.posterUrl) && !containsChinese(a.title) ? 1 : 0)
        )
        .slice(0, 12);

      const related = await autoTranslateAndEnrichItems(rawRelated, {
        translateBudgetMs: 1800,
        tmdbBudgetMs: 2000,
        maxItems: 12,
        concurrency: 6,
      });

      res.set(CACHE_HEADERS).json({
        success: true,
        item: enriched,
        related,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to fetch item details',
      });
    }
  });

  // 4. High-speed Global Search with LRU(2000), SWR(10min), coalescing, and concurrency cap(25)
  app.get('/api/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const contentType = String(req.query.contentType || 'all').toLowerCase().trim();
    const genre = String(req.query.genre || 'All').trim();
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(60, Math.max(1, Number.parseInt(String(req.query.limit || '30'), 10) || 30));
    const isStream = String(req.query.stream || '0') === '1';

    const cacheKey = `${q.toLowerCase()}|${contentType}|${genre.toLowerCase()}|${page}|${limit}`;

    if (isStream) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      try {
        const fastLocal = await computeSearch(q, contentType, genre, page, limit, false);
        res.write(JSON.stringify({ phase: 'local', ...fastLocal }) + '\n');
        const fullResult = await computeSearch(q, contentType, genre, page, limit, true);
        res.write(JSON.stringify({ phase: 'complete', ...fullResult }) + '\n');
      } catch (err: any) {
        res.write(
          JSON.stringify({
            phase: 'error',
            success: false,
            error: err?.message || 'Search failed',
          }) + '\n'
        );
      } finally {
        res.end();
      }
      return;
    }

    const cached = searchLru.get(cacheKey);
    if (cached && cached.state === 'fresh') {
      res.set(CACHE_HEADERS).json(cached.entry.value);
      return;
    }

    if (cached && cached.state === 'stale') {
      // Serve stale instantly while refreshing in background
      res.set(CACHE_HEADERS).json({ ...cached.entry.value, stale: true });
      if (!inflightSearches.has(cacheKey)) {
        const bg = computeSearch(q, contentType, genre, page, limit, true)
          .then((result) => {
            searchLru.set(cacheKey, result, 60_000, 10 * 60_000);
            return result;
          })
          .finally(() => inflightSearches.delete(cacheKey));
        inflightSearches.set(cacheKey, bg);
      }
      return;
    }

    // Coalesce concurrent identical searches to 1 upstream call
    let promise = inflightSearches.get(cacheKey);
    if (!promise) {
      promise = computeSearch(q, contentType, genre, page, limit, true)
        .then((result) => {
          searchLru.set(cacheKey, result, 60_000, 10 * 60_000);
          return result;
        })
        .finally(() => {
          inflightSearches.delete(cacheKey);
        });
      inflightSearches.set(cacheKey, promise);
    }

    try {
      const result = await promise;
      res.set(CACHE_HEADERS).json(result);
    } catch (err: any) {
      res.status(500).json({
        success: false,
        query: q,
        contentType,
        genre,
        items: [],
        total: 0,
        page,
        limit,
        totalPages: 1,
        error: err?.message || 'Search failed',
      });
    }
  });

  // 5. Server-side TMDB metadata enrichment proxy
  app.get('/api/tmdb/enrich', async (req: Request, res: Response) => {
    const title = String(req.query.title || '').trim();
    const type = String(req.query.type || 'movie').toLowerCase() === 'tv' ? 'tv' : 'movie';
    const year = String(req.query.year || '').trim() || undefined;

    if (!title) {
      return res.status(400).json({ success: false, error: 'Missing title query parameter' });
    }
    if (!isTmdbConfigured()) {
      return res.set(CACHE_HEADERS).json({
        success: true,
        configured: false,
        data: null,
      });
    }

    try {
      const data = await lookupTmdb(title, type, year);
      res.set(CACHE_HEADERS).json({
        success: true,
        configured: true,
        data,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'TMDB lookup failed' });
    }
  });

  // 6. Multi-language auto-captions endpoint (WebVTT)
  app.get('/api/captions/track/:id/:lang', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const rawLang = String(req.params.lang || 'en').toLowerCase().trim() as CaptionLangCode;
    const lang: CaptionLangCode = VALID_CAPTION_LANGS.has(rawLang) ? rawLang : 'en';

    const item = findVodItemById(id);
    if (!item) {
      res
        .status(404)
        .set('Content-Type', 'text/vtt; charset=utf-8')
        .send('WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nCaptions unavailable.\n');
      return;
    }

    try {
      const vtt = await generateCaptionsVtt(item, lang);
      res
        .set({
          'Content-Type': 'text/vtt; charset=utf-8',
          'Cache-Control': 'public, max-age=300, s-maxage=3600',
        })
        .send(vtt);
    } catch {
      res
        .status(200)
        .set('Content-Type', 'text/vtt; charset=utf-8')
        .send(`WEBVTT\n\n00:00:01.000 --> 00:00:06.000\n${item.title}\n`);
    }
  });

  // 7. SSRF-safe HLS Stream Proxy with relative .m3u8 URI rewriting
  app.get('/api/stream-proxy', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    let targetUrl: URL;
    try {
      targetUrl = await assertSafeProxyUrl(rawUrl);
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'Blocked stream URL',
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    req.on('close', () => {
      controller.abort();
      clearTimeout(timeout);
    });

    try {
      const upstreamHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: '*/*',
        Referer: `${targetUrl.protocol}//${targetUrl.host}/`,
      };
      if (typeof req.headers.range === 'string') {
        upstreamHeaders.Range = req.headers.range;
      }

      const upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers: upstreamHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });

      // Validate redirect target against SSRF rules before following once
      let activeResp = upstream;
      let effectiveUrl = targetUrl.toString();
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (location) {
          const nextUrl = new URL(location, effectiveUrl).toString();
          const safeNext = await assertSafeProxyUrl(nextUrl);
          effectiveUrl = safeNext.toString();
          activeResp = await fetch(effectiveUrl, {
            method: 'GET',
            headers: upstreamHeaders,
            redirect: 'manual',
            signal: controller.signal,
          });
        }
      }

      clearTimeout(timeout);

      const contentType = activeResp.headers.get('content-type') || '';
      const isPlaylist =
        effectiveUrl.toLowerCase().includes('.m3u8') ||
        contentType.toLowerCase().includes('mpegurl') ||
        contentType.toLowerCase().includes('vnd.apple');

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (!activeResp.ok) {
        return res.status(activeResp.status).end();
      }

      if (isPlaylist) {
        const manifestText = await activeResp.text();
        const rewritten = rewriteHlsManifest(manifestText, effectiveUrl);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.status(200).send(rewritten);
      }

      if (contentType) res.setHeader('Content-Type', contentType);
      const contentLength = activeResp.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = activeResp.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const acceptRanges = activeResp.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

      res.status(activeResp.status);
      if (activeResp.body) {
        const nodeStream = Readable.fromWeb(activeResp.body as any);
        nodeStream.on('error', () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } else {
        const buf = Buffer.from(await activeResp.arrayBuffer());
        res.end(buf);
      }
    } catch (err: any) {
      clearTimeout(timeout);
      if (!res.headersSent) {
        const status = err?.name === 'AbortError' ? 504 : 502;
        res.status(status).json({ success: false, error: 'Stream proxy request failed' });
      }
    }
  });
}
