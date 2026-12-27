import fs from 'node:fs';
import path from 'node:path';
import type { VodCastMember, VodItem } from '../types/vod.ts';
import { cleanTitleForTranslation, containsChinese } from './vodTranslation.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const TMDB_CACHE_PATH = path.join(DATA_DIR, 'vod-tmdb.json');
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_POSTER = 'https://image.tmdb.org/t/p/w500';
const TMDB_IMG_BACKDROP = 'https://image.tmdb.org/t/p/w1280';

const TMDB_GENRE_MAP: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Science Fiction',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
};

export interface TmdbEnrichment {
  tmdbId: number;
  tmdbType: 'movie' | 'tv';
  title?: string;
  titleSw?: string;
  tagline?: string;
  overview?: string;
  overviewSw?: string;
  posterUrl?: string;
  backdropUrl?: string;
  year?: string;
  duration?: string;
  status?: string;
  rating?: number;
  voteCount?: number;
  genres?: string[];
  countries?: string[];
  cast?: VodCastMember[];
  trailerUrl?: string;
  notFound?: boolean;
  fullDetails?: boolean;
  updatedAt: number;
}

let tmdbCache: Record<string, TmdbEnrichment> = {};
let cacheLoaded = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let circuitUntil = 0;
const inflight = new Map<string, Promise<TmdbEnrichment | null>>();

function getApiKey(): string {
  return (process.env.TMDB_API_KEY || '').trim();
}

export function isTmdbConfigured(): boolean {
  return Boolean(getApiKey());
}

export function isTmdbPoster(url?: string): boolean {
  return Boolean(url && url.includes('image.tmdb.org'));
}

export function getTmdbCacheCount(): number {
  loadCacheOnce();
  return Object.keys(tmdbCache).length;
}

function loadCacheOnce(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(TMDB_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TMDB_CACHE_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        tmdbCache = parsed as Record<string, TmdbEnrichment>;
      }
    }
  } catch {
    tmdbCache = {};
  }
}

function scheduleFlush(): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
    } catch {}
    const entries = Object.entries(tmdbCache);
    if (entries.length > 25000) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      tmdbCache = Object.fromEntries(entries.slice(0, 22000));
    }
    fs.promises.writeFile(TMDB_CACHE_PATH, JSON.stringify(tmdbCache), 'utf-8').catch(() => {});
  }, 1500);
}

function makeKey(title: string, type: 'movie' | 'tv', year?: string): string {
  const clean = title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  return `${type}:${clean}:${year || ''}`;
}

function makeIdKey(tmdbId: number, type: 'movie' | 'tv'): string {
  return `id:${type}:${tmdbId}`;
}

