import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Bookmark,
  Check,
  Info,
  Share2,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  ListVideo,
  Repeat,
  Loader2,
  X,
  Smartphone,
  ArrowLeft,
  Star,
} from 'lucide-react';
import type { VodEpisode, VodItem } from '../types/vod.ts';
import {
  buildStreamProxyUrl,
  fetchVodCatalog,
  fetchVodItemDetail,
  isInMyList,
  toggleMyList,
} from '../lib/vodApi.ts';

interface ShortsFeedPageProps {
  onOpenDetails: (item: VodItem) => void;
}

function ShortMediaImage({
  src,
  alt,
  className,
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[#231428] via-[#12121A] to-[#0f172a]">
        <Smartphone className="w-7 h-7 text-slate-500 mb-2" />
        <span className="text-xs font-medium text-slate-300 line-clamp-2">{alt}</span>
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

interface ShortSlideProps {
  item: VodItem;
  isActive: boolean;
  muted: boolean;
  autoScroll: boolean;
  onToggleMute: () => void;
  onEnded: () => void;
  onOpenDetails: (item: VodItem) => void;
}

const ShortVideoSlide: React.FC<ShortSlideProps> = ({
  item,
  isActive,
  muted,
  autoScroll,
  onToggleMute,
  onEnded,
  onOpenDetails,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);

  const [episodes, setEpisodes] = useState<VodEpisode[]>(item.episodes || []);
  const [epIndex, setEpIndex] = useState(0);
  const [useProxy, setUseProxy] = useState(false);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [saved, setSaved] = useState(() => isInMyList(item.id));
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [copied, setCopied] = useState(false);

  const activeEp = episodes[epIndex] || item.episodes[0];
  const streamUrl = activeEp?.streamUrl || item.streamUrl;
  const effectiveUrl = useProxy ? buildStreamProxyUrl(streamUrl) : streamUrl;

  const openEpisodeDrawer = async () => {
    setShowEpisodes(true);
    if (episodes.length <= 1) {
      try {
        const res = await fetchVodItemDetail(item.id);
        if (res?.item?.episodes?.length > 1) {
          setEpisodes(res.item.episodes);
        }
      } catch {}
    }
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isActive || !streamUrl) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (video) video.pause();
      return;
    }

    setBuffering(true);
    const isM3u8 = streamUrl.toLowerCase().includes('.m3u8');

    const failOver = () => {
      if (!useProxy) setUseProxy(true);
      else setBuffering(false);
    };

    if (isM3u8 && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        maxBufferLength: 16,
        backBufferLength: 10,
      });
      hlsRef.current = hls;
      hls.loadSource(effectiveUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setBuffering(false);
        if (!pausedByUser) video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e: any, data: { fatal?: boolean; type?: string }) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        failOver();
      });
      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    video.src = effectiveUrl;
    const onErr = () => failOver();
    video.addEventListener('error', onErr);
    if (!pausedByUser) video.play().catch(() => {});
    return () => {
      video.removeEventListener('error', onErr);
    };
  }, [effectiveUrl, isActive, pausedByUser, streamUrl, useProxy]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  const handleTapVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      setPausedByUser(false);
      video.play().catch(() => {});
    } else {
      setPausedByUser(true);
      video.pause();
    }
  };

  const handleVideoEnded = () => {
    if (epIndex + 1 < episodes.length && !autoScroll) {
      setEpIndex((prev) => prev + 1);
      return;
    }
    if (autoScroll) onEnded();
  };

  const handleShare = async () => {
    const url = `${window.location.origin}/vod/${encodeURIComponent(item.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  return (
    <div className="relative h-full w-full snap-start snap-always flex items-center justify-center bg-[#0A0A0F] overflow-hidden">
      {item.posterUrl && (
        <img
          src={item.posterUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="hidden sm:block absolute inset-0 w-full h-full object-cover blur-3xl opacity-25 scale-110 pointer-events-none"
        />
      )}

      <div className="relative h-full w-full sm:w-auto sm:aspect-[9/16] max-w-[520px] bg-black overflow-hidden sm:border-x sm:border-white/[0.08] shadow-2xl">
        <video
          ref={videoRef}
          poster={item.posterUrl}
          muted={muted}
          playsInline
          crossOrigin="anonymous"
          preload={isActive ? 'auto' : 'none'}
          onClick={handleTapVideo}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onEnded={handleVideoEnded}
          className="w-full h-full object-cover cursor-pointer"
        />

        <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/75 to-transparent pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-60 bg-gradient-to-t from-black/95 via-black/55 to-transparent pointer-events-none" />

        {isActive && buffering && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-9 h-9 text-[#F41E83] animate-spin" />
          </div>
        )}

        {pausedByUser && (
          <button
            type="button"
            onClick={handleTapVideo}
            aria-label="Resume short"
            className="absolute inset-0 flex items-center justify-center cursor-pointer"
          >
            <div className="w-16 h-16 rounded-full bg-black/60 border border-white/25 flex items-center justify-center">
              <Play className="w-7 h-7 text-white fill-white ml-1" />
            </div>
          </button>
        )}

        {/* Right Vertical Action Rail */}
        <div className="absolute right-3 bottom-24 z-20 flex flex-col items-center gap-3.5 text-white">
          <button
            type="button"
            onClick={onToggleMute}
            className="flex flex-col items-center gap-1 cursor-pointer min-w-[44px]"
            title={muted ? 'Unmute' : 'Mute'}
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </div>
            <span className="text-[10px] font-semibold">{muted ? 'Muted' : 'Sound'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSaved(toggleMyList(item))}
            className="flex flex-col items-center gap-1 cursor-pointer min-w-[44px]"
            title="Save to My List"
          >
            <div
              className={`w-11 h-11 rounded-full backdrop-blur-sm border flex items-center justify-center transition ${
                saved
                  ? 'bg-[#F41E83] border-[#F41E83]'
                  : 'bg-black/55 border-white/15 hover:bg-white/20'
              }`}
            >
              {saved ? <Check className="w-5 h-5" /> : <Bookmark className="w-5 h-5" />}
            </div>
            <span className="text-[10px] font-semibold">{saved ? 'Saved' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={openEpisodeDrawer}
            className="flex flex-col items-center gap-1 cursor-pointer min-w-[44px]"
            title="Choose Episode"
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              <ListVideo className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-semibold tabular-nums">
              {episodes.length > 1 ? `${episodes.length} Eps` : 'Episodes'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetails(item)}
            className="flex flex-col items-center gap-1 cursor-pointer min-w-[44px]"
            title="Full Details"
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              <Info className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-semibold">Details</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="flex flex-col items-center gap-1 cursor-pointer min-w-[44px]"
            title="Share"
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              {copied ? <Check className="w-5 h-5 text-[#1ce783]" /> : <Share2 className="w-5 h-5" />}
            </div>
            <span className="text-[10px] font-semibold">{copied ? 'Copied' : 'Share'}</span>
          </button>
        </div>

        {/* Bottom-Left Metadata (Clean unboxed metadata) */}
        <div className="absolute left-4 right-20 bottom-6 z-20 space-y-2 text-white pointer-events-auto">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-200 tabular-nums">
            <span className="text-[#F41E83] font-bold">Short Drama</span>
            <span aria-hidden="true">·</span>
            <span>
              Ep {epIndex + 1} / {episodes.length}
            </span>
            {item.year && (
              <>
                <span aria-hidden="true">·</span>
                <span>{item.year}</span>
              </>
            )}
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold leading-tight line-clamp-2 drop-shadow">
            {item.title}
          </h2>
          {item.synopsis && (
            <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed">{item.synopsis}</p>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleTapVideo}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {pausedByUser ? <Play className="w-3.5 h-3.5 fill-white" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{pausedByUser ? 'Play' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenDetails(item)}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
            >
              More info
            </button>
          </div>
        </div>

        {/* Episode Picker Sheet */}
        {showEpisodes && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[60%] bg-[#12121A]/98 border-t border-white/15 rounded-t-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white tabular-nums">
                Select Episode ({episodes.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowEpisodes(false)}
                className="p-2 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2 overflow-y-auto pr-1">
              {episodes.map((ep, idx) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    setEpIndex(idx);
                    setPausedByUser(false);
                    setShowEpisodes(false);
                  }}
                  className={`min-h-[42px] py-2 px-2 rounded-lg text-xs font-bold transition cursor-pointer border tabular-nums ${
                    idx === epIndex
                      ? 'bg-[#F41E83] border-[#F41E83] text-white'
                      : 'bg-[#0A0A0F] border-white/10 text-slate-200 hover:border-white/30'
                  }`}
                >
                  {ep.episodeNumber}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const ShortsFeedPage: React.FC<ShortsFeedPageProps> = ({ onOpenDetails }) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const horizontalStripRef = useRef<HTMLDivElement>(null);
  const verticalRailRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [items, setItems] = useState<VodItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [viewMode, setViewMode] = useState<'explore' | 'feed'>('explore');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroSaved, setHeroSaved] = useState(false);

  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  const loadPage = useCallback(async (nextPage: number, append: boolean, signal?: AbortSignal) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const res = await fetchVodCatalog({
        contentType: 'short_drama',
        page: nextPage,
        limit: 60,
        signal,
      });
      if (res.success && Array.isArray(res.items)) {
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((it) => it.id));
          return [...prev, ...res.items.filter((it) => !seen.has(it.id))];
        });
        setTotal(res.total || res.items.length);
        setPage(res.page || nextPage);
        setTotalPages(res.totalPages || 1);
      }
    } catch {} finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadPage(1, false, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  // Infinite scroll to pull all 155+ Shorts seamlessly
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || viewMode !== 'explore' || loading || loadingMore || page >= totalPages) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadPage(page + 1, true);
        }
      },
      { rootMargin: '550px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode, loading, loadingMore, page, totalPages, loadPage]);

  // Derived showcase sections
  const featuredItems = useMemo(() => {
    const withArt = items.filter((it) => Boolean(it.posterUrl || it.backdropUrl));
    return (withArt.length >= 6 ? withArt : items).slice(0, 6);
  }, [items]);

  const horizontalShowcase = useMemo(() => {
    const start = featuredItems.length > 3 ? 2 : 0;
    const slice = items.slice(start, start + 14);
    return slice.length >= 4 ? slice : items.slice(0, 14);
  }, [items, featuredItems.length]);

  const verticalTopPicks = useMemo(() => items.slice(0, 12), [items]);

  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) {
      for (const g of it.genres || []) {
        if (!g || g === 'Short Drama' || g === 'Shorts') continue;
        counts.set(g, (counts.get(g) || 0) + 1);
      }
    }
    return [
      'All',
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([g]) => g),
    ];
  }, [items]);

  const filteredGridItems = useMemo(() => {
    if (selectedGenre === 'All') return items;
    const lower = selectedGenre.toLowerCase();
    return items.filter(
      (it) =>
        (it.genre || '').toLowerCase() === lower ||
        (it.genres || []).some((g) => g.toLowerCase() === lower)
    );
  }, [items, selectedGenre]);

  const activeHero = featuredItems[heroIdx] || items[0];

  useEffect(() => {
    setHeroSaved(activeHero ? isInMyList(activeHero.id) : false);
  }, [activeHero]);

  useEffect(() => {
    if (viewMode !== 'explore' || featuredItems.length <= 1) return;
    const timer = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % featuredItems.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [viewMode, featuredItems.length]);

  const launchFeedAt = useCallback(
    (item: VodItem) => {
      const idx = Math.max(0, items.findIndex((it) => it.id === item.id));
      setActiveIndex(idx);
      setViewMode('feed');
      requestAnimationFrame(() => {
        const container = scrollContainerRef.current;
        const slide = container?.children[idx] as HTMLElement | undefined;
        if (slide) slide.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    },
    [items]
  );

  const scrollToIndex = useCallback(
    (idx: number) => {
      const el = scrollContainerRef.current;
      if (!el || items.length === 0) return;
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      setActiveIndex(clamped);
      const slide = el.children[clamped] as HTMLElement | undefined;
      if (slide) slide.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [items.length]
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || viewMode !== 'feed') return;
    const onScroll = () => {
      const h = el.clientHeight || 1;
      const idx = Math.round(el.scrollTop / h);
      if (idx !== activeIndex && idx >= 0 && idx < items.length) {
        setActiveIndex(idx);
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [activeIndex, items.length, viewMode]);

  const nudgeStrip = (ref: React.RefObject<HTMLDivElement | null>, dir: number) => {
    ref.current?.scrollBy({ left: dir * 600, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#0A0A0F] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#F41E83]" />
      </div>
    );
  }

  // FULL-SCREEN VERTICAL SWIPE PLAYER
  if (viewMode === 'feed') {
    return (
      <div className="relative h-[calc(100vh-4rem)] w-full bg-[#0A0A0F] overflow-hidden">
        <div className="absolute top-3 left-3 right-3 sm:left-6 sm:right-6 z-30 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-2 pointer-events-auto">
            <button
              type="button"
              onClick={() => setViewMode('explore')}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-black/65 hover:bg-black/85 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Browse</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoScroll((v) => !v)}
              className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border backdrop-blur-md transition cursor-pointer whitespace-nowrap shrink-0 ${
                autoScroll
                  ? 'bg-[#F41E83]/90 border-[#F41E83] text-white'
                  : 'bg-black/60 border-white/15 text-slate-200 hover:bg-black/80'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>Auto-Scroll {autoScroll ? 'On' : 'Off'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setViewMode('explore')}
            className="pointer-events-auto min-h-[40px] px-3.5 py-1.5 rounded-lg bg-black/65 hover:bg-black/85 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Explore</span>
          </button>
        </div>

        <div className="hidden md:flex flex-col gap-2 absolute right-6 top-1/2 -translate-y-1/2 z-30">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => scrollToIndex(activeIndex - 1)}
            aria-label="Previous short"
            className="w-11 h-11 rounded-full bg-[#12121A]/90 hover:bg-[#F41E83] border border-white/15 text-white flex items-center justify-center transition disabled:opacity-35 cursor-pointer"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={activeIndex >= items.length - 1}
            onClick={() => scrollToIndex(activeIndex + 1)}
            aria-label="Next short"
            className="w-11 h-11 rounded-full bg-[#12121A]/90 hover:bg-[#F41E83] border border-white/15 text-white flex items-center justify-center transition disabled:opacity-35 cursor-pointer"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          className="h-full w-full overflow-y-scroll snap-y snap-mandatory scrollbar-none"
        >
          {items.map((item, idx) => (
            <ShortVideoSlide
              key={item.id}
              item={item}
              isActive={idx === activeIndex}
              muted={muted}
              autoScroll={autoScroll}
              onToggleMute={() => setMuted((m) => !m)}
              onEnded={() => {
                if (idx + 1 < items.length) scrollToIndex(idx + 1);
              }}
              onOpenDetails={onOpenDetails}
            />
          ))}
        </div>
      </div>
    );
  }

  // GORGEOUS EXPLORE HUB (HORIZONTAL WIDESCREEN + VERTICAL PORTRAIT + FULL VERTICAL WALL)
  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
      {/* 1. SPLIT SPOTLIGHT HERO */}
      {activeHero && (
        <section className="relative w-full overflow-hidden border-b border-white/[0.06]">
          <div className="absolute inset-0">
            {(activeHero.backdropUrl || activeHero.posterUrl) && (
              <img
                key={activeHero.id}
                src={activeHero.backdropUrl || activeHero.posterUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-35 blur-2xl scale-110 transition-opacity duration-500"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F] via-[#0A0A0F]/65 to-[#0A0A0F]/45" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0A0F] via-[#0A0A0F]/75 to-transparent" />
          </div>

          <div className="relative z-10 max-w-[1680px] mx-auto px-4 sm:px-8 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-[1fr_auto] items-center gap-8">
            <div className="space-y-4 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-200 tabular-nums">
                <span className="text-[#F41E83] font-bold">Short Dramas</span>
                {activeHero.year && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.year}</span>
                  </>
                )}
                {activeHero.episodes.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.episodes.length} episodes</span>
                  </>
                )}
                {activeHero.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.genre}</span>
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

              <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight leading-[1.06] text-balance">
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
                  onClick={() => launchFeedAt(activeHero)}
                  className="min-h-[44px] px-5 sm:px-6 py-2.5 rounded-xl neli-neon-gradient neli-neon-glow hover:brightness-110 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Watch Now</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveIndex(0);
                    setViewMode('feed');
                  }}
                  className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Smartphone className="w-4 h-4 text-[#F41E83]" />
                  <span>Swipe Feed</span>
                </button>

                <button
                  type="button"
                  onClick={() => setHeroSaved(toggleMyList(activeHero))}
                  className={`min-h-[44px] px-4 py-2.5 rounded-xl border font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                    heroSaved
                      ? 'bg-[#F41E83] border-[#F41E83] text-white'
                      : 'bg-white/5 hover:bg-white/15 border-white/15 text-white'
                  }`}
                >
                  {heroSaved ? <Check className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                  <span>{heroSaved ? 'Saved' : 'Save'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenDetails(activeHero)}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-transparent hover:bg-white/10 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Info className="w-4 h-4" />
                  <span>Details</span>
                </button>
              </div>

              {featuredItems.length > 1 && (
                <div className="flex items-center gap-1.5 pt-2">
                  {featuredItems.map((h, i) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setHeroIdx(i)}
                      aria-label={`Featured short ${i + 1}`}
                      className={`h-1 rounded-full transition-all cursor-pointer ${
                        i === heroIdx
                          ? 'w-8 neli-neon-gradient'
                          : 'w-3 bg-white/30 hover:bg-white/55'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Right Crisp Vertical 9:16 Showcase Poster */}
            <div className="hidden sm:flex justify-center lg:justify-end">
              <button
                type="button"
                onClick={() => launchFeedAt(activeHero)}
                className="group relative w-[210px] lg:w-[235px] aspect-[9/16] rounded-2xl overflow-hidden bg-[#12121A] border border-white/15 shadow-2xl shadow-black/60 cursor-pointer transition duration-200 hover:-translate-y-1 hover:border-[#F41E83]/70"
              >
                <ShortMediaImage
                  src={activeHero.posterUrl}
                  alt={activeHero.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/30">
                  <div className="w-12 h-12 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
                    <Play className="w-5 h-5 fill-white ml-0.5" />
                  </div>
                </div>
                <div className="absolute bottom-3 left-3 right-3 text-left">
                  <p className="text-xs font-bold text-white line-clamp-1">{activeHero.title}</p>
                  <p className="text-[11px] text-slate-300 tabular-nums">
                    {activeHero.episodes.length} episodes
                  </p>
                </div>
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-8 space-y-10">
        {/* 2. HORIZONTAL WIDESCREEN STRIP (16:9 / Landscape Cards) */}
        {horizontalShowcase.length > 0 && (
          <section className="space-y-3 group/hstrip">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-xl font-bold text-white tracking-tight">
                  Trending Widescreen
                </h2>
                <p className="text-xs text-slate-400">
                  Swipe sideways to preview popular mini-series
                </p>
              </div>
              <div className="hidden sm:flex items-center gap-1 opacity-75 group-hover/hstrip:opacity-100 transition">
                <button
                  type="button"
                  onClick={() => nudgeStrip(horizontalStripRef, -1)}
                  aria-label="Scroll horizontal shorts left"
                  className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeStrip(horizontalStripRef, 1)}
                  aria-label="Scroll horizontal shorts right"
                  className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              ref={horizontalStripRef}
              className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory scrollbar-none"
            >
              {horizontalShowcase.map((item) => (
                <button
                  key={`hz-${item.id}`}
                  type="button"
                  onClick={() => launchFeedAt(item)}
                  className="group relative w-[275px] sm:w-[325px] lg:w-[360px] shrink-0 snap-start aspect-[16/10] rounded-2xl overflow-hidden bg-[#12121A] border border-white/[0.08] hover:border-[#F41E83]/60 text-left transition duration-200 hover:-translate-y-0.5 cursor-pointer"
                >
                  <ShortMediaImage
                    src={item.backdropUrl || item.posterUrl}
                    alt={item.title}
                    className="w-full h-full object-cover object-top group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent" />
                  <div className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white group-hover:bg-[#F41E83] group-hover:border-[#F41E83] transition">
                    <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                  </div>
                  <div className="absolute inset-x-0 bottom-0 p-4 space-y-1">
                    <h3 className="text-sm sm:text-base font-bold text-white line-clamp-1 group-hover:text-[#F41E83] transition">
                      {item.title}
                    </h3>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300 tabular-nums truncate">
                      <span>{item.episodes.length} eps</span>
                      {item.genre && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{item.genre}</span>
                        </>
                      )}
                      {item.year && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.year}</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* 3. VERTICAL PORTRAIT RANKED RAIL (9:16) */}
        {verticalTopPicks.length > 0 && (
          <section className="space-y-3 group/vstrip">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-xl font-bold text-white tracking-tight">
                  Top Vertical Picks
                </h2>
                <p className="text-xs text-slate-400">
                  Full-height 9:16 stories made for quick binge watching
                </p>
              </div>
              <div className="hidden sm:flex items-center gap-1 opacity-75 group-hover/vstrip:opacity-100 transition">
                <button
                  type="button"
                  onClick={() => nudgeStrip(verticalRailRef, -1)}
                  aria-label="Scroll vertical picks left"
                  className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeStrip(verticalRailRef, 1)}
                  aria-label="Scroll vertical picks right"
                  className="w-8 h-8 rounded-full bg-[#12121A] border border-white/10 text-white flex items-center justify-center hover:bg-white/10 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              ref={verticalRailRef}
              className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory scrollbar-none"
            >
              {verticalTopPicks.map((item, idx) => (
                <button
                  key={`vp-${item.id}`}
                  type="button"
                  onClick={() => launchFeedAt(item)}
                  className="group relative w-[176px] sm:w-[196px] pl-6 shrink-0 snap-start text-left cursor-pointer"
                >
                  <span
                    aria-hidden="true"
                    className="absolute left-0 bottom-10 z-0 text-[76px] font-black leading-none text-white/15 select-none pointer-events-none tabular-nums"
                    style={{ WebkitTextStroke: '1.5px rgba(255,255,255,0.28)' }}
                  >
                    {idx + 1}
                  </span>
                  <div className="relative z-10 aspect-[9/16] rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.08] group-hover:border-[#F41E83]/60 transition duration-200 group-hover:-translate-y-0.5">
                    <ShortMediaImage
                      src={item.posterUrl}
                      alt={item.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/35">
                      <div className="w-10 h-10 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-white ml-0.5" />
                      </div>
                    </div>
                    <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-white tabular-nums">
                      {item.episodes.length} Ep
                    </span>
                  </div>
                  <p className="relative z-10 pt-2 text-xs sm:text-[13px] font-semibold text-white line-clamp-1 group-hover:text-[#F41E83] transition">
                    {item.title}
                  </p>
                  <p className="relative z-10 text-[11px] text-slate-400 truncate">
                    {item.genre || 'Short Drama'}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* 4. FULL VERTICAL GRID (9:16 ALL THE WAY DOWN) */}
        <section className="space-y-5 pt-2 border-t border-white/[0.06]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-3">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                All Short Dramas
              </h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {total.toLocaleString()} vertical mini-series · Showing {filteredGridItems.length.toLocaleString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveIndex(0);
                setViewMode('feed');
              }}
              className="min-h-[40px] self-start sm:self-auto px-4 py-2 rounded-xl bg-[#F41E83] hover:bg-[#d91774] text-white text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Open Full-Screen Feed</span>
            </button>
          </div>

          {genreOptions.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {genreOptions.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGenre(g)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    selectedGenre === g
                      ? 'bg-white text-[#0A0A0F]'
                      : 'bg-[#12121A] text-slate-300 border border-white/[0.07] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
            {filteredGridItems.map((item) => (
              <button
                key={`vg-${item.id}`}
                type="button"
                onClick={() => launchFeedAt(item)}
                className="cv-auto group text-left flex flex-col cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F41E83] rounded-xl"
              >
                <div className="relative aspect-[9/16] w-full rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.07] group-hover:border-[#F41E83]/60 transition duration-200 group-hover:-translate-y-0.5">
                  <ShortMediaImage
                    src={item.posterUrl}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/90 via-transparent to-transparent" />
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold text-white tabular-nums">
                    {item.episodes.length} Ep
                  </span>
                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition bg-black/35">
                    <div className="w-10 h-10 rounded-full bg-[#F41E83] text-white flex items-center justify-center shadow-lg">
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    </div>
                  </div>
                </div>
                <div className="pt-2 space-y-0.5 min-w-0">
                  <p className="text-xs sm:text-[13px] font-semibold text-white line-clamp-1 group-hover:text-[#F41E83] transition">
                    {item.title}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate tabular-nums">
                    {item.year && <span>{item.year}</span>}
                    {item.year && item.genre && <span aria-hidden="true">·</span>}
                    <span className="truncate">{item.genre || 'Short Drama'}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {page < totalPages && (
            <div ref={sentinelRef} className="flex justify-center pt-5">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadPage(page + 1, true)}
                className="min-h-[44px] px-7 py-2.5 rounded-xl bg-[#12121A] hover:bg-[#F41E83] border border-white/10 hover:border-[#F41E83] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition disabled:opacity-60 cursor-pointer tabular-nums"
              >
                <ChevronDown className="w-4 h-4" />
                <span>
                  {loadingMore
                    ? 'Loading more shorts...'
                    : `Load More (${Math.max(0, total - items.length).toLocaleString()} remaining)`}
                </span>
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
