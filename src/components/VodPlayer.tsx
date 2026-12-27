import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Subtitles,
  Settings,
  RefreshCw,
  RectangleHorizontal,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  ListVideo,
  ChevronRight,
  X,
} from 'lucide-react';
import { CAPTION_LANGUAGES, type CaptionLangCode, type VodEpisode } from '../types/vod.ts';
import { buildCaptionsUrl, buildStreamProxyUrl } from '../lib/vodApi.ts';

interface VodPlayerProps {
  itemId: string;
  title: string;
  streamUrl: string;
  posterUrl?: string;
  isShortDrama?: boolean;
  theaterMode: boolean;
  onToggleTheater: () => void;
  onEnded?: () => void;
  episodes?: VodEpisode[];
  activeEpisodeId?: string;
  onSelectEpisode?: (ep: VodEpisode) => void;
  onNextEpisode?: () => void;
  hasNextEpisode?: boolean;
}

interface QualityOption {
  index: number;
  label: string;
  height: number;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const VodPlayer: React.FC<VodPlayerProps> = ({
  itemId,
  title,
  streamUrl,
  posterUrl,
  isShortDrama = false,
  theaterMode,
  onToggleTheater,
  onEnded,
  episodes = [],
  activeEpisodeId,
  onSelectEpisode,
  onNextEpisode,
  hasNextEpisode = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [useProxy, setUseProxy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);

  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([
    { index: -1, label: 'Auto', height: 0 },
  ]);
  const [selectedQuality, setSelectedQuality] = useState(-1);
  const [selectedCaption, setSelectedCaption] = useState<CaptionLangCode | 'off'>('off');

  const [openMenu, setOpenMenu] = useState<'none' | 'captions' | 'settings' | 'episodes'>('none');

  const effectiveUrl = useProxy ? buildStreamProxyUrl(streamUrl) : streamUrl;
  const isM3u8 = streamUrl.toLowerCase().includes('.m3u8');

  // Reset proxy fallback when episode / stream changes
  useEffect(() => {
    setUseProxy(false);
    setErrorMsg(null);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(0);
    setSelectedQuality(-1);
    setQualityOptions([{ index: -1, label: 'Auto', height: 0 }]);
  }, [streamUrl]);

  const scheduleHideControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (openMenu !== 'none') return;
    hideTimerRef.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 3200);
  }, [isPlaying, openMenu]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  // Load stream (direct first, automatic proxy fallback on fatal network/CORS error)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setErrorMsg(null);
    setIsBuffering(true);

    const handleFatalFailure = () => {
      if (!useProxy) {
        // Automatic proxy fallback for CORS / HTTP mixed content issues
        setUseProxy(true);
      } else {
        setIsBuffering(false);
        setErrorMsg('Unable to play this stream right now. Try retrying or choosing another episode.');
      }
    };