async function tmdbFetchJson(endpoint: string, timeoutMs = 4500): Promise<any | null> {
  if (Date.now() < circuitUntil) return null;
  const key = getApiKey();
  if (!key) return null;

  const isBearerToken = key.startsWith('eyJ') || key.length > 60;
  const sep = endpoint.includes('?') ? '&' : '?';
  const url = isBearerToken
    ? `${TMDB_API_BASE}${endpoint}`
    : `${TMDB_API_BASE}${endpoint}${sep}api_key=${encodeURIComponent(key)}`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (isBearerToken) headers.Authorization = `Bearer ${key}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal, headers });
    if (resp.status === 429) {
      circuitUntil = Date.now() + 10_000;
      return null;
    }
    if (resp.status >= 500) {
      circuitUntil = Date.now() + 20_000;
      return null;
    }
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function formatRuntime(minutes?: number): string | undefined {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return undefined;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function mapSearchHitToEnrichment(
  hit: any,
  resolvedType: 'movie' | 'tv'
): TmdbEnrichment {
  const id = Number(hit.id);
  const posterPath = hit?.poster_path || '';
  const backdropPath = hit?.backdrop_path || '';
  const releaseDate = hit?.release_date || hit?.first_air_date || '';
  const genreIds: number[] = Array.isArray(hit?.genre_ids) ? hit.genre_ids : [];
  const genres = genreIds
    .map((gid) => TMDB_GENRE_MAP[gid])
    .filter((g): g is string => Boolean(g));
  const originCountries: string[] = Array.isArray(hit?.origin_country)
    ? hit.origin_country.map((c: any) => String(c || '').trim()).filter(Boolean)
    : [];

  return {
    tmdbId: id,
    tmdbType: resolvedType,
    title: String(hit?.title || hit?.name || '').trim() || undefined,
    overview: String(hit?.overview || '').trim() || undefined,
    posterUrl: posterPath ? `${TMDB_IMG_POSTER}${posterPath}` : undefined,
    backdropUrl: backdropPath ? `${TMDB_IMG_BACKDROP}${backdropPath}` : undefined,
    year: releaseDate ? String(releaseDate).slice(0, 4) : undefined,
    rating:
      typeof hit?.vote_average === 'number' && hit.vote_average > 0
        ? Number(hit.vote_average.toFixed(1))
        : undefined,
    voteCount:
      typeof hit?.vote_count === 'number' && hit.vote_count > 0
        ? Math.round(hit.vote_count)
        : undefined,
    genres: genres.length > 0 ? genres : undefined,
    countries: originCountries.length > 0 ? originCountries : undefined,
    fullDetails: false,
    updatedAt: Date.now(),
  };
}

function mapDetailToEnrichment(
  id: number,
  resolvedType: 'movie' | 'tv',
  detailEn: any,
  detailSw: any,
  fallback?: any
): TmdbEnrichment {
  const posterPath = detailEn?.poster_path || fallback?.poster_path || '';
  const backdropPath = detailEn?.backdrop_path || fallback?.backdrop_path || '';
  const releaseDate =
    detailEn?.release_date ||
    detailEn?.first_air_date ||
    fallback?.release_date ||
    fallback?.first_air_date ||
    '';

  const castRaw: any[] = Array.isArray(detailEn?.credits?.cast)
    ? detailEn.credits.cast.slice(0, 12)
    : [];
  const cast: VodCastMember[] = castRaw
    .map((c) => ({
      name: String(c.name || '').trim(),
      character: c.character ? String(c.character).trim() : undefined,
      profileUrl: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : undefined,
    }))
    .filter((c) => Boolean(c.name));

  const videos: any[] = Array.isArray(detailEn?.videos?.results)
    ? detailEn.videos.results
    : [];
  const trailer =
    videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
    videos.find((v) => v.site === 'YouTube' && v.type === 'Teaser') ||
    videos.find((v) => v.site === 'YouTube');
  const trailerUrl = trailer?.key
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(String(trailer.key))}`
    : undefined;

  const genres: string[] = Array.isArray(detailEn?.genres)
    ? detailEn.genres.map((g: any) => String(g.name || '').trim()).filter(Boolean)
    : [];

  const countries: string[] = Array.isArray(detailEn?.production_countries)
    ? detailEn.production_countries
        .map((c: any) => String(c.name || c.iso_3166_1 || '').trim())
        .filter(Boolean)
    : Array.isArray(detailEn?.origin_country)
    ? detailEn.origin_country.map((c: any) => String(c || '').trim()).filter(Boolean)
    : [];

  const runtimeMins =
    resolvedType === 'movie'
      ? Number(detailEn?.runtime || 0)
      : Number((Array.isArray(detailEn?.episode_run_time) && detailEn.episode_run_time[0]) || 0);

  return {
    tmdbId: id,
    tmdbType: resolvedType,
    title:
      String(detailEn?.title || detailEn?.name || fallback?.title || fallback?.name || '').trim() ||
      undefined,
    titleSw: String(detailSw?.title || detailSw?.name || '').trim() || undefined,
    tagline: String(detailEn?.tagline || '').trim() || undefined,
    overview: String(detailEn?.overview || fallback?.overview || '').trim() || undefined,
    overviewSw: String(detailSw?.overview || '').trim() || undefined,
    posterUrl: posterPath ? `${TMDB_IMG_POSTER}${posterPath}` : undefined,
    backdropUrl: backdropPath ? `${TMDB_IMG_BACKDROP}${backdropPath}` : undefined,
    year: releaseDate ? String(releaseDate).slice(0, 4) : undefined,
    duration: formatRuntime(runtimeMins),
    status: String(detailEn?.status || '').trim() || undefined,
    rating:
      typeof detailEn?.vote_average === 'number' && detailEn.vote_average > 0
        ? Number(detailEn.vote_average.toFixed(1))
        : undefined,
    voteCount:
      typeof detailEn?.vote_count === 'number' && detailEn.vote_count > 0
        ? Math.round(detailEn.vote_count)
        : undefined,
    genres: genres.length > 0 ? genres : undefined,
    countries: countries.length > 0 ? countries : undefined,
    cast: cast.length > 0 ? cast : undefined,
    trailerUrl,
    fullDetails: true,
    updatedAt: Date.now(),
  };
}

