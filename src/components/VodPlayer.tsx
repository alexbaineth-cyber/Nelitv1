import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  Volume1,
  VolumeX,
  Maximize,
  Minimize,
  SkipBack,
  SkipForward,
  Subtitles,
  Settings,
  RefreshCw,
  RectangleHorizontal,
  PictureInPicture2,
  Minimize2,
  Maximize2,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  ListVideo,
  Keyboard,
  X,
  Check,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { CAPTION_LANGUAGES, type CaptionLangCode, type VodEpisode } from '../types/vod.ts';
import { buildCaptionsUrl, buildStreamProxyUrl } from '../lib/vodApi.ts';
import {
  NELI_VOICE_PLAYER_EVENT,
  setActivePlaybackStatus,
  type VoicePlayerCommandDetail,
} from '../utils/neliVoiceBridge.ts';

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
  onPrevEpisode?: () => void;
  hasPrevEpisode?: boolean;
  miniplayer?: boolean;
  onToggleMiniplayer?: () => void;
  autoplayNext?: boolean;
  onToggleAutoplay?: () => void;
  shortcutsOpen?: boolean;
  onShortcutsOpenChange?: (open: boolean) => void;
}

interface QualityOption {
  index: number;
  label: string;
  height: number;
}

interface BezelState {
  id: number;
  kind: 'play' | 'pause' | 'mute' | 'vol-up' | 'vol-down' | 'seek-back' | 'seek-fwd' | 'cc' | 'speed' | 'theater' | 'jump' | 'frame';
  label?: string;
}

interface SeekRipple {
  id: number;
  side: 'left' | 'right';
  seconds: number;
}

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const VOLUME_STORAGE_KEY = 'nelitv_vod_volume';
const CAPTION_STORAGE_KEY = 'nelitv_vod_caption_lang';
const FRAME_STEP_SECONDS = 1 / 30;
const MAX_THUMB_CACHE = 50;

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; desc: string }>;
}> = [
  {
    title: 'Playback',
    items: [
      { keys: ['Space', 'K'], desc: 'Play / Pause' },
      { keys: ['J'], desc: 'Rewind 10 seconds' },
      { keys: ['L'], desc: 'Forward 10 seconds' },
      { keys: ['←', '→'], desc: 'Seek backward / forward 5s' },
      { keys: ['0–9'], desc: 'Jump to 0%–90% of video' },
      { keys: ['Home', 'End'], desc: 'Jump to start / end' },
      { keys: [',', '.'], desc: 'Previous / next frame (paused)' },
      { keys: ['<', '>'], desc: 'Playback speed down / up' },
    ],
  },
  {
    title: 'Audio & Display',
    items: [
      { keys: ['↑', '↓'], desc: 'Volume up / down 5%' },
      { keys: ['M'], desc: 'Mute / Unmute' },
      { keys: ['C'], desc: 'Toggle captions / subtitles' },
      { keys: ['F'], desc: 'Toggle fullscreen' },
      { keys: ['T'], desc: 'Toggle theater mode' },
      { keys: ['I'], desc: 'Toggle miniplayer' },
      { keys: ['P'], desc: 'Picture-in-Picture' },
    ],
  },
  {
    title: 'Episodes & Help',
    items: [
      { keys: ['Shift', 'N'], desc: 'Next episode' },
      { keys: ['Shift', 'P'], desc: 'Previous episode' },
      { keys: ['?'], desc: 'Show / hide shortcuts' },
      { keys: ['Esc'], desc: 'Close menu / exit mode' },
    ],
  },
];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function readSavedVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw === null) return 1;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1;
  } catch {
    return 1;
  }
}

