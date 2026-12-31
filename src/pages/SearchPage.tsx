import React, { useState, useMemo, useEffect, useLayoutEffect } from 'react';
import { Channel, CHANNELS_DATA } from '../data/channels.ts';
import { Search, X, Tv, Eye, Play, Radio, Lock, Film, Loader2, Star } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { isChannelLocked } from '../utils/channelAccess.ts';
import type { VodItem } from '../types/vod.ts';
import {
  getSavedScrollPosition,
  saveScrollPosition,
  searchGlobalCatalog,
} from '../lib/vodApi.ts';
import { NELI_SEARCH_NAVIGATE_EVENT } from '../utils/neliVoiceBridge.ts';

interface SearchPageProps {
  channels?: Channel[];
  onSelectChannel: (channel: Channel) => void;
  onSelectVodItem?: (item: VodItem, returnTab: string) => void;
}

type GlobalScope = 'all' | 'livetv' | 'movie' | 'series' | 'short_drama' | 'anime';

const GLOBAL_SCOPES: Array<{ id: GlobalScope; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Movies' },
  { id: 'series', label: 'Series' },
  { id: 'short_drama', label: 'Shorts' },
  { id: 'anime', label: 'Anime' },
  { id: 'livetv', label: 'Live TV' },
];

export const SearchPage: React.FC<SearchPageProps> = ({
  channels = CHANNELS_DATA,
  onSelectChannel,
  onSelectVodItem,
}) => {
  const { hasActiveSubscription, requiresPayment } = useAuth();
  const [searchTerm, setSearchTerm] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q') || '';
  });
  const [scope, setScope] = useState<GlobalScope>(() => {
    if (typeof window === 'undefined') return 'all';
    const raw = (new URLSearchParams(window.location.search).get('scope') || '').toLowerCase();
    return raw === 'movie' || raw === 'series' || raw === 'short_drama' || raw === 'anime' || raw === 'livetv'
      ? (raw as GlobalScope)
      : 'all';
  });
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('all');

  useEffect(() => {
    const applyFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('q');
      const s = (params.get('scope') || '').toLowerCase();
      if (q !== null) setSearchTerm(q);
      if (s === 'all' || s === 'movie' || s === 'series' || s === 'short_drama' || s === 'anime' || s === 'livetv') {
        setScope(s as GlobalScope);
      }
    };
    const onBrainSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ query?: string; scope?: string }>).detail;
      if (!detail) return;
      if (typeof detail.query === 'string') setSearchTerm(detail.query);
      if (detail.scope) {
        const s = detail.scope.toLowerCase();
        if (s === 'all' || s === 'movie' || s === 'series' || s === 'short_drama' || s === 'anime' || s === 'livetv') {
          setScope(s as GlobalScope);
        }
      }
    };
    window.addEventListener('popstate', applyFromUrl);
    window.addEventListener(NELI_SEARCH_NAVIGATE_EVENT, onBrainSearch);
    return () => {
      window.removeEventListener('popstate', applyFromUrl);
      window.removeEventListener(NELI_SEARCH_NAVIGATE_EVENT, onBrainSearch);
    };
  }, []);

  const [vodResults, setVodResults] = useState<VodItem[]>([]);
  const [vodLoading, setVodLoading] = useState(false);
  const [vodError, setVodError] = useState<string | null>(null);
  const [vodTotal, setVodTotal] = useState(0);

  const categories = [
    { id: 'all', label: 'Zote' },
    { id: 'azam', label: 'Azam TV' },
    { id: 'sport', label: 'Michezo' },
    { id: 'movies', label: 'Sinema' },
    { id: 'news', label: 'Habari' },
    { id: 'kids', label: 'Watoto' },
    { id: 'music', label: 'Muziki' },
    { id: 'africa', label: 'Afrika' },
  ];

  // Restore scroll position when returning from a VOD title
  useLayoutEffect(() => {
    const saved = getSavedScrollPosition('vod:search');
    if (saved > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: saved, behavior: 'auto' });
      });
    }
  }, []);

  // Debounced global VOD search hitting /api/search with AbortController 12s timeout
  useEffect(() => {
    if (scope === 'livetv' || !onSelectVodItem) {
      setVodResults([]);
      setVodLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setVodLoading(true);
      setVodError(null);
      searchGlobalCatalog({
        q: searchTerm.trim(),
        contentType: scope,
        page: 1,
        limit: 24,
        signal: controller.signal,
      })
        .then((res) => {
          setVodResults(res.items || []);
          setVodTotal(res.total || 0);
        })
        .catch((err) => {
          if (err?.name === 'AbortError') return;
          setVodError('Could not reach streaming search right now.');
        })
        .finally(() => {
          setVodLoading(false);
        });
    }, searchTerm.trim() ? 280 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm, scope, onSelectVodItem]);

  const filteredChannels = useMemo(() => {
    return channels.filter((ch) => {
      const q = searchTerm.toLowerCase().trim();
      const matchesText =
        !q ||
        ch.name.toLowerCase().includes(q) ||
        ch.description.toLowerCase().includes(q) ||
        (ch.currentProgram && ch.currentProgram.toLowerCase().includes(q));

      if (!matchesText) return false;

      if (selectedCategory === 'azam') {
        if (!ch.isAzam && !ch.name.toLowerCase().includes('azam')) return false;
      } else if (selectedCategory !== 'all') {
        if (!ch.category.includes(selectedCategory)) return false;
      }

      if (selectedLanguage !== 'all') {
        if (ch.language !== selectedLanguage) return false;
      }

      return true;
    });
  }, [channels, searchTerm, selectedCategory, selectedLanguage]);

  const showLiveTvSection = scope === 'all' || scope === 'livetv';
  const showVodSection = Boolean(onSelectVodItem) && scope !== 'livetv';

  const handleOpenVod = (item: VodItem) => {
    saveScrollPosition('vod:search', window.scrollY);
    onSelectVodItem?.(item, 'search');
  };

  return (
    <div className="min-h-screen pb-24 md:pb-16 bg-[#0A0A0F] text-slate-100">
      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-6 space-y-6">
        {/* Global Search Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Global Search &amp; Channels
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Search Movies, Series, Short Dramas, Anime, and {channels.length} Live TV channels.
            </p>
          </div>

          <div className="relative w-full lg:max-w-lg">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search movies, series, anime, shorts, or Live TV..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              autoFocus
              className="w-full pl-10 pr-10 py-2.5 bg-[#12121A] border border-white/10 rounded-lg text-white placeholder-slate-400 focus:outline-none focus:border-[#F41E83]/70 text-xs sm:text-sm transition"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scope Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
          {GLOBAL_SCOPES.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScope(tab.id)}
              className={`px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
                scope === tab.id
                  ? 'bg-[#F41E83] text-white'
                  : 'bg-[#12121A] text-slate-300 hover:bg-white/[0.08] hover:text-white border border-white/[0.06]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Streaming VOD Results Section (No ads, No login, No paywall) */}
        {showVodSection && (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-[#F41E83]" />
                <h2 className="text-sm sm:text-base font-bold text-white">
                  {scope === 'all'
                    ? 'Movies, Series, Shorts & Anime'
                    : GLOBAL_SCOPES.find((s) => s.id === scope)?.label}
                </h2>
                {!vodLoading && vodTotal > 0 && (
                  <span className="text-xs text-slate-400 tabular-nums">({vodTotal})</span>
                )}
              </div>
              {vodLoading && (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F41E83]" />
                  Searching...
                </span>
              )}
            </div>

            {vodError && (
              <div className="p-4 rounded-xl bg-[#12121A] border border-white/[0.08] text-xs text-slate-300">
                {vodError}
              </div>
            )}

            {!vodLoading && !vodError && vodResults.length === 0 ? (
              <div className="py-12 text-center rounded-xl bg-[#12121A] border border-white/[0.08]">
                <Film className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                <p className="text-sm font-semibold text-white">No streaming titles matched</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Try another keyword or switch category tab above.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {vodResults.slice(0, scope === 'all' ? 12 : 24).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenVod(item)}
                    className="group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition cursor-pointer flex flex-col"
                  >
                    <div
                      className={`relative overflow-hidden bg-[#181824] ${
                        item.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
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
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-7 h-7 text-slate-600" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/90 via-transparent to-transparent" />
                      {item.rating && (
                        <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[10px] font-bold">
                          <Star className="w-2.5 h-2.5 fill-amber-300" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                      <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-white uppercase">
                        {item.contentType.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="p-2.5">
                      <h3 className="text-xs font-semibold text-white line-clamp-2 group-hover:text-[#F41E83] transition">
                        {item.title}
                      </h3>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {item.year ? `${item.year} · ` : ''}
                        {item.genre}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Existing Live TV Channels Search Section (Unchanged behavior) */}
        {showLiveTvSection && (
          <section className="space-y-4 pt-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none text-xs">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3.5 py-2 rounded-lg whitespace-nowrap shrink-0 font-semibold transition cursor-pointer ${
                      selectedCategory === cat.id
                        ? 'bg-white text-[#0b0e14]'
                        : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-[#141923] p-1 rounded-lg border border-white/[0.08] text-xs shrink-0 self-start sm:self-auto">
                {[
                  { id: 'all', label: 'Zote' },
                  { id: 'sw', label: 'Kiswahili' },
                  { id: 'en', label: 'English' },
                ].map((lang) => (
                  <button
                    key={lang.id}
                    onClick={() => setSelectedLanguage(lang.id)}
                    className={`px-3 py-1.5 rounded-md transition font-semibold whitespace-nowrap cursor-pointer ${
                      selectedLanguage === lang.id
                        ? 'bg-white text-[#0b0e14]'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-slate-400 font-medium">
              Live TV: Zimepatikana chaneli{' '}
              <strong className="text-white">{filteredChannels.length}</strong>
            </div>

            {filteredChannels.length === 0 ? (
              <div className="text-center py-16 rounded-xl bg-[#141923] border border-white/[0.08]">
                <Tv className="w-10 h-10 text-slate-500 mx-auto mb-3" />
                <h3 className="text-base font-bold text-white mb-1">Hakuna chaneli iliyopatikana</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  Jaribu kuandika neno tofauti au badilisha kichujio hapo juu.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
                {filteredChannels.map((channel) => {
                  const locked = isChannelLocked(channel, hasActiveSubscription, requiresPayment);
                  return (
                    <button
                      key={channel.id}
                      onClick={() => onSelectChannel(channel)}
                      className={`group relative aspect-[16/10] w-full rounded-xl overflow-hidden text-left border transition-transform duration-150 hover:scale-[1.03] cursor-pointer bg-[#141923] ${
                        locked
                          ? 'border-amber-400/20 hover:border-amber-400/50'
                          : 'border-white/[0.08] hover:border-white/30'
                      }`}
                    >
                      <div className="absolute top-2 right-2 z-20 pointer-events-none">
                        {locked ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 border border-amber-400/40 text-amber-300 text-[10px] font-bold">
                            <Lock className="w-2.5 h-2.5" />
                            <span>VIP</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#1ce783]/20 border border-[#1ce783]/40 text-[#1ce783] text-[10px] font-bold">
                            BURE
                          </span>
                        )}
                      </div>

                      <div className="relative z-10 h-full w-full flex items-center justify-center p-4 pb-10 bg-gradient-to-b from-[#1a2130] to-[#11151f]">
                        {channel.thumbnailUrl ? (
                          <img
                            src={channel.thumbnailUrl}
                            alt={channel.name}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="max-h-11 sm:max-h-12 max-w-[110px] object-contain"
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <Radio className="w-7 h-7 text-slate-500" />
                        )}
                      </div>

                      <div className="absolute inset-0 z-20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center shadow ${
                            locked ? 'bg-amber-400 text-[#0b0e14]' : 'bg-white text-[#0b0e14]'
                          }`}
                        >
                          {locked ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <Play className="w-4 h-4 fill-[#0b0e14] ml-0.5" />
                          )}
                        </div>
                      </div>

                      <div className="absolute inset-x-0 bottom-0 z-20 p-3 bg-gradient-to-t from-[#090c12] via-[#090c12]/90 to-transparent">
                        <h4 className="font-semibold text-xs sm:text-sm text-white leading-tight truncate">
                          {channel.name}
                        </h4>
                        <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                          <span className="flex items-center gap-1">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                locked ? 'bg-amber-400' : 'bg-[#1ce783]'
                              }`}
                            />
                            {locked ? 'VIP' : 'Live'}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Eye className="w-3 h-3" />
                            {(channel.viewerCount || 650).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