function sanitizeSearchTitle(rawTitle: string): string {
  return cleanTitleForTranslation(rawTitle)
    .replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Picks the best TMDB search result, favoring entries that have a real poster
 * and matching year if available.
 */
function pickBestHit(results: any[], year?: string): any | null {
  if (!Array.isArray(results) || results.length === 0) return null;
  const withPoster = results.filter((r) => Boolean(r?.poster_path));
  const pool = withPoster.length > 0 ? withPoster : results;
  if (year && /^\d{4}$/.test(year)) {
    const exactYear = pool.find((r) => {
      const rd = String(r?.release_date || r?.first_air_date || '');
      return rd.startsWith(year);
    });
    if (exactYear) return exactYear;
  }
  return pool[0];
}

/**
 * Fast 1-call TMDB search for catalog/rails/search cards.
 * Supports searching by translated English title first, then falling back to the
 * original Chinese title (TMDB indexes original titles and returns English metadata!).
 */
export async function searchTmdbFast(
  englishOrPrimaryTitle: string,
  preferredType: 'movie' | 'tv',
  year?: string,
  originalTitleFallback?: string
): Promise<TmdbEnrichment | null> {
  loadCacheOnce();
  if (!isTmdbConfigured()) return null;

  const primaryClean = sanitizeSearchTitle(englishOrPrimaryTitle);
  const origClean = originalTitleFallback ? sanitizeSearchTitle(originalTitleFallback) : '';
  const candidates = [primaryClean, origClean].filter(
    (c, idx, arr) => c.length >= 2 && arr.indexOf(c) === idx
  );
  if (candidates.length === 0) return null;

  const cacheKey = makeKey(candidates[0], preferredType, year);
  const existing = tmdbCache[cacheKey];
  if (existing) {
    if (!existing.notFound || Date.now() - existing.updatedAt < 6 * 3600_000) {
      return existing.notFound ? null : existing;
    }
  }

  const inflightPromise = inflight.get(cacheKey);
  if (inflightPromise) return inflightPromise;

  const work = (async (): Promise<TmdbEnrichment | null> => {
    const typesOrder: Array<'movie' | 'tv'> = [
      preferredType,
      preferredType === 'tv' ? 'movie' : 'tv',
    ];

    for (const candidate of candidates) {
      for (const tryType of typesOrder) {
        const ep = tryType === 'tv' ? '/search/tv' : '/search/movie';
        const yearParam =
          year && /^\d{4}$/.test(year) && tryType === preferredType
            ? tryType === 'tv'
              ? `&first_air_date_year=${year}`
              : `&year=${year}`
            : '';

        const data = await tmdbFetchJson(
          `${ep}?query=${encodeURIComponent(candidate)}&language=en-US&include_adult=false${yearParam}`,
          3800
        );
        let hit = pickBestHit(data?.results, year);

        // Retry without year constraint if year was slightly off on upstream
        if (!hit && yearParam) {
          const dataNoYear = await tmdbFetchJson(
            `${ep}?query=${encodeURIComponent(candidate)}&language=en-US&include_adult=false`,
            3800
          );
          hit = pickBestHit(dataNoYear?.results, year);
        }

        if (hit?.id) {
          const enrichment = mapSearchHitToEnrichment(hit, tryType);
          // If TMDB returned a Chinese default title, check its /translations table for official English title!
          if (!enrichment.title || containsChinese(enrichment.title)) {
            const trData = await tmdbFetchJson(`/${tryType}/${hit.id}/translations`, 3200);
            const list: any[] = Array.isArray(trData?.translations) ? trData.translations : [];
            const enTr = list.find((t) => t?.iso_639_1 === 'en' && (t?.data?.title || t?.data?.name));
            if (enTr) {
              const enTitle = String(enTr.data.title || enTr.data.name || '').trim();
              if (enTitle && !containsChinese(enTitle)) {
                enrichment.title = enTitle;
              }
              const enOverview = String(enTr.data.overview || '').trim();
              if (enOverview && !containsChinese(enOverview)) {
                enrichment.overview = enOverview;
              }
            }
          }
          for (const c of candidates) {
            tmdbCache[makeKey(c, preferredType, year)] = enrichment;
          }
          scheduleFlush();
          return enrichment;
        }
      }
    }

    tmdbCache[cacheKey] = {
      tmdbId: 0,
      tmdbType: preferredType,
      notFound: true,
      updatedAt: Date.now(),
    };
    scheduleFlush();
    return null;
  })().finally(() => {
    inflight.delete(cacheKey);
  });

  inflight.set(cacheKey, work);
  return work;
}

export async function lookupTmdbById(
  tmdbId: number,
  preferredType: 'movie' | 'tv'
): Promise<TmdbEnrichment | null> {
  loadCacheOnce();
  if (!isTmdbConfigured() || !tmdbId || tmdbId <= 0) return null;

  const key = makeIdKey(tmdbId, preferredType);
  const existing = tmdbCache[key];
  if (existing && existing.fullDetails) {
    if (!existing.notFound || Date.now() - existing.updatedAt < 86_400_000) {
      return existing.notFound ? null : existing;
    }
  }

  const inflightPromise = inflight.get(key);
  if (inflightPromise) return inflightPromise;

  const work = (async (): Promise<TmdbEnrichment | null> => {
    let resolvedType: 'movie' | 'tv' = preferredType;
    let [detailEn, detailSw] = await Promise.all([
      tmdbFetchJson(`/${resolvedType}/${tmdbId}?language=en-US&append_to_response=credits,videos`),
      tmdbFetchJson(`/${resolvedType}/${tmdbId}?language=sw-TZ`),
    ]);

    if (!detailEn?.id) {
      resolvedType = preferredType === 'tv' ? 'movie' : 'tv';
      [detailEn, detailSw] = await Promise.all([
        tmdbFetchJson(`/${resolvedType}/${tmdbId}?language=en-US&append_to_response=credits,videos`),
        tmdbFetchJson(`/${resolvedType}/${tmdbId}?language=sw-TZ`),
      ]);
    }

    if (!detailEn?.id) {
      tmdbCache[key] = {
        tmdbId,
        tmdbType: preferredType,
        notFound: true,
        updatedAt: Date.now(),
      };
      scheduleFlush();
      return null;
    }

    const enrichment = mapDetailToEnrichment(tmdbId, resolvedType, detailEn, detailSw);
    tmdbCache[key] = enrichment;
    scheduleFlush();
    return enrichment;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, work);
  return work;
}

export async function lookupTmdb(
  rawTitle: string,
  preferredType: 'movie' | 'tv',
  year?: string,
  originalTitleFallback?: string
): Promise<TmdbEnrichment | null> {
  loadCacheOnce();
  if (!isTmdbConfigured()) return null;

  const cleanPrimary = sanitizeSearchTitle(rawTitle);
  const cleanOrig = originalTitleFallback ? sanitizeSearchTitle(originalTitleFallback) : '';
  const candidates = [cleanPrimary, cleanOrig].filter(
    (c, idx, arr) => c.length >= 2 && arr.indexOf(c) === idx
  );
  if (candidates.length === 0) return null;

  const cacheKey = makeKey(candidates[0], preferredType, year);
  const existing = tmdbCache[cacheKey];
  if (existing && (existing.fullDetails || existing.notFound)) {
    if (!existing.notFound || Date.now() - existing.updatedAt < 6 * 3600_000) {
      return existing.notFound ? null : existing;
    }
  }

  const inflightPromise = inflight.get(cacheKey);
  if (inflightPromise) return inflightPromise;

  const work = (async (): Promise<TmdbEnrichment | null> => {
    let foundHit: any = null;
    let resolvedType: 'movie' | 'tv' = preferredType;

    for (const candidate of candidates) {
      for (const tryType of [preferredType, preferredType === 'tv' ? 'movie' : 'tv'] as const) {
        const searchEndpoint = tryType === 'tv' ? '/search/tv' : '/search/movie';
        const yearParam =
          year && /^\d{4}$/.test(year) && tryType === preferredType
            ? tryType === 'tv'
              ? `&first_air_date_year=${year}`
              : `&year=${year}`
            : '';

        const searchData = await tmdbFetchJson(
          `${searchEndpoint}?query=${encodeURIComponent(candidate)}&language=en-US&include_adult=false${yearParam}`
        );
        foundHit = pickBestHit(searchData?.results, year);

        if (!foundHit && yearParam) {
          const retry = await tmdbFetchJson(
            `${searchEndpoint}?query=${encodeURIComponent(candidate)}&language=en-US&include_adult=false`
          );
          foundHit = pickBestHit(retry?.results, year);
        }

        if (foundHit?.id) {
          resolvedType = tryType;
          break;
        }
      }
      if (foundHit?.id) break;
    }

    if (!foundHit?.id) {
      tmdbCache[cacheKey] = {
        tmdbId: 0,
        tmdbType: preferredType,
        notFound: true,
        updatedAt: Date.now(),
      };
      scheduleFlush();
      return null;
    }

    const id = Number(foundHit.id);
    const [detailEn, detailSw] = await Promise.all([
      tmdbFetchJson(`/${resolvedType}/${id}?language=en-US&append_to_response=credits,videos`),
      tmdbFetchJson(`/${resolvedType}/${id}?language=sw-TZ`),
    ]);

    const enrichment = mapDetailToEnrichment(id, resolvedType, detailEn, detailSw, foundHit);
    for (const c of candidates) {
      tmdbCache[makeKey(c, preferredType, year)] = enrichment;
    }
    tmdbCache[makeIdKey(id, resolvedType)] = enrichment;
    scheduleFlush();
    return enrichment;
  })().finally(() => {
    inflight.delete(cacheKey);
  });

  inflight.set(cacheKey, work);
  return work;
}

function mergeEnrichment(item: VodItem, e: TmdbEnrichment): VodItem {
  const shouldUseTmdbTitle =
    Boolean(e.title) &&
    !containsChinese(e.title) &&
    (containsChinese(item.title) || !item.translated);

  return {
    ...item,
    tmdbId: e.tmdbId || item.tmdbId,
    tmdbType: e.tmdbType || item.tmdbType,
    originalTitle: item.originalTitle || item.title,
    title: shouldUseTmdbTitle && e.title ? e.title : item.title,
    titleSw: item.titleSw || e.titleSw,
    translated: Boolean(item.translated || shouldUseTmdbTitle),
    posterUrl: e.posterUrl || item.posterUrl,
    backdropUrl: e.backdropUrl || item.backdropUrl || e.posterUrl || item.posterUrl,
    tagline: e.tagline || item.tagline,
    synopsis:
      item.synopsis && !containsChinese(item.synopsis)
        ? item.synopsis
        : e.overview || item.synopsis,
    synopsisSw: item.synopsisSw || e.overviewSw,
    rating: e.rating || item.rating,
    voteCount: e.voteCount || item.voteCount,
    year: item.year || e.year,
    duration: e.duration || item.duration,
    status: e.status || item.status,
    genres: e.genres && e.genres.length > 0 ? e.genres : item.genres,
    genre: e.genres?.[0] || item.genre,
    countries: e.countries && e.countries.length > 0 ? e.countries : item.countries,
    area: e.countries?.[0] || item.area,
    cast: e.cast && e.cast.length > 0 ? e.cast : item.cast,
    trailerUrl: e.trailerUrl || item.trailerUrl,
  };
}

export function applyCachedTmdb(item: VodItem): VodItem {
  loadCacheOnce();
  if (item.isAdult || item.ageRating === '18+') return item;
  const preferredType: 'movie' | 'tv' =
    item.contentType === 'movie' || item.kind === 'movie' ? 'movie' : 'tv';

  if (item.tmdbId) {
    const byId = tmdbCache[makeIdKey(item.tmdbId, preferredType)];
    if (byId && !byId.notFound) return mergeEnrichment(item, byId);
  }

  const cleanTitle = sanitizeSearchTitle(item.title);
  if (cleanTitle) {
    const cached = tmdbCache[makeKey(cleanTitle, preferredType, item.year)];
    if (cached && !cached.notFound) return mergeEnrichment(item, cached);
  }

  if (item.originalTitle && item.originalTitle !== item.title) {
    const cleanOrig = sanitizeSearchTitle(item.originalTitle);
    if (cleanOrig) {
      const cachedOrig = tmdbCache[makeKey(cleanOrig, preferredType, item.year)];
      if (cachedOrig && !cachedOrig.notFound) return mergeEnrichment(item, cachedOrig);
    }
  }

  return item;
}

export async function enrichVodItemWithTmdb(item: VodItem): Promise<VodItem> {
  if (!isTmdbConfigured() || item.isAdult || item.ageRating === '18+') {
    return item;
  }
  const preferredType: 'movie' | 'tv' =
    item.contentType === 'movie' || item.kind === 'movie' ? 'movie' : 'tv';

  if (item.tmdbId) {
    const byId = await lookupTmdbById(item.tmdbId, preferredType);
    if (byId) return mergeEnrichment(item, byId);
  }

  const enrichment = await lookupTmdb(
    item.title,
    preferredType,
    item.year,
    item.originalTitle
  );
  if (!enrichment) return item;
  return mergeEnrichment(item, enrichment);
}

/**
 * Fast bounded parallel TMDB card enrichment for rails, catalog pages, and search results.
 * Fetches real English titles and real TMDB posters for items missing them.
 */
export async function enrichItemsWithTmdbBatch(
  items: VodItem[],
  opts: { budgetMs?: number; concurrency?: number; maxItems?: number } = {}
): Promise<VodItem[]> {
  loadCacheOnce();
  const hydrated = items.map(applyCachedTmdb);
  if (!isTmdbConfigured()) return hydrated;

  const budgetMs = opts.budgetMs ?? 3500;
  const concurrency = opts.concurrency ?? 6;
  const maxItems = opts.maxItems ?? 24;

  const targets = hydrated
    .map((it, idx) => ({ it, idx }))
    .filter(
      ({ it }) =>
        !it.isAdult &&
        it.ageRating !== '18+' &&
        (!isTmdbPoster(it.posterUrl) || containsChinese(it.title))
    )
    .slice(0, maxItems);

  if (targets.length === 0) return hydrated;

  const results = [...hydrated];
  const deadline = Date.now() + budgetMs;
  let cursor = 0;

  const worker = async () => {
    while (cursor < targets.length && Date.now() < deadline) {
      const current = targets[cursor++];
      if (!current) break;
      const { it, idx } = current;
      const preferredType: 'movie' | 'tv' =
        it.contentType === 'movie' || it.kind === 'movie' ? 'movie' : 'tv';
      const enrichment = await searchTmdbFast(
        it.title,
        preferredType,
        it.year,
        it.originalTitle
      );
      if (enrichment) {
        results[idx] = mergeEnrichment(it, enrichment);
      }
    }
  };

  const workers = Array.from(
    { length: Math.min(concurrency, targets.length) },
    () => worker()
  );
  await Promise.all(workers);

  return results;
}
