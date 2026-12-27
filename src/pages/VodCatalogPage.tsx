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
  SlidersHorizontal,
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
    subtitle: 'Action, drama, thriller, and latest full-length cinema.',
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

function PosterCard({
  item,
  portrait,
  rank,
  onClick,
}: {
  item: VodItem;
  portrait?: boolean;
  rank?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group relative text-left shrink-0 cursor-pointer flex flex-col ${
        rank ? 'w-[175px] sm:w-[200px] pl-6' : portrait ? 'w-[145px] sm:w-[170px]' : 'w-[150px] sm:w-[178px]'
      }`}
    >
      {rank !== undefined && (
        <span
          aria-hidden="true"
          className="absolute left-0 bottom-10 z-0 text-[84px] font-black leading-none text-white/15 select-none pointer-events-none"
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
        {item.posterUrl ? (
          <img
            src={item.posterUrl}
            alt={item.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center p-3">
            <Film className="w-7 h-7 text-slate-600" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/85 via-transparent to-transparent" />
        {item.ageRating === '18+' ? (
          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px] font-bold">
            18+
          </span>
        ) : item.episodes.length > 1 ? (
          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold">
            {item.episodes.length} Ep
          </span>
        ) : null}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/35">
          <div className="w-10 h-10 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
            <Play className="w-4 h-4 fill-white ml-0.5" />
          </div>
        </div>
      </div>
      <div className="relative z-10 pt-2 space-y-0.5">
        <p className="text-xs sm:text-[13px] font-semibold text-white truncate group-hover:text-[#F41E83] transition">
          {item.title}
        </p>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
          {item.year && <span>{item.year}</span>}
          {item.year && <span>·</span>}
          <span className="truncate">{item.genre}</span>
          {item.rating && (
            <span className="ml-auto inline-flex items-center gap-0.5 text-amber-300 font-semibold shrink-0">
              <Star className="w-2.5 h-2.5 fill-amber-300" />
              {item.rating.toFixed(1)}
            </span>
          )}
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
  onSeeAll,
  onSelect,
}: {
  title: string;
  items: VodItem[];
  portrait?: boolean;
  ranked?: boolean;
  onSeeAll?: () => void;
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
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1 opacity-0 group-hover/rail:opacity-100 transition">
            <button
              type="button"
              onClick={() => nudge(-1)}
              aria-label={`Scroll ${title} left`}
              className="w-7 h-7 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => nudge(1)}
              aria-label={`Scroll ${title} right`}
              className="w-7 h-7 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {onSeeAll && (
            <button
              type="button"
              onClick={onSeeAll}
              className="text-xs font-semibold text-slate-400 hover:text-white transition cursor-pointer whitespace-nowrap"
            >
              See All →
            </button>
          )}
        </div>
      </div>

      <div
        ref={ref}
        className="flex gap-3.5 sm:gap-4 overflow-x-auto pb-2 scrollbar-none"
      >
        {items.map((item, i) => (
          <PosterCard
            key={`${title}-${item.id}`}
            item={item}
            portrait={portrait}
            rank={ranked ? i + 1 : undefined}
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

  const [mode, setMode] = useState<'browse' | 'grid'>('browse');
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

  const heroItems = rails?.hero || [];
  const activeHero = heroItems[heroIdx] || items[0];

  useEffect(() => {
    setHeroSaved(activeHero ? isInMyList(activeHero.id) : false);
  }, [activeHero]);

  // Auto-advance hero spotlight every 7s while browsing
  useEffect(() => {
    if (mode !== 'browse' || heroItems.length <= 1) return;
    const timer = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % heroItems.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [mode, heroItems.length]);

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
          limit: 36,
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

  // Initial load on tab change
  useEffect(() => {
    setMode('browse');
    setHeroIdx(0);
    setSelectedGenre('All');
    setSelectedCountry('All');
    setSelectedLanguage('All');
    setSelectedYear('All');
    setFilterQuery('');
    setPage(1);

    const controller = new AbortController();
    fetchVodRails(contentType, controller.signal)
      .then((res) => {
        if (res.success) {
          setRails(res);
          setTotal(res.total);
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

  // Refetch filtered grid whenever filter controls change
  useEffect(() => {
    if (mode !== 'grid') return;
    const controller = new AbortController();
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
    }, filterQuery ? 260 : 0);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [mode, selectedGenre, selectedCountry, selectedLanguage, selectedYear, filterQuery, loadCatalog]);

  // Restore exact scroll position when returning from Details/Player Back button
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

  const jumpToFilteredGrid = (genre = 'All') => {
    setSelectedGenre(genre);
    setMode('grid');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      {/* FULL-BLEED CINEMATIC HERO CAROUSEL (Browse Mode) */}
      {mode === 'browse' && activeHero && (
        <section className="relative w-full min-h-[420px] sm:min-h-[520px] overflow-hidden border-b border-white/[0.06] flex items-end">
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
          <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0F] via-[#0A0A0F]/65 to-transparent" />

          <div className="relative z-10 w-full max-w-[1680px] mx-auto px-4 sm:px-8 pb-10 sm:pb-14 pt-20 space-y-5">
            <div className="max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-200">
                <span className="text-[#F41E83]">{meta.title}</span>
                {activeHero.year && (
                  <>
                    <span>·</span>
                    <span>{activeHero.year}</span>
                  </>
                )}
                {activeHero.genre && (
                  <>
                    <span>·</span>
                    <span>{activeHero.genre}</span>
                  </>
                )}
                {activeHero.area && (
                  <>
                    <span>·</span>
                    <span>{activeHero.area}</span>
                  </>
                )}
                {activeHero.rating && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <Star className="w-3.5 h-3.5 fill-amber-300" />
                      {activeHero.rating.toFixed(1)}
                    </span>
                  </>
                )}
              </div>

              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-[1.05]">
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
                  className="px-5 sm:px-6 py-2.5 sm:py-3 rounded-xl neli-neon-gradient neli-neon-glow hover:brightness-110 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Watch Now</span>
                </button>

                {activeHero.trailerUrl && (
                  <a
                    href={activeHero.trailerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition backdrop-blur-sm"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Trailer</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => setHeroSaved(toggleMyList(activeHero))}
                  className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl border font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition backdrop-blur-sm cursor-pointer ${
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
                  className="px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-transparent hover:bg-white/10 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer"
                >
                  <Info className="w-4 h-4" />
                  <span>Details</span>
                </button>
              </div>
            </div>

            {/* Carousel Controls */}
            {heroItems.length > 1 && (
              <div className="flex items-center justify-between gap-4 pt-2">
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
                  onClick={() => jumpToFilteredGrid('All')}
                  className="px-3.5 py-2 rounded-lg bg-[#12121A]/85 hover:bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#F41E83]" />
                  <span>Browse All {total > 0 ? `(${total.toLocaleString()})` : ''}</span>
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-7 space-y-10">
        {/* BROWSE RAILS VIEW */}
        {mode === 'browse' && (
          <>
            {rails ? (
              <>
                <RailSection
                  title="Recommended For You"
                  items={rails.recommended}
                  portrait={meta.portrait}
                  onSeeAll={() => jumpToFilteredGrid('All')}
                  onSelect={openPlayer}
                />
                <RailSection
                  title="Most Watched"
                  items={rails.mostWatched}
                  portrait={meta.portrait}
                  ranked
                  onSeeAll={() => jumpToFilteredGrid('All')}
                  onSelect={openPlayer}
                />
                <RailSection
                  title="Recently Added · What's New"
                  items={rails.recentlyAdded}
                  portrait={meta.portrait}
                  onSeeAll={() => jumpToFilteredGrid('All')}
                  onSelect={openPlayer}
                />
                <RailSection
                  title="Top of the Week"
                  items={rails.topOfWeek}
                  portrait={meta.portrait}
                  onSeeAll={() => jumpToFilteredGrid('All')}
                  onSelect={openPlayer}
                />
                {rails.genreRows.map((row) => (
                  <RailSection
                    key={row.genre}
                    title={row.genre}
                    items={row.items}
                    portrait={meta.portrait}
                    onSeeAll={() => jumpToFilteredGrid(row.genre)}
                    onSelect={openPlayer}
                  />
                ))}
              </>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={`sk-${i}`} className="aspect-[2/3] rounded-xl bg-[#12121A] animate-pulse" />
                ))}
              </div>
            )}

            {/* All Titles CTA */}
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => jumpToFilteredGrid('All')}
                className="px-6 py-3 rounded-xl bg-[#12121A] hover:bg-[#F41E83] border border-white/10 hover:border-[#F41E83] text-white text-sm font-bold transition inline-flex items-center gap-2 cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>
                  Explore All {meta.title} ({total.toLocaleString()} titles
                  {serverTotal > 0 ? ` · ${serverTotal.toLocaleString()} searchable` : ''})
                </span>
              </button>
            </div>
          </>
        )}

        {/* FULL FILTER GRID VIEW (Screenshot 4 style) */}
        {mode === 'grid' && (
          <div className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-white/[0.08]">
              <div className="space-y-1">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                    className="px-2.5 py-1 rounded-lg bg-[#12121A] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Highlights
                  </button>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#F41E83] flex items-center gap-1.5">
                    <Icon className="w-3.5 h-3.5" />
                    {meta.title}
                  </span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-white">{meta.title}</h1>
                <p className="text-xs text-slate-400 tabular-nums">
                  {total.toLocaleString()} titles available · Showing {items.length}
                  {serverTotal > 0 ? ` · ${serverTotal.toLocaleString()} searchable` : ''}
                </p>
              </div>

              <div className="relative w-full lg:max-w-sm">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder={`Search ${meta.title.toLowerCase()}, country...`}
                  className="w-full pl-9 pr-4 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-[#F41E83]"
                />
              </div>
            </div>

            {/* Genre Row */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-[11px] font-semibold text-slate-400 mr-1 shrink-0">Genre:</span>
              {genres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGenre(g)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    selectedGenre === g
                      ? 'bg-white text-[#0A0A0F]'
                      : 'bg-[#12121A] text-slate-300 border border-white/[0.07] hover:bg-white/10'
                  }`}
                >
                  {g === 'All' ? 'All Genres' : g}
                </button>
              ))}
            </div>

            {/* Country & Language Dropdowns */}
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={selectedCountry}
                onChange={(e) => setSelectedCountry(e.target.value)}
                aria-label="Filter by country"
                className="px-3 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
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
                className="px-3 py-2 rounded-lg bg-[#12121A] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
              >
                {languages.map((l) => (
                  <option key={l} value={l}>
                    {l === 'All' ? 'All Audio' : l.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            {/* Year Chip Row */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-[11px] font-semibold text-slate-400 mr-1 shrink-0">Year:</span>
              {years.map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setSelectedYear(y)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    selectedYear === y
                      ? 'bg-[#F41E83] text-white'
                      : 'bg-[#12121A] text-slate-300 border border-white/[0.07] hover:bg-white/10'
                  }`}
                >
                  {y === 'All' ? 'All Years' : y}
                </button>
              ))}
            </div>

            {/* Grid Results */}
            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3.5">
                {Array.from({ length: 16 }).map((_, i) => (
                  <div key={`gsk-${i}`} className="aspect-[2/3] rounded-xl bg-[#12121A] animate-pulse" />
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
                  className="px-4 py-2 rounded-lg bg-[#F41E83] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-16 text-center rounded-2xl bg-[#12121A] border border-white/[0.08] space-y-2">
                <Icon className="w-9 h-9 text-slate-500 mx-auto" />
                <p className="text-sm font-semibold text-white">No titles match these filters</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3.5">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openPlayer(item)}
                      className="cv-auto group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition cursor-pointer flex flex-col"
                    >
                      <div
                        className={`relative w-full overflow-hidden bg-[#181824] ${
                          meta.portrait || item.aspectRatio === '9:16'
                            ? 'aspect-[9/16]'
                            : 'aspect-[2/3]'
                        }`}
                      >
                        {item.posterUrl ? (
                          <img
                            src={item.posterUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Icon className="w-7 h-7 text-slate-600" />
                          </div>
                        )}
                        {item.ageRating === '18+' ? (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px] font-bold">
                            18+
                          </span>
                        ) : item.episodes.length > 1 ? (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold">
                            {item.episodes.length} Ep
                          </span>
                        ) : null}
                      </div>
                      <div className="p-2 space-y-0.5">
                        <h3 className="text-xs font-semibold text-white truncate group-hover:text-[#F41E83]">
                          {item.title}
                        </h3>
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span className="truncate">
                            {item.year ? `${item.year} · ` : ''}
                            {item.genre}
                          </span>
                          {item.rating && (
                            <span className="inline-flex items-center gap-0.5 text-amber-300 font-semibold shrink-0 ml-1">
                              <Star className="w-2.5 h-2.5 fill-amber-300" />
                              {item.rating.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>

                {page < totalPages && (
                  <div className="flex justify-center pt-4">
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
                      className="px-6 py-3 rounded-xl bg-[#12121A] hover:bg-white/10 border border-white/10 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition disabled:opacity-60 cursor-pointer"
                    >
                      <ChevronDown className="w-4 h-4 text-[#F41E83]" />
                      <span>{loadingMore ? 'Loading more...' : 'Load More'}</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