    if (isM3u8 && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
        backBufferLength: 60,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 3,
      });
      hlsRef.current = hls;

      hls.loadSource(effectiveUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event: any, data: { levels?: Array<{ height?: number }> }) => {
        setIsBuffering(false);
        const levels = Array.isArray(data.levels) ? data.levels : [];
        const uniqueHeights = new Map<number, number>();
        levels.forEach((lvl: { height?: number }, idx: number) => {
          const h = lvl.height || 0;
          if (h > 0 && !uniqueHeights.has(h)) uniqueHeights.set(h, idx);
        });
        const built: QualityOption[] = [{ index: -1, label: 'Auto', height: 0 }];
        const sorted = Array.from(uniqueHeights.entries()).sort((a, b) => b[0] - a[0]);
        for (const [h, idx] of sorted) {
          const label = h >= 1000 ? '1080p' : h >= 680 ? '720p' : h >= 440 ? '480p' : `${h}p`;
          built.push({ index: idx, label, height: h });
        }
        // Provide standard preset labels even if upstream manifest only has a single rendition
        if (built.length === 1) {
          built.push(
            { index: 1080, label: '1080p', height: 1080 },
            { index: 720, label: '720p', height: 720 },
            { index: 480, label: '480p', height: 480 }
          );
        }
        setQualityOptions(built);
        video.play().catch(() => {});
      });

      hls.on(Hls.Events.ERROR, (_event: any, data: { fatal?: boolean; type?: string }) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        handleFatalFailure();
      });

      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    // Native Safari HLS or direct MP4 playback
    video.src = effectiveUrl;
    const onNativeError = () => handleFatalFailure();
    video.addEventListener('error', onNativeError);
    video.play().catch(() => {});

    return () => {
      video.removeEventListener('error', onNativeError);
    };
  }, [effectiveUrl, isM3u8, reloadNonce, streamUrl, useProxy]);

  // Apply playback rate
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Activate/deactivate selected caption text track
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const timer = setTimeout(() => {
      const tracks = video.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].mode =
          selectedCaption !== 'off' && tracks[i].language === selectedCaption
            ? 'showing'
            : 'disabled';
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [selectedCaption, effectiveUrl, itemId]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    scheduleHideControls();
  }, [scheduleHideControls]);

  const skipBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) {
        video.volume = 0.8;
        setVolume(0.8);
      }
      setIsMuted(false);
    } else {
      video.muted = true;
      setIsMuted(true);
    }
  }, []);

  const handleVolumeChange = (nextVal: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(1, nextVal));
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const next = Number(e.target.value);
    video.currentTime = next;
    setCurrentTime(next);
  };

  const handleQualitySelect = (opt: QualityOption) => {
    setSelectedQuality(opt.index);
    const hls = hlsRef.current;
    if (hls) {
      if (opt.index === -1) {
        hls.currentLevel = -1;
      } else if (opt.index < hls.levels.length) {
        hls.currentLevel = opt.index;
      } else {
        // Choose closest available rendition by height
        let bestIdx = -1;
        let bestDiff = Number.POSITIVE_INFINITY;
        hls.levels.forEach((lvl: { height?: number }, idx: number) => {
          const diff = Math.abs((lvl.height || 0) - opt.height);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = idx;
          }
        });
        hls.currentLevel = bestIdx;
      }
    }
    setOpenMenu('none');
  };

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {
        const video = videoRef.current as any;
        video?.webkitEnterFullscreen?.();
      });
    }
  }, []);

  const handleRetry = () => {
    setErrorMsg(null);
    setIsBuffering(true);
    setReloadNonce((n) => n + 1);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={scheduleHideControls}
      onTouchStart={scheduleHideControls}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement) return;
        if (e.key === ' ' || e.key.toLowerCase() === 'k') {
          e.preventDefault();
          togglePlay();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          skipBy(-10);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          skipBy(10);
        } else if (e.key.toLowerCase() === 'm') {
          toggleMute();
        } else if (e.key.toLowerCase() === 'f') {
          toggleFullscreen();
        }
      }}
      tabIndex={0}
      className={`group relative w-full bg-black rounded-xl overflow-hidden border border-white/10 focus:outline-none focus:border-[#F41E83]/60 ${
        isShortDrama ? 'aspect-[9/14] sm:aspect-video max-h-[76vh]' : 'aspect-video'
      }`}
    >
      <video
        ref={videoRef}
        poster={posterUrl}
        playsInline
        crossOrigin="anonymous"
        preload="metadata"
        onClick={() => {
          if (openMenu !== 'none') {
            setOpenMenu('none');
          } else {
            togglePlay();
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          setShowControls(true);
        }}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => setIsBuffering(false)}
        onCanPlay={() => setIsBuffering(false)}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration)) setDuration(v.duration);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setCurrentTime(v.currentTime);
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          onEnded?.();
        }}
        className="w-full h-full object-contain bg-black cursor-pointer"
      >
        {CAPTION_LANGUAGES.map((lang) => (
          <track
            key={lang.code}
            kind="subtitles"
            label={lang.label}
            srcLang={lang.code}
            src={selectedCaption === lang.code ? buildCaptionsUrl(itemId, lang.code) : undefined}
            default={selectedCaption === lang.code}
          />
        ))}
      </video>

      {/* Top Subtle Status Strip (Title + Proxy toggle) */}
      <div
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-3 sm:px-4 pt-3 pb-8 bg-gradient-to-b from-black/80 via-black/35 to-transparent transition-opacity duration-200 ${
          showControls || !isPlaying || errorMsg ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <p className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow">
          {title}
        </p>
        <button
          type="button"
          onClick={() => {
            setUseProxy((prev) => !prev);
            setErrorMsg(null);
            setIsBuffering(true);
          }}
          title="Switch between direct playback and proxy fallback"
          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
            useProxy
              ? 'bg-[#F41E83]/20 border-[#F41E83]/50 text-[#F41E83]'
              : 'bg-black/55 border-white/15 text-slate-200 hover:border-white/35'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{useProxy ? 'Proxy' : 'Direct'}</span>
        </button>
      </div>

      {/* Center Buffering Spinner */}
      {isBuffering && !errorMsg && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <div className="w-12 h-12 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center border border-white/15">
            <Loader2 className="w-6 h-6 text-[#F41E83] animate-spin" />
          </div>
        </div>
      )}

      {/* Center Play Overlay when Paused */}
      {!isPlaying && !isBuffering && !errorMsg && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Play video"
          className="absolute inset-0 z-10 flex items-center justify-center cursor-pointer"
        >
          <div className="w-16 h-16 rounded-full neli-neon-gradient hover:brightness-110 text-white flex items-center justify-center shadow-2xl shadow-[#F41E83]/45 transition active:scale-95">
            <Play className="w-7 h-7 fill-white ml-1" />
          </div>
        </button>
      )}

      {/* Error Recovery Overlay */}
      {errorMsg && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 text-center bg-[#0A0A0F]/95">
          <AlertTriangle className="w-10 h-10 text-[#F41E83] mb-3" />
          <p className="text-sm sm:text-base font-semibold text-white max-w-md mb-1">
            Stream Unavailable
          </p>
          <p className="text-xs sm:text-sm text-slate-400 max-w-md mb-5">{errorMsg}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleRetry}
              className="px-4 py-2.5 rounded-lg bg-[#F41E83] hover:bg-[#d91774] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUseProxy((prev) => !prev);
                setErrorMsg(null);
                setIsBuffering(true);
              }}
              className="px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs sm:text-sm font-semibold transition cursor-pointer"
            >
              Try {useProxy ? 'Direct' : 'Proxy Fallback'}
            </button>
          </div>
        </div>
      )}

      {/* Popover Menus: Captions, Episodes Drawer & Settings */}
      {openMenu === 'episodes' && episodes.length > 1 && onSelectEpisode && (
        <div className="absolute right-3 bottom-16 z-40 w-64 max-h-72 flex flex-col rounded-xl bg-[#12121A]/98 border border-white/15 shadow-2xl p-2.5 text-xs">
          <div className="flex items-center justify-between px-1.5 pb-2 border-b border-white/10 mb-1.5">
            <span className="font-bold text-white">Episodes</span>
            <button
              type="button"
              onClick={() => setOpenMenu('none')}
              className="p-1 rounded hover:bg-white/10 text-slate-400 cursor-pointer"
              aria-label="Close episodes"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="overflow-y-auto space-y-1 pr-1">
            {episodes.map((ep) => {
              const active = ep.id === activeEpisodeId;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    onSelectEpisode(ep);
                    setOpenMenu('none');
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg font-semibold transition cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? 'bg-[#F41E83] text-white'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate">
                    S{ep.seasonNumber}·E{ep.episodeNumber} — {ep.title}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {openMenu === 'captions' && (
        <div className="absolute right-3 bottom-16 z-40 w-44 max-h-60 overflow-y-auto rounded-xl bg-[#12121A]/98 border border-white/15 shadow-2xl p-1.5 text-xs">
          <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Subtitles / Captions
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCaption('off');
              setOpenMenu('none');
            }}
            className={`w-full text-left px-2.5 py-2 rounded-lg font-medium transition cursor-pointer ${
              selectedCaption === 'off'
                ? 'bg-[#F41E83] text-white'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            Off
          </button>
          {CAPTION_LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                setSelectedCaption(lang.code);
                setOpenMenu('none');
              }}
              className={`w-full text-left px-2.5 py-2 rounded-lg font-medium transition cursor-pointer ${
                selectedCaption === lang.code
                  ? 'bg-[#F41E83] text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              {lang.label}
            </button>
          ))}
        </div>
      )}

      {openMenu === 'settings' && (
        <div className="absolute right-3 bottom-16 z-40 w-52 rounded-xl bg-[#12121A]/98 border border-white/15 shadow-2xl p-2 text-xs space-y-2.5">
          <div>
            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Quality
            </p>
            <div className="grid grid-cols-2 gap-1">
              {qualityOptions.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => handleQualitySelect(opt)}
                  className={`px-2 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    selectedQuality === opt.index
                      ? 'bg-[#F41E83] text-white'
                      : 'bg-white/[0.05] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-white/10 pt-2">
            <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Playback Speed
            </p>
            <div className="flex flex-wrap gap-1">
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    setPlaybackRate(spd);
                    setOpenMenu('none');
                  }}
                  className={`px-2.5 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    playbackRate === spd
                      ? 'bg-[#F41E83] text-white'
                      : 'bg-white/[0.05] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Controls Bar */}
      <div
        className={`absolute inset-x-0 bottom-0 z-30 px-3 sm:px-4 pb-2.5 pt-8 bg-gradient-to-t from-black/95 via-black/70 to-transparent transition-opacity duration-200 ${
          showControls || !isPlaying || openMenu !== 'none' ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seekbar */}
        <div className="relative flex items-center h-5 mb-1">
          <div className="absolute inset-x-0 h-1 rounded-full bg-white/25 overflow-hidden pointer-events-none">
            <div
              className="absolute inset-y-0 left-0 bg-white/35"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 neli-neon-gradient"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={Math.min(currentTime, duration || 100)}
            onChange={handleSeek}
            aria-label="Seek timeline"
            className="relative w-full h-5 opacity-0 cursor-pointer"
          />
        </div>

        {/* Control Buttons */}
        <div className="flex items-center justify-between gap-2 text-white">
          <div className="flex items-center gap-1 sm:gap-2 min-w-0">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="p-1.5 rounded-lg hover:bg-white/15 transition cursor-pointer"
            >
              {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
            </button>

            <button
              type="button"
              onClick={() => skipBy(-10)}
              aria-label="Back 10 seconds"
              className="p-1.5 rounded-lg hover:bg-white/15 transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => skipBy(10)}
              aria-label="Forward 10 seconds"
              className="p-1.5 rounded-lg hover:bg-white/15 transition cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="p-1.5 rounded-lg hover:bg-white/15 transition cursor-pointer"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-slate-300" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                aria-label="Volume"
                className="w-16 accent-[#F41E83] cursor-pointer"
              />
            </div>

            <span className="text-[11px] sm:text-xs font-medium tabular-nums text-slate-200 ml-1 whitespace-nowrap">
              {formatTime(currentTime)} <span className="text-slate-500">/</span> {formatTime(duration)}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {hasNextEpisode && onNextEpisode && (
              <button
                type="button"
                onClick={onNextEpisode}
                className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-[#F41E83] text-white text-[11px] font-bold inline-flex items-center gap-0.5 transition cursor-pointer whitespace-nowrap"
                title="Next Episode"
              >
                <span>Next Ep</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}

            {episodes.length > 1 && onSelectEpisode && (
              <button
                type="button"
                onClick={() => setOpenMenu(openMenu === 'episodes' ? 'none' : 'episodes')}
                aria-label="Episodes"
                title="Episodes"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  openMenu === 'episodes'
                    ? 'bg-[#F41E83]/25 text-[#F41E83]'
                    : 'hover:bg-white/15 text-slate-200'
                }`}
              >
                <ListVideo className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'captions' ? 'none' : 'captions')}
              aria-label="Subtitles"
              title="Subtitles / Captions"
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                selectedCaption !== 'off' || openMenu === 'captions'
                  ? 'bg-[#F41E83]/25 text-[#F41E83]'
                  : 'hover:bg-white/15 text-slate-200'
              }`}
            >
              <Subtitles className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'settings' ? 'none' : 'settings')}
              aria-label="Quality and speed"
              title="Quality & Playback Speed"
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                openMenu === 'settings' ? 'bg-white/20 text-white' : 'hover:bg-white/15 text-slate-200'
              }`}
            >
              <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>

            <button
              type="button"
              onClick={onToggleTheater}
              aria-label="Theater mode"
              title="Theater Mode"
              className={`hidden lg:inline-flex p-1.5 rounded-lg transition cursor-pointer ${
                theaterMode ? 'bg-[#F41E83]/25 text-[#F41E83]' : 'hover:bg-white/15 text-slate-200'
              }`}
            >
              <RectangleHorizontal className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title="Fullscreen"
              className="p-1.5 rounded-lg hover:bg-white/15 transition cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4 sm:w-5 sm:h-5" />
              ) : (
                <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
