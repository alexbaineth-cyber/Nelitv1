import React, { useEffect, useRef, useState, useCallback } from 'react';
import shaka from 'shaka-player';
import Hls from 'hls.js';
import {
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  RefreshCw,
  AlertTriangle,
  SlidersHorizontal,
  Check,
} from 'lucide-react';
import {
  resolveBaynithPlayback,
  BaynithApiError,
  warmBaynithConnection,
  type BaynithPlaybackTicket,
} from '../utils/baynithLiveApi.ts';
import {
  requestFullscreenWithLandscape,
  exitFullscreenAndUnlock,
} from '../utils/orientation.ts';

try {
  shaka.polyfill.installAll();
} catch {}

interface BaynithLivePlayerProps {
  channelId: string;
  channelName: string;
  logoUrl?: string;
  isFullPage?: boolean;
  onToggleFullscreen?: (isFullscreen: boolean) => void;
}

interface QualityOption {
  id: string;
  label: string;
  height: number; // 0 = Auto
}

const FAST_START_MAX_HEIGHT = 360;
const FAST_START_WINDOW_MS = 6_000;
const STALL_RECOVERY_MS = 6_000;

function formatQualityLabel(height: number): string {
  if (height >= 1000) return '1080p';
  if (height >= 680) return '720p';
  if (height >= 440) return '480p';
  if (height >= 320) return '360p';
  return `${height}p`;
}

