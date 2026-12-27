import React, { useEffect, useRef, useState, useCallback } from 'react';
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
  LayoutGrid,
  ListVideo,
  Repeat,
  Loader2,
  X,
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

  // Fetch full episode list when user opens Episodes drawer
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
      if (video) {
        video.pause();
      }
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
    if (autoScroll) {
      onEnded();
    }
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
      {/* Blurred Ambient Backdrop for Desktop 9:16 framing */}
      {item.posterUrl && (
        <img
          src={item.posterUrl}
          alt=""
          aria-hidden="true"
          className="hidden sm:block absolute inset-0 w-full h-full object-cover blur-3xl opacity-20 scale-110 pointer-events-none"
        />
      )}

      {/* Centered Vertical Short Frame */}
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

        {/* Top gradient for readability */}
        <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/70 to-transparent pointer-events-none" />
        {/* Bottom gradient */}
        <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/95 via-black/55 to-transparent pointer-events-none" />

        {/* Buffering Spinner */}
        {isActive && buffering && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-9 h-9 text-[#F41E83] animate-spin" />
          </div>
        )}

        {/* Paused Indicator */}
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

        {/* Right Vertical Action Rail (TikTok/Reels style) */}
        <div className="absolute right-3 bottom-24 z-20 flex flex-col items-center gap-4 text-white">
          <button
            type="button"
            onClick={onToggleMute}
            className="flex flex-col items-center gap-1 cursor-pointer"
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
            className="flex flex-col items-center gap-1 cursor-pointer"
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
            className="flex flex-col items-center gap-1 cursor-pointer"
            title="Choose Episode"
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              <ListVideo className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-semibold">
              {episodes.length > 1 ? `${episodes.length} Eps` : 'Episodes'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetails(item)}
            className="flex flex-col items-center gap-1 cursor-pointer"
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
            className="flex flex-col items-center gap-1 cursor-pointer"
            title="Share"
          >
            <div className="w-11 h-11 rounded-full bg-black/55 backdrop-blur-sm border border-white/15 flex items-center justify-center hover:bg-white/20 transition">
              {copied ? <Check className="w-5 h-5 text-[#1ce783]" /> : <Share2 className="w-5 h-5" />}
            </div>
            <span className="text-[10px] font-semibold">{copied ? 'Copied' : 'Share'}</span>
          </button>
        </div>

        {/* Bottom-Left Metadata */}
        <div className="absolute left-4 right-20 bottom-6 z-20 space-y-2 text-white pointer-events-auto">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="px-2 py-0.5 rounded bg-[#F41E83] text-white uppercase tracking-wide">
              Short Drama
            </span>
            <span className="px-2 py-0.5 rounded bg-black/60 border border-white/15">
              Ep {epIndex + 1} / {episodes.length}
            </span>
            {item.year && <span className="text-slate-300">{item.year}</span>}
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold leading-tight line-clamp-2 drop-shadow">
            {item.title}
          </h2>
          {item.synopsis && (
            <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed">
              {item.synopsis}
            </p>
          )}
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleTapVideo}
              className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {pausedByUser ? <Play className="w-3 h-3 fill-white" /> : <Pause className="w-3 h-3" />}
              <span>{pausedByUser ? 'Play' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenDetails(item)}
              className="px-3 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold cursor-pointer"
            >
              More info
            </button>
          </div>
        </div>

        {/* Slide-up Episode Picker Sheet */}
        {showEpisodes && (
          <div className="absolute inset-x-0 bottom-0 z-30 max-h-[60%] bg-[#12121A]/98 border-t border-white/15 rounded-t-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Select Episode ({episodes.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowEpisodes(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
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
                  className={`py-2.5 px-2 rounded-lg text-xs font-bold transition cursor-pointer border ${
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
  const [items, setItems] = useState<VodItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'feed' | 'grid'>('feed');
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetchVodCatalog({
      contentType: 'short_drama',
      page: 1,
      limit: 48,
      signal: controller.signal,
    })
      .then((res) => {
        if (res.success && Array.isArray(res.items)) {
          setItems(res.items);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, []);

  const scrollToIndex = useCallback(
    (idx: number) => {
      const el = scrollContainerRef.current;
      if (!el || items.length === 0) return;
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      setActiveIndex(clamped);
      const slide = el.children[clamped] as HTMLElement | undefined;
      if (slide) {
        slide.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [items.length]
  );

  // Sync activeIndex cleanly as user scrolls vertically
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

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-[#0A0A0F] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#F41E83]" />
      </div>
    );
  }

  if (viewMode === 'grid') {
    return (
      <div className="min-h-screen bg-[#0A0A0F] text-slate-100 pb-24 md:pb-16">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-6 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white">Short Dramas</h1>
              <p className="text-xs sm:text-sm text-slate-400">
                {items.length} vertical 9:16 mini-series
              </p>
            </div>
            <button
              type="button"
              onClick={() => setViewMode('feed')}
              className="px-4 py-2 rounded-xl bg-[#F41E83] hover:bg-[#d91774] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Auto-Scroll Feed</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenDetails(item)}
                className="group text-left rounded-xl overflow-hidden bg-[#12121A] border border-white/[0.06] hover:border-[#F41E83]/50 transition cursor-pointer"
              >
                <div className="relative aspect-[9/16] bg-[#181824] overflow-hidden">
                  {item.posterUrl && (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/90 via-transparent to-transparent" />
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-white">
                    {item.episodes.length} eps
                  </span>
                </div>
                <div className="p-2.5">
                  <p className="text-xs font-semibold text-white line-clamp-2 group-hover:text-[#F41E83]">
                    {item.title}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-[calc(100vh-4rem)] md:h-[calc(100vh-4rem)] w-full bg-[#0A0A0F] overflow-hidden">
      {/* Top Floating Feed Controls */}
      <div className="absolute top-3 left-3 right-3 sm:left-6 sm:right-6 z-30 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 border backdrop-blur-md transition cursor-pointer ${
              autoScroll
                ? 'bg-[#F41E83]/90 border-[#F41E83] text-white'
                : 'bg-black/60 border-white/15 text-slate-200 hover:bg-black/80'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Auto-Scroll {autoScroll ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setViewMode('grid')}
          className="pointer-events-auto px-3 py-1.5 rounded-lg bg-black/60 hover:bg-black/80 border border-white/15 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md cursor-pointer"
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          <span>Grid</span>
        </button>
      </div>

      {/* Desktop Up / Down Arrow Buttons */}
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

      {/* Snap-Scroll Vertical Shorts Stream */}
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
              if (idx + 1 < items.length) {
                scrollToIndex(idx + 1);
              }
            }}
            onOpenDetails={onOpenDetails}
          />
        ))}
      </div>
    </div>
  );
};
