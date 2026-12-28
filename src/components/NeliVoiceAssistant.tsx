import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Mic, MicOff, Volume2, Radio, Send, X } from 'lucide-react';
import type { Channel } from '../data/channels.ts';
import {
  captureCurrentScreenSnapshot,
  detectClientPlatform,
  dispatchVoicePlayerCommand,
  executeWebScrollAction,
  getActivePlaybackStatus,
  getBrainSessionId,
  NELI_SEARCH_NAVIGATE_EVENT,
  NELI_UI_ACTION_EVENT,
  readContinueWatching,
} from '../utils/neliVoiceBridge.ts';
import { speakAsYouthFemaleEnglish } from '../utils/neliVoiceTts.ts';
import { isMidnightAgeVerified } from '../lib/vodApi.ts';
import type { BrainClientAction, BrainContentItem, BrainPipelineResult } from '../server/neliBrain/types.ts';

interface NeliVoiceAssistantProps {
  channels: Channel[];
  currentScreen: string;
  currentChannel?: Channel | null;
  onSelectChannel: (channel: Channel) => void;
  onNavigateTab: (tab: string) => void;
  onSearchQuery: (query: string, scope?: string) => void;
  onOpenVodItem: (item: BrainContentItem, autoPlay: boolean) => void;
  onContinueWatching: (item?: BrainContentItem) => void;
  onRequestAgeGate?: () => void;
}

type VoiceStatus = 'idle' | 'listening' | 'wake-listening' | 'processing' | 'speaking';

