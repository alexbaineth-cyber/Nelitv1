import React, { useEffect, useState, useCallback, useLayoutEffect } from 'react';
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
} from 'lucide-react';
import type { VodItem, VodTabFilter } from '../types/vod.ts';
import {
  fetchVodCatalog,
  getSavedScrollPosition,
  saveScrollPosition,
} from '../lib/vodApi.ts';

interface VodCatalogPageProps {
  contentType: VodTabFilter;
  onSelectItem: (item: VodItem, returnTab: string) => void;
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
    subtitle: 'Movies, Series, Short Dramas & Anime — instant playback.',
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

export const VodCatalogPage: React.FC<VodCatalogPageProps> = ({
  contentType,
  onSelectItem,
}) => {
  const meta = SECTION_META[contentType] || SECTION_META.movie;
  const Icon = meta.icon;
  const scrollKey = `vod:${contentType}`;

  const [items, setItems] = useState<VodItem[]>([]);
  const [genres, setGenres] = useState<string[]>(['All']);
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [serverTotal, setServerTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(
    async (nextPage: number, genre: string, append: boolean, signal?: AbortSignal) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetchVodCatalog({
          contentType,
          genre,
          page: nextPage,
          limit: meta.portrait ? 24 : 24,
          signal,
        });
        if (!res.success) throw new Error('Could not load titles');
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((it) => it.id));
          return [...prev, ...res.items.filter((it) => !seen.has(it.id))];
        });
        setGenres(res.genres?.length ? res.genres : ['All']);
        setPage(res.page);
        setTotalPages(res.totalPages);
        setTotal(res.total);
        if (res.workerMeta?.totalServerItems) {
          setServerTotal(res.workerMeta.totalServerItems);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setError('Unable to load the catalog right now. Please try again.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [contentType, meta.portrait]
  );

  useEffect(() => {
    setSelectedGenre('All');
    setPage(1);
    const controller = new AbortController();
    void loadPage(1, 'All', false, controller.signal);
    return () => controller.abort();
  }, [contentType, loadPage]);

  // Restore exact scroll position when returning from player Back button
  useLayoutEffect(() => {
    if (loading || items.length === 0) return;
    const savedY = getSavedScrollPosition(scrollKey);
    if (savedY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    }
  }, [loading, items.length, scrollKey]);

  const handleGenreChange = (genre: string) => {
    setSelectedGenre(genre);
    setPage(1);
    saveScrollPosition(scrollKey, 0);
    const controller = new AbortController();
    void loadPage(1, genre, false, controller.signal);
  };

  const handleOpenItem = (item: VodItem) => {
    saveScrollPosition(scrollKey, window.scrollY);
    onSelectItem(item, contentType === 'short_drama' ? 'shorts' : contentType === 'movie' ? 'movies' : contentType);
  };

  const featured = items[0];

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-6 space-y-6">
        {/* Cinematic Section Header / Featured Spotlight */}
        {featured && !loading ? (
          <section className="relative rounded-2xl overflow-hidden bg-[#12121A] border border-white/[0.08] min-h-[240px] sm:min-h-[300px] flex items-end">
            {(featured.backdropUrl || featured.posterUrl) && (
              <img
                src={featured.backdropUrl || featured.posterUrl}
                alt={featured.title}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-45"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F] via-[#0A0A0F]/65 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0F]/95 via-[#0A0A0F]/55 to-transparent" />

            <div className="relative z-10 p-5 sm:p-8 max-w-2xl space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F41E83]">
                <Icon className="w-4 h-4" />
                <span>{meta.title}</span>
                {featured.ageRating === '18+' && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px]">
                    18+
                  </span>
                )}
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight">
                {featured.title}
              </h1>
              {featured.synopsis && (
                <p className="text-xs sm:text-sm text-slate-300 line-clamp-2 leading-relaxed">
                  {featured.synopsis}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => handleOpenItem(featured)}
                  className="px-5 py-2.5 rounded-xl bg-[#F41E83] hover:bg-[#d91774] text-white font-bold text-xs sm:text-sm inline-flex items-center gap-2 shadow-lg shadow-[#F41E83]/25 transition cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Watch Now</span>
                </button>
                <div className="flex items-center gap-3 text-xs text-slate-300">
                  {featured.year && <span>{featured.year}</span>}
                  {featured.rating && (
                    <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                      <Star className="w-3.5 h-3.5 fill-amber-300" />
                      {featured.rating.toFixed(1)}
                    </span>
                  )}
                  <span className="text-slate-400">{featured.genre}</span>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-4 border-b border-white/[0.08]">
            <div>
              <div className="flex items-center gap-2 text-[#F41E83] text-xs font-bold uppercase tracking-wider mb-1">
                <Icon className="w-4 h-4" />
                <span>Streaming Library</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {meta.title}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">{meta.subtitle}</p>
            </div>
            {total > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">
                {total} titles available
              </span>
            )}
          </div>
        )}

        {/* Genre Filter Row + Clean Count */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {genres.map((genre) => (
              <button
                key={genre}
                type="button"
                onClick={() => handleGenreChange(genre)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                  selectedGenre === genre
                    ? 'bg-[#F41E83] text-white'
                    : 'bg-[#12121A] text-slate-300 hover:bg-white/[0.08] hover:text-white border border-white/[0.06]'
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
          {total > 0 && (
            <div className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
              {total.toLocaleString()} titles
              {serverTotal > 0 ? ` · ${serverTotal.toLocaleString()} searchable` : ''}
            </div>
          )}
        </div>

        {/* Loading Skeleton Grid */}
        {loading && (
          <div
            className={`grid gap-3.5 sm:gap-4 ${
              meta.portrait
                ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'
                : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'
            }`}
          >
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={`skel-${i}`} className="space-y-2 animate-pulse">
                <div
                  className={`rounded-xl bg-[#12121A] border border-white/[0.06] ${
                    meta.portrait ? 'aspect-[9/16]' : 'aspect-[2/3]'
                  }`}
                />
                <div className="h-3.5 w-3/4 rounded bg-white/[0.06]" />
                <div className="h-2.5 w-1/2 rounded bg-white/[0.04]" />
              </div>
            ))}
          </div>
        )}

        {/* Error State */}
        {!loading && error && (
          <div className="py-16 px-4 text-center rounded-2xl bg-[#12121A] border border-white/[0.08] space-y-4">
            <p className="text-sm text-slate-300">{error}</p>
            <button
              type="button"
              onClick={() => void loadPage(1, selectedGenre, false)}
              className="px-4 py-2 rounded-lg bg-[#F41E83] hover:bg-[#d91774] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Empty State */}
        {!loading && !error && items.length === 0 && (
          <div className="py-20 px-4 text-center rounded-2xl bg-[#12121A] border border-white/[0.08] space-y-2">
            <Icon className="w-10 h-10 text-slate-500 mx-auto" />
            <h2 className="text-base font-bold text-white">No titles found yet</h2>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Upstream catalogs are syncing in the background. Try refreshing in a moment or
              switch genres.
            </p>
            <button
              type="button"
              onClick={() => void loadPage(1, selectedGenre, false)}
              className="mt-3 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        )}

        {/* Titles Grid */}
        {!loading && !error && items.length > 0 && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenItem(item)}
                  className="group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition duration-200 hover:-translate-y-0.5 cursor-pointer flex flex-col"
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
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center p-3 text-center">
                        <Icon className="w-8 h-8 text-slate-600" />
                      </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/90 via-transparent to-transparent" />

                    {/* Top-right compact badge (rating or 18+) */}
                    {item.ageRating === '18+' ? (
                      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px] font-bold">
                        18+
                      </span>
                    ) : item.rating ? (
                      <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[10px] font-bold">
                        <Star className="w-2.5 h-2.5 fill-amber-300" />
                        {item.rating.toFixed(1)}
                      </span>
                    ) : null}

                    {/* Hover Play Icon */}
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/35">
                      <div className="w-11 h-11 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-xl">
                        <Play className="w-5 h-5 fill-white ml-0.5" />
                      </div>
                    </div>

                    {/* Episode count / year bottom overlay */}
                    <div className="absolute inset-x-2 bottom-2 flex items-center justify-between text-[10px] text-slate-200 font-medium">
                      <span className="truncate">{item.year || item.genre}</span>
                      {item.episodes.length > 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-black/70 text-white shrink-0 ml-1">
                          {item.episodes.length} eps
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-2.5 space-y-0.5">
                    <h3 className="text-xs sm:text-sm font-semibold text-white line-clamp-2 leading-snug group-hover:text-[#F41E83] transition">
                      {item.title}
                    </h3>
                    <p className="text-[11px] text-slate-400 truncate">
                      {item.genre}
                    </p>
                  </div>
                </button>
              ))}
            </div>

            {page < totalPages && (
              <div className="flex justify-center pt-4">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadPage(page + 1, selectedGenre, true)}
                  className="px-6 py-3 rounded-xl bg-[#12121A] hover:bg-white/[0.08] border border-white/10 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition disabled:opacity-60 cursor-pointer"
                >
                  <ChevronDown className="w-4 h-4 text-[#F41E83]" />
                  <span>{loadingMore ? 'Loading more...' : 'Load More'}</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
