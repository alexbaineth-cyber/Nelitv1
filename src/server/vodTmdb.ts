import fs from 'node:fs';
import path from 'node:path';
import type { VodCastMember, VodItem } from '../types/vod.ts';
import { containsChinese } from './vodTranslation.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const TMDB_CACHE_PATH = path.join(DATA_DIR, 'vod-tmdb.json');
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_POSTER = 'https://image.tmdb.org/t/p/w500';
const TMDB_IMG_BACKDROP = 'https://image.tmdb.org/t/p/w1280';

export interface TmdbEnrichment {
  tmdbId: number;
  tmdbType: 'movie' | 'tv';
  title?: string;
  titleSw?: string;
  overview?: string;
  overviewSw?: string;
  posterUrl?: string;
  backdropUrl?: string;
  year?: string;
  rating?: number;
  genres?: string[];
  cast?: VodCastMember[];
  trailerUrl?: string;
  notFound?: boolean;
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
    if (entries.length > 4000) {
      entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
      tmdbCache = Object.fromEntries(entries.slice(0, 3200));
    }
    fs.promises.writeFile(TMDB_CACHE_PATH, JSON.stringify(tmdbCache), 'utf-8').catch(() => {});
  }, 1500);
}

function makeKey(title: string, type: 'movie' | 'tv', year?: string): string {
  const clean = title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  return `${type}:${clean}:${year || ''}`;
}

async function tmdbFetchJson(endpoint: string, timeoutMs = 4500): Promise<any | null> {
  if (Date.now() < circuitUntil) return null;
  const key = getApiKey();
  if (!key) return null;

  const sep = endpoint.includes('?') ? '&' : '?';
  const url = `${TMDB_API_BASE}${endpoint}${sep}api_key=${encodeURIComponent(key)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (resp.status === 429 || resp.status >= 500) {
      circuitUntil = Date.now() + 30_000;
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

export async function lookupTmdb(
  rawTitle: string,
  preferredType: 'movie' | 'tv',
  year?: string
): Promise<TmdbEnrichment | null> {
  loadCacheOnce();
  if (!isTmdbConfigured()) return null;

  const cleanTitle = rawTitle
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(hd|4k|1080p|720p|cam|ts|sub|dub|eng|season\s*\d+|s\d{1,2})\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanTitle || cleanTitle.length < 2) return null;
  if (containsChinese(cleanTitle) && cleanTitle.length > 24) return null;

  const cacheKey = makeKey(cleanTitle, preferredType, year);
  const existing = tmdbCache[cacheKey];
  if (existing) {
    // Re-check notFound entries after 24h
    if (!existing.notFound || Date.now() - existing.updatedAt < 86_400_000) {
      return existing.notFound ? null : existing;
    }
  }

  const inflightPromise = inflight.get(cacheKey);
  if (inflightPromise) return inflightPromise;

  const work = (async (): Promise<TmdbEnrichment | null> => {
    const searchEndpoint =
      preferredType === 'tv' ? '/search/tv' : '/search/movie';
    const yearParam =
      year && /^\d{4}$/.test(year)
        ? preferredType === 'tv'
          ? `&first_air_date_year=${year}`
          : `&year=${year}`
        : '';

    let searchData = await tmdbFetchJson(
      `${searchEndpoint}?query=${encodeURIComponent(cleanTitle)}&language=en-US&include_adult=false${yearParam}`
    );

    let resolvedType: 'movie' | 'tv' = preferredType;
    let first = Array.isArray(searchData?.results) ? searchData.results[0] : null;

    // Fallback search without year or alternate type
    if (!first) {
      const altType: 'movie' | 'tv' = preferredType === 'tv' ? 'movie' : 'tv';
      const altEndpoint = altType === 'tv' ? '/search/tv' : '/search/movie';
      searchData = await tmdbFetchJson(
        `${altEndpoint}?query=${encodeURIComponent(cleanTitle)}&language=en-US&include_adult=false`
      );
      first = Array.isArray(searchData?.results) ? searchData.results[0] : null;
      if (first) resolvedType = altType;
    }

    if (!first || !first.id) {
      tmdbCache[cacheKey] = {
        tmdbId: 0,
        tmdbType: preferredType,
        notFound: true,
        updatedAt: Date.now(),
      };
      scheduleFlush();
      return null;
    }

    const id = Number(first.id);
    const [detailEn, detailSw] = await Promise.all([
      tmdbFetchJson(`/${resolvedType}/${id}?language=en-US&append_to_response=credits,videos`),
      tmdbFetchJson(`/${resolvedType}/${id}?language=sw-TZ`),
    ]);

    const posterPath = detailEn?.poster_path || first.poster_path || '';
    const backdropPath = detailEn?.backdrop_path || first.backdrop_path || '';
    const releaseDate =
      detailEn?.release_date ||
      detailEn?.first_air_date ||
      first.release_date ||
      first.first_air_date ||
      '';

    const castRaw: any[] = Array.isArray(detailEn?.credits?.cast)
      ? detailEn.credits.cast.slice(0, 10)
      : [];
    const cast: VodCastMember[] = castRaw.map((c) => ({
      name: String(c.name || '').trim(),
      character: c.character ? String(c.character).trim() : undefined,
      profileUrl: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : undefined,
    })).filter((c) => Boolean(c.name));

    const videos: any[] = Array.isArray(detailEn?.videos?.results)
      ? detailEn.videos.results
      : [];
    const trailer =
      videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      videos.find((v) => v.site === 'YouTube');
    const trailerUrl = trailer?.key
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(String(trailer.key))}`
      : undefined;

    const genres: string[] = Array.isArray(detailEn?.genres)
      ? detailEn.genres.map((g: any) => String(g.name || '').trim()).filter(Boolean)
      : [];

    const enrichment: TmdbEnrichment = {
      tmdbId: id,
      tmdbType: resolvedType,
      title: String(detailEn?.title || detailEn?.name || first.title || first.name || '').trim() || undefined,
      titleSw: String(detailSw?.title || detailSw?.name || '').trim() || undefined,
      overview: String(detailEn?.overview || first.overview || '').trim() || undefined,
      overviewSw: String(detailSw?.overview || '').trim() || undefined,
      posterUrl: posterPath ? `${TMDB_IMG_POSTER}${posterPath}` : undefined,
      backdropUrl: backdropPath ? `${TMDB_IMG_BACKDROP}${backdropPath}` : undefined,
      year: releaseDate ? String(releaseDate).slice(0, 4) : undefined,
      rating:
        typeof detailEn?.vote_average === 'number' && detailEn.vote_average > 0
          ? Number(detailEn.vote_average.toFixed(1))
          : undefined,
      genres: genres.length > 0 ? genres : undefined,
      cast: cast.length > 0 ? cast : undefined,
      trailerUrl,
      updatedAt: Date.now(),
    };

    tmdbCache[cacheKey] = enrichment;
    scheduleFlush();
    return enrichment;
  })().finally(() => {
    inflight.delete(cacheKey);
  });

  inflight.set(cacheKey, work);
  return work;
}

