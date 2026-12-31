import React, { useEffect, useState, useCallback, useLayoutEffect, useRef } from 'react';
import {
  Play,
  Star,
  Film,
  Tv,
  Smartphone,
  Sparkles,
  Flame,
  RefreshCw,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Bookmark,
  Check,
  Info,
  Search,
  ExternalLink,
  X,
} from 'lucide-react';
import type { VodItem, VodRailsResponse, VodTabFilter } from '../types/vod.ts';
import {
  fetchVodCatalog,
  fetchVodRails,
  getSavedScrollPosition,
  isInMyList,
  saveScrollPosition,
  toggleMyList,
} from '../lib/vodApi.ts';

interface VodCatalogPageProps {
  contentType: VodTabFilter;
  onSelectItem: (item: VodItem, returnTab: string) => void;
  onPlayItem?: (item: VodItem, returnTab: string) => void;
}

const SECTION_META: Record<
  VodTabFilter,
  {
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    portrait: boolean;
  }
> = {
  all: {
    title: 'Discover',
    subtitle: 'Movies, Series, Short Dramas & Anime.',
    icon: Film,
    portrait: false,
  },
  movie: {
    title: 'Movies',
    subtitle: 'Full-length action, drama, thriller, and latest cinema.',
    icon: Film,
    portrait: false,
  },
  series: {
    title: 'Series & K-Dramas',
    subtitle: 'Multi-episode dramas and trending shows ready to binge.',
    icon: Tv,
    portrait: false,
  },
  short_drama: {
    title: 'Short Dramas',
    subtitle: 'Fast-paced 9:16 modern, romance, and costume mini-series.',
    icon: Smartphone,
    portrait: true,
  },
  anime: {
    title: 'Animation & Anime',
    subtitle: 'Japanese anime, Chinese donghua, and animated feature films.',
    icon: Sparkles,
    portrait: false,
  },
  midnight: {
    title: 'Midnight (18+)',
    subtitle: 'Mature dramas and 18+ rated titles. Verified locally on this device.',
    icon: Flame,
    portrait: false,
  },
};

