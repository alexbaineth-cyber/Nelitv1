export type VodContentType = 'movie' | 'series' | 'short_drama' | 'anime';

export type VodTabFilter = 'all' | VodContentType | 'midnight';

export type CaptionLangCode =
  | 'en'
  | 'sw'
  | 'fr'
  | 'es'
  | 'pt'
  | 'ar'
  | 'zh'
  | 'hi'
  | 'ko'
  | 'de';

export interface VodEpisode {
  id: string;
  title: string;
  episodeNumber: number;
  seasonNumber: number;
  streamUrl: string;
  backupUrls?: string[];
  format: 'hls' | 'mp4' | 'unknown';
}

export interface VodSeason {
  seasonNumber: number;
  label: string;
  episodes: VodEpisode[];
}

export interface VodCastMember {
  name: string;
  character?: string;
  profileUrl?: string;
}

export interface VodItem {
  id: string;
  sourceId: string;
  source: 'github' | 'worker' | 'hongniu';
  contentType: VodContentType;
  kind?: 'movie' | 'series';
  title: string;
  originalTitle?: string;
  titleSw?: string;
  synopsis?: string;
  originalSynopsis?: string;
  synopsisSw?: string;
  posterUrl?: string;
  backdropUrl?: string;
  year?: string;
  rating?: number;
  voteCount?: number;
  tagline?: string;
  genres: string[];
  genre: string;
  ageRating?: string;
  isAdult?: boolean;
  aspectRatio?: '16:9' | '9:16' | '2:3';
  area?: string;
  countries?: string[];
  language?: string;
  remarks?: string;
  duration?: string;
  status?: string;
  trailerUrl?: string;
  tmdbId?: number;
  tmdbType?: 'movie' | 'tv';
  cast?: VodCastMember[];
  episodes: VodEpisode[];
  seasons?: VodSeason[];
  streamUrl: string;
  updatedAt?: string;
  translated?: boolean;
}

export interface VodCatalogResponse {
  success: boolean;
  items: VodItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  genres: string[];
  countries?: string[];
  languages?: string[];
  years?: string[];
  sources: {
    github: number;
    worker: number;
    hongniu: number;
  };
  workerMeta?: {
    totalItems: number;
    totalArchivedItems: number;
    totalServerItems: number;
    totalShards: number;
    generatedAt?: string;
  };
  shardsLoaded?: number;
  stale?: boolean;
}

export interface VodRailsResponse {
  success: boolean;
  contentType: string;
  hero: VodItem[];
  recommended: VodItem[];
  mostWatched: VodItem[];
  recentlyAdded: VodItem[];
  topOfWeek: VodItem[];
  genreRows: Array<{
    genre: string;
    items: VodItem[];
  }>;
  total: number;
  serverTotal?: number;
}

export interface VodSearchResponse {
  success: boolean;
  query: string;
  contentType: string;
  genre: string;
  items: VodItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  liveTvMatches?: Array<{
    id: string;
    name: string;
    slug?: string;
    thumbnailUrl?: string;
    category: string[];
    description?: string;
    isAzam?: boolean;
  }>;
  degraded?: boolean;
  stale?: boolean;
}

export interface CaptionLangOption {
  code: CaptionLangCode;
  label: string;
}

export const CAPTION_LANGUAGES: CaptionLangOption[] = [
  { code: 'en', label: 'English' },
  { code: 'sw', label: 'Kiswahili' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'pt', label: 'Português' },
  { code: 'ar', label: 'العربية' },
  { code: 'zh', label: '中文' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'ko', label: '한국어' },
  { code: 'de', label: 'Deutsch' },
];