function readSavedCaptionLang(): CaptionLangCode {
  try {
    const raw = localStorage.getItem(CAPTION_STORAGE_KEY);
    if (raw && CAPTION_LANGUAGES.some((l) => l.code === raw)) {
      return raw as CaptionLangCode;
    }
  } catch {}
  return 'en';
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
  onPrevEpisode,
  hasPrevEpisode = false,
  miniplayer = false,
  onToggleMiniplayer,
  autoplayNext,
  onToggleAutoplay,
  shortcutsOpen: externalShortcutsOpen,
  onShortcutsOpenChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bezelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rippleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekAccumRef = useRef<{ side: 'left' | 'right'; sec: number; at: number }>({
    side: 'right',
    sec: 0,
    at: 0,
  });

  // Hover thumbnail preview refs (DOM-updated at 60fps with zero React re-render per pixel)
  const seekTrackRef = useRef<HTMLDivElement>(null);
  const previewCardRef = useRef<HTMLDivElement>(null);
  const previewTimeRef = useRef<HTMLSpanElement>(null);
  const hoverBarRef = useRef<HTMLDivElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewHlsRef = useRef<any>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewSeekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewTaintedRef = useRef(false);
  const previewInitRef = useRef(false);
  const previewTargetBucketRef = useRef<number | null>(null);
  const thumbCacheRef = useRef<Map<number, string>>(new Map());
  const previewRafRef = useRef<number | null>(null);
  const [previewImgSrc, setPreviewImgSrc] = useState<string | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewUseLiveVideo, setPreviewUseLiveVideo] = useState(false);
  const [previewFrameReady, setPreviewFrameReady] = useState(false);

  const [useProxy, setUseProxy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [showRemaining, setShowRemaining] = useState(false);
  const [volume, setVolume] = useState<number>(readSavedVolume);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPip, setIsPip] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const [bezel, setBezel] = useState<BezelState | null>(null);
  const [seekRipple, setSeekRipple] = useState<SeekRipple | null>(null);

  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([
    { index: -1, label: 'Auto', height: 0 },
  ]);
  const [selectedQuality, setSelectedQuality] = useState(-1);
  const [selectedCaption, setSelectedCaption] = useState<CaptionLangCode | 'off'>('off');
  const lastCaptionLangRef = useRef<CaptionLangCode>(readSavedCaptionLang());

  const [openMenu, setOpenMenu] = useState<'none' | 'captions' | 'settings' | 'episodes'>('none');
  const [internalShortcutsOpen, setInternalShortcutsOpen] = useState(false);

  const shortcutsOpen = externalShortcutsOpen ?? internalShortcutsOpen;
  const setShortcutsOpen = useCallback(
    (next: boolean) => {
      if (onShortcutsOpenChange) onShortcutsOpenChange(next);
      else setInternalShortcutsOpen(next);
    },
    [onShortcutsOpenChange]
  );

  const effectiveUrl = useProxy ? buildStreamProxyUrl(streamUrl) : streamUrl;
  const isM3u8 = streamUrl.toLowerCase().includes('.m3u8');

  const triggerBezel = useCallback((kind: BezelState['kind'], label?: string) => {
    setBezel({ id: Date.now() + Math.random(), kind, label });
    if (bezelTimerRef.current) clearTimeout(bezelTimerRef.current);
    bezelTimerRef.current = setTimeout(() => setBezel(null), 560);
  }, []);

  const triggerRipple = useCallback((side: 'left' | 'right', seconds: number) => {
    setSeekRipple({ id: Date.now() + Math.random(), side, seconds });
    if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = setTimeout(() => setSeekRipple(null), 660);
  }, []);

  // Reset proxy fallback & thumbnail cache when episode / stream changes
  useEffect(() => {
    setUseProxy(false);
    setErrorMsg(null);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setSelectedQuality(-1);
    setQualityOptions([{ index: -1, label: 'Auto', height: 0 }]);
    thumbCacheRef.current.clear();
    previewTaintedRef.current = false;
    previewInitRef.current = false;
    previewTargetBucketRef.current = null;
    setPreviewImgSrc(null);
    setPreviewUseLiveVideo(false);
    setPreviewFrameReady(false);
    if (previewHlsRef.current) {
      previewHlsRef.current.destroy();
      previewHlsRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.removeAttribute('src');
      previewVideoRef.current.load();
    }
  }, [streamUrl]);

  // Cleanup timers & preview HLS on unmount
  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      if (bezelTimerRef.current) clearTimeout(bezelTimerRef.current);
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      if (previewSeekTimerRef.current) clearTimeout(previewSeekTimerRef.current);
      if (previewRafRef.current) cancelAnimationFrame(previewRafRef.current);
      if (previewHlsRef.current) {
        previewHlsRef.current.destroy();
        previewHlsRef.current = null;
      }
    };
  }, []);

  const scheduleHideControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (openMenu !== 'none' || isScrubbing || miniplayer) return;
    hideTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && !v.paused) setShowControls(false);
    }, 2800);
  }, [openMenu, isScrubbing, miniplayer]);

  // Load main stream (direct first, automatic proxy fallback on fatal network/CORS error)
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
        startLevel: -1,
        capLevelToPlayerSize: true,
        maxBufferLength: 25,
        maxMaxBufferLength: 60,
        backBufferLength: 30,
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
        setQualityOptions(built);
        video.volume = volume;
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

    video.src = effectiveUrl;
    video.volume = volume;
    const onNativeError = () => handleFatalFailure();
    video.addEventListener('error', onNativeError);
    video.play().catch(() => {});

    return () => {
      video.removeEventListener('error', onNativeError);
    };
    // Intentionally keep volume out of deps so volume changes never reload stream
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveUrl, isM3u8, reloadNonce, streamUrl, useProxy]);

  // Apply playback rate
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  // Persist volume
  useEffect(() => {
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
    } catch {}
  }, [volume]);

  // Track fullscreen & native PiP changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const video = videoRef.current;
    const onEnterPip = () => setIsPip(true);
    const onLeavePip = () => setIsPip(false);
    document.addEventListener('fullscreenchange', onFs);
    video?.addEventListener('enterpictureinpicture', onEnterPip);
    video?.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      video?.removeEventListener('enterpictureinpicture', onEnterPip);
      video?.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, []);

  // Activate/deactivate selected caption text track
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (selectedCaption !== 'off') {
      lastCaptionLangRef.current = selectedCaption;
      try {
        localStorage.setItem(CAPTION_STORAGE_KEY, selectedCaption);
      } catch {}
    }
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

  // Lazy-initialize lightweight hover thumbnail preview video (desktop pointer only)
  const ensurePreviewVideo = useCallback(() => {
    if (previewInitRef.current) return;
    const pVideo = previewVideoRef.current;
    if (!pVideo || !streamUrl) return;
    previewInitRef.current = true;

    const previewUrl = useProxy ? buildStreamProxyUrl(streamUrl) : streamUrl;

    if (isM3u8 && Hls.isSupported()) {
      const pHls = new Hls({
        enableWorker: true,
        startLevel: 0,
        maxBufferLength: 2,
        maxMaxBufferLength: 4,
        backBufferLength: 2,
        fragLoadingMaxRetry: 1,
        manifestLoadingMaxRetry: 1,
      });
      previewHlsRef.current = pHls;
      pHls.loadSource(previewUrl);
      pHls.attachMedia(pVideo);
      pHls.on(Hls.Events.ERROR, (_e: any, data: { fatal?: boolean }) => {
        if (data.fatal) {
          pHls.destroy();
          previewHlsRef.current = null;
          // Retry preview via proxy once if direct preview failed CORS
          if (!useProxy && typeof streamUrl === 'string' && streamUrl.startsWith('http')) {
            const proxied = buildStreamProxyUrl(streamUrl);
            const fallbackHls = new Hls({
              enableWorker: true,
              startLevel: 0,
              maxBufferLength: 2,
              maxMaxBufferLength: 4,
            });
            previewHlsRef.current = fallbackHls;
            fallbackHls.loadSource(proxied);
            fallbackHls.attachMedia(pVideo);
          }
        }
      });
    } else {
      pVideo.src = previewUrl;
    }
  }, [isM3u8, streamUrl, useProxy]);

  // Handle hover video seeked -> draw crisp cached 160x90 JPEG thumbnail
  useEffect(() => {
    const pVideo = previewVideoRef.current;
    if (!pVideo) return;

    const onSeeked = () => {
      const bucket = previewTargetBucketRef.current;
      setPreviewFrameReady(true);
      if (bucket === null || previewTaintedRef.current) return;
      try {
        if (!previewCanvasRef.current) {
          previewCanvasRef.current = document.createElement('canvas');
          previewCanvasRef.current.width = 160;
          previewCanvasRef.current.height = 90;
        }
        const canvas = previewCanvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx || pVideo.videoWidth === 0) return;
        ctx.drawImage(pVideo, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
        const cache = thumbCacheRef.current;
        if (cache.size >= MAX_THUMB_CACHE) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(bucket, dataUrl);
        setPreviewImgSrc(dataUrl);
        setPreviewUseLiveVideo(false);
      } catch {
        // Cross-origin tainted canvas: cleanly show the live muted preview <video> inside card
        previewTaintedRef.current = true;
        setPreviewUseLiveVideo(true);
      }
    };

    pVideo.addEventListener('seeked', onSeeked);
    return () => pVideo.removeEventListener('seeked', onSeeked);
  }, []);

  const updateSeekHover = useCallback(
    (clientX: number) => {
      const track = seekTrackRef.current;
      if (!track || duration <= 0) return;

      ensurePreviewVideo();
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;

      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const hoverSec = ratio * duration;

      // Update DOM refs directly inside rAF for silky 60fps hover tracking
      if (previewRafRef.current) cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = requestAnimationFrame(() => {
        if (hoverBarRef.current) {
          hoverBarRef.current.style.width = `${(ratio * 100).toFixed(2)}%`;
        }
        if (previewTimeRef.current) {
          previewTimeRef.current.textContent = formatTime(hoverSec);
        }
        if (previewCardRef.current) {
          const halfCard = 84;
          const x = Math.max(halfCard, Math.min(rect.width - halfCard, ratio * rect.width));
          previewCardRef.current.style.transform = `translate3d(${x - halfCard}px, 0, 0)`;
        }
      });

      if (!previewVisible) setPreviewVisible(true);

      // Bucket size: 5s for shorter videos, up to 15s for 2h movies
      const bucketSize = Math.max(5, Math.min(15, Math.floor(duration / 90)));
      const bucketSec = Math.round(hoverSec / bucketSize) * bucketSize;

      if (thumbCacheRef.current.has(bucketSec)) {
        previewTargetBucketRef.current = bucketSec;
        setPreviewImgSrc(thumbCacheRef.current.get(bucketSec) || null);
        setPreviewUseLiveVideo(false);
        return;
      }

      if (previewTargetBucketRef.current === bucketSec) return;
      previewTargetBucketRef.current = bucketSec;

      if (previewSeekTimerRef.current) clearTimeout(previewSeekTimerRef.current);
      previewSeekTimerRef.current = setTimeout(() => {
        const pVideo = previewVideoRef.current;
        if (!pVideo || pVideo.readyState < 1) return;
        try {
          if (previewTaintedRef.current) {
            setPreviewUseLiveVideo(true);
          }
          setPreviewFrameReady(false);
          pVideo.currentTime = Math.min(Math.max(0, bucketSec), Math.max(0, (pVideo.duration || duration) - 0.5));
        } catch {}
      }, 105);
    },
    [duration, ensurePreviewVideo, previewVisible]
  );

  const hideSeekHover = useCallback(() => {
    setPreviewVisible(false);
    if (hoverBarRef.current) hoverBarRef.current.style.width = '0%';
    if (previewSeekTimerRef.current) clearTimeout(previewSeekTimerRef.current);
  }, []);

  // Core player actions
  const togglePlay = useCallback(
    (showBezel = false) => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        video.play().catch(() => {});
        if (showBezel) triggerBezel('play');
      } else {
        video.pause();
        if (showBezel) triggerBezel('pause');
      }
      scheduleHideControls();
    },
    [scheduleHideControls, triggerBezel]
  );

  const skipBy = useCallback(
    (delta: number, withRipple = false) => {
      const video = videoRef.current;
      if (!video) return;
      const dur = video.duration || duration || 0;
      const target = Math.max(0, dur > 0 ? Math.min(dur, video.currentTime + delta) : video.currentTime + delta);
      video.currentTime = target;
      setCurrentTime(target);
      scheduleHideControls();

      if (withRipple) {
        const side = delta < 0 ? 'left' : 'right';
        const now = Date.now();
        if (seekAccumRef.current.side === side && now - seekAccumRef.current.at < 850) {
          seekAccumRef.current.sec += Math.abs(delta);
        } else {
          seekAccumRef.current.side = side;
          seekAccumRef.current.sec = Math.abs(delta);
        }
        seekAccumRef.current.at = now;
        triggerRipple(side, seekAccumRef.current.sec);
      } else {
        triggerBezel(delta < 0 ? 'seek-back' : 'seek-fwd', `${delta > 0 ? '+' : ''}${delta}s`);
      }
    },
    [duration, scheduleHideControls, triggerBezel, triggerRipple]
  );

  const seekToPercent = useCallback(
    (pct: number) => {
      const video = videoRef.current;
      if (!video) return;
      const dur = video.duration || duration || 0;
      if (dur <= 0) return;
      const target = Math.max(0, Math.min(dur, (pct / 100) * dur));
      video.currentTime = target;
      setCurrentTime(target);
      triggerBezel('jump', `${pct}%`);
      scheduleHideControls();
    },
    [duration, scheduleHideControls, triggerBezel]
  );

  const stepFrame = useCallback(
    (dir: -1 | 1) => {
      const video = videoRef.current;
      if (!video) return;
      if (!video.paused) video.pause();
      const target = Math.max(0, Math.min(video.duration || duration || 0, video.currentTime + dir * FRAME_STEP_SECONDS));
      video.currentTime = target;
      setCurrentTime(target);
      triggerBezel('frame', dir < 0 ? '-1 frame' : '+1 frame');
      scheduleHideControls();
    },
    [duration, scheduleHideControls, triggerBezel]
  );

  const toggleMute = useCallback(
    (showBezel = false) => {
      const video = videoRef.current;
      if (!video) return;
      if (video.muted || video.volume === 0) {
        video.muted = false;
        const restored = video.volume === 0 ? 0.75 : video.volume;
        video.volume = restored;
        setVolume(restored);
        setIsMuted(false);
        if (showBezel) triggerBezel('vol-up', `${Math.round(restored * 100)}%`);
      } else {
        video.muted = true;
        setIsMuted(true);
        if (showBezel) triggerBezel('mute', 'Muted');
      }
    },
    [triggerBezel]
  );

  const changeVolumeBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const base = video.muted ? 0 : video.volume;
      const next = Math.max(0, Math.min(1, Math.round((base + delta) * 20) / 20));
      video.volume = next;
      video.muted = next === 0;
      setVolume(next);
      setIsMuted(next === 0);
      triggerBezel(next === 0 ? 'mute' : delta > 0 ? 'vol-up' : 'vol-down', `${Math.round(next * 100)}%`);
      scheduleHideControls();
    },
    [scheduleHideControls, triggerBezel]
  );

  const handleVolumeChange = (nextVal: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(1, nextVal));
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
  };

  const cyclePlaybackRate = useCallback(
    (dir: -1 | 1) => {
      setPlaybackRate((prev) => {
        const idx = SPEED_OPTIONS.indexOf(prev);
        const currentIdx = idx === -1 ? SPEED_OPTIONS.indexOf(1) : idx;
        const nextIdx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, currentIdx + dir));
        const nextRate = SPEED_OPTIONS[nextIdx];
        triggerBezel('speed', `${nextRate}x`);
        return nextRate;
      });
      scheduleHideControls();
    },
    [scheduleHideControls, triggerBezel]
  );

  const toggleCaptions = useCallback(() => {
    setSelectedCaption((prev) => {
      const next = prev === 'off' ? lastCaptionLangRef.current : 'off';
      triggerBezel('cc', next === 'off' ? 'Captions Off' : next.toUpperCase());
      return next;
    });
    scheduleHideControls();
  }, [scheduleHideControls, triggerBezel]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {
        const video = videoRef.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
        video?.webkitEnterFullscreen?.();
      });
    }
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const video = videoRef.current as (HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<unknown>;
    }) | null;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      } else if (onToggleMiniplayer) {
        onToggleMiniplayer();
      }
    } catch {
      onToggleMiniplayer?.();
    }
  }, [onToggleMiniplayer]);

  // Global YouTube-style keyboard shortcuts listener (works anywhere on watch page!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key;
      const lower = key.toLowerCase();

      if (key === 'Escape') {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
        } else if (openMenu !== 'none') {
          e.preventDefault();
          setOpenMenu('none');
        } else if (miniplayer && onToggleMiniplayer) {
          e.preventDefault();
          onToggleMiniplayer();
        } else if (theaterMode) {
          e.preventDefault();
          onToggleTheater();
        }
        return;
      }

      if (key === '?' || (e.shiftKey && key === '/')) {
        e.preventDefault();
        setShortcutsOpen(!shortcutsOpen);
        return;
      }

      if (shortcutsOpen) return;

      if (key === ' ' || lower === 'k') {
        e.preventDefault();
        togglePlay(true);
      } else if (key === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-5, false);
      } else if (key === 'ArrowRight') {
        e.preventDefault();
        skipBy(5, false);
      } else if (lower === 'j') {
        e.preventDefault();
        skipBy(-10, true);
      } else if (lower === 'l') {
        e.preventDefault();
        skipBy(10, true);
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        changeVolumeBy(0.05);
      } else if (key === 'ArrowDown') {
        e.preventDefault();
        changeVolumeBy(-0.05);
      } else if (lower === 'm') {
        e.preventDefault();
        toggleMute(true);
      } else if (lower === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (lower === 't') {
        e.preventDefault();
        onToggleTheater();
        triggerBezel('theater', theaterMode ? 'Default View' : 'Theater Mode');
      } else if (lower === 'i' && onToggleMiniplayer) {
        e.preventDefault();
        onToggleMiniplayer();
      } else if (lower === 'p' && !e.shiftKey) {
        e.preventDefault();
        togglePictureInPicture();
      } else if (lower === 'c') {
        e.preventDefault();
        toggleCaptions();
      } else if (key === '<' || (e.shiftKey && key === ',')) {
        e.preventDefault();
        cyclePlaybackRate(-1);
      } else if (key === '>' || (e.shiftKey && key === '.')) {
        e.preventDefault();
        cyclePlaybackRate(1);
      } else if (key === ',') {
        e.preventDefault();
        stepFrame(-1);
      } else if (key === '.') {
        e.preventDefault();
        stepFrame(1);
      } else if (e.shiftKey && lower === 'n' && hasNextEpisode && onNextEpisode) {
        e.preventDefault();
        onNextEpisode();
      } else if (e.shiftKey && lower === 'p' && hasPrevEpisode && onPrevEpisode) {
        e.preventDefault();
        onPrevEpisode();
      } else if (key === 'Home') {
        e.preventDefault();
        seekToPercent(0);
      } else if (key === 'End') {
        e.preventDefault();
        seekToPercent(99);
      } else if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        seekToPercent(Number(key) * 10);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    changeVolumeBy,
    cyclePlaybackRate,
    hasNextEpisode,
    hasPrevEpisode,
    miniplayer,
    onNextEpisode,
    onPrevEpisode,
    onToggleMiniplayer,
    onToggleTheater,
    openMenu,
    seekToPercent,
    setShortcutsOpen,
    shortcutsOpen,
    skipBy,
    stepFrame,
    theaterMode,
    toggleCaptions,
    toggleFullscreen,
    toggleMute,
    togglePictureInPicture,
    togglePlay,
    triggerBezel,
  ]);

  // Publish active playback status & listen to Neli Brain voice commands
  useEffect(() => {
    const activeEp = episodes.find((e) => e.id === activeEpisodeId);
    setActivePlaybackStatus({
      active: true,
      mediaType: 'vod',
      itemId,
      title,
      paused: !isPlaying,
      muted: isMuted,
      volume,
      currentTime,
      duration,
      episodeNumber: activeEp?.episodeNumber,
      totalEpisodes: episodes.length || undefined,
      quality: qualityOptions.find((q) => q.index === selectedQuality)?.label || 'Auto',
    });
  }, [
    activeEpisodeId,
    currentTime,
    duration,
    episodes,
    isMuted,
    isPlaying,
    itemId,
    qualityOptions,
    selectedQuality,
    title,
    volume,
  ]);

  useEffect(() => {
    return () => {
      setActivePlaybackStatus({ active: false });
    };
  }, []);

  useEffect(() => {
    const onBrainCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<VoicePlayerCommandDetail>).detail;
      if (!detail) return;
      const v = videoRef.current;
      switch (detail.type) {
        case 'PAUSE':
          if (v && !v.paused) {
            v.pause();
            triggerBezel('pause', 'Paused');
          }
          break;
        case 'PLAY':
          if (v && v.paused) {
            v.play().catch(() => {});
            triggerBezel('play', 'Playing');
          }
          break;
        case 'STOP':
          if (v) {
            v.pause();
            v.currentTime = 0;
          }
          break;
        case 'SEEK_FORWARD':
          skipBy(Math.max(1, detail.seconds ?? 15), true);
          break;
        case 'SEEK_BACKWARD':
          skipBy(-Math.max(1, detail.seconds ?? 15), true);
          break;
        case 'SEEK_TO':
          if (v) {
            const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
            if (typeof detail.percent === 'number' && dur > 0) {
              const pct = Math.max(0, Math.min(100, detail.percent));
              const target = (pct / 100) * dur;
              v.currentTime = target;
              setCurrentTime(target);
              triggerBezel('jump', `${Math.round(pct)}%`);
            } else if (typeof detail.seconds === 'number') {
              const target = dur > 0 ? Math.max(0, Math.min(dur, detail.seconds)) : Math.max(0, detail.seconds);
              v.currentTime = target;
              setCurrentTime(target);
              const mins = Math.floor(target / 60);
              const secs = Math.floor(target % 60);
              triggerBezel('jump', `${mins}:${String(secs).padStart(2, '0')}`);
            }
          }
          break;
        case 'NEXT_EPISODE':
          if (hasNextEpisode && onNextEpisode) onNextEpisode();
          break;
        case 'PREVIOUS_EPISODE':
          if (hasPrevEpisode && onPrevEpisode) onPrevEpisode();
          break;
        case 'SELECT_EPISODE':
          if (onSelectEpisode && typeof detail.episodeNumber === 'number') {
            const match = episodes.find((e) => e.episodeNumber === detail.episodeNumber);
            if (match) onSelectEpisode(match);
          }
          break;
        case 'MUTE':
          if (v) {
            v.muted = true;
            setIsMuted(true);
            triggerBezel('mute', 'Muted');
          }
          break;
        case 'UNMUTE':
          if (v) {
            v.muted = false;
            setIsMuted(false);
            triggerBezel('vol-up', 'Unmuted');
          }
          break;
        case 'SET_VOLUME':
          if (v && typeof detail.value === 'number') {
            const clamped = Math.max(0, Math.min(1, detail.value));
            v.volume = clamped;
            v.muted = clamped === 0;
            setVolume(clamped);
            setIsMuted(clamped === 0);
            triggerBezel('vol-up', `${Math.round(clamped * 100)}%`);
          }
          break;
        case 'STEP_VOLUME':
          changeVolumeBy(detail.delta ?? (detail.direction === 'down' ? -0.15 : 0.15));
          break;
        case 'SET_FULLSCREEN':
          if (Boolean(detail.fullscreen) !== isFullscreen) {
            toggleFullscreen();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener(NELI_VOICE_PLAYER_EVENT, onBrainCommand);
    return () => window.removeEventListener(NELI_VOICE_PLAYER_EVENT, onBrainCommand);
  }, [
    changeVolumeBy,
    episodes,
    hasNextEpisode,
    hasPrevEpisode,
    isFullscreen,
    onNextEpisode,
    onPrevEpisode,
    onSelectEpisode,
    skipBy,
    toggleFullscreen,
    triggerBezel,
  ]);

  // YouTube-style click vs double-click handling on the video surface
  const handleVideoSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (openMenu !== 'none') {
      setOpenMenu('none');
      return;
    }
    if (miniplayer) {
      togglePlay(true);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);

    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      // Double click detected!
      if (relX < 0.33) {
        skipBy(-10, true);
      } else if (relX > 0.67) {
        skipBy(10, true);
      } else {
        toggleFullscreen();
      }
      return;
    }

    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      togglePlay(true);
    }, 190);
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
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
      hls.currentLevel = opt.index;
    }
    setOpenMenu('none');
  };

  const handleRetry = () => {
    setErrorMsg(null);
    setIsBuffering(true);
    setReloadNonce((n) => n + 1);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <>
      {/* Hidden placeholder keeps layout height steady while Miniplayer floats */}
      {miniplayer && (
        <div className="w-full aspect-video rounded-xl bg-[#12121A] border border-white/[0.08] flex flex-col items-center justify-center gap-3 text-slate-300">
          <PictureInPicture2 className="w-8 h-8 text-[#F41E83]" />
          <p className="text-sm font-semibold">Playing in miniplayer</p>
          <button
            type="button"
            onClick={onToggleMiniplayer}
            className="px-4 py-2 rounded-lg neli-neon-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:brightness-110 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Expand Player</span>
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => {
          hideSeekHover();
          if (isPlaying && openMenu === 'none' && !miniplayer) setShowControls(false);
        }}
        onTouchStart={scheduleHideControls}
        tabIndex={0}
        className={
          miniplayer
            ? 'fixed bottom-4 right-4 z-[60] w-[300px] sm:w-[376px] aspect-video bg-black rounded-xl overflow-hidden border border-white/20 shadow-2xl shadow-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F41E83]'
            : `group relative w-full bg-black overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F41E83] ${
                theaterMode
                  ? 'aspect-video max-h-[78vh] rounded-none'
                  : isShortDrama
                  ? 'aspect-[9/14] sm:aspect-video max-h-[74vh] rounded-xl border border-white/[0.08]'
                  : 'aspect-video max-h-[78vh] rounded-xl border border-white/[0.08]'
              }`
        }
      >
        {/* Main Video */}
        <video
          ref={videoRef}
          poster={posterUrl}
          playsInline
          crossOrigin="anonymous"
          preload="auto"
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
          onDurationChange={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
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
          className="w-full h-full object-contain bg-black"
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

        {/* Transparent Click / Double-Click / Double-Tap Surface */}
        {!errorMsg && (
          <div
            onClick={handleVideoSurfaceClick}
            className="absolute inset-0 z-[5] cursor-pointer select-none"
            aria-label="Video player surface"
          />
        )}

        {/* Double-tap / J / L Seek Ripples */}
        {seekRipple && (
          <div
            key={seekRipple.id}
            className={`absolute inset-y-0 z-20 w-[38%] flex items-center justify-center pointer-events-none animate-yt-seek ${
              seekRipple.side === 'left'
                ? 'left-0 rounded-r-full bg-white/15'
                : 'right-0 rounded-l-full bg-white/15'
            }`}
          >
            <div className="flex flex-col items-center gap-1 text-white drop-shadow-lg">
              {seekRipple.side === 'left' ? (
                <RotateCcw className="w-8 h-8" />
              ) : (
                <RotateCw className="w-8 h-8" />
              )}
              <span className="text-xs sm:text-sm font-bold tracking-wide">
                {seekRipple.seconds} seconds
              </span>
            </div>
          </div>
        )}

        {/* YouTube-style Center Bezel Feedback (Play/Pause/Volume/Speed/CC/Jump) */}
        {bezel && !errorMsg && (
          <div
            key={bezel.id}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none"
          >
            <div className="animate-yt-bezel flex flex-col items-center justify-center gap-1.5 min-w-[68px] min-h-[68px] px-4 py-3 rounded-full bg-black/65 backdrop-blur-sm text-white shadow-xl">
              {bezel.kind === 'play' && <Play className="w-7 h-7 fill-white ml-0.5" />}
              {bezel.kind === 'pause' && <Pause className="w-7 h-7 fill-white" />}
              {bezel.kind === 'mute' && <VolumeX className="w-7 h-7" />}
              {bezel.kind === 'vol-up' && <Volume2 className="w-7 h-7" />}
              {bezel.kind === 'vol-down' && <Volume1 className="w-7 h-7" />}
              {bezel.kind === 'seek-back' && <RotateCcw className="w-6 h-6" />}
              {bezel.kind === 'seek-fwd' && <RotateCw className="w-6 h-6" />}
              {bezel.kind === 'cc' && <Subtitles className="w-6 h-6" />}
              {bezel.kind === 'theater' && <RectangleHorizontal className="w-6 h-6" />}
              {(bezel.kind === 'speed' || bezel.kind === 'jump' || bezel.kind === 'frame') && (
                <span className="text-sm font-extrabold tabular-nums">{bezel.label}</span>
              )}
              {bezel.label &&
                bezel.kind !== 'speed' &&
                bezel.kind !== 'jump' &&
                bezel.kind !== 'frame' && (
                  <span className="text-[11px] font-bold whitespace-nowrap">{bezel.label}</span>
                )}
            </div>
          </div>
        )}

        {/* Top Bar (Title + Proxy / Miniplayer Controls) */}
        <div
          className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-4 pt-2.5 pb-8 bg-gradient-to-b from-black/80 via-black/30 to-transparent transition-opacity duration-200 ${
            showControls || !isPlaying || errorMsg || miniplayer
              ? 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        >
          <p className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow pointer-events-none">
            {title}
          </p>

          <div className="flex items-center gap-1.5 shrink-0">
            {!miniplayer && (
              <button
                type="button"
                onClick={() => {
                  setUseProxy((prev) => !prev);
                  setErrorMsg(null);
                  setIsBuffering(true);
                }}
                title="Switch between direct playback and proxy fallback"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                  useProxy
                    ? 'bg-[#F41E83]/20 border-[#F41E83]/50 text-[#F41E83]'
                    : 'bg-black/55 border-white/15 text-slate-200 hover:border-white/35'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{useProxy ? 'Proxy' : 'Direct'}</span>
              </button>
            )}

            {miniplayer && onToggleMiniplayer && (
              <>
                <button
                  type="button"
                  onClick={onToggleMiniplayer}
                  title="Expand player (i)"
                  className="p-1.5 rounded-md bg-black/60 hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onToggleMiniplayer}
                  title="Close miniplayer (Esc)"
                  className="p-1.5 rounded-md bg-black/60 hover:bg-white/20 text-white transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Center Buffering Spinner */}
        {isBuffering && !errorMsg && (
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
            <div className="w-12 h-12 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center border border-white/15">
              <Loader2 className="w-6 h-6 text-[#F41E83] animate-spin" />
            </div>
          </div>
        )}

        {/* Center Play Button when Paused */}
        {!isPlaying && !isBuffering && !errorMsg && !bezel && (
          <button
            type="button"
            onClick={() => togglePlay(false)}
            aria-label="Play video"
            className="absolute inset-0 z-10 flex items-center justify-center cursor-pointer pointer-events-auto"
          >
            <div
              className={`${
                miniplayer ? 'w-11 h-11' : 'w-16 h-16'
              } rounded-full neli-neon-gradient hover:brightness-110 text-white flex items-center justify-center shadow-2xl shadow-[#F41E83]/45 transition active:scale-95`}
            >
              <Play className={`${miniplayer ? 'w-5 h-5' : 'w-7 h-7'} fill-white ml-0.5`} />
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
        {!miniplayer && openMenu === 'episodes' && episodes.length > 1 && onSelectEpisode && (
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
                    className={`w-full text-left px-3 py-2 rounded-lg font-semibold transition cursor-pointer flex items-center justify-between gap-2 ${
                      active ? 'bg-[#F41E83] text-white' : 'text-slate-200 hover:bg-white/10'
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

        {!miniplayer && openMenu === 'captions' && (
          <div className="absolute right-3 bottom-16 z-40 w-48 max-h-64 overflow-y-auto rounded-xl bg-[#12121A]/98 border border-white/15 shadow-2xl p-1.5 text-xs">
            <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Subtitles / CC (c)
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCaption('off');
                setOpenMenu('none');
              }}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg font-medium transition cursor-pointer ${
                selectedCaption === 'off'
                  ? 'bg-[#F41E83] text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span>Off</span>
              {selectedCaption === 'off' && <Check className="w-3.5 h-3.5" />}
            </button>
            {CAPTION_LANGUAGES.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  setSelectedCaption(lang.code);
                  setOpenMenu('none');
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg font-medium transition cursor-pointer ${
                  selectedCaption === lang.code
                    ? 'bg-[#F41E83] text-white'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <span>{lang.label}</span>
                {selectedCaption === lang.code && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>
        )}

        {!miniplayer && openMenu === 'settings' && (
          <div className="absolute right-3 bottom-16 z-40 w-56 rounded-xl bg-[#12121A]/98 border border-white/15 shadow-2xl p-2.5 text-xs space-y-2.5">
            <div>
              <p className="px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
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
              <p className="px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Playback Speed (&lt; / &gt;)
              </p>
              <div className="grid grid-cols-4 gap-1">
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => {
                      setPlaybackRate(spd);
                      setOpenMenu('none');
                    }}
                    className={`px-1.5 py-1.5 rounded-lg font-semibold text-[11px] transition cursor-pointer ${
                      playbackRate === spd
                        ? 'bg-[#F41E83] text-white'
                        : 'bg-white/[0.05] text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {spd === 1 ? '1x' : `${spd}`}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpenMenu('none');
                setShortcutsOpen(true);
              }}
              className="w-full border-t border-white/10 pt-2 px-1.5 py-1 flex items-center justify-between text-slate-200 hover:text-white font-semibold cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5 text-[#F41E83]" />
                Keyboard shortcuts
              </span>
              <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-[10px]">?</kbd>
            </button>
          </div>
        )}

        {/* Bottom YouTube-style Controls Bar */}
        <div
          className={`absolute inset-x-0 bottom-0 z-30 px-2.5 sm:px-3.5 pb-2 pt-10 bg-gradient-to-t from-black/95 via-black/65 to-transparent transition-opacity duration-200 ${
            showControls || !isPlaying || openMenu !== 'none' || isScrubbing || miniplayer
              ? 'opacity-100'
              : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Expanding YouTube Seekbar with Hover Thumbnail Preview */}
          <div
            ref={seekTrackRef}
            onMouseMove={(e) => {
              if (!miniplayer) updateSeekHover(e.clientX);
            }}
            onMouseLeave={hideSeekHover}
            className="group/seek relative flex items-center h-5 mb-0.5 cursor-pointer"
          >
            {/* Floating Hover Thumbnail Preview Card (hidden on miniplayer / mobile) */}
            <div
              ref={previewCardRef}
              className={`hidden sm:flex flex-col items-center pointer-events-none absolute bottom-7 left-0 z-40 transition-opacity duration-100 ${
                previewVisible && !miniplayer && duration > 0 ? 'opacity-100' : 'opacity-0'
              }`}
              style={{ width: 168, willChange: 'transform' }}
            >
              <div className="relative w-[160px] h-[90px] rounded-lg overflow-hidden bg-[#12121A] border-2 border-white/85 shadow-2xl">
                {posterUrl && (
                  <img
                    src={posterUrl}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover opacity-80"
                  />
                )}
                {/* Always keep preview <video> mounted; shown directly only if canvas is CORS-tainted */}
                <video
                  ref={previewVideoRef}
                  muted
                  playsInline
                  crossOrigin="anonymous"
                  preload="metadata"
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-150 ${
                    previewUseLiveVideo && previewFrameReady ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {previewImgSrc && !previewUseLiveVideo && (
                  <img
                    src={previewImgSrc}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-black/70 to-transparent" />
              </div>
              <span
                ref={previewTimeRef}
                className="mt-1.5 px-2 py-0.5 rounded bg-black/85 border border-white/15 text-[11px] font-bold text-white tabular-nums shadow"
              >
                0:00
              </span>
            </div>

            {/* Track background + buffered + hover ghost + neon progress */}
            <div className="absolute inset-x-0 h-[3px] group-hover/seek:h-[5px] transition-all duration-150 rounded-full bg-white/25 overflow-hidden pointer-events-none">
              <div
                className="absolute inset-y-0 left-0 bg-white/35"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                ref={hoverBarRef}
                className="absolute inset-y-0 left-0 bg-white/45"
                style={{ width: '0%' }}
              />
              <div
                className="absolute inset-y-0 left-0 neli-neon-gradient"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Scrubber thumb dot */}
            <div
              className="absolute w-3 h-3 -ml-1.5 rounded-full bg-[#F41E83] ring-2 ring-white/90 shadow-lg pointer-events-none scale-0 group-hover/seek:scale-100 transition-transform duration-150"
              style={{ left: `${progressPct}%` }}
            />

            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.25}
              value={Math.min(currentTime, duration || 100)}
              onMouseDown={() => setIsScrubbing(true)}
              onMouseUp={() => setIsScrubbing(false)}
              onTouchStart={() => setIsScrubbing(true)}
              onTouchEnd={() => setIsScrubbing(false)}
              onChange={handleSeekChange}
              aria-label="Seek timeline"
              className="relative w-full h-5 opacity-0 cursor-pointer"
            />
          </div>

          {/* Control Buttons Row */}
          <div className="flex items-center justify-between gap-1.5 text-white">
            {/* Left Controls: Play, Prev, Next, Volume, Time */}
            <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
              <button
                type="button"
                onClick={() => togglePlay(false)}
                aria-label={isPlaying ? 'Pause (k)' : 'Play (k)'}
                title={isPlaying ? 'Pause (k)' : 'Play (k)'}
                className="p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer"
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
              </button>

              {!miniplayer && hasPrevEpisode && onPrevEpisode && (
                <button
                  type="button"
                  onClick={onPrevEpisode}
                  aria-label="Previous episode (Shift+P)"
                  title="Previous episode (Shift+P)"
                  className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer"
                >
                  <SkipBack className="w-4 h-4 fill-white" />
                </button>
              )}

              {hasNextEpisode && onNextEpisode && (
                <button
                  type="button"
                  onClick={onNextEpisode}
                  aria-label="Next episode (Shift+N)"
                  title="Next episode (Shift+N)"
                  className="p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer"
                >
                  <SkipForward className="w-4 h-4 fill-white" />
                </button>
              )}

              {/* Expanding YouTube Volume Control */}
              <div className="hidden sm:flex items-center group/vol">
                <button
                  type="button"
                  onClick={() => toggleMute(false)}
                  aria-label={isMuted ? 'Unmute (m)' : 'Mute (m)'}
                  title={isMuted ? 'Unmute (m)' : 'Mute (m)'}
                  className="p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-slate-300" />
                  ) : volume < 0.5 ? (
                    <Volume1 className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <div className="w-0 overflow-hidden group-hover/vol:w-16 focus-within:w-16 transition-all duration-200 flex items-center">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Volume"
                    className="w-16 ml-1 accent-white cursor-pointer"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowRemaining((r) => !r)}
                title="Click to switch remaining time"
                className="text-[11px] sm:text-xs font-medium tabular-nums text-slate-100 ml-1 px-1 py-0.5 rounded hover:bg-white/10 transition whitespace-nowrap cursor-pointer"
              >
                {formatTime(currentTime)}{' '}
                <span className="text-slate-400">/</span>{' '}
                {showRemaining && duration > 0
                  ? `-${formatTime(Math.max(0, duration - currentTime))}`
                  : formatTime(duration)}
              </button>
            </div>

            {/* Right Controls: Autoplay, Episodes, CC, Settings, Miniplayer, PiP, Theater, Fullscreen */}
            {!miniplayer && (
              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                {episodes.length > 1 && onToggleAutoplay && (
                  <button
                    type="button"
                    onClick={onToggleAutoplay}
                    title={autoplayNext ? 'Autoplay is on' : 'Autoplay is off'}
                    aria-label="Toggle autoplay"
                    className="hidden md:inline-flex items-center px-1.5 py-1 rounded-lg hover:bg-white/10 transition cursor-pointer mr-0.5"
                  >
                    <span
                      className={`relative w-7 h-3.5 rounded-full transition-colors ${
                        autoplayNext ? 'bg-white/35' : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-2.5 h-2.5 rounded-full transition-transform flex items-center justify-center ${
                          autoplayNext
                            ? 'translate-x-4 bg-white'
                            : 'translate-x-0.5 bg-slate-300'
                        }`}
                      />
                    </span>
                  </button>
                )}

                {episodes.length > 1 && onSelectEpisode && (
                  <button
                    type="button"
                    onClick={() => setOpenMenu(openMenu === 'episodes' ? 'none' : 'episodes')}
                    aria-label="Episodes"
                    title="Episodes"
                    className={`p-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer ${
                      openMenu === 'episodes'
                        ? 'bg-[#F41E83]/25 text-[#F41E83]'
                        : 'hover:bg-white/15 text-slate-100'
                    }`}
                  >
                    <ListVideo className="w-4 h-4 sm:w-[19px] sm:h-[19px]" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === 'captions' ? 'none' : 'captions')}
                  aria-label="Subtitles / closed captions (c)"
                  title="Subtitles / captions (c)"
                  className={`relative p-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer ${
                    openMenu === 'captions' ? 'bg-white/20 text-white' : 'hover:bg-white/15 text-slate-100'
                  }`}
                >
                  <Subtitles className="w-4 h-4 sm:w-[19px] sm:h-[19px]" />
                  {selectedCaption !== 'off' && (
                    <span className="absolute bottom-0.5 left-1.5 right-1.5 h-0.5 rounded-full bg-[#F41E83]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setOpenMenu(openMenu === 'settings' ? 'none' : 'settings')}
                  aria-label="Settings"
                  title="Quality & speed"
                  className={`relative p-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer ${
                    openMenu === 'settings' ? 'bg-white/20 text-white' : 'hover:bg-white/15 text-slate-100'
                  }`}
                >
                  <Settings
                    className={`w-4 h-4 sm:w-[19px] sm:h-[19px] transition-transform duration-200 ${
                      openMenu === 'settings' ? 'rotate-45' : ''
                    }`}
                  />
                  {playbackRate !== 1 && (
                    <span className="absolute -top-0.5 -right-0.5 px-1 rounded bg-[#F41E83] text-[9px] font-bold leading-tight">
                      {playbackRate}x
                    </span>
                  )}
                </button>

                {onToggleMiniplayer && (
                  <button
                    type="button"
                    onClick={onToggleMiniplayer}
                    aria-label="Miniplayer (i)"
                    title="Miniplayer (i)"
                    className="hidden md:inline-flex p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] text-slate-100 transition cursor-pointer"
                  >
                    <Minimize2 className="w-[18px] h-[18px]" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={togglePictureInPicture}
                  aria-label="Picture-in-Picture (p)"
                  title="Picture-in-Picture (p)"
                  className={`hidden sm:inline-flex p-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer ${
                    isPip ? 'bg-[#F41E83]/25 text-[#F41E83]' : 'hover:bg-white/15 text-slate-100'
                  }`}
                >
                  <PictureInPicture2 className="w-[18px] h-[18px]" />
                </button>

                <button
                  type="button"
                  onClick={onToggleTheater}
                  aria-label="Theater mode (t)"
                  title="Theater mode (t)"
                  className={`hidden lg:inline-flex p-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer ${
                    theaterMode ? 'bg-[#F41E83]/25 text-[#F41E83]' : 'hover:bg-white/15 text-slate-100'
                  }`}
                >
                  <RectangleHorizontal className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Exit fullscreen (f)' : 'Fullscreen (f)'}
                  title={isFullscreen ? 'Exit fullscreen (f)' : 'Fullscreen (f)'}
                  className="p-1.5 rounded-lg hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-[#F41E83] transition cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize className="w-4 h-4 sm:w-5 sm:h-5" />
                  ) : (
                    <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Keyboard Shortcuts Cheat-Sheet Modal (? key or Settings button) */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShortcutsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#12121A] border border-white/15 shadow-2xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg neli-neon-gradient flex items-center justify-center">
                  <Keyboard className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-white">Keyboard Shortcuts</h2>
                  <p className="text-xs text-slate-400">
                    Double-click left or right on the video to seek 10s
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts"
                className="p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {SHORTCUT_GROUPS.map((group) => (
                <div key={group.title} className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#F41E83]">
                    {group.title}
                  </h3>
                  <ul className="space-y-2">
                    {group.items.map((item) => (
                      <li
                        key={item.desc}
                        className="flex items-center justify-between gap-2 text-xs text-slate-300"
                      >
                        <span className="leading-snug">{item.desc}</span>
                        <span className="flex items-center gap-1 shrink-0">
                          {item.keys.map((k) => (
                            <kbd
                              key={k}
                              className="px-1.5 py-0.5 rounded bg-[#0A0A0F] border border-white/15 text-[10px] font-bold text-white whitespace-nowrap"
                            >
                              {k}
                            </kbd>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