function PosterMedia({
  src,
  alt,
  className,
  fallbackIcon: FallbackIcon = Film,
}: {
  src?: string;
  alt: string;
  className?: string;
  fallbackIcon?: React.ComponentType<{ className?: string }>;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-[#1b1b29] via-[#12121A] to-[#1a0f18]">
        <FallbackIcon className="w-7 h-7 text-slate-500 mb-2" />
        <span className="text-[11px] font-medium text-slate-400 line-clamp-2">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

function RailPosterCard({
  item,
  portrait,
  rank,
  fallbackIcon,
  onClick,
}: {
  item: VodItem;
  portrait?: boolean;
  rank?: number;
  fallbackIcon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative text-left shrink-0 snap-start cursor-pointer flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F41E83] rounded-xl ${
        rank ? 'w-[175px] sm:w-[198px] pl-6' : portrait ? 'w-[148px] sm:w-[170px]' : 'w-[152px] sm:w-[180px]'
      }`}
    >
      {rank !== undefined && (
        <span
          aria-hidden="true"
          className="absolute left-0 bottom-10 z-0 text-[80px] font-black leading-none text-white/15 select-none pointer-events-none tabular-nums"
          style={{ WebkitTextStroke: '1.5px rgba(255,255,255,0.28)' }}
        >
          {rank}
        </span>
      )}
      <div
        className={`relative z-10 w-full rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.07] group-hover:border-[#F41E83]/60 transition duration-200 group-hover:-translate-y-0.5 ${
          portrait || item.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
        }`}
      >
        <PosterMedia
          src={item.posterUrl}
          alt={item.title}
          fallbackIcon={fallbackIcon}
          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/85 via-transparent to-transparent pointer-events-none" />
        {(item.ageRating === '18+' || item.episodes.length > 1) && (
          <span
            className={`absolute top-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-bold text-white tabular-nums ${
              item.ageRating === '18+' ? 'bg-[#F41E83]' : 'bg-black/75'
            }`}
          >
            {item.ageRating === '18+' ? '18+' : `${item.episodes.length} Ep`}
          </span>
        )}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition duration-200 bg-black/35">
          <div className="w-10 h-10 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
            <Play className="w-4 h-4 fill-white ml-0.5" />
          </div>
        </div>
      </div>
      <div className="relative z-10 pt-2 space-y-0.5">
        <p className="text-xs sm:text-[13px] font-semibold text-white truncate group-hover:text-[#F41E83] transition">
          {item.title}
        </p>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate tabular-nums">
          {item.year && <span>{item.year}</span>}
          {item.year && <span aria-hidden="true">·</span>}
          <span className="truncate">{item.genre}</span>
          {item.rating ? (
            <span className="ml-auto inline-flex items-center gap-0.5 text-amber-300 font-semibold shrink-0">
              <Star className="w-2.5 h-2.5 fill-amber-300" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function VerticalGridCard({
  item,
  portrait,
  fallbackIcon,
  onClick,
}: {
  item: VodItem;
  portrait?: boolean;
  fallbackIcon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cv-auto group text-left flex flex-col cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F41E83] rounded-xl"
    >
      <div
        className={`relative w-full rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.07] group-hover:border-[#F41E83]/60 transition duration-200 group-hover:-translate-y-0.5 ${
          portrait || item.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
        }`}
      >
        <PosterMedia
          src={item.posterUrl}
          alt={item.title}
          fallbackIcon={fallbackIcon}
          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/80 via-transparent to-transparent pointer-events-none" />
        {(item.ageRating === '18+' || item.episodes.length > 1) && (
          <span
            className={`absolute top-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-bold text-white tabular-nums ${
              item.ageRating === '18+' ? 'bg-[#F41E83]' : 'bg-black/75'
            }`}
          >
            {item.ageRating === '18+' ? '18+' : `${item.episodes.length} Ep`}
          </span>
        )}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition duration-200 bg-black/35">
          <div className="w-10 h-10 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
            <Play className="w-4 h-4 fill-white ml-0.5" />
          </div>
        </div>
      </div>

      <div className="pt-2 space-y-0.5 min-w-0">
        <h3 className="text-xs sm:text-[13px] font-semibold text-white truncate group-hover:text-[#F41E83] transition">
          {item.title}
        </h3>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate tabular-nums">
          {item.year && <span>{item.year}</span>}
          {item.year && item.genre && <span aria-hidden="true">·</span>}
          <span className="truncate">{item.genre}</span>
          {item.rating ? (
            <span className="ml-auto inline-flex items-center gap-0.5 text-amber-300 font-semibold shrink-0">
              <Star className="w-2.5 h-2.5 fill-amber-300" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function RailSection({
  title,
  items,
  portrait,
  ranked,
  fallbackIcon,
  onSelect,
}: {
  title: string;
  items: VodItem[];
  portrait?: boolean;
  ranked?: boolean;
  fallbackIcon?: React.ComponentType<{ className?: string }>;
  onSelect: (item: VodItem) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  if (!items || items.length === 0) return null;

  const nudge = (dir: number) => {
    ref.current?.scrollBy({ left: dir * 640, behavior: 'smooth' });
  };

  return (
    <section className="space-y-3 group/rail">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base sm:text-xl font-bold text-white tracking-tight">{title}</h2>
        <div className="hidden sm:flex items-center gap-1 opacity-70 group-hover/rail:opacity-100 transition">
          <button
            type="button"
            onClick={() => nudge(-1)}
            aria-label={`Scroll ${title} left`}
            className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => nudge(1)}
            aria-label={`Scroll ${title} right`}
            className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={ref}
        className="flex gap-3.5 sm:gap-4 overflow-x-auto pb-2 snap-x snap-mandatory scrollbar-none"
      >
        {items.map((item, i) => (
          <RailPosterCard
            key={`${title}-${item.id}`}
            item={item}
            portrait={portrait}
            rank={ranked ? i + 1 : undefined}
            fallbackIcon={fallbackIcon}
            onClick={() => onSelect(item)}
          />
        ))}
      </div>
    </section>
  );
}

export const VodCatalogPage: React.FC<VodCatalogPageProps> = ({
  contentType,
  onSelectItem,
  onPlayItem,
}) => {
  const meta = SECTION_META[contentType] || SECTION_META.movie;
  const Icon = meta.icon;
  const scrollKey = `vod:${contentType}`;
  const returnTab =
    contentType === 'short_drama' ? 'shorts' : contentType === 'movie' ? 'movies' : contentType;

  const catalogAnchorRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  const [rails, setRails] = useState<VodRailsResponse | null>(null);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroSaved, setHeroSaved] = useState(false);

  const [items, setItems] = useState<VodItem[]>([]);
  const [genres, setGenres] = useState<string[]>(['All']);
  const [countries, setCountries] = useState<string[]>(['All']);
  const [languages, setLanguages] = useState<string[]>(['All']);
  const [years, setYears] = useState<string[]>(['All']);

  const [selectedGenre, setSelectedGenre] = useState('All');
  const [selectedCountry, setSelectedCountry] = useState('All');
  const [selectedLanguage, setSelectedLanguage] = useState('All');
  const [selectedYear, setSelectedYear] = useState('All');
  const [filterQuery, setFilterQuery] = useState('');

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [serverTotal, setServerTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFiltering =
    selectedGenre !== 'All' ||
    selectedCountry !== 'All' ||
    selectedLanguage !== 'All' ||
    selectedYear !== 'All' ||
    filterQuery.trim().length > 0;

  const heroItems = rails?.hero || [];
  const activeHero = heroItems[heroIdx] || items[0];

  useEffect(() => {
    setHeroSaved(activeHero ? isInMyList(activeHero.id) : false);
  }, [activeHero]);

  useEffect(() => {
    if (isFiltering || heroItems.length <= 1) return;
    const timer = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % heroItems.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [isFiltering, heroItems.length]);

  const loadCatalog = useCallback(
    async (
      nextPage: number,
      append: boolean,
      filters: { genre: string; country: string; language: string; year: string; q: string },
      signal?: AbortSignal
    ) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchVodCatalog({
          contentType,
          genre: filters.genre,
          country: filters.country,
          language: filters.language,
          year: filters.year,
          q: filters.q,
          page: nextPage,
          limit: 60,
          signal,
        });
        if (!res.success) throw new Error('Could not load catalog');
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((it) => it.id));
          return [...prev, ...res.items.filter((it) => !seen.has(it.id))];
        });
        setGenres(res.genres?.length ? res.genres : ['All']);
        setCountries(res.countries?.length ? res.countries : ['All']);
        setLanguages(res.languages?.length ? res.languages : ['All']);
        setYears(res.years?.length ? res.years : ['All']);
        setPage(res.page);
        setTotalPages(res.totalPages);
        setTotal(res.total);
        if (res.workerMeta?.totalServerItems) setServerTotal(res.workerMeta.totalServerItems);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setError('Unable to load the catalog right now. Please try again.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [contentType]
  );

  // Reset filters and fetch both highlight rails + first 60 vertical posters on tab change
  const prevTabRef = useRef<VodTabFilter>(contentType);
  useEffect(() => {
    setHeroIdx(0);
    setSelectedGenre('All');
    setSelectedCountry('All');
    setSelectedLanguage('All');
    setSelectedYear('All');
    setFilterQuery('');
    setPage(1);
    setRails(null);

    const controller = new AbortController();
    fetchVodRails(contentType, controller.signal)
      .then((res) => {
        if (res.success) {
          setRails(res);
          setTotal((prev) => (prev > 0 ? prev : res.total));
          if (res.serverTotal) setServerTotal(res.serverTotal);
        }
      })
      .catch(() => {});

    void loadCatalog(
      1,
      false,
      { genre: 'All', country: 'All', language: 'All', year: 'All', q: '' },
      controller.signal
    );
    return () => controller.abort();
  }, [contentType, loadCatalog]);

  // Refetch vertical grid only when user changes filters on the active tab
  const didMountFilterRef = useRef(false);
  useEffect(() => {
    if (!didMountFilterRef.current) {
      didMountFilterRef.current = true;
      prevTabRef.current = contentType;
      return;
    }
    if (prevTabRef.current !== contentType) {
      prevTabRef.current = contentType;
      return;
    }
    const controller = new AbortController();
    const delay = filterQuery ? 260 : 0;
    const t = setTimeout(() => {
      void loadCatalog(
        1,
        false,
        {
          genre: selectedGenre,
          country: selectedCountry,
          language: selectedLanguage,
          year: selectedYear,
          q: filterQuery,
        },
        controller.signal
      );
    }, delay);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [contentType, selectedGenre, selectedCountry, selectedLanguage, selectedYear, filterQuery, loadCatalog]);

  // Auto-load next 60 vertical posters as user scrolls down
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || loading || loadingMore || page >= totalPages || error) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadCatalog(page + 1, true, {
            genre: selectedGenre,
            country: selectedCountry,
            language: selectedLanguage,
            year: selectedYear,
            q: filterQuery,
          });
        }
      },
      { rootMargin: '650px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    loading,
    loadingMore,
    page,
    totalPages,
    error,
    selectedGenre,
    selectedCountry,
    selectedLanguage,
    selectedYear,
    filterQuery,
    loadCatalog,
  ]);

  // Restore scroll position on Back navigation
  useLayoutEffect(() => {
    if (loading) return;
    const savedY = getSavedScrollPosition(scrollKey);
    if (savedY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    }
  }, [loading, scrollKey]);

  const openDetails = (item: VodItem) => {
    saveScrollPosition(scrollKey, window.scrollY);
    onSelectItem(item, returnTab);
  };

  const openPlayer = (item: VodItem) => {
    saveScrollPosition(scrollKey, window.scrollY);
    if (onPlayItem) onPlayItem(item, returnTab);
    else onSelectItem(item, returnTab);
  };

  const clearFilters = () => {
    setSelectedGenre('All');
    setSelectedCountry('All');
    setSelectedLanguage('All');
    setSelectedYear('All');
    setFilterQuery('');
  };

  const scrollToVerticalWall = () => {
    catalogAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      {/* FULL-BLEED CINEMATIC HERO SPOTLIGHT */}
      {!isFiltering && activeHero && (
        <section className="relative w-full min-h-[390px] sm:min-h-[480px] overflow-hidden border-b border-white/[0.06] flex items-end">
          {(activeHero.backdropUrl || activeHero.posterUrl) && (
            <img
              key={activeHero.id}
              src={activeHero.backdropUrl || activeHero.posterUrl}
              alt={activeHero.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-55 transition-opacity duration-500"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F] via-[#0A0A0F]/45 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0F] via-[#0A0A0F]/70 to-transparent" />

          <div className="relative z-10 w-full max-w-[1680px] mx-auto px-4 sm:px-8 pb-9 sm:pb-12 pt-16 space-y-5">
            <div className="max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-200 tabular-nums">
                <span className="text-[#F41E83] font-bold">{meta.title}</span>
                {activeHero.year && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.year}</span>
                  </>
                )}
                {activeHero.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.genre}</span>
                  </>
                )}
                {activeHero.area && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.area}</span>
                  </>
                )}
                {activeHero.rating ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <Star className="w-3.5 h-3.5 fill-amber-300" />
                      {activeHero.rating.toFixed(1)}
                    </span>
                  </>
                ) : null}
              </div>

              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-[1.05] text-balance">
                {activeHero.title}
              </h1>

              {activeHero.synopsis && (
                <p className="text-xs sm:text-[15px] text-slate-200 line-clamp-3 leading-relaxed max-w-xl">
                  {activeHero.synopsis}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => openPlayer(activeHero)}
                  className="min-h-[44px] px-5 sm:px-6 py-2.5 rounded-xl neli-neon-gradient neli-neon-glow hover:brightness-110 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Watch Now</span>
                </button>

                <button
                  type="button"
                  onClick={() => setHeroSaved(toggleMyList(activeHero))}
                  className={`min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl border font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition backdrop-blur-sm cursor-pointer whitespace-nowrap shrink-0 ${
                    heroSaved
                      ? 'bg-[#F41E83] border-[#F41E83] text-white'
                      : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                  }`}
                >
                  {heroSaved ? <Check className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                  <span>{heroSaved ? 'Saved' : 'My List'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openDetails(activeHero)}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/12 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Info className="w-4 h-4" />
                  <span>Details</span>
                </button>

                {activeHero.trailerUrl && (
                  <a
                    href={activeHero.trailerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-transparent hover:bg-white/10 text-slate-200 font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Trailer</span>
                  </a>
                )}
              </div>
            </div>

            {/* Carousel Controls */}
            {heroItems.length > 1 && (
              <div className="flex items-center justify-between gap-4 pt-1">
                <div className="flex items-center gap-1.5">
                  {heroItems.map((h, i) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setHeroIdx(i)}
                      aria-label={`Slide ${i + 1}`}
                      className={`h-1 rounded-full transition-all cursor-pointer ${
                        i === heroIdx
                          ? 'w-8 neli-neon-gradient'
                          : 'w-3 bg-white/30 hover:bg-white/55'
                      }`}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => setHeroIdx((heroIdx - 1 + heroItems.length) % heroItems.length)}
                    aria-label="Previous featured"
                    className="ml-2 w-8 h-8 rounded-full bg-black/50 border border-white/15 text-white flex items-center justify-center hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeroIdx((heroIdx + 1) % heroItems.length)}
                    aria-label="Next featured"
                    className="w-8 h-8 rounded-full bg-black/50 border border-white/15 text-white flex items-center justify-center hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={scrollToVerticalWall}
                  className="px-3.5 py-2 rounded-lg bg-[#12121A]/85 hover:bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                >
                  <span>All {total > 0 ? total.toLocaleString() : meta.title}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#F41E83]" />
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-7 space-y-9">
        {/* TOP 2 CURATED HORIZONTAL RAILS */}
        {!isFiltering && rails && (
          <div className="space-y-8">
            <RailSection
              title="Recommended For You"
              items={rails.recommended}
              portrait={meta.portrait}
              fallbackIcon={Icon}
              onSelect={openPlayer}
            />
            <RailSection
              title="Most Watched"
              items={rails.mostWatched}
              portrait={meta.portrait}
              ranked
              fallbackIcon={Icon}
              onSelect={openPlayer}
            />
          </div>
        )}

        {/* ENDLESS VERTICAL POSTER WALL — ALL THE WAY DOWN */}
        <section ref={catalogAnchorRef} className="space-y-5 scroll-mt-20 pt-2 border-t border-white/[0.06]">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pt-3">
            <div className="space-y-1">
              <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                {isFiltering ? `Filtered ${meta.title}` : `All ${meta.title}`}
              </h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {total.toLocaleString()} titles available
                {items.length > 0 ? ` · Showing ${items.length.toLocaleString()}` : ''}
                {serverTotal > 0 ? ` · ${serverTotal.toLocaleString()} searchable` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:flex-none sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder={`Search ${meta.title.toLowerCase()}...`}
                  className="w-full min-h-[40px] pl-9 pr-8 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-[#F41E83]"
                />
                {filterQuery && (
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={selectedCountry}
                onChange={(e) => setSelectedCountry(e.target.value)}
                aria-label="Filter by country"
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
              >
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All Countries' : c}
                  </option>
                ))}
              </select>

              <select
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                aria-label="Filter by audio language"
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
              >
                {languages.map((l) => (
                  <option key={l} value={l}>
                    {l === 'All' ? 'All Audio' : l.toUpperCase()}
                  </option>
                ))}
              </select>

              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                aria-label="Filter by year"
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y === 'All' ? 'All Years' : y}
                  </option>
                ))}
              </select>

              {isFiltering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Genre Filter Row */}
          {genres.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {genres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGenre(g)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    selectedGenre === g
                      ? 'bg-[#F41E83] text-white'
                      : 'bg-[#12121A] text-slate-300 border border-white/[0.07] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {g === 'All' ? 'All Genres' : g}
                </button>
              ))}
            </div>
          )}

          {/* DENSE VERTICAL POSTER GRID */}
          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-3.5 sm:gap-4">
              {Array.from({ length: 21 }).map((_, i) => (
                <div
                  key={`gsk-${i}`}
                  className={`rounded-xl bg-[#12121A] animate-pulse ${
                    meta.portrait ? 'aspect-[9/16]' : 'aspect-[2/3]'
                  }`}
                />
              ))}
            </div>
          ) : error ? (
            <div className="py-16 text-center rounded-2xl bg-[#12121A] border border-white/[0.08] space-y-3">
              <p className="text-sm text-slate-300">{error}</p>
              <button
                type="button"
                onClick={() =>
                  void loadCatalog(1, false, {
                    genre: selectedGenre,
                    country: selectedCountry,
                    language: selectedLanguage,
                    year: selectedYear,
                    q: filterQuery,
                  })
                }
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#F41E83] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center rounded-2xl bg-[#12121A] border border-white/[0.08] space-y-3">
              <Icon className="w-9 h-9 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">No titles match these filters</p>
              {isFiltering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-3.5 sm:gap-4">
                {items.map((item) => (
                  <VerticalGridCard
                    key={item.id}
                    item={item}
                    portrait={meta.portrait}
                    fallbackIcon={Icon}
                    onClick={() => openPlayer(item)}
                  />
                ))}
              </div>

              {/* Infinite scroll sentinel + manual Load More button */}
              {page < totalPages && (
                <div ref={loadMoreSentinelRef} className="flex flex-col items-center gap-3 pt-6">
                  {loadingMore && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-3.5 sm:gap-4 w-full pb-2">
                      {Array.from({ length: 7 }).map((_, i) => (
                        <div
                          key={`msk-${i}`}
                          className={`rounded-xl bg-[#12121A] animate-pulse ${
                            meta.portrait ? 'aspect-[9/16]' : 'aspect-[2/3]'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() =>
                      void loadCatalog(page + 1, true, {
                        genre: selectedGenre,
                        country: selectedCountry,
                        language: selectedLanguage,
                        year: selectedYear,
                        q: filterQuery,
                      })
                    }
                    className="min-h-[44px] px-7 py-2.5 rounded-xl bg-[#12121A] hover:bg-[#F41E83] border border-white/10 hover:border-[#F41E83] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition disabled:opacity-60 cursor-pointer tabular-nums"
                  >
                    <ChevronDown className="w-4 h-4" />
                    <span>
                      {loadingMore
                        ? 'Loading more titles...'
                        : `Load More (${(total - items.length).toLocaleString()} remaining)`}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