export const BaynithLivePlayer: React.FC<BaynithLivePlayerProps> = ({
  channelId,
  channelName,
  logoUrl,
  isFullPage = false,
  onToggleFullscreen,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Single reused player instances across channel switches (no destroy/recreate flicker)
  const shakaRef = useRef<any>(null);
  const hlsRef = useRef<any>(null);

  const activeChannelIdRef = useRef<string>(channelId);
  const activeStreamTypeRef = useRef<'dash' | 'hls'>('dash');
  const ticketRef = useRef<BaynithPlaybackTicket | null>(null);
  const renewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abrLiftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const freshRetryUsedRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef<number>(0);
  const selectedHeightRef = useRef<number>(0); // 0 = Auto

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [hasUnmutedOnce, setHasUnmutedOnce] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRecoveryMode, setIsRecoveryMode] = useState<boolean>(false);
  const [loadPct, setLoadPct] = useState<number>(8);
  const [loadStage, setLoadStage] = useState<string>('Connecting…');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quality selector state
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([
    { id: 'auto', label: 'Auto', height: 0 },
  ]);
  const [selectedHeight, setSelectedHeight] = useState<number>(0); // 0 = Auto
  const [activeAbrHeight, setActiveAbrHeight] = useState<number>(0);
  const [qualityMenuOpen, setQualityMenuOpen] = useState<boolean>(false);

  const setProgressTarget = useCallback((pct: number, stage?: string) => {
    setLoadPct((prev) => Math.max(prev, Math.min(99, Math.round(pct))));
    if (stage) setLoadStage(stage);
  }, []);

  const stopProgressTimer = useCallback(() => {
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  const startProgressRamp = useCallback(() => {
    stopProgressTimer();
    progressTimerRef.current = setInterval(() => {
      setLoadPct((prev) => {
        if (prev >= 94) return prev;
        const step = prev < 40 ? 4 : prev < 70 ? 2 : 1;
        return Math.min(94, prev + step);
      });
    }, 180);
  }, [stopProgressTimer]);

  const finishLoading = useCallback(() => {
    stopProgressTimer();
    setLoadPct(100);
    setLoadStage('Live');
    setIsLoading(false);
    setIsRecoveryMode(false);
    setErrorMsg(null);
  }, [stopProgressTimer]);

  const clearTimers = useCallback(() => {
    stopProgressTimer();
    if (renewTimerRef.current) {
      clearTimeout(renewTimerRef.current);
      renewTimerRef.current = null;
    }
    if (abrLiftTimerRef.current) {
      clearTimeout(abrLiftTimerRef.current);
      abrLiftTimerRef.current = null;
    }
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, [stopProgressTimer]);

  const syncQualityOptionsFromShaka = useCallback(() => {
    const player = shakaRef.current;
    if (!player?.getVariantTracks) return;
    try {
      const tracks: Array<{ height?: number; active?: boolean }> = player.getVariantTracks() || [];
      const unique = new Map<number, QualityOption>();
      let currentActiveH = 0;
      for (const t of tracks) {
        const h = Number(t.height) || 0;
        if (t.active && h > 0) currentActiveH = h;
        if (h >= 240 && !unique.has(h)) {
          unique.set(h, {
            id: `h-${h}`,
            label: formatQualityLabel(h),
            height: h,
          });
        }
      }
      const sorted = Array.from(unique.values()).sort((a, b) => b.height - a.height);
      setQualityOptions([{ id: 'auto', label: 'Auto', height: 0 }, ...sorted]);
      if (currentActiveH > 0) setActiveAbrHeight(currentActiveH);
    } catch {}
  }, []);

  const syncQualityOptionsFromHls = useCallback(() => {
    const hls = hlsRef.current;
    if (!hls?.levels) return;
    try {
      const levels: Array<{ height?: number }> = hls.levels || [];
      const unique = new Map<number, QualityOption>();
      for (const lvl of levels) {
        const h = Number(lvl.height) || 0;
        if (h >= 240 && !unique.has(h)) {
          unique.set(h, {
            id: `h-${h}`,
            label: formatQualityLabel(h),
            height: h,
          });
        }
      }
      const sorted = Array.from(unique.values()).sort((a, b) => b.height - a.height);
      setQualityOptions([{ id: 'auto', label: 'Auto', height: 0 }, ...sorted]);
    } catch {}
  }, []);

  const applyQualitySelection = useCallback((height: number) => {
    selectedHeightRef.current = height;
    setSelectedHeight(height);
    setQualityMenuOpen(false);

    if (activeStreamTypeRef.current === 'dash' && shakaRef.current) {
      const player = shakaRef.current;
      try {
        if (height === 0) {
          player.configure({
            abr: {
              enabled: true,
              restrictions: { maxHeight: Infinity },
            },
          });
          return;
        }
        const tracks: Array<{ height?: number; bandwidth?: number }> = player.getVariantTracks?.() || [];
        const candidates = tracks
          .filter((t) => (t.height || 0) > 0)
          .sort((a, b) => Math.abs((a.height || 0) - height) - Math.abs((b.height || 0) - height));
        if (candidates.length > 0) {
          player.configure({ abr: { enabled: false } });
          player.selectVariantTrack(candidates[0], false);
          setActiveAbrHeight(candidates[0].height || height);
        }
      } catch {}
      return;
    }

    if (activeStreamTypeRef.current === 'hls' && hlsRef.current) {
      const hls = hlsRef.current;
      try {
        if (height === 0) {
          hls.currentLevel = -1;
          return;
        }
        const levels: Array<{ height?: number }> = hls.levels || [];
        let bestIdx = -1;
        let bestDiff = Number.POSITIVE_INFINITY;
        levels.forEach((lvl, idx) => {
          const diff = Math.abs((lvl.height || 0) - height);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = idx;
          }
        });
        if (bestIdx !== -1) hls.currentLevel = bestIdx;
      } catch {}
    }
  }, []);

  const ensureShakaInstance = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return null;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }
    if (!shakaRef.current) {
      if (!shaka.Player.isBrowserSupported()) {
        throw new Error('This browser does not support adaptive DASH playback.');
      }
      const player = new shaka.Player();
      await player.attach(video);
      shakaRef.current = player;
    }
    return shakaRef.current;
  }, []);

  const ensureHlsInstance = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return null;
    if (shakaRef.current) {
      try {
        await shakaRef.current.unload();
      } catch {}
    }
    if (!hlsRef.current && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: 0,
        maxBufferLength: 6,
        maxMaxBufferLength: 16,
        backBufferLength: 10,
      });
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        syncQualityOptionsFromHls();
        if (selectedHeightRef.current > 0) {
          applyQualitySelection(selectedHeightRef.current);
        }
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e: any, data: { level?: number }) => {
        const lvl = hls.levels?.[data.level ?? -1];
        if (lvl?.height) setActiveAbrHeight(lvl.height);
      });
      hlsRef.current = hls;
    }
    return hlsRef.current;
  }, [applyQualitySelection, syncQualityOptionsFromHls]);

  const scheduleSilentRenew = useCallback(
    (targetChannelId: string, renewAfterSec: number) => {
      if (renewTimerRef.current) clearTimeout(renewTimerRef.current);
      const delayMs = Math.max(30, renewAfterSec) * 1000;
      renewTimerRef.current = setTimeout(async () => {
        if (unmountedRef.current || activeChannelIdRef.current !== targetChannelId) return;
        try {
          // Silently fetch a fresh ticket; do NOT swap the manifest while playback is healthy
          const nextTicket = await resolveBaynithPlayback(targetChannelId);
          if (unmountedRef.current || activeChannelIdRef.current !== targetChannelId) return;
          ticketRef.current = nextTicket;
          scheduleSilentRenew(targetChannelId, nextTicket.renew_after);
        } catch {
          // Retry silently later — never show a token-expired error to the viewer
          if (!unmountedRef.current && activeChannelIdRef.current === targetChannelId) {
            scheduleSilentRenew(targetChannelId, 60);
          }
        }
      }, delayMs);
    },
    []
  );

  const loadTicketIntoPlayer = useCallback(
    async (
      targetChannelId: string,
      ticket: BaynithPlaybackTicket,
      seq: number,
      preloadedShaka?: any
    ) => {
      const video = videoRef.current;
      if (!video || unmountedRef.current || seq !== loadSeqRef.current) return;

      activeStreamTypeRef.current = ticket.stream_type;
      const hasClearKey = ticket.stream_type === 'dash' && Boolean(ticket.kid && ticket.clear_key);

      if (ticket.stream_type === 'dash') {
        const player = preloadedShaka || (await ensureShakaInstance());
        if (!player || unmountedRef.current || seq !== loadSeqRef.current) return;

        if (abrLiftTimerRef.current) clearTimeout(abrLiftTimerRef.current);

        // Fast-start config: ignore manifest's 10s minBufferTime, buffer just ~4s, start on 360p!
        const userHeight = selectedHeightRef.current;
        const startCap = userHeight > 0 ? userHeight : FAST_START_MAX_HEIGHT;

        const mergedClearKeys: Record<string, string> = { ...(ticket.clearKeys || {}) };
        if (ticket.kid && ticket.clear_key) {
          mergedClearKeys[ticket.kid] = ticket.clear_key;
        }
        player.configure({
          drm: {
            clearKeys: hasClearKey || Object.keys(mergedClearKeys).length > 0 ? mergedClearKeys : {},
          },
          manifest: {
            dash: {
              ignoreMinBufferTime: true,
            },
          },
          streaming: {
            lowLatencyMode: false,
            bufferingGoal: 4,
            rebufferingGoal: 0.5,
            bufferBehind: 12,
            segmentPrefetchLimit: 2,
            ignoreTextStreamFailures: true,
          },
          abr: {
            enabled: userHeight === 0,
            defaultBandwidthEstimate: 350_000,
            restrictions: {
              maxHeight: startCap,
            },
          },
        });

        // Prefer direct backend stream_url with ClearKeys configured in Shaka for instant startup,
        // and fall back cleanly to the same-origin manifest proxy if direct load fails.
        const primaryUrl = ticket.stream_url || ticket.resolvedManifestUrl;
        const fallbackUrl =
          ticket.resolvedManifestUrl && ticket.resolvedManifestUrl !== primaryUrl
            ? ticket.resolvedManifestUrl
            : '';

        if (!primaryUrl) {
          throw new Error('No playable manifest returned by server.');
        }

        setProgressTarget(62, 'Loading stream…');
        try {
          await player.load(primaryUrl);
        } catch (primaryErr) {
          if (fallbackUrl && !unmountedRef.current && seq === loadSeqRef.current) {
            await player.load(fallbackUrl);
          } else {
            throw primaryErr;
          }
        }
        if (unmountedRef.current || seq !== loadSeqRef.current) return;

        setProgressTarget(86, 'Buffering video…');
        syncQualityOptionsFromShaka();

        if (userHeight > 0) {
          applyQualitySelection(userHeight);
        } else {
          // Lift the 360p fast-start cap after 6s so ABR climbs smoothly to 720p/1080p
          abrLiftTimerRef.current = setTimeout(() => {
            if (
              shakaRef.current &&
              activeChannelIdRef.current === targetChannelId &&
              selectedHeightRef.current === 0
            ) {
              try {
                shakaRef.current.configure({
                  streaming: {
                    bufferingGoal: 10,
                    rebufferingGoal: 1,
                  },
                  abr: {
                    enabled: true,
                    restrictions: { maxHeight: Infinity },
                  },
                });
                syncQualityOptionsFromShaka();
              } catch {}
            }
          }, FAST_START_WINDOW_MS);
        }

        video.play().catch(() => {});
        return;
      }

      // HLS stream handling
      setProgressTarget(65, 'Loading stream…');
      if (Hls.isSupported()) {
        const hls = await ensureHlsInstance();
        if (!hls || unmountedRef.current || seq !== loadSeqRef.current) return;
        hls.loadSource(ticket.stream_url);
        video.play().catch(() => {});
      } else {
        video.src = ticket.stream_url;
        video.play().catch(() => {});
      }
    },
    [applyQualitySelection, ensureHlsInstance, ensureShakaInstance, setProgressTarget, syncQualityOptionsFromShaka]
  );

  const startChannel = useCallback(
    async (targetChannelId: string, opts?: { fresh?: boolean; isRecovery?: boolean }) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++loadSeqRef.current;

      setErrorMsg(null);
      setIsLoading(true);
      setIsRecoveryMode(Boolean(opts?.isRecovery));
      setLoadPct(opts?.isRecovery ? 20 : 12);
      setLoadStage(opts?.isRecovery ? 'Reconnecting…' : 'Connecting…');
      startProgressRamp();

      if (!opts?.isRecovery) {
        freshRetryUsedRef.current = false;
        setQualityOptions([{ id: 'auto', label: 'Auto', height: 0 }]);
        setActiveAbrHeight(0);
      }

      try {
        warmBaynithConnection();

        let ticket: BaynithPlaybackTicket;
        let preloadedShaka: any = null;

        if (opts?.isRecovery && !opts.fresh && ticketRef.current) {
          ticket = ticketRef.current;
          ticketRef.current = null;
        } else {
          // Run Shaka initialization IN PARALLEL with server ticket resolution!
          const [resolvedTicket, shakaInstance] = await Promise.all([
            resolveBaynithPlayback(targetChannelId, {
              fresh: opts?.fresh,
              signal: controller.signal,
            }),
            ensureShakaInstance().catch(() => null),
          ]);
          ticket = resolvedTicket;
          preloadedShaka = shakaInstance;
        }

        if (unmountedRef.current || seq !== loadSeqRef.current) return;

        ticketRef.current = ticket;
        setProgressTarget(48, opts?.isRecovery ? 'Reconnecting…' : 'Preparing stream…');
        await loadTicketIntoPlayer(targetChannelId, ticket, seq, preloadedShaka);

        if (unmountedRef.current || seq !== loadSeqRef.current) return;
        scheduleSilentRenew(targetChannelId, ticket.renew_after);
        setProgressTarget(92, 'Starting…');
      } catch (err: any) {
        if (err?.name === 'AbortError' || unmountedRef.current || seq !== loadSeqRef.current) return;

        // On failed swap, silently retry once with &fresh=1 before showing an error
        if (
          !freshRetryUsedRef.current &&
          !(err instanceof BaynithApiError && (err.status === 404 || err.status === 403))
        ) {
          freshRetryUsedRef.current = true;
          await startChannel(targetChannelId, { fresh: true, isRecovery: true });
          return;
        }

        stopProgressTimer();
        setIsLoading(false);
        setIsRecoveryMode(false);
        if (err instanceof BaynithApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('Unable to connect to the live stream. Please retry.');
        }
      }
    },
    [
      ensureShakaInstance,
      loadTicketIntoPlayer,
      scheduleSilentRenew,
      setProgressTarget,
      startProgressRamp,
      stopProgressTimer,
    ]
  );

  // Trigger channel playback whenever channelId changes (keeping player instance alive)
  useEffect(() => {
    unmountedRef.current = false;
    activeChannelIdRef.current = channelId;
    clearTimers();
    void startChannel(channelId, { fresh: false, isRecovery: false });

    return () => {
      abortRef.current?.abort();
      clearTimers();
    };
  }, [channelId, clearTimers, startChannel]);

  // Attach Shaka error + track listeners & monitor stall > 6s
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const triggerRecovery = () => {
      if (unmountedRef.current) return;
      const useFresh = freshRetryUsedRef.current;
      freshRetryUsedRef.current = true;
      void startChannel(activeChannelIdRef.current, {
        fresh: useFresh,
        isRecovery: true,
      });
    };

    const onPlaying = () => {
      finishLoading();
      freshRetryUsedRef.current = false;
      syncQualityOptionsFromShaka();
      if (stallTimerRef.current) {
        clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
    };

    const onLoadedData = () => {
      finishLoading();
    };

    const onWaiting = () => {
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
      stallTimerRef.current = setTimeout(() => {
        if (!unmountedRef.current && video.readyState < 3) {
          triggerRecovery();
        }
      }, STALL_RECOVERY_MS);
    };

    const onShakaError = () => {
      triggerRecovery();
    };

    const onShakaAdaptation = () => {
      syncQualityOptionsFromShaka();
    };

    const attachInterval = setInterval(() => {
      if (shakaRef.current && !shakaRef.current.__neliErrorBound) {
        shakaRef.current.__neliErrorBound = true;
        shakaRef.current.addEventListener('error', onShakaError);
        shakaRef.current.addEventListener('adaptation', onShakaAdaptation);
        shakaRef.current.addEventListener('trackschanged', onShakaAdaptation);
      }
    }, 200);

    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onWaiting);

    return () => {
      clearInterval(attachInterval);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onWaiting);
      if (shakaRef.current?.__neliErrorBound) {
        try {
          shakaRef.current.removeEventListener('error', onShakaError);
          shakaRef.current.removeEventListener('adaptation', onShakaAdaptation);
          shakaRef.current.removeEventListener('trackschanged', onShakaAdaptation);
          shakaRef.current.__neliErrorBound = false;
        } catch {}
      }
    };
  }, [finishLoading, startChannel, syncQualityOptionsFromShaka]);

  // Destroy player only on full unmount (never on channel switch)
  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      clearTimers();
      abortRef.current?.abort();
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      if (shakaRef.current) {
        try {
          void shakaRef.current.destroy();
        } catch {}
        shakaRef.current = null;
      }
    };
  }, [clearTimers]);

  // Sync fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      onToggleFullscreen?.(fs);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [onToggleFullscreen]);

  // Unmute on first user tap/click on the player
  const handleSurfaceTap = () => {
    if (qualityMenuOpen) {
      setQualityMenuOpen(false);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (!hasUnmutedOnce || video.muted) {
      video.muted = false;
      setIsMuted(false);
      setHasUnmutedOnce(true);
      video.play().catch(() => {});
    }
  };

  const handleToggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted) setHasUnmutedOnce(true);
  };

  const handleToggleFullscreen = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement || isFullPage) {
      await exitFullscreenAndUnlock();
      onToggleFullscreen?.(false);
    } else {
      const entered = await requestFullscreenWithLandscape(el);
      if (!entered) {
        onToggleFullscreen?.(true);
      }
    }
  };

  const handleManualRetry = (e: React.MouseEvent) => {
    e.stopPropagation();
    freshRetryUsedRef.current = true;
    void startChannel(channelId, { fresh: true, isRecovery: false });
  };

  const activeQualityLabel =
    selectedHeight === 0
      ? activeAbrHeight > 0
        ? `Auto · ${formatQualityLabel(activeAbrHeight)}`
        : 'Auto'
      : formatQualityLabel(selectedHeight);

  return (
    <div
      ref={containerRef}
      onClick={handleSurfaceTap}
      className="relative w-full h-full bg-black overflow-hidden select-none cursor-pointer"
    >
      <video
        ref={videoRef}
        autoPlay
        muted={isMuted}
        playsInline
        className="w-full h-full object-contain bg-black"
      />

      {/* Clean unobstructed video surface — no persistent logo or LIVE badge overlay */}

      {/* Crisp % Loading / Reconnecting Overlay */}
      {isLoading && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/60 backdrop-blur-[2px] px-6">
          <div className="w-full max-w-[230px] rounded-2xl bg-[#0e1118]/90 border border-white/15 px-5 py-4 shadow-2xl flex flex-col items-center gap-2.5">
            {logoUrl && (
              <img
                src={logoUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="h-8 w-auto object-contain"
              />
            )}
            <div className="flex items-baseline justify-between w-full text-xs font-semibold">
              <span className="text-slate-300 truncate">
                {isRecoveryMode ? 'Reconnecting…' : loadStage}
              </span>
              <span className="text-[#1ce783] font-extrabold tabular-nums ml-2">
                {loadPct}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full rounded-full neli-neon-gradient transition-all duration-200 ease-out"
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Error Message + Retry (&fresh=1) */}
      {errorMsg && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 text-center bg-[#0a0f1a]/95 gap-3">
          <AlertTriangle className="w-9 h-9 text-amber-400" />
          <p className="text-sm sm:text-base font-bold text-white">{channelName}</p>
          <p className="text-xs sm:text-sm text-slate-300 max-w-sm">{errorMsg}</p>
          <button
            type="button"
            onClick={handleManualRetry}
            className="mt-1 px-4 py-2 rounded-lg bg-[#1ce783] hover:bg-[#19d376] text-[#0b0e14] text-xs font-extrabold inline-flex items-center gap-2 transition cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Quality Selector Popover */}
      {qualityMenuOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-3 bottom-14 z-40 w-44 rounded-xl bg-[#121620]/98 border border-white/15 shadow-2xl p-1.5 text-xs"
        >
          <p className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Stream Quality
          </p>
          {qualityOptions.map((opt) => {
            const isSelected = selectedHeight === opt.height;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => applyQualitySelection(opt.height)}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg font-semibold transition cursor-pointer ${
                  isSelected
                    ? 'bg-[#1ce783]/20 text-[#1ce783]'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <span>
                  {opt.label}
                  {opt.height === 0 && activeAbrHeight > 0
                    ? ` (${formatQualityLabel(activeAbrHeight)})`
                    : ''}
                </span>
                {isSelected && <Check className="w-3.5 h-3.5" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Minimal Live Controls (NO timeline, NO play/pause — mute, quality, fullscreen) */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 px-3 pb-3 pt-10 bg-gradient-to-t from-black/80 to-transparent">
        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={isMuted ? 'Unmute' : 'Mute'}
          className="px-3 py-1.5 rounded-lg bg-black/60 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
        >
          {isMuted ? (
            <>
              <VolumeX className="w-4 h-4" />
              <span className="hidden sm:inline">Tap for sound</span>
            </>
          ) : (
            <Volume2 className="w-4 h-4" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setQualityMenuOpen((v) => !v);
            }}
            aria-label="Stream quality"
            className="px-2.5 py-1.5 rounded-lg bg-black/60 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#1ce783]" />
            <span>{activeQualityLabel}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen || isFullPage ? 'Exit fullscreen' : 'Fullscreen'}
            className="p-2 rounded-lg bg-black/60 hover:bg-white/20 border border-white/15 text-white transition cursor-pointer"
          >
            {isFullscreen || isFullPage ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
