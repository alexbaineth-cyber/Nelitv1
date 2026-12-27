import React, { useEffect, useRef, useState, useCallback } from 'react';
import shaka from 'shaka-player';
import Hls from 'hls.js';
import { Volume2, VolumeX, Maximize2, Minimize2, RefreshCw, AlertTriangle } from 'lucide-react';
import {
  resolveBaynithPlayback,
  BaynithApiError,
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

const FAST_START_MAX_HEIGHT = 480;
const FAST_START_WINDOW_MS = 10_000;
const STALL_RECOVERY_MS = 6_000;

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
  const ticketRef = useRef<BaynithPlaybackTicket | null>(null);
  const renewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abrLiftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const freshRetryUsedRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef<number>(0);

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [hasUnmutedOnce, setHasUnmutedOnce] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const clearTimers = useCallback(() => {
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
        maxBufferLength: 20,
        backBufferLength: 10,
        startLevel: 0,
      });
      hls.attachMedia(video);
      hlsRef.current = hls;
    }
    return hlsRef.current;
  }, []);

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
    async (targetChannelId: string, ticket: BaynithPlaybackTicket, seq: number) => {
      const video = videoRef.current;
      if (!video || unmountedRef.current || seq !== loadSeqRef.current) return;

      const hasClearKey = ticket.stream_type === 'dash' && Boolean(ticket.kid && ticket.clear_key);

      if (ticket.stream_type === 'dash') {
        const player = await ensureShakaInstance();
        if (!player || unmountedRef.current || seq !== loadSeqRef.current) return;

        // Fast start: cap maxHeight for the first ~10s, then lift restriction smoothly
        if (abrLiftTimerRef.current) clearTimeout(abrLiftTimerRef.current);

        const clearKeysConfig = hasClearKey
          ? { [ticket.kid]: ticket.clear_key }
          : {};

        player.configure({
          drm: {
            clearKeys: clearKeysConfig,
          },
          streaming: {
            lowLatencyMode: false,
            bufferingGoal: 12,
            rebufferingGoal: 2,
          },
          abr: {
            enabled: true,
            restrictions: {
              maxHeight: FAST_START_MAX_HEIGHT,
            },
          },
        });

        // CRITICAL: Never play stream_url directly for ClearKey DASH — use server manifest_url
        const manifestToLoad = hasClearKey
          ? ticket.resolvedManifestUrl
          : ticket.stream_url || ticket.resolvedManifestUrl;

        if (!manifestToLoad) {
          throw new Error('No playable manifest returned by server.');
        }

        await player.load(manifestToLoad);
        if (unmountedRef.current || seq !== loadSeqRef.current) return;

        abrLiftTimerRef.current = setTimeout(() => {
          if (shakaRef.current && activeChannelIdRef.current === targetChannelId) {
            try {
              shakaRef.current.configure({
                abr: {
                  enabled: true,
                  restrictions: {
                    maxHeight: Infinity,
                  },
                },
              });
            } catch {}
          }
        }, FAST_START_WINDOW_MS);

        video.play().catch(() => {});
        return;
      }

      // HLS stream handling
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
    [ensureHlsInstance, ensureShakaInstance]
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
      setIsReconnecting(true);
      if (!opts?.isRecovery) {
        freshRetryUsedRef.current = false;
      }

      try {
        // Reuse silently renewed ticket only during recovery if we haven't already tried fresh
        let ticket: BaynithPlaybackTicket;
        if (opts?.isRecovery && !opts.fresh && ticketRef.current) {
          ticket = ticketRef.current;
          ticketRef.current = null;
        } else {
          ticket = await resolveBaynithPlayback(targetChannelId, {
            fresh: opts?.fresh,
            signal: controller.signal,
          });
        }

        if (unmountedRef.current || seq !== loadSeqRef.current) return;

        ticketRef.current = ticket;
        await loadTicketIntoPlayer(targetChannelId, ticket, seq);

        if (unmountedRef.current || seq !== loadSeqRef.current) return;
        scheduleSilentRenew(targetChannelId, ticket.renew_after);
        setIsReconnecting(false);
        setErrorMsg(null);
      } catch (err: any) {
        if (err?.name === 'AbortError' || unmountedRef.current || seq !== loadSeqRef.current) return;

        // On failed swap, silently retry once with &fresh=1 before showing an error
        if (!freshRetryUsedRef.current && !(err instanceof BaynithApiError && (err.status === 404 || err.status === 403))) {
          freshRetryUsedRef.current = true;
          await startChannel(targetChannelId, { fresh: true, isRecovery: true });
          return;
        }

        setIsReconnecting(false);
        if (err instanceof BaynithApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('Unable to connect to the live stream. Please retry.');
        }
      }
    },
    [loadTicketIntoPlayer, scheduleSilentRenew]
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

  // Attach Shaka error listener once the instance exists & monitor stall > 6s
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
      setIsReconnecting(false);
      setErrorMsg(null);
      freshRetryUsedRef.current = false;
      if (stallTimerRef.current) {
        clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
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

    const attachInterval = setInterval(() => {
      if (shakaRef.current && !shakaRef.current.__neliErrorBound) {
        shakaRef.current.__neliErrorBound = true;
        shakaRef.current.addEventListener('error', onShakaError);
      }
    }, 250);

    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('stalled', onWaiting);

    return () => {
      clearInterval(attachInterval);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('stalled', onWaiting);
      if (shakaRef.current?.__neliErrorBound) {
        try {
          shakaRef.current.removeEventListener('error', onShakaError);
          shakaRef.current.__neliErrorBound = false;
        } catch {}
      }
    };
  }, [startChannel]);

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

      {/* Top Live Badge */}
      <div className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-2">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/65 backdrop-blur-sm border border-white/15 text-[11px] font-bold text-white uppercase tracking-wider">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-live-dot" />
          Live
        </span>
        {logoUrl && (
          <img
            src={logoUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="h-6 w-auto object-contain opacity-90 drop-shadow"
          />
        )}
      </div>

      {/* Subtle Reconnecting Overlay */}
      {isReconnecting && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/45">
          <div className="px-4 py-2.5 rounded-full bg-black/75 border border-white/15 flex items-center gap-2.5 text-xs font-semibold text-white shadow-xl">
            <span className="w-4 h-4 rounded-full border-2 border-white/25 border-t-[#1ce783] animate-spin" />
            <span>Reconnecting…</span>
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

      {/* Minimal Live Controls (NO timeline, NO play/pause — only mute + fullscreen) */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 px-3 pb-3 pt-10 bg-gradient-to-t from-black/80 to-transparent">
        <div className="flex items-center gap-2">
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
        </div>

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
  );
};
