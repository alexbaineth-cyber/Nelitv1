import type {
  VodCatalogResponse,
  VodItem,
  VodRailsResponse,
  VodSearchResponse,
  VodTabFilter,
} from '../types/vod.ts';

const FETCH_TIMEOUT_MS = 12_000;
const AGE_VERIFIED_STORAGE_KEY = 'nelitv_midnight_18_verified';
const MY_LIST_STORAGE_KEY = 'nelitv_vod_my_list';

// Scroll-position restoration map keyed by route/tab
const scrollPositions = new Map<string, number>();

export function saveScrollPosition(key: string, position?: number): void {
  if (typeof window === 'undefined') return;
  const value = typeof position === 'number' ? position : window.scrollY;
  scrollPositions.set(key, Math.max(0, value));
}

export function getSavedScrollPosition(key: string): number {
  return scrollPositions.get(key) ?? 0;
}

export function isMidnightAgeVerified(): boolean {
  try {
    return localStorage.getItem(AGE_VERIFIED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setMidnightAgeVerified(verified: boolean): void {
  try {
    if (verified) {
      localStorage.setItem(AGE_VERIFIED_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(AGE_VERIFIED_STORAGE_KEY);
    }
  } catch {}
}

// Local "My List" bookmarks (no login required)
export function getMyList(): VodItem[] {
  try {
    const raw = localStorage.getItem(MY_LIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VodItem[]) : [];
  } catch {
    return [];
  }
}

export function isInMyList(id: string): boolean {
  return getMyList().some((it) => it.id === id);
}

export function toggleMyList(item: VodItem): boolean {
  const current = getMyList();
  const exists = current.some((it) => it.id === item.id);
  let next: VodItem[];
  if (exists) {
    next = current.filter((it) => it.id !== item.id);
  } else {
    next = [item, ...current].slice(0, 120);
  }
  try {
    localStorage.setItem(MY_LIST_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  return !exists;
}

async function fetchJsonWithAbort<T>(
  url: string,
  externalSignal?: AbortSignal,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      throw new Error(`Request failed (${resp.status})`);
    }
    return (await resp.json()) as T;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchVodRails(
  contentType: VodTabFilter,
  signal?: AbortSignal
): Promise<VodRailsResponse> {
  return fetchJsonWithAbort<VodRailsResponse>(
    `/api/vod/rails?contentType=${encodeURIComponent(contentType)}`,
    signal,
    FETCH_TIMEOUT_MS
  );
}

export async function fetchVodCatalog(params: {
  contentType: VodTabFilter;
  genre?: string;
  country?: string;
  language?: string;
  year?: string;
  q?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<VodCatalogResponse> {
  const qs = new URLSearchParams();
  qs.set('contentType', params.contentType);
  if (params.genre && params.genre !== 'All') qs.set('genre', params.genre);
  if (params.country && params.country !== 'All') qs.set('country', params.country);
  if (params.language && params.language !== 'All') qs.set('language', params.language);
  if (params.year && params.year !== 'All') qs.set('year', params.year);
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  qs.set('page', String(params.page || 1));
  qs.set('limit', String(params.limit || 24));
  if (params.contentType === 'midnight') qs.set('includeAdult', '1');

  return fetchJsonWithAbort<VodCatalogResponse>(
    `/api/vod/catalog?${qs.toString()}`,
    params.signal,
    FETCH_TIMEOUT_MS
  );
}

export async function fetchVodItemDetail(
  id: string,
  signal?: AbortSignal
): Promise<{ success: boolean; item: VodItem; related: VodItem[] }> {
  return fetchJsonWithAbort<{ success: boolean; item: VodItem; related: VodItem[] }>(
    `/api/vod/item/${encodeURIComponent(id)}`,
    signal,
    FETCH_TIMEOUT_MS
  );
}

export async function searchGlobalCatalog(params: {
  q: string;
  contentType?: string;
  genre?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<VodSearchResponse> {
  const qs = new URLSearchParams();
  qs.set('q', params.q);
  qs.set('contentType', params.contentType || 'all');
  qs.set('genre', params.genre || 'All');
  qs.set('page', String(params.page || 1));
  qs.set('limit', String(params.limit || 30));
  qs.set('stream', '0');

  return fetchJsonWithAbort<VodSearchResponse>(
    `/api/search?${qs.toString()}`,
    params.signal,
    FETCH_TIMEOUT_MS
  );
}

export function buildStreamProxyUrl(rawUrl: string): string {
  return `/api/stream-proxy?url=${encodeURIComponent(rawUrl)}`;
}

export function buildCaptionsUrl(itemId: string, lang: string): string {
  return `/api/captions/track/${encodeURIComponent(itemId)}/${encodeURIComponent(lang)}`;
}