export const NeliVoiceAssistant: React.FC<NeliVoiceAssistantProps> = ({
  channels,
  currentScreen,
  currentChannel,
  onSelectChannel,
  onNavigateTab,
  onSearchQuery,
  onOpenVodItem,
  onContinueWatching,
  onRequestAgeGate,
}) => {
  const [supported, setSupported] = useState<boolean>(true);
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [handsFreeWakeMode, setHandsFreeWakeMode] = useState<boolean>(false);
  const [liveTranscript, setLiveTranscript] = useState<string>('');
  const [spokenBanner, setSpokenBanner] = useState<string>('');
  const [textOpen, setTextOpen] = useState<boolean>(false);
  const [textCommand, setTextCommand] = useState<string>('');
  const [preferredLang, setPreferredLang] = useState<'sw' | 'en' | 'auto'>('auto');

  const recognitionRef = useRef<any>(null);
  const isSpeakingRef = useRef<boolean>(false);
  const handsFreeRef = useRef<boolean>(false);
  const latestTranscriptRef = useRef<string>('');
  const hasDispatchedRef = useRef<boolean>(false);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    handsFreeRef.current = handsFreeWakeMode;
  }, [handsFreeWakeMode]);

  useEffect(() => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setSupported(Boolean(SpeechRec));
    try {
      window.speechSynthesis?.getVoices();
    } catch {}
  }, []);

  const showTransientBanner = useCallback((msg: string, ms = 4200) => {
    setSpokenBanner(msg);
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      setSpokenBanner('');
      setLiveTranscript('');
    }, ms);
  }, []);

  const speakReply = useCallback(
    (displayText: string, speechTextEn?: string) => {
      const display = (displayText || '').trim();
      const spoken = (speechTextEn || display).trim();
      if (!display) return;
      showTransientBanner(display, 5000);

      isSpeakingRef.current = true;
      setStatus('speaking');
      dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: true });

      speakAsYouthFemaleEnglish(spoken, {
        onEnd: () => {
          isSpeakingRef.current = false;
          dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
          setStatus(handsFreeRef.current ? 'wake-listening' : 'idle');
        },
        onError: () => {
          isSpeakingRef.current = false;
          dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
          setStatus(handsFreeRef.current ? 'wake-listening' : 'idle');
        },
      });
    },
    [showTransientBanner]
  );

  const executeBrainClientAction = useCallback(
    (action: BrainClientAction) => {
      if (!action || action.type === 'NONE') return;

      switch (action.type) {
        case 'NAVIGATE': {
          if (action.tab) onNavigateTab(action.tab);
          break;
        }
        case 'OPEN_AGE_GATE': {
          if (onRequestAgeGate) onRequestAgeGate();
          else onNavigateTab('midnight');
          break;
        }
        case 'SEARCH': {
          const q = action.query || '';
          const s = action.scope || 'all';
          onSearchQuery(q, s);
          window.dispatchEvent(
            new CustomEvent(NELI_SEARCH_NAVIGATE_EVENT, { detail: { query: q, scope: s } })
          );
          break;
        }
        case 'PLAY_CHANNEL': {
          const target =
            channels.find((c) => c.id === action.channelId) ||
            channels.find(
              (c) =>
                action.item?.title &&
                c.name.toLowerCase() === action.item.title.toLowerCase()
            );
          if (target) {
            onSelectChannel(target);
          } else if (action.channelSlug) {
            onNavigateTab('home');
          }
          break;
        }
        case 'PLAY_VOD': {
          if (action.item) onOpenVodItem(action.item, true);
          break;
        }
        case 'OPEN_VOD_DETAILS': {
          if (action.item) onOpenVodItem(action.item, false);
          break;
        }
        case 'CONTINUE_WATCHING': {
          onContinueWatching(action.item);
          break;
        }
        case 'CHANGE_LANGUAGE': {
          if (action.language === 'sw' || action.language === 'en') {
            setPreferredLang(action.language);
          }
          break;
        }
        case 'PLAYER_CONTROL': {
          const cmd = action.playerCommand;
          if (!cmd || cmd === 'GET_STATUS') return;
          dispatchVoicePlayerCommand({
            type: cmd,
            seconds: action.seconds,
            percent: action.percent,
            episodeNumber: action.episodeNumber,
            value: action.volume,
            delta: action.delta,
            direction: action.direction,
            quality: action.quality as any,
            fullscreen: action.fullscreen,
          });
          if (cmd === 'STOP' && currentScreen === 'vod-watch') {
            onNavigateTab('movies');
          }
          break;
        }
        case 'SCROLL': {
          if (action.scrollDirection) {
            executeWebScrollAction({
              direction: action.scrollDirection,
              amount: action.scrollAmount,
              target: action.scrollTarget,
              section: action.section,
            });
          }
          break;
        }
        case 'SELECT_TAB': {
          if (action.tabName) {
            const label = action.tabName.toLowerCase();
            // Try matching an on-screen button/tab first
            const candidates = Array.from(
              document.querySelectorAll<HTMLElement>('button, [role="tab"], nav a')
            );
            const match = candidates.find(
              (el) => (el.textContent || '').trim().toLowerCase() === label
            );
            if (match) {
              match.click();
            } else if (label === 'movie' || label === 'movies') onNavigateTab('movies');
            else if (label === 'tv' || label === 'series' || label === 'k-drama' || label === 'c-drama') onNavigateTab('series');
            else if (label === 'shorttv' || label === 'short tv') onNavigateTab('shorts');
            else if (label === 'anime') onNavigateTab('anime');
            else if (label === 'live') onNavigateTab('home');
          }
          break;
        }
        case 'UI_ACTION': {
          if (action.uiAction === 'go_back') {
            window.history.back();
          } else if (action.uiAction === 'close_modal') {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          } else if (action.uiAction === 'reload_stream' || action.uiAction === 'refresh_channels') {
            window.dispatchEvent(new CustomEvent(NELI_UI_ACTION_EVENT, { detail: action }));
          } else if (action.uiAction === 'open_get_app' || action.uiAction === 'download') {
            if (action.uiAction === 'open_get_app') onNavigateTab('download');
            else window.dispatchEvent(new CustomEvent(NELI_UI_ACTION_EVENT, { detail: action }));
          } else {
            window.dispatchEvent(new CustomEvent(NELI_UI_ACTION_EVENT, { detail: action }));
          }
          break;
        }
        case 'DPAD_NAVIGATE': {
          if (action.dpadAction === 'back') {
            window.history.back();
          } else if (action.dpadAction === 'left' || action.dpadAction === 'right') {
            executeWebScrollAction({ direction: action.dpadAction, amount: 'page', target: 'rail' });
          } else if (action.dpadAction === 'up' || action.dpadAction === 'down') {
            executeWebScrollAction({ direction: action.dpadAction, amount: 'small', target: 'page' });
          } else {
            window.dispatchEvent(new CustomEvent(NELI_UI_ACTION_EVENT, { detail: action }));
          }
          break;
        }
        default:
          break;
      }
    },
    [
      channels,
      currentScreen,
      onContinueWatching,
      onNavigateTab,
      onOpenVodItem,
      onRequestAgeGate,
      onSearchQuery,
      onSelectChannel,
    ]
  );

  const sendToNeliBrain = useCallback(
    async (input: string) => {
      const cleaned = input.trim();
      if (!cleaned) return;

      setStatus('processing');
      setLiveTranscript(cleaned);

      try {
        const resp = await fetch('/api/brain/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-brain-session': getBrainSessionId(),
          },
          body: JSON.stringify({
            message: cleaned,
            context: {
              sessionId: getBrainSessionId(),
              currentScreen,
              platform: detectClientPlatform(),
              uiSnapshot: captureCurrentScreenSnapshot({
                currentScreen,
                playback: getActivePlaybackStatus(),
              }),
              currentChannelId: currentChannel?.id || null,
              playbackState: getActivePlaybackStatus(),
              continueWatching: readContinueWatching(),
              preferredLanguage: preferredLang,
              ageVerified: isMidnightAgeVerified(),
            },
          }),
        });

        const data = (await resp.json()) as BrainPipelineResult;
        if (resp.ok && data) {
          executeBrainClientAction(data.clientAction);
          speakReply(data.reply, data.speechText || data.replyEn || data.reply);
        } else {
          dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
          speakReply('Samahani, jaribu tena.', 'Sorry, please try again.');
        }
      } catch {
        dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
        speakReply('Mtandao unasuasua kidogo, jaribu tena.', 'Network is slow, please try again.');
      }
    },
    [currentChannel, currentScreen, executeBrainClientAction, preferredLang, speakReply]
  );

  const stopRecognition = useCallback(() => {
    dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    if (latestTranscriptRef.current && !hasDispatchedRef.current) {
      const captured = latestTranscriptRef.current;
      hasDispatchedRef.current = true;
      latestTranscriptRef.current = '';
      void sendToNeliBrain(captured);
      return;
    }
    setStatus(handsFreeRef.current ? 'wake-listening' : 'idle');
  }, [sendToNeliBrain]);

  const startRecognition = useCallback(
    (wakeMode: boolean) => {
      const SpeechRec =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRec) {
        setTextOpen(true);
        showTransientBanner(
          'Browser speech recognition is unavailable here — type your command to Neli Brain.',
          4500
        );
        return;
      }

      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {}
      }

      const rec = new SpeechRec();
      recognitionRef.current = rec;
      rec.continuous = wakeMode;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.lang = preferredLang === 'sw' ? 'sw-TZ' : 'en-US';

      hasDispatchedRef.current = false;
      latestTranscriptRef.current = '';
      setStatus(wakeMode ? 'wake-listening' : 'listening');
      if (!wakeMode) {
        setLiveTranscript('');
        dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: true });
      }

      rec.onresult = (event: any) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const phrase = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalText += ` ${phrase}`;
          else interim += ` ${phrase}`;
        }
        const combined = `${finalText} ${interim}`.trim();
        if (!combined) return;

        if (wakeMode) {
          if (/\b(neli|nelly|hey neli)\b/i.test(finalText)) {
            if (!isSpeakingRef.current) {
              void sendToNeliBrain(finalText.trim());
            }
          }
          return;
        }

        latestTranscriptRef.current = combined;
        setLiveTranscript(combined);
        if (finalText.trim() && !hasDispatchedRef.current) {
          hasDispatchedRef.current = true;
          latestTranscriptRef.current = '';
          try {
            rec.stop();
          } catch {}
          void sendToNeliBrain(finalText.trim());
        }
      };

      rec.onerror = () => {
        if (!wakeMode) {
          dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
          setStatus('idle');
        }
      };

      rec.onend = () => {
        if (wakeMode && handsFreeRef.current && !isSpeakingRef.current) {
          try {
            rec.start();
          } catch {}
          return;
        }
        if (!wakeMode && latestTranscriptRef.current && !hasDispatchedRef.current) {
          const captured = latestTranscriptRef.current;
          hasDispatchedRef.current = true;
          latestTranscriptRef.current = '';
          void sendToNeliBrain(captured);
          return;
        }
        if (!isSpeakingRef.current) {
          dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
          setStatus(handsFreeRef.current ? 'wake-listening' : 'idle');
        }
      };

      try {
        rec.start();
      } catch {
        setStatus('idle');
        dispatchVoicePlayerCommand({ type: 'DUCK_AUDIO', ducked: false });
      }
    },
    [preferredLang, sendToNeliBrain, showTransientBanner]
  );

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {}
      }
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  const handlePrimaryMicTap = () => {
    if (!supported) {
      setTextOpen((v) => !v);
      return;
    }
    if (status === 'speaking') {
      try {
        window.speechSynthesis?.cancel();
      } catch {}
      isSpeakingRef.current = false;
    }
    if (status === 'listening') {
      stopRecognition();
      return;
    }
    startRecognition(false);
  };

  const handleToggleWakeWordMode = () => {
    if (!supported) {
      setTextOpen(true);
      return;
    }
    const next = !handsFreeWakeMode;
    if (next) {
      setHandsFreeWakeMode(true);
      handsFreeRef.current = true;
      startRecognition(true);
      showTransientBanner('Neli Hands-Free ON — say "Neli fungua movies"', 3200);
    } else {
      setHandsFreeWakeMode(false);
      handsFreeRef.current = false;
      stopRecognition();
      setStatus('idle');
      showTransientBanner('Neli Hands-Free OFF', 1800);
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = textCommand.trim();
    if (!q) return;
    setTextCommand('');
    void sendToNeliBrain(q);
  };

  return (
    <div
      data-player-ui="true"
      className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[100005] flex flex-col items-end gap-2 pointer-events-none"
    >
      {/* Neli Brain status pill */}
      {(status === 'listening' || status === 'processing' || Boolean(liveTranscript) || Boolean(spokenBanner)) && (
        <div className="pointer-events-auto max-w-[320px] px-3.5 py-2.5 rounded-2xl bg-[#0e1420]/95 backdrop-blur-md border border-[#1ce783]/35 shadow-2xl text-xs text-slate-100 flex items-center gap-2.5">
          {status === 'speaking' ? (
            <Volume2 className="w-4 h-4 text-[#1ce783] shrink-0 animate-pulse" />
          ) : (
            <Radio className="w-4 h-4 text-[#1ce783] shrink-0 animate-pulse" />
          )}
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#1ce783]">
              {status === 'listening'
                ? 'Neli Listening...'
                : status === 'processing'
                ? 'Neli Brain...'
                : 'Neli AI'}
            </div>
            <p className="text-xs text-white/95 line-clamp-3">
              {spokenBanner || liveTranscript || 'Say: "Fungua movies" or "Open Live TV"'}
            </p>
          </div>
        </div>
      )}

      {/* Optional compact command input (great for desktop/browsers without mic) */}
      {textOpen && (
        <form
          onSubmit={handleTextSubmit}
          className="pointer-events-auto flex items-center gap-1.5 bg-[#0e1420]/95 backdrop-blur-md border border-white/15 rounded-full px-3 py-1.5 shadow-2xl w-[260px] sm:w-[300px]"
        >
          <input
            type="text"
            value={textCommand}
            onChange={(e) => setTextCommand(e.target.value)}
            placeholder="Ask Neli Brain..."
            className="flex-1 bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none min-w-0"
          />
          <button
            type="submit"
            aria-label="Send command"
            className="p-1.5 rounded-full bg-[#1ce783] text-[#04120b] hover:opacity-90 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTextOpen(false)}
            aria-label="Close command box"
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Existing Neli Orb Control Cluster */}
      <div className="pointer-events-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTextOpen((v) => !v)}
          title="Type command to Neli Brain"
          className="px-2.5 py-1.5 rounded-full text-[11px] font-bold border shadow-lg transition cursor-pointer bg-[#111622]/90 text-slate-300 border-white/15 hover:text-white hover:border-white/30"
        >
          Neli
        </button>

        {supported && (
          <button
            type="button"
            onClick={handleToggleWakeWordMode}
            title={handsFreeWakeMode ? 'Disable Wake-Word ("Neli")' : 'Enable Wake-Word ("Neli ...")'}
            className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold border shadow-lg transition cursor-pointer ${
              handsFreeWakeMode
                ? 'bg-[#1ce783]/20 text-[#1ce783] border-[#1ce783]/50'
                : 'bg-[#111622]/90 text-slate-300 border-white/15 hover:text-white hover:border-white/30'
            }`}
          >
            {handsFreeWakeMode ? 'ON' : 'Hey Neli'}
          </button>
        )}

        <button
          type="button"
          onClick={handlePrimaryMicTap}
          aria-label="Neli Voice Assistant"
          title="Talk to Neli (local Neli Brain — no external AI API)"
          className={`relative w-12 h-12 rounded-full flex items-center justify-center shadow-2xl border transition active:scale-95 cursor-pointer ${
            status === 'listening'
              ? 'bg-[#1ce783] text-[#04120b] border-white/40 ring-4 ring-[#1ce783]/30'
              : status === 'wake-listening'
              ? 'bg-[#131b2b] text-[#1ce783] border-[#1ce783]/60'
              : 'bg-[#131b2b]/95 hover:bg-[#1a2438] text-white border-white/20 hover:border-[#1ce783]/50'
          }`}
        >
          {status === 'listening' ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          {(status === 'listening' || status === 'wake-listening') && (
            <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#1ce783] animate-ping" />
          )}
        </button>
      </div>
    </div>
  );
};