export function applyCachedTmdb(item: VodItem): VodItem {
  loadCacheOnce();
  if (item.isAdult || item.ageRating === '18+') return item;
  const preferredType: 'movie' | 'tv' =
    item.contentType === 'movie' || item.kind === 'movie' ? 'movie' : 'tv';
  const cleanTitle = item.title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cached = tmdbCache[makeKey(cleanTitle, preferredType, item.year)];
  if (!cached || cached.notFound) return item;

  return {
    ...item,
    tmdbId: cached.tmdbId,
    tmdbType: cached.tmdbType,
    posterUrl: cached.posterUrl || item.posterUrl,
    backdropUrl: cached.backdropUrl || item.backdropUrl || cached.posterUrl || item.posterUrl,
    synopsis: item.synopsis && !containsChinese(item.synopsis) ? item.synopsis : cached.overview || item.synopsis,
    synopsisSw: item.synopsisSw || cached.overviewSw,
    titleSw: item.titleSw || cached.titleSw,
    rating: cached.rating || item.rating,
    year: item.year || cached.year,
    genres: cached.genres && cached.genres.length > 0 ? cached.genres : item.genres,
    genre: cached.genres?.[0] || item.genre,
    cast: cached.cast || item.cast,
    trailerUrl: cached.trailerUrl || item.trailerUrl,
  };
}

export async function enrichVodItemWithTmdb(item: VodItem): Promise<VodItem> {
  if (!isTmdbConfigured() || item.isAdult || item.ageRating === '18+') {
    return item;
  }
  const preferredType: 'movie' | 'tv' =
    item.contentType === 'movie' || item.kind === 'movie' ? 'movie' : 'tv';
  const enrichment = await lookupTmdb(item.title, preferredType, item.year);
  if (!enrichment) return item;

  return {
    ...item,
    tmdbId: enrichment.tmdbId,
    tmdbType: enrichment.tmdbType,
    posterUrl: enrichment.posterUrl || item.posterUrl,
    backdropUrl:
      enrichment.backdropUrl || item.backdropUrl || enrichment.posterUrl || item.posterUrl,
    synopsis:
      item.synopsis && !containsChinese(item.synopsis)
        ? item.synopsis
        : enrichment.overview || item.synopsis,
    synopsisSw: item.synopsisSw || enrichment.overviewSw,
    titleSw: item.titleSw || enrichment.titleSw,
    rating: enrichment.rating || item.rating,
    year: item.year || enrichment.year,
    genres:
      enrichment.genres && enrichment.genres.length > 0 ? enrichment.genres : item.genres,
    genre: enrichment.genres?.[0] || item.genre,
    cast: enrichment.cast || item.cast,
    trailerUrl: enrichment.trailerUrl || item.trailerUrl,
  };
}
