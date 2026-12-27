import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Star,
  Calendar,
  Play,
  ExternalLink,
  ListVideo,
  LayoutGrid,
  List,
  Globe,
  Loader2,
  ThumbsUp,
  Bookmark,
  Share2,
  Check,
  Keyboard,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { VodEpisode, VodItem } from '../types/vod.ts';
import { fetchVodItemDetail } from '../lib/vodApi.ts';
import { VodPlayer } from '../components/VodPlayer.tsx';
import { NELI_LOGO_SRC } from '../components/NeliTvBrandMark.tsx';

interface VodWatchPageProps {
  itemId: string;
  initialItem?: VodItem | null;
  initialEpisode?: VodEpisode | null;
  onBack: () => void;
  onSelectRelated: (item: VodItem) => void;
}

const LIKED_KEY = 'nelitv_vod_liked_ids';
const SAVED_KEY = 'nelitv_vod_saved_ids';
const AUTOPLAY_KEY = 'nelitv_vod_autoplay';

function readIdSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr) : new Set();
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, next: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(next).slice(-500)));
  } catch {}
}

interface UpNextCardProps {
  item: VodItem;
  onSelect: (item: VodItem) => void;
}

const UpNextCard = React.memo<UpNextCardProps>(({ item, onSelect }) => {
  const thumb = item.backdropUrl || item.posterUrl;
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className="cv-auto group w-full flex items-start gap-2.5 text-left p-1.5 rounded-xl hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-[#F41E83] focus:outline-none transition cursor-pointer"
    >
      <div className="relative w-[152px] sm:w-[168px] lg:w-[156px] xl:w-[168px] aspect-video shrink-0 rounded-lg overflow-hidden bg-[#181824] border border-white/[0.06]">
        {thumb && (
          <img
            src={thumb}
            alt={item.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        )}
        {item.rating && (
          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-amber-300 inline-flex items-center gap-0.5">
            <Star className="w-2.5 h-2.5 fill-amber-300" />
            {item.rating.toFixed(1)}
          </span>
        )}
        {item.ageRating === '18+' && (
          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#F41E83] text-[9px] font-bold text-white">
            18+
          </span>
        )}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 flex items-center justify-center transition">
          <Play className="w-7 h-7 text-white fill-white opacity-0 group-hover:opacity-95 drop-shadow transition" />
        </div>
      </div>

      <div className="flex-1 min-w-0 py-0.5 space-y-1">
        <p className="text-[13px] font-semibold text-slate-100 group-hover:text-white line-clamp-2 leading-snug">
          {item.title}
        </p>
        <p className="text-[11px] text-slate-400 truncate capitalize">
          {item.contentType.replace('_', ' ')}
          {item.year ? ` · ${item.year}` : ''}
        </p>
        {item.genres && item.genres.length > 0 && (
          <p className="text-[11px] text-slate-500 truncate">
            {item.genres.slice(0, 2).join(' · ')}
          </p>
        )}
      </div>
    </button>
  );
});
UpNextCard.displayName = 'UpNextCard';

interface EpisodeListButtonProps {
  ep: VodEpisode;
  active: boolean;
  viewMode: 'list' | 'grid';
  thumb?: string;
  onSelect: (ep: VodEpisode) => void;
}

