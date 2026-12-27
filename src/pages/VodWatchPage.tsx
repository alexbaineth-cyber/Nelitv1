import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Star,
  Calendar,
  Play,
  ExternalLink,
  ListVideo,
  Globe,
  Loader2,
} from 'lucide-react';
import type { VodEpisode, VodItem } from '../types/vod.ts';
import { fetchVodItemDetail } from '../lib/vodApi.ts';
import { VodPlayer } from '../components/VodPlayer.tsx';

interface VodWatchPageProps {
  itemId: string;
  initialItem?: VodItem | null;
  initialEpisode?: VodEpisode | null;
  onBack: () => void;
  onSelectRelated: (item: VodItem) => void;
}

export const VodWatchPage: React.FC<VodWatchPageProps> = ({
  itemId,
  initialItem,
  initialEpisode,
  onBack,
  onSelectRelated,
}) => {
  const [item, setItem] = useState<VodItem | null>(initialItem || null);
  const [related, setRelated] = useState<VodItem[]>([]);
  const [loading, setLoading] = useState(!initialItem);
  const [activeEpisode, setActiveEpisode] = useState<VodEpisode | null>(
    initialEpisode || initialItem?.episodes?.[0] || null
  );
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [autoplayNext, setAutoplayNext] = useState<boolean>(true);
  const [theaterMode, setTheaterMode] = useState<boolean>(false);
  const [langView, setLangView] = useState<'en' | 'sw'>('en');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(!initialItem || initialItem.id !== itemId);
    if (initialItem && initialItem.id === itemId) {
      setItem(initialItem);
      setActiveEpisode(initialEpisode || initialItem.episodes?.[0] || null);
      setSelectedSeason(initialEpisode?.seasonNumber || initialItem.seasons?.[0]?.seasonNumber || 1);
    }

    fetchVodItemDetail(itemId, controller.signal)
      .then((res) => {
        if (!res?.success || !res.item) return;
        setItem(res.item);
        setRelated(res.related || []);
        setActiveEpisode((prev) => {
          if (initialEpisode && res.item.episodes.some((ep) => ep.id === initialEpisode.id)) {
            return initialEpisode;
          }
          if (prev && res.item.episodes.some((ep) => ep.id === prev.id)) return prev;
          return res.item.episodes?.[0] || null;
        });
        setSelectedSeason(
          initialEpisode?.seasonNumber || res.item.seasons?.[0]?.seasonNumber || 1
        );
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          // keep initialItem if available
        }
      })
      .finally(() => {
        setLoading(false);
      });

    window.scrollTo({ top: 0, behavior: 'auto' });
    return () => controller.abort();
  }, [itemId, initialItem, initialEpisode]);

  const seasons = useMemo(() => {
    if (!item) return [];
    if (item.seasons && item.seasons.length > 0) return item.seasons;
    return [
      {
        seasonNumber: 1,
        label: 'Season 1',
        episodes: item.episodes || [],
      },
    ];
  }, [item]);

  const currentSeasonEpisodes = useMemo(() => {
    const found = seasons.find((s) => s.seasonNumber === selectedSeason) || seasons[0];
    return found?.episodes || [];
  }, [seasons, selectedSeason]);

  const hasMultipleEpisodes = (item?.episodes?.length || 0) > 1;

  const handleEpisodeEnded = () => {
    if (!autoplayNext || !item || !activeEpisode) return;
    const all = item.episodes;
    const idx = all.findIndex((ep) => ep.id === activeEpisode.id);
    if (idx !== -1 && idx + 1 < all.length) {
      const nextEp = all[idx + 1];
      setActiveEpisode(nextEp);
      setSelectedSeason(nextEp.seasonNumber || 1);
    }
  };

  if (loading && !item) {
    return (
      <div className="min-h-screen bg-[#0A0A0F] flex items-center justify-center text-slate-300">
        <Loader2 className="w-7 h-7 animate-spin text-[#F41E83]" />
      </div>
    );
  }

  if (!item) {
    return (
      <div className="min-h-screen bg-[#0A0A0F] text-slate-100 flex flex-col items-center justify-center gap-4 px-4">
        <p className="text-base font-semibold">Title not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-lg bg-[#F41E83] text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
      </div>
    );
  }

  const displayTitle = langView === 'sw' && item.titleSw ? item.titleSw : item.title;
  const displaySynopsis =
    langView === 'sw' && item.synopsisSw
      ? item.synopsisSw
      : item.synopsis || item.originalSynopsis;
  const activeStreamUrl = activeEpisode?.streamUrl || item.streamUrl;

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      <div className="max-w-[1680px] mx-auto px-3 sm:px-6 lg:px-8 pt-4 space-y-6">
        {/* Top Back Navigation Bar */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="px-3.5 py-2 rounded-lg bg-[#12121A] hover:bg-white/10 border border-white/[0.08] text-slate-200 hover:text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          {(item.titleSw || item.synopsisSw) && (
            <button
              type="button"
              onClick={() => setLangView((prev) => (prev === 'en' ? 'sw' : 'en'))}
              className="px-3 py-1.5 rounded-lg bg-[#12121A] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#F41E83]" />
              <span>{langView === 'en' ? 'English' : 'Kiswahili'}</span>
            </button>
          )}
        </div>

        {/* Main Player + Responsive Episodes Sidebar Grid */}
        <div
          className={`grid gap-5 ${
            hasMultipleEpisodes && !theaterMode ? 'lg:grid-cols-12' : 'grid-cols-1'
          }`}
        >
          {/* Left / Full Player Column */}
          <div className={hasMultipleEpisodes && !theaterMode ? 'lg:col-span-8 xl:col-span-9 space-y-5' : 'space-y-5'}>
            <VodPlayer
              itemId={item.id}
              title={
                activeEpisode && hasMultipleEpisodes
                  ? `${displayTitle} · S${activeEpisode.seasonNumber}·E${activeEpisode.episodeNumber}: ${activeEpisode.title}`
                  : displayTitle
              }
              streamUrl={activeStreamUrl}
              posterUrl={item.backdropUrl || item.posterUrl}
              isShortDrama={item.contentType === 'short_drama'}
              theaterMode={theaterMode}
              onToggleTheater={() => setTheaterMode((v) => !v)}
              onEnded={handleEpisodeEnded}
              episodes={item.episodes}
              activeEpisodeId={activeEpisode?.id}
              onSelectEpisode={(ep) => {
                setActiveEpisode(ep);
                setSelectedSeason(ep.seasonNumber || 1);
              }}
              hasNextEpisode={
                Boolean(activeEpisode) &&
                item.episodes.findIndex((ep) => ep.id === activeEpisode?.id) + 1 < item.episodes.length
              }
              onNextEpisode={() => {
                if (!activeEpisode) return;
                const idx = item.episodes.findIndex((ep) => ep.id === activeEpisode.id);
                if (idx !== -1 && idx + 1 < item.episodes.length) {
                  const nextEp = item.episodes[idx + 1];
                  setActiveEpisode(nextEp);
                  setSelectedSeason(nextEp.seasonNumber || 1);
                }
              }}
            />

            {/* Title & Metadata Details Card */}
            <div className="rounded-2xl bg-[#12121A] border border-white/[0.08] p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    <span className="px-2 py-0.5 rounded bg-[#F41E83]/20 text-[#F41E83] border border-[#F41E83]/35 uppercase tracking-wide">
                      {item.contentType.replace('_', ' ')}
                    </span>
                    {item.ageRating === '18+' && (
                      <span className="px-2 py-0.5 rounded bg-[#F41E83] text-white font-bold">
                        18+
                      </span>
                    )}
                    {item.year && (
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <Calendar className="w-3.5 h-3.5" />
                        {item.year}
                      </span>
                    )}
                    {item.rating && (
                      <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                        <Star className="w-3.5 h-3.5 fill-amber-300" />
                        {item.rating.toFixed(1)}
                      </span>
                    )}
                    {item.area && <span className="text-slate-400">{item.area}</span>}
                  </div>
                  <h1 className="text-xl sm:text-3xl font-extrabold text-white tracking-tight">
                    {displayTitle}
                  </h1>
                  {item.originalTitle && item.originalTitle !== displayTitle && (
                    <p className="text-xs text-slate-400">{item.originalTitle}</p>
                  )}
                </div>

                {item.trailerUrl && (
                  <a
                    href={item.trailerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Trailer</span>
                  </a>
                )}
              </div>

              {item.genres && item.genres.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {item.genres.map((g) => (
                    <span
                      key={g}
                      className="px-2.5 py-1 rounded-md bg-white/[0.05] text-slate-300 text-xs"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              )}

              {displaySynopsis && (
                <p className="text-sm text-slate-300 leading-relaxed max-w-4xl">
                  {displaySynopsis}
                </p>
              )}

              {/* TMDB Cast Row */}
              {item.cast && item.cast.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Cast
                  </h2>
                  <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-none">
                    {item.cast.map((member, idx) => (
                      <div key={`${member.name}-${idx}`} className="w-20 shrink-0 text-center space-y-1">
                        <div className="w-16 h-16 mx-auto rounded-full overflow-hidden bg-white/[0.06] border border-white/10">
                          {member.profileUrl ? (
                            <img
                              src={member.profileUrl}
                              alt={member.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-xs font-bold text-slate-400">
                              {member.name.charAt(0)}
                            </div>
                          )}
                        </div>
                        <p className="text-[11px] font-semibold text-white truncate">
                          {member.name}
                        </p>
                        {member.character && (
                          <p className="text-[10px] text-slate-500 truncate">
                            {member.character}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar on Desktop / Below Player on Mobile: Episodes */}
          {hasMultipleEpisodes && (
            <aside
              className={`rounded-2xl bg-[#12121A] border border-white/[0.08] p-4 flex flex-col gap-3 ${
                theaterMode ? '' : 'lg:col-span-4 xl:col-span-3 lg:max-h-[760px]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <div className="flex items-center gap-2">
                  <ListVideo className="w-4 h-4 text-[#F41E83]" />
                  <h2 className="text-sm font-bold text-white">
                    Episodes ({currentSeasonEpisodes.length})
                  </h2>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoplayNext}
                    onChange={(e) => setAutoplayNext(e.target.checked)}
                    className="accent-[#F41E83] cursor-pointer"
                  />
                  <span>Autoplay</span>
                </label>
              </div>

              {seasons.length > 1 && (
                <select
                  value={selectedSeason}
                  onChange={(e) => setSelectedSeason(Number(e.target.value))}
                  aria-label="Select season"
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0F] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
                >
                  {seasons.map((s) => (
                    <option key={s.seasonNumber} value={s.seasonNumber}>
                      {s.label} ({s.episodes.length})
                    </option>
                  ))}
                </select>
              )}

              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-3 gap-2 overflow-y-auto pr-1 max-h-[380px] lg:max-h-none">
                {currentSeasonEpisodes.map((ep) => {
                  const isActive = activeEpisode?.id === ep.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => setActiveEpisode(ep)}
                      className={`px-2.5 py-2.5 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer border ${
                        isActive
                          ? 'bg-[#F41E83] border-[#F41E83] text-white'
                          : 'bg-[#0A0A0F] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/25'
                      }`}
                    >
                      {isActive && <Play className="w-3 h-3 fill-white shrink-0" />}
                      <span className="truncate">{ep.title}</span>
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
        </div>

        {/* Related Titles */}
        {related.length > 0 && (
          <section className="space-y-3 pt-2">
            <h2 className="text-base sm:text-lg font-bold text-white">More Like This</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
              {related.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => onSelectRelated(rel)}
                  className="group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition cursor-pointer"
                >
                  <div
                    className={`relative overflow-hidden bg-[#181824] ${
                      rel.aspectRatio === '9:16' ? 'aspect-[9/16]' : 'aspect-[2/3]'
                    }`}
                  >
                    {rel.posterUrl && (
                      <img
                        src={rel.posterUrl}
                        alt={rel.title}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    )}
                  </div>
                  <div className="p-2">
                    <p className="text-xs font-semibold text-white truncate group-hover:text-[#F41E83]">
                      {rel.title}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