const EpisodeButton = React.memo<EpisodeListButtonProps>(
  ({ ep, active, viewMode, thumb, onSelect }) => {
    if (viewMode === 'grid') {
      return (
        <button
          type="button"
          onClick={() => onSelect(ep)}
          className={`px-2 py-2.5 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1 cursor-pointer border focus-visible:ring-2 focus-visible:ring-[#F41E83] focus:outline-none ${
            active
              ? 'neli-neon-gradient border-transparent text-white shadow'
              : 'bg-[#0A0A0F] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/25'
          }`}
        >
          {active && <Play className="w-3 h-3 fill-white shrink-0" />}
          <span className="truncate">{ep.episodeNumber}</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => onSelect(ep)}
        className={`w-full flex items-center gap-2.5 p-1.5 rounded-lg text-left transition cursor-pointer focus-visible:ring-2 focus-visible:ring-[#F41E83] focus:outline-none ${
          active
            ? 'bg-white/[0.12] text-white'
            : 'hover:bg-white/[0.06] text-slate-200'
        }`}
      >
        <div className="relative w-24 aspect-video shrink-0 rounded-md overflow-hidden bg-[#181824] border border-white/[0.06]">
          {thumb && (
            <img
              src={thumb}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
            {active ? (
              <span className="px-1.5 py-0.5 rounded bg-[#F41E83] text-[9px] font-bold text-white uppercase">
                Playing
              </span>
            ) : (
              <Play className="w-4 h-4 text-white/90 fill-white/80" />
            )}
          </div>
          <span className="absolute bottom-1 right-1 px-1 rounded bg-black/80 text-[9px] font-bold text-slate-100">
            E{ep.episodeNumber}
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold truncate">{ep.title}</p>
          <p className="text-[11px] text-slate-400">
            Season {ep.seasonNumber} · Ep {ep.episodeNumber}
          </p>
        </div>
      </button>
    );
  }
);
EpisodeButton.displayName = 'EpisodeButton';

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
  const [autoplayNext, setAutoplayNext] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTOPLAY_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [theaterMode, setTheaterMode] = useState<boolean>(false);
  const [miniplayer, setMiniplayer] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [langView, setLangView] = useState<'en' | 'sw'>('en');
  const [descExpanded, setDescExpanded] = useState<boolean>(false);
  const [epViewMode, setEpViewMode] = useState<'list' | 'grid'>('list');
  const [copiedShare, setCopiedShare] = useState<boolean>(false);

  const [likedSet, setLikedSet] = useState<Set<string>>(() => readIdSet(LIKED_KEY));
  const [savedSet, setSavedSet] = useState<Set<string>>(() => readIdSet(SAVED_KEY));

  const autoplayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(AUTOPLAY_KEY, autoplayNext ? '1' : '0');
    } catch {}
  }, [autoplayNext]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(!initialItem || initialItem.id !== itemId);
    setDescExpanded(false);
    if (initialItem && initialItem.id === itemId) {
      setItem(initialItem);
      const nextEp = initialEpisode || initialItem.episodes?.[0] || null;
      setActiveEpisode(nextEp);
      setSelectedSeason(nextEp?.seasonNumber || initialItem.seasons?.[0]?.seasonNumber || 1);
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
      .catch(() => {})
      .finally(() => {
        setLoading(false);
      });

    window.scrollTo({ top: 0, behavior: 'auto' });
    return () => {
      controller.abort();
      if (autoplayTimerRef.current) clearTimeout(autoplayTimerRef.current);
    };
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

  const activeEpIdx = useMemo(() => {
    if (!item || !activeEpisode) return -1;
    return item.episodes.findIndex((ep) => ep.id === activeEpisode.id);
  }, [item, activeEpisode]);

  const hasPrevEpisode = activeEpIdx > 0;
  const hasNextEpisode = Boolean(item) && activeEpIdx !== -1 && activeEpIdx + 1 < (item?.episodes?.length || 0);

  const handleSelectEpisode = useCallback((ep: VodEpisode) => {
    setActiveEpisode(ep);
    setSelectedSeason(ep.seasonNumber || 1);
  }, []);

  const handleNextEpisode = useCallback(() => {
    if (!item || activeEpIdx === -1 || activeEpIdx + 1 >= item.episodes.length) return;
    const nextEp = item.episodes[activeEpIdx + 1];
    setActiveEpisode(nextEp);
    setSelectedSeason(nextEp.seasonNumber || 1);
  }, [item, activeEpIdx]);

  const handlePrevEpisode = useCallback(() => {
    if (!item || activeEpIdx <= 0) return;
    const prevEp = item.episodes[activeEpIdx - 1];
    setActiveEpisode(prevEp);
    setSelectedSeason(prevEp.seasonNumber || 1);
  }, [item, activeEpIdx]);

  const handleEnded = useCallback(() => {
    if (!autoplayNext) return;
    if (hasNextEpisode) {
      handleNextEpisode();
    } else if (related.length > 0) {
      autoplayTimerRef.current = setTimeout(() => {
        onSelectRelated(related[0]);
      }, 900);
    }
  }, [autoplayNext, hasNextEpisode, handleNextEpisode, related, onSelectRelated]);

  const toggleLike = useCallback(() => {
    if (!item) return;
    setLikedSet((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      writeIdSet(LIKED_KEY, next);
      return next;
    });
  }, [item]);

  const toggleSave = useCallback(() => {
    if (!item) return;
    setSavedSet((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      writeIdSet(SAVED_KEY, next);
      return next;
    });
  }, [item]);

  const handleShare = useCallback(async () => {
    const shareUrl = window.location.href;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      setCopiedShare(false);
    }
  }, []);

  const toggleAutoplay = useCallback(() => setAutoplayNext((v) => !v), []);
  const toggleTheater = useCallback(() => setTheaterMode((v) => !v), []);
  const toggleMiniplayer = useCallback(() => setMiniplayer((v) => !v), []);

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
  const playerTitle =
    activeEpisode && hasMultipleEpisodes
      ? `${displayTitle} · S${activeEpisode.seasonNumber}·E${activeEpisode.episodeNumber}: ${activeEpisode.title}`
      : displayTitle;
  const isLiked = likedSet.has(item.id);
  const isSaved = savedSet.has(item.id);
  const epThumb = item.backdropUrl || item.posterUrl;
  const hashtags = [
    item.contentType.replace('_', ''),
    ...(item.genres || []).slice(0, 3).map((g) => g.replace(/\s+/g, '')),
  ];

  const playerElement = (
    <VodPlayer
      itemId={item.id}
      title={playerTitle}
      streamUrl={activeStreamUrl}
      posterUrl={epThumb}
      isShortDrama={item.contentType === 'short_drama'}
      theaterMode={theaterMode}
      onToggleTheater={toggleTheater}
      onEnded={handleEnded}
      episodes={item.episodes}
      activeEpisodeId={activeEpisode?.id}
      onSelectEpisode={handleSelectEpisode}
      hasNextEpisode={hasNextEpisode}
      onNextEpisode={handleNextEpisode}
      hasPrevEpisode={hasPrevEpisode}
      onPrevEpisode={handlePrevEpisode}
      miniplayer={miniplayer}
      onToggleMiniplayer={toggleMiniplayer}
      autoplayNext={autoplayNext}
      onToggleAutoplay={toggleAutoplay}
      shortcutsOpen={shortcutsOpen}
      onShortcutsOpenChange={setShortcutsOpen}
    />
  );

  const infoSection = (
    <div className="space-y-4">
      {/* Hashtags + Video Title (matching YouTube wireframe) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          {hashtags.map((tag) => (
            <span key={tag} className="text-[#38BDF8] hover:text-[#7DD3FC] transition">
              #{tag}
            </span>
          ))}
          {item.ageRating === '18+' && (
            <span className="px-1.5 py-0.5 rounded bg-[#F41E83] text-white text-[10px] font-bold">
              18+
            </span>
          )}
        </div>
        <h1 className="text-lg sm:text-xl lg:text-2xl font-bold text-white leading-snug tracking-tight">
          {displayTitle}
          {activeEpisode && hasMultipleEpisodes && (
            <span className="text-slate-400 font-medium text-base sm:text-lg">
              {' '}
              — {activeEpisode.title}
            </span>
          )}
        </h1>
        {item.originalTitle && item.originalTitle !== displayTitle && (
          <p className="text-xs text-slate-400">{item.originalTitle}</p>
        )}
      </div>

      {/* Views/Meta Left + YouTube Action Buttons Right */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-[13px] text-slate-300">
          {item.rating && (
            <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
              <Star className="w-3.5 h-3.5 fill-amber-300" />
              {item.rating.toFixed(1)}
            </span>
          )}
          {item.year && (
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {item.year}
            </span>
          )}
          {item.area && <span className="text-slate-400">{item.area}</span>}
          <span className="text-slate-400 capitalize">
            {item.contentType.replace('_', ' ')}
          </span>
          {hasMultipleEpisodes && (
            <span className="text-slate-400">{item.episodes.length} episodes</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={toggleLike}
            className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer focus-visible:ring-2 focus-visible:ring-[#F41E83] ${
              isLiked
                ? 'bg-[#F41E83]/20 border-[#F41E83]/50 text-[#F41E83]'
                : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.08] text-white'
            }`}
          >
            <ThumbsUp className={`w-3.5 h-3.5 ${isLiked ? 'fill-[#F41E83]' : ''}`} />
            <span>{isLiked ? 'Liked' : 'Like'}</span>
          </button>

          <button
            type="button"
            onClick={toggleSave}
            className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer focus-visible:ring-2 focus-visible:ring-[#F41E83] ${
              isSaved
                ? 'bg-[#2BA6FF]/20 border-[#2BA6FF]/50 text-[#2BA6FF]'
                : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.08] text-white'
            }`}
          >
            <Bookmark className={`w-3.5 h-3.5 ${isSaved ? 'fill-[#2BA6FF]' : ''}`} />
            <span>{isSaved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="shrink-0 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer focus-visible:ring-2 focus-visible:ring-[#F41E83]"
          >
            {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedShare ? 'Copied' : 'Share'}</span>
          </button>

          {item.trailerUrl && (
            <a
              href={item.trailerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Trailer</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
            className="hidden sm:inline-flex shrink-0 px-3 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-slate-200 hover:text-white text-xs font-semibold items-center gap-1.5 transition cursor-pointer focus-visible:ring-2 focus-visible:ring-[#F41E83]"
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>Keys</span>
          </button>
        </div>
      </div>

      {/* Channel / Source Strip (matching bottom strip of YouTube wireframe) */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-[#12121A] border border-white/10 flex items-center justify-center p-1.5 shrink-0">
            <img src={NELI_LOGO_SRC} alt="NeliTv" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">NeliTv Streaming</p>
            <p className="text-xs text-slate-400 truncate">
              HD Stream · No Ads · Auto Proxy Fallback
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(item.titleSw || item.synopsisSw) && (
            <button
              type="button"
              onClick={() => setLangView((prev) => (prev === 'en' ? 'sw' : 'en'))}
              className="px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#F41E83]" />
              <span>{langView === 'en' ? 'EN' : 'SW'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-1.5 rounded-full neli-neon-gradient hover:brightness-110 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shadow-lg shadow-[#F41E83]/25"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Details</span>
          </button>
        </div>
      </div>

      {/* Expandable YouTube Description Box */}
      {(displaySynopsis || (item.genres && item.genres.length > 0)) && (
        <div
          onClick={() => setDescExpanded((v) => !v)}
          className="rounded-xl bg-[#12121A] hover:bg-[#171722] border border-white/[0.07] p-3.5 sm:p-4 cursor-pointer transition space-y-2"
        >
          {item.genres && item.genres.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {item.genres.map((g) => (
                <span
                  key={g}
                  className="px-2 py-0.5 rounded bg-white/[0.06] text-slate-200 text-[11px] font-medium"
                >
                  {g}
                </span>
              ))}
            </div>
          )}
          {displaySynopsis && (
            <>
              <p
                className={`text-sm text-slate-200 leading-relaxed max-w-4xl ${
                  descExpanded ? '' : 'line-clamp-3'
                }`}
              >
                {displaySynopsis}
              </p>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-300">
                {descExpanded ? (
                  <>
                    Show less <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    ...more <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </>
          )}
        </div>
      )}

      {/* TMDB Cast Row */}
      {item.cast && item.cast.length > 0 && (
        <div className="rounded-xl bg-[#12121A] border border-white/[0.07] p-4 space-y-2.5">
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
                      decoding="async"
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
  );

  const sidebarSection = (
    <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 space-y-4">
      {/* Up Next Header + AUTOPLAY Switch (matching wireframe) */}
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-sm font-bold text-white tracking-tight">Up next</h2>
        <button
          type="button"
          onClick={toggleAutoplay}
          role="switch"
          aria-checked={autoplayNext}
          className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white cursor-pointer"
        >
          <span>Autoplay</span>
          <span
            className={`relative w-9 h-5 rounded-full transition-colors ${
              autoplayNext ? 'bg-[#2BA6FF]' : 'bg-white/20'
            }`}
          >
            <span
              className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                autoplayNext ? 'translate-x-4' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Episodes Queue Panel (for Series / Anime / Short Dramas) */}
      {hasMultipleEpisodes && (
        <div className="rounded-xl bg-[#12121A] border border-white/[0.08] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-white/[0.03] border-b border-white/[0.07]">
            <div className="flex items-center gap-2 min-w-0">
              <ListVideo className="w-4 h-4 text-[#F41E83] shrink-0" />
              <span className="text-xs font-bold text-white truncate">
                Episodes ({currentSeasonEpisodes.length})
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setEpViewMode('list')}
                title="List view"
                aria-label="List view"
                className={`p-1 rounded transition cursor-pointer ${
                  epViewMode === 'list' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setEpViewMode('grid')}
                title="Grid view"
                aria-label="Grid view"
                className={`p-1 rounded transition cursor-pointer ${
                  epViewMode === 'grid' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {seasons.length > 1 && (
            <div className="px-3 pt-2.5">
              <select
                value={selectedSeason}
                onChange={(e) => setSelectedSeason(Number(e.target.value))}
                aria-label="Select season"
                className="w-full px-3 py-1.5 rounded-lg bg-[#0A0A0F] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-[#F41E83]"
              >
                {seasons.map((s) => (
                  <option key={s.seasonNumber} value={s.seasonNumber}>
                    {s.label} ({s.episodes.length})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            className={`p-2 overflow-y-auto max-h-[380px] ${
              epViewMode === 'grid'
                ? 'grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-1.5'
                : 'space-y-1'
            }`}
          >
            {currentSeasonEpisodes.map((ep) => (
              <EpisodeButton
                key={ep.id}
                ep={ep}
                active={activeEpisode?.id === ep.id}
                viewMode={epViewMode}
                thumb={epThumb}
                onSelect={handleSelectEpisode}
              />
            ))}
          </div>
        </div>
      )}

      {/* Up Next / Related Horizontal Video Cards (just like YouTube sidebar) */}
      {related.length > 0 && (
        <div className="space-y-1">
          {related.map((rel) => (
            <UpNextCard key={rel.id} item={rel} onSelect={onSelectRelated} />
          ))}
        </div>
      )}
    </aside>
  );

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      {/* Theater Mode: Full-bleed edge-to-edge player above metadata & sidebar */}
      {theaterMode && (
        <div className="w-full bg-black border-b border-white/[0.06]">
          <div className="max-w-[1920px] mx-auto">{playerElement}</div>
        </div>
      )}

      <div className="max-w-[1720px] mx-auto px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4">
        <div className="flex flex-col lg:flex-row lg:items-start gap-5 xl:gap-6">
          {/* Primary Column: Player + Title/Actions/Description/Cast */}
          <div className="flex-1 min-w-0 space-y-4">
            {!theaterMode && playerElement}
            {infoSection}
          </div>

          {/* Right Sidebar: Up Next + Autoplay + Episodes + Related */}
          {sidebarSection}
        </div>
      </div>
    </div>
  );
};
