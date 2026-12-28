import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Lock,
  LogOut,
  Maximize2,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CHANNELS_DATA, type Channel } from '../data/channels.ts';
import { fetchVodItemDetail } from '../lib/vodApi.ts';
import {
  dispatchVoicePlayerCommand,
  type ActivePlaybackStatus,
} from '../utils/neliVoiceBridge.ts';
import { speakAsYouthFemaleEnglish } from '../utils/neliVoiceTts.ts';
import { VideoPlayer } from '../components/VideoPlayer.tsx';
import { VodPlayer } from '../components/VodPlayer.tsx';
import type { VodItem } from '../types/vod.ts';

interface BrainChatPageProps {
  channels?: Channel[];
  onBack: () => void;
  onNavigateAiCenter: () => void;
}

interface BrainResultItem {
  id: string;
  contentType: string;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  slug?: string;
  route?: string;
  source?: string;
}

interface BrainApiResponse {
  success: boolean;
  engine?: string;
  externalAiEnabled?: boolean;
  provider?: string;
  sessionId?: string;
  durationMs?: number;
  reply?: string;
  replySw?: string;
  replyEn?: string;
  speechText?: string;
  understood?: boolean;
  detectedScreen?: {
    screenId?: string;
    label?: string;
    platform?: string;
    confidence?: number;
  };
  stages?: {
    languageDetection?: string;
    normalization?: string;
    intentRecognition?: {
      intent?: string;
      confidence?: number;
      fuzzyMatched?: boolean;
      fuzzyNotes?: string[];
    };
    entityExtraction?: Record<string, unknown>;
    contextCheck?: Record<string, unknown>;
    execution?: {
      executed?: boolean;
      success?: boolean;
      supportStatus?: string;
      commandName?: string;
    };
  };
  command?: {
    commandId?: string;
    name?: string;
    intent?: string;
    category?: string;
    params?: Record<string, unknown>;
  };
  clientAction?: Record<string, any>;
  results?: BrainResultItem[];
  executionResult?: {
    executed?: boolean;
    success?: boolean;
    supportStatus?: string;
    selectedItem?: BrainResultItem;
    results?: BrainResultItem[];
    [key: string]: unknown;
  };
  error?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  intent?: string;
  confidence?: number;
  commandName?: string;
  actionSummary?: string;
  results?: BrainResultItem[];
  raw?: BrainApiResponse | Record<string, unknown>;
}

interface ChatSession {
  id: string;
  title: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

interface PendingSeek {
  percent?: number;
  seconds?: number;
  label: string;
  issuedAt: number;
}

interface ActiveMiniMedia {
  kind: 'live' | 'vod';
  title: string;
  subtitle?: string;
  channel?: Channel;
  vodItem?: VodItem;
  vodStreamUrl?: string;
}

const PORTAL_TOKEN_STORAGE_KEY = 'nelitv_portal_token';
const CHAT_SESSIONS_STORAGE_KEY = 'nelitv_brain_chat_sessions_v1';

const QUICK_PROMPTS = [
  { label: 'Open Azam One', prompt: 'open azam one' },
  { label: 'Change to Azam Two', prompt: 'change channel to azam two' },
  { label: 'Find movie & seek 60%', prompt: 'find spider-man and seek it to 60%' },
  { label: 'Search short drama', prompt: 'search short drama' },
  { label: 'What is live now?', prompt: 'fungua sinema zetu' },
  { label: 'Close player', prompt: 'close player' },
];

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function parseSeekTarget(text: string): PendingSeek | null {
  const lower = String(text || '').toLowerCase();
  if (/\b(volume|sauti|sound|brightness|mwanga)\b/i.test(lower)) return null;

  const pctMatch =
    lower.match(/\b(\d{1,3})\s*%/) ||
    lower.match(/\b(\d{1,3})\s*(?:percent|per cent|pct)\b/i) ||
    lower.match(/\basilimia\s*(\d{1,3})\b/i);
  if (pctMatch) {
    const pct = Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)));
    return { percent: pct, label: `${pct}%`, issuedAt: Date.now() };
  }

  const tsMatch = lower.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
  if (tsMatch) {
    const secs =
      tsMatch[3] !== undefined
        ? parseInt(tsMatch[1], 10) * 3600 + parseInt(tsMatch[2], 10) * 60 + parseInt(tsMatch[3], 10)
        : parseInt(tsMatch[1], 10) * 60 + parseInt(tsMatch[2], 10);
    return { seconds: secs, label: formatSeconds(secs), issuedAt: Date.now() };
  }

  const minMatch = lower.match(/\b(\d{1,3})\s*(?:min|mins|minute|minutes|dakika)\b/i);
  if (minMatch) {
    const mins = parseInt(minMatch[1], 10);
    return { seconds: mins * 60, label: `${mins} min`, issuedAt: Date.now() };
  }

  const secMatch = lower.match(/\b(\d{1,4})\s*(?:s|sec|secs|second|seconds|sekunde)\b/i);
  if (secMatch) {
    const secs = parseInt(secMatch[1], 10);
    return { seconds: secs, label: `${secs}s`, issuedAt: Date.now() };
  }

  if (/\b(halfway|half way|middle|katikati|nusu)\b/i.test(lower)) {
    return { percent: 50, label: '50%', issuedAt: Date.now() };
  }
  if (/\b(quarter|robo)\b/i.test(lower)) {
    return { percent: 25, label: '25%', issuedAt: Date.now() };
  }
  return null;
}

function splitCompoundSeekCommand(raw: string): {
  primaryCommand: string;
  seek: PendingSeek | null;
  followUpMute: 'mute' | 'unmute' | null;
} {
  const trimmed = raw.trim();
  const seekSplit = trimmed.match(
    /^(.*?)\s+(?:and|then|kisha|halafu|na|,)\s+(?:please\s+)?(?:seek|skip|jump|scrub|peleka|sogeza|ruka|go|move)(?:\s+(?:it|video|movie|stream|to|at|mpaka|kwenye|hadi))*\s+(.+)$/i
  );
  if (seekSplit && seekSplit[1].trim().length >= 3) {
    const seek = parseSeekTarget(seekSplit[2]);
    if (seek) {
      return {
        primaryCommand: seekSplit[1].trim(),
        seek,
        followUpMute: null,
      };
    }
  }

  const muteSplit = trimmed.match(
    /^(.*?)\s+(?:and|then|kisha|halafu)\s+(mute|unmute|zima sauti|washa sauti)$/i
  );
  if (muteSplit && muteSplit[1].trim().length >= 3) {
    const isUnmute = /unmute|washa/i.test(muteSplit[2]);
    return {
      primaryCommand: muteSplit[1].trim(),
      seek: null,
      followUpMute: isUnmute ? 'unmute' : 'mute',
    };
  }

  return { primaryCommand: trimmed, seek: null, followUpMute: null };
}

function findLocalChannel(
  queryOrId: string,
  channelList: Channel[]
): Channel | null {
  const q = queryOrId.toLowerCase().trim();
  if (!q) return null;
  const exact = channelList.find(
    (c) =>
      c.id.toLowerCase() === q ||
      c.name.toLowerCase() === q ||
      c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === q
  );
  if (exact) return exact;
  return (
    channelList.find(
      (c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase())
    ) || null
  );
}

function loadSavedSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(CHAT_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function createEmptySession(): ChatSession {
  const now = new Date().toISOString();
  return {
    id: `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export const BrainChatPage: React.FC<BrainChatPageProps> = ({
  channels,
  onBack,
  onNavigateAiCenter,
}) => {
  const channelPool = useMemo(
    () => (channels && channels.length > 0 ? channels : CHANNELS_DATA),
    [channels]
  );

  // Admin portal auth gate (reuses /api/portal/unlock + nelitv_portal_token)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);

  // Layout & sidebar
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchSessions, setSearchSessions] = useState('');
  const [expandedJsonId, setExpandedJsonId] = useState<string | null>(null);
  const [speakReplies, setSpeakReplies] = useState(false);

  // Sessions & messages
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    const saved = loadSavedSessions();
    return saved.length > 0 ? saved : [createEmptySession()];
  });
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const saved = loadSavedSessions();
    return saved.length > 0 ? saved[0].id : '';
  });
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);

  // Mini-player state
  const [activeMedia, setActiveMedia] = useState<ActiveMiniMedia | null>(null);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [playerLoadingLabel, setPlayerLoadingLabel] = useState<string | null>(null);
  const [playerStatusNotice, setPlayerStatusNotice] = useState<string | null>(null);
  const [pendingSeek, setPendingSeek] = useState<PendingSeek | null>(null);
  const [mediaTime, setMediaTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [mediaPaused, setMediaPaused] = useState(false);
  const [mediaMuted, setMediaMuted] = useState(false);

  const playerWrapperRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<any>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );

  // Ensure valid activeSessionId
  useEffect(() => {
    if (!activeSessionId && sessions[0]?.id) {
      setActiveSessionId(sessions[0].id);
    }
  }, [activeSessionId, sessions]);

  // Persist sessions locally
  useEffect(() => {
    try {
      localStorage.setItem(CHAT_SESSIONS_STORAGE_KEY, JSON.stringify(sessions.slice(0, 30)));
    } catch {}
  }, [sessions]);

  // Auto-scroll chat feed
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession?.messages.length, isSending]);

  // Verify existing admin portal session token
  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const token = sessionStorage.getItem(PORTAL_TOKEN_STORAGE_KEY);
        if (!token) {
          if (active) setIsCheckingAuth(false);
          return;
        }
        const res = await fetch('/api/neli-ai-center/config', {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Portal-Token': token,
          },
        });
        if (active) {
          if (res.ok) {
            setIsUnlocked(true);
          } else {
            sessionStorage.removeItem(PORTAL_TOKEN_STORAGE_KEY);
          }
        }
      } catch {
        // leave locked
      } finally {
        if (active) setIsCheckingAuth(false);
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, []);

  // Poll mini-player <video> element for real time/duration AND execute pending auto-seek
  useEffect(() => {
    if (!activeMedia) {
      setMediaTime(0);
      setMediaDuration(0);
      setMediaPaused(false);
      return;
    }

    const timer = window.setInterval(() => {
      const video = playerWrapperRef.current?.querySelector('video');
      if (!video) return;

      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      setMediaTime(cur);
      setMediaDuration(dur);
      setMediaPaused(video.paused);
      setMediaMuted(video.muted);

      if (pendingSeek && activeMedia.kind === 'vod' && dur > 0) {
        const target =
          typeof pendingSeek.percent === 'number'
            ? (Math.max(0, Math.min(100, pendingSeek.percent)) / 100) * dur
            : typeof pendingSeek.seconds === 'number'
            ? Math.max(0, Math.min(dur, pendingSeek.seconds))
            : null;

        if (target !== null) {
          try {
            video.currentTime = target;
            dispatchVoicePlayerCommand({
              type: 'SEEK_TO',
              percent: pendingSeek.percent,
              seconds: pendingSeek.seconds,
            });
            setMediaTime(target);
            setPlayerStatusNotice(`Seeked to ${pendingSeek.label} (${formatSeconds(target)})`);
          } catch {
            // retry on next tick if browser not seekable yet
            return;
          }
          setPendingSeek(null);
        }
      } else if (pendingSeek && Date.now() - pendingSeek.issuedAt > 25_000) {
        setPendingSeek(null);
      }
    }, 350);

    return () => window.clearInterval(timer);
  }, [activeMedia, pendingSeek]);

  // Clear transient status notice after 3.8s
  useEffect(() => {
    if (!playerStatusNotice) return;
    const t = window.setTimeout(() => setPlayerStatusNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [playerStatusNotice]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) return;
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      const res = await fetch('/api/portal/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = await res.json();
      if (res.ok && data?.unlocked && data?.portalToken) {
        try {
          sessionStorage.setItem(PORTAL_TOKEN_STORAGE_KEY, data.portalToken);
        } catch {}
        setIsUnlocked(true);
        setPasswordInput('');
      } else {
        setUnlockError(data?.error || 'Nenosiri si sahihi. Jaribu tena.');
      }
    } catch {
      setUnlockError('Hitilafu ya mtandao. Jaribu tena.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleLock = () => {
    try {
      sessionStorage.removeItem(PORTAL_TOKEN_STORAGE_KEY);
    } catch {}
    setActiveMedia(null);
    setIsUnlocked(false);
  };

  const appendMessage = useCallback(
    (sessionId: string, msg: ChatMessage, titleIfFirst?: string) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const nextTitle =
            s.messages.length === 0 && titleIfFirst
              ? titleIfFirst.slice(0, 42)
              : s.title;
          return {
            ...s,
            title: nextTitle,
            updatedAt: new Date().toISOString(),
            messages: [...s.messages, msg],
          };
        })
      );
    },
    []
  );

  const openLiveInMiniPlayer = useCallback(
    (ch: Channel, label?: string) => {
      setPendingSeek(null);
      setPlayerLoadingLabel(null);
      setActiveMedia({
        kind: 'live',
        title: ch.name,
        subtitle: ch.currentProgram || 'Live TV',
        channel: ch,
      });
      setPlayerStatusNotice(label || `Playing ${ch.name} live`);
    },
    []
  );

  const openVodInMiniPlayer = useCallback(
    async (item: BrainResultItem, autoSeek?: PendingSeek | null): Promise<string | null> => {
      setPlayerLoadingLabel(`Loading ${item.title}...`);
      setPendingSeek(autoSeek || null);
      try {
        const detail = await fetchVodItemDetail(item.id);
        const vodItem = detail?.item;
        const streamUrl = vodItem?.streamUrl || vodItem?.episodes?.[0]?.streamUrl || '';
        if (!vodItem || !streamUrl) {
          setPlayerLoadingLabel(null);
          setPendingSeek(null);
          return `Could not load playable stream for "${item.title}".`;
        }
        setActiveMedia({
          kind: 'vod',
          title: vodItem.title,
          subtitle: [vodItem.contentType, vodItem.year].filter(Boolean).join(' · '),
          vodItem,
          vodStreamUrl: streamUrl,
        });
        setPlayerStatusNotice(
          autoSeek
            ? `Loaded ${vodItem.title} · seeking to ${autoSeek.label}...`
            : `Playing ${vodItem.title}`
        );
        return null;
      } catch {
        setPlayerLoadingLabel(null);
        setPendingSeek(null);
        return `Failed to fetch "${item.title}" stream details.`;
      } finally {
        setPlayerLoadingLabel(null);
      }
    },
    []
  );

  const closeMiniPlayer = useCallback(() => {
    setActiveMedia(null);
    setPendingSeek(null);
    setPlayerLoadingLabel(null);
    setPlayerStatusNotice(null);
    setPlayerExpanded(false);
    setMediaTime(0);
    setMediaDuration(0);
  }, []);

  const handleOpenResultItem = useCallback(
    async (item: BrainResultItem, autoSeek?: PendingSeek | null) => {
      if (item.contentType === 'channel') {
        const ch =
          findLocalChannel(item.id, channelPool) ||
          findLocalChannel(item.title, channelPool) ||
          findLocalChannel(item.slug || '', channelPool);
        if (ch) {
          openLiveInMiniPlayer(ch);
          return;
        }
      }
      const err = await openVodInMiniPlayer(item, autoSeek);
      if (err && activeSession) {
        appendMessage(activeSession.id, {
          id: `msg_${Date.now()}`,
          role: 'assistant',
          text: err,
          timestamp: new Date().toISOString(),
        });
      }
    },
    [channelPool, openLiveInMiniPlayer, openVodInMiniPlayer, activeSession, appendMessage]
  );

  const buildLivePlaybackState = (): ActivePlaybackStatus => {
    if (!activeMedia) return { active: false };
    return {
      active: true,
      mediaType: activeMedia.kind,
      itemId: activeMedia.kind === 'live' ? activeMedia.channel?.id : activeMedia.vodItem?.id,
      title: activeMedia.title,
      paused: mediaPaused,
      muted: mediaMuted,
      currentTime: Math.round(mediaTime),
      duration: activeMedia.kind === 'vod' ? Math.round(mediaDuration) : undefined,
    };
  };

  const sendMessage = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? input).trim();
      if (!text || isSending || !activeSession) return;
      setInput('');
      setIsSending(true);

      const userMsg: ChatMessage = {
        id: `u_${Date.now().toString(36)}`,
        role: 'user',
        text,
        timestamp: new Date().toISOString(),
      };
      appendMessage(activeSession.id, userMsg, text);

      const { primaryCommand, seek: compoundSeek, followUpMute } = splitCompoundSeekCommand(text);

      // Fast-path close/funga handling so chat player always closes instantaneously
      const isDirectClose =
        /^(close|close player|close video|close channel|close movie|funga|funga player|funga video|funga channel|funga movie|stop|stop player|maliza|dismiss)$/i.test(
          text
        ) ||
        /\b(close|funga|stop|zima)\s+(?:the\s+)?(?:mini\s*player|player|stream|azam\s*\w*|sinema\s*\w*|movie|channel|video)\b/i.test(
          text
        );

      try {
        const res = await fetch('/api/brain/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Brain-Session': activeSession.id,
          },
          body: JSON.stringify({
            message: primaryCommand,
            sessionId: activeSession.id,
            context: {
              sessionId: activeSession.id,
              platform: 'web',
              currentScreen: activeMedia
                ? activeMedia.kind === 'live'
                  ? 'live_tv'
                  : 'vod-watch'
                : 'home',
              currentChannelId: activeMedia?.kind === 'live' ? activeMedia.channel?.id : null,
              playbackState: buildLivePlaybackState(),
              ageVerified: true,
            },
          }),
        });

        const data = (await res.json()) as BrainApiResponse;
        const clientAction: Record<string, any> = data?.clientAction || {};
        const rawActionType = String(clientAction.type || 'NONE').toUpperCase();
        const playerCommand = String(clientAction.playerCommand || '').toUpperCase();
        const actionType =
          rawActionType === 'PLAYER_CONTROL' && playerCommand
            ? playerCommand === 'RESUME'
              ? 'PLAY'
              : playerCommand
            : rawActionType;
        const results: BrainResultItem[] = Array.isArray(data?.results)
          ? data.results
          : Array.isArray(data?.executionResult?.results)
          ? data.executionResult.results
          : [];
        const selectedItem: BrainResultItem | undefined =
          (clientAction.item as BrainResultItem | undefined) ||
          data?.executionResult?.selectedItem ||
          results[0];
        const responseLang = data?.stages?.languageDetection === 'en' ? 'en' : 'sw';
        const recognizedIntent =
          data?.stages?.intentRecognition?.intent || data?.command?.name;
        const recognizedConfidence = data?.stages?.intentRecognition?.confidence;
        const wantsDirectOpen =
          /^(?:open|play|watch|cheza|fungua|weka|niwekee|angalia|tazama)\b/i.test(primaryCommand);

        let actionSummary = '';
        let assistantText =
          (responseLang === 'en' ? data?.replyEn || data?.reply : data?.replySw || data?.reply) ||
          data?.replySw ||
          data?.replyEn ||
          data?.error ||
          'Sawa.';

        // 1. Close / Stop player
        if (isDirectClose || actionType === 'STOP' || data?.command?.name === 'STOP_PLAYBACK') {
          if (activeMedia) {
            closeMiniPlayer();
            actionSummary = 'Mini-player closed';
            assistantText =
              responseLang === 'en'
                ? 'Closed the mini-player.'
                : 'Nimefunga mini-player.';
          } else {
            actionSummary = 'No active player';
            assistantText =
              responseLang === 'en'
                ? 'No player is currently open.'
                : 'Hakuna player iliyo wazi kwa sasa.';
          }
        }
        // 2. Open / switch Live TV channel inside mini-player
        else if (actionType === 'PLAY_CHANNEL') {
          const ch =
            findLocalChannel(String(clientAction.channelId || ''), channelPool) ||
            findLocalChannel(String(clientAction.channelSlug || ''), channelPool) ||
            findLocalChannel(String(selectedItem?.title || primaryCommand), channelPool);
          if (ch) {
            openLiveInMiniPlayer(ch);
            actionSummary = `Opened ${ch.name} in mini-player`;
            if (followUpMute) {
              setTimeout(() => {
                dispatchVoicePlayerCommand({
                  type: followUpMute === 'mute' ? 'MUTE' : 'UNMUTE',
                });
              }, 900);
            }
          }
        }
        // 3. Open / Play VOD movie, series, short drama, anime, or compound find + seek
        else if (
          actionType === 'PLAY_VOD' ||
          actionType === 'PLAY_CONTENT' ||
          actionType === 'OPEN_VOD_DETAILS' ||
          actionType === 'OPEN_VOD' ||
          (compoundSeek && selectedItem)
        ) {
          if (selectedItem) {
            if (selectedItem.contentType === 'channel') {
              const ch =
                findLocalChannel(selectedItem.id, channelPool) ||
                findLocalChannel(selectedItem.title, channelPool);
              if (ch) {
                openLiveInMiniPlayer(ch);
                actionSummary = `Opened ${ch.name} in mini-player`;
              }
            } else {
              const err = await openVodInMiniPlayer(selectedItem, compoundSeek);
              if (err) {
                actionSummary = 'Stream load failed';
                assistantText = err;
              } else {
                actionSummary = compoundSeek
                  ? `Playing ${selectedItem.title} · auto-seek ${compoundSeek.label}`
                  : `Playing ${selectedItem.title} in mini-player`;
              }
            }
          }
        }
        // 4. Direct seek command on currently playing VOD
        else if (actionType === 'SEEK_TO') {
          const pct = typeof clientAction.percent === 'number' ? clientAction.percent : undefined;
          const secs = typeof clientAction.seconds === 'number' ? clientAction.seconds : undefined;
          const label = pct !== undefined ? `${pct}%` : secs !== undefined ? formatSeconds(secs) : 'target';
          if (activeMedia?.kind === 'vod') {
            const seekObj: PendingSeek = { percent: pct, seconds: secs, label, issuedAt: Date.now() };
            const video = playerWrapperRef.current?.querySelector('video');
            if (video && Number.isFinite(video.duration) && video.duration > 0) {
              const target =
                pct !== undefined
                  ? (Math.max(0, Math.min(100, pct)) / 100) * video.duration
                  : Math.max(0, Math.min(video.duration, secs ?? 0));
              video.currentTime = target;
              dispatchVoicePlayerCommand({ type: 'SEEK_TO', percent: pct, seconds: secs });
              setMediaTime(target);
              setPlayerStatusNotice(`Seeked to ${label} (${formatSeconds(target)})`);
              actionSummary = `Seeked to ${label} (${formatSeconds(target)})`;
            } else {
              setPendingSeek(seekObj);
              actionSummary = `Queued seek to ${label}`;
            }
          } else {
            actionSummary = 'Seeking needs an open movie/series';
          }
        }
        // 5. Seek forward / backward / pause / play / mute / unmute / volume / quality
        else if (
          actionType === 'SEEK_FORWARD' ||
          actionType === 'SEEK_BACKWARD' ||
          actionType === 'PAUSE' ||
          actionType === 'PLAY' ||
          actionType === 'MUTE' ||
          actionType === 'UNMUTE' ||
          actionType === 'SET_VOLUME' ||
          actionType === 'STEP_VOLUME' ||
          actionType === 'SET_QUALITY'
        ) {
          dispatchVoicePlayerCommand({
            ...clientAction,
            type: actionType,
          } as any);
          // Also apply directly on the mini-player <video> element for immediate testing reliability
          const video = playerWrapperRef.current?.querySelector('video');
          if (video) {
            if (actionType === 'PAUSE') video.pause();
            if (actionType === 'PLAY') void video.play().catch(() => {});
            if (actionType === 'MUTE') video.muted = true;
            if (actionType === 'UNMUTE') video.muted = false;
            if (actionType === 'SET_VOLUME' && typeof clientAction.value === 'number') {
              video.volume = Math.max(0, Math.min(1, clientAction.value > 1 ? clientAction.value / 100 : clientAction.value));
            }
            if (actionType === 'STEP_VOLUME') {
              const delta = typeof clientAction.delta === 'number' ? clientAction.delta : clientAction.direction === 'down' ? -0.2 : 0.2;
              video.volume = Math.max(0, Math.min(1, video.volume + delta));
            }
            if (actionType === 'SEEK_FORWARD') {
              video.currentTime = Math.min(
                Number.isFinite(video.duration) ? video.duration : video.currentTime + 15,
                video.currentTime + (clientAction.seconds ?? 15)
              );
            }
            if (actionType === 'SEEK_BACKWARD') {
              video.currentTime = Math.max(0, video.currentTime - (clientAction.seconds ?? 15));
            }
          }
          actionSummary = `Sent ${actionType} to mini-player`;
          setPlayerStatusNotice(actionSummary);
        }
        // 6. Search results fallback: auto-open on compoundSeek or explicit open/play verb
        else if (actionType === 'SEARCH' && results.length > 0) {
          const top = results[0];
          if (compoundSeek || wantsDirectOpen) {
            if (top.contentType === 'channel') {
              const ch = findLocalChannel(top.id, channelPool) || findLocalChannel(top.title, channelPool);
              if (ch) {
                openLiveInMiniPlayer(ch);
                actionSummary = `Opened ${ch.name} in mini-player`;
              }
            } else {
              const err = await openVodInMiniPlayer(top, compoundSeek);
              if (err) {
                actionSummary = 'Stream load failed';
                assistantText = err;
              } else {
                actionSummary = compoundSeek
                  ? `Playing ${top.title} · auto-seek ${compoundSeek.label}`
                  : `Playing ${top.title} in mini-player`;
              }
            }
          } else {
            actionSummary = `${results.length} matches ready to play`;
          }
        }
        // 7. Extra safety net: if user literally typed "open/change <known channel>" and action wasn't PLAY_CHANNEL
        else {
          const openMatch = primaryCommand.match(/\b(?:open|play|change|switch|fungua|weka)\s+(?:to\s+|channel\s+|chaneli\s+|kwenda\s+)?(.+)$/i);
          if (openMatch) {
            const ch = findLocalChannel(openMatch[1], channelPool);
            if (ch) {
              openLiveInMiniPlayer(ch);
              actionSummary = `Opened ${ch.name} in mini-player`;
            }
          }
        }

        const assistantMsg: ChatMessage = {
          id: `a_${Date.now().toString(36)}`,
          role: 'assistant',
          text: assistantText,
          timestamp: new Date().toISOString(),
          intent: recognizedIntent,
          confidence: recognizedConfidence,
          commandName: data?.command?.name,
          actionSummary: actionSummary || (actionType !== 'NONE' ? actionType : undefined),
          results: results.length > 0 ? results.slice(0, 6) : undefined,
          raw: data,
        };
        appendMessage(activeSession.id, assistantMsg);

        if (speakReplies && assistantText) {
          speakAsYouthFemaleEnglish(data?.replyEn || assistantText);
        }
      } catch (err: any) {
        appendMessage(activeSession.id, {
          id: `e_${Date.now().toString(36)}`,
          role: 'assistant',
          text: `Hitilafu ya mawasiliano: ${err?.message || 'Unknown error'}`,
          timestamp: new Date().toISOString(),
        });
      } finally {
        setIsSending(false);
      }
    },
    [
      input,
      isSending,
      activeSession,
      activeMedia,
      mediaPaused,
      mediaMuted,
      mediaTime,
      mediaDuration,
      channelPool,
      speakReplies,
      appendMessage,
      closeMiniPlayer,
      openLiveInMiniPlayer,
      openVodInMiniPlayer,
    ]
  );

  const toggleVoiceInput = () => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'sw-TZ';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setInput(transcript);
          void sendMessage(transcript);
        }
      };
      rec.onerror = () => setIsListening(false);
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
    }
  };

  const handleNewChat = () => {
    const s = createEmptySession();
    setSessions((prev) => [s, ...prev]);
    setActiveSessionId(s.id);
    setMobileMenuOpen(false);
    textareaRef.current?.focus();
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== id);
      if (filtered.length === 0) {
        const fresh = createEmptySession();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSessionId === id) {
        setActiveSessionId(filtered[0].id);
      }
      return filtered;
    });
  };

  const handleTogglePin = (id: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s))
    );
  };

  const filteredSessions = useMemo(() => {
    const q = searchSessions.trim().toLowerCase();
    const list = q
      ? sessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.messages.some((m) => m.text.toLowerCase().includes(q))
        )
      : sessions;
    return list;
  }, [sessions, searchSessions]);

  const pinnedSessions = filteredSessions.filter((s) => s.pinned);
  const regularSessions = filteredSessions.filter((s) => !s.pinned);
  const hasMessages = (activeSession?.messages.length || 0) > 0;

  // ── Checking state ──────────────────────────────────────────────────────────
  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#07080F] text-slate-300 flex items-center justify-center text-sm">
        Checking admin session...
      </div>
    );
  }

  // ── Admin Login Gate ────────────────────────────────────────────────────────
  if (!isUnlocked) {
    return (
      <div className="min-h-screen bg-[#07080F] text-slate-100 relative overflow-hidden flex items-center justify-center px-4 py-12">
        {/* Atmospheric violet-indigo horizon arc matching Ruixen AI reference */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-[-34%] h-[78vh] rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.34)_0%,rgba(79,70,229,0.16)_38%,rgba(7,8,15,0)_72%)] blur-2xl"
        />
        <div className="relative z-10 w-full max-w-md rounded-2xl bg-[#0F111B]/90 backdrop-blur-xl border border-white/10 p-6 sm:p-8">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white mb-6 transition cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to NeliTv
          </button>

          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white tracking-tight">Neli Brain Chat</h1>
              <p className="text-xs text-slate-400">Admin testing console · /api/brain/chat</p>
            </div>
          </div>

          <p className="text-xs text-slate-400 mb-5 leading-relaxed">
            Enter your admin portal password to test Neli Brain directly with a built-in mini-player for Live TV, movies, series, and seeking.
          </p>

          <form onSubmit={handleUnlock} className="space-y-4">
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Admin password"
                autoFocus
                className="w-full px-4 py-3 pr-11 rounded-xl bg-[#090A12] border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400/70"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {unlockError && (
              <p className="text-xs text-rose-400">{unlockError}</p>
            )}

            <button
              type="submit"
              disabled={isUnlocking || !passwordInput}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-medium text-sm transition cursor-pointer"
            >
              {isUnlocking ? 'Unlocking...' : 'Open Brain Chat'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const progressPct =
    mediaDuration > 0 ? Math.max(0, Math.min(100, (mediaTime / mediaDuration) * 100)) : 0;

  return (
    <div className="h-screen w-full overflow-hidden bg-[#07080F] text-slate-100 flex relative">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar (Echo AI inspired) */}
      <aside
        className={`${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 fixed lg:relative inset-y-0 left-0 z-50 lg:z-20 transition-all duration-200 flex flex-col bg-[#0B0C14] border-r border-white/[0.07] shrink-0 ${
          sidebarOpen ? 'w-[264px]' : 'lg:w-0 lg:overflow-hidden lg:border-r-0 w-[264px]'
        }`}
      >
        <div className="flex items-center justify-between px-4 h-14 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold text-sm tracking-tight text-white whitespace-nowrap truncate">
              Neli Brain
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="Collapse sidebar"
              className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              title="Close menu"
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-3 space-y-2">
          <button
            type="button"
            onClick={handleNewChat}
            className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-white transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Chat
          </button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchSessions}
              onChange={(e) => setSearchSessions(e.target.value)}
              placeholder="Search chats..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-400/50"
            />
          </div>
        </div>

        <nav className="px-3 pb-2 space-y-0.5 text-xs">
          <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-white/[0.07] text-white font-medium">
            <MessageSquare className="w-3.5 h-3.5 text-indigo-300" />
            Chat Console
          </div>
          <button
            type="button"
            onClick={onNavigateAiCenter}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition cursor-pointer whitespace-nowrap"
          >
            <Tv className="w-3.5 h-3.5" />
            Neli AI Center
          </button>
          <button
            type="button"
            onClick={onBack}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to NeliTv
          </button>
        </nav>

        {/* Session List */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-4">
          {pinnedSessions.length > 0 && (
            <div>
              <div className="px-2 pb-1 text-[11px] font-medium text-slate-500">Pinned</div>
              <div className="space-y-0.5">
                {pinnedSessions.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    active={s.id === activeSession?.id}
                    onSelect={() => {
                      setActiveSessionId(s.id);
                      setMobileMenuOpen(false);
                    }}
                    onPin={() => handleTogglePin(s.id)}
                    onDelete={() => handleDeleteSession(s.id)}
                  />
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="px-2 pb-1 text-[11px] font-medium text-slate-500">Recent tests</div>
            <div className="space-y-0.5">
              {regularSessions.map((s) => (
                <SessionRow
                  key={s.id}
                  session={s}
                  active={s.id === activeSession?.id}
                  onSelect={() => {
                    setActiveSessionId(s.id);
                    setMobileMenuOpen(false);
                  }}
                  onPin={() => handleTogglePin(s.id)}
                  onDelete={() => handleDeleteSession(s.id)}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Admin Info */}
        <div className="p-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">Admin Console</div>
            <div className="text-[11px] text-slate-500 truncate">Local Brain · Zero external API</div>
          </div>
          <button
            type="button"
            onClick={handleLock}
            title="Lock console"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Chat Workspace */}
      <div className="flex-1 flex flex-col min-w-0 relative overflow-hidden">
        {/* Atmospheric violet-indigo glow matching Ruixen AI & Echo AI references */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 transition-opacity duration-300 ${
            hasMessages ? 'opacity-25 -top-40 h-[420px]' : 'opacity-90 bottom-[8%] h-[62vh]'
          } rounded-[100%] bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.34)_0%,rgba(124,58,237,0.16)_36%,rgba(7,8,15,0)_70%)] blur-2xl`}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-[-120px] w-[420px] h-[340px] rounded-full bg-[radial-gradient(circle,rgba(167,139,250,0.2)_0%,rgba(7,8,15,0)_68%)] blur-2xl"
        />

        {/* Minimal single-row top header */}
        <header className="relative z-20 h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-white/[0.06] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Expand sidebar"
                className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <span className="text-sm font-medium text-white truncate whitespace-nowrap">
              {activeSession?.title || 'Neli Brain Chat'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSpeakReplies((v) => !v)}
              title={speakReplies ? 'Voice reply on' : 'Voice reply off'}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                speakReplies
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              {speakReplies ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{speakReplies ? 'Voice On' : 'Voice Off'}</span>
            </button>
            {activeMedia && (
              <button
                type="button"
                onClick={closeMiniPlayer}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                Close Player
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Chat + Docked Mini-Player Body */}
        <div className="relative z-10 flex-1 overflow-y-auto px-4 sm:px-6">
          {/* Persistent Docked Mini-Player inside Chat Workspace */}
          {(activeMedia || playerLoadingLabel) && (
            <div
              className={`sticky top-3 z-30 mx-auto mb-5 mt-3 transition-all duration-200 ${
                playerExpanded ? 'max-w-3xl' : 'max-w-md sm:mr-0 sm:ml-auto'
              }`}
            >
              <div className="rounded-2xl bg-[#0E101A]/95 backdrop-blur-xl border border-white/[0.12] shadow-2xl overflow-hidden">
                <div className="px-3.5 py-2 flex items-center justify-between gap-2 border-b border-white/[0.07]">
                  <div className="min-w-0 flex items-center gap-2">
                    {activeMedia?.kind === 'live' ? (
                      <Tv className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <Film className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">
                        {playerLoadingLabel || activeMedia?.title}
                      </div>
                      {activeMedia && (
                        <div className="text-[11px] text-slate-400 truncate tabular-nums">
                          {activeMedia.kind === 'live'
                            ? 'Live test player'
                            : mediaDuration > 0
                            ? `${formatSeconds(mediaTime)} / ${formatSeconds(mediaDuration)} · ${Math.round(progressPct)}%`
                            : activeMedia.subtitle || 'VOD test player'}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPlayerExpanded((v) => !v)}
                      title={playerExpanded ? 'Shrink player' : 'Expand player'}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
                    >
                      {playerExpanded ? (
                        <Minimize2 className="w-3.5 h-3.5" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={closeMiniPlayer}
                      title="Close mini-player"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div ref={playerWrapperRef} className="relative w-full aspect-video bg-black">
                  {activeMedia?.kind === 'live' && activeMedia.channel && (
                    <VideoPlayer
                      key={activeMedia.channel.id}
                      channel={activeMedia.channel}
                      isFullPage={false}
                      onBack={closeMiniPlayer}
                    />
                  )}
                  {activeMedia?.kind === 'vod' && activeMedia.vodItem && activeMedia.vodStreamUrl && (
                    <VodPlayer
                      key={activeMedia.vodItem.id}
                      itemId={activeMedia.vodItem.id}
                      title={activeMedia.vodItem.title}
                      streamUrl={activeMedia.vodStreamUrl}
                      posterUrl={activeMedia.vodItem.posterUrl || activeMedia.vodItem.backdropUrl}
                      isShortDrama={activeMedia.vodItem.contentType === 'short_drama'}
                      theaterMode={false}
                      onToggleTheater={() => setPlayerExpanded((v) => !v)}
                      episodes={activeMedia.vodItem.episodes}
                      activeEpisodeId={activeMedia.vodItem.episodes?.[0]?.id}
                    />
                  )}
                  {playerLoadingLabel && !activeMedia && (
                    <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
                      {playerLoadingLabel}
                    </div>
                  )}
                </div>

                {/* Compact seek quick-actions for VOD */}
                {activeMedia?.kind === 'vod' && mediaDuration > 0 && (
                  <div className="px-3 py-2 flex items-center justify-between gap-2 border-t border-white/[0.06] text-[11px] text-slate-400">
                    <span className="truncate tabular-nums">
                      {playerStatusNotice || 'Seek test'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {[25, 50, 60, 75].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => void sendMessage(`seek to ${pct}%`)}
                          className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-indigo-500/25 text-slate-200 hover:text-white transition cursor-pointer tabular-nums"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {playerStatusNotice && (!activeMedia || activeMedia.kind === 'live' || mediaDuration === 0) && (
                  <div className="px-3 py-1.5 border-t border-white/[0.06] text-[11px] text-indigo-200 truncate">
                    {playerStatusNotice}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Welcome Empty State (Ruixen AI / Echo AI inspired) */}
          {!hasMessages ? (
            <div className="min-h-[calc(100vh-140px)] flex flex-col items-center justify-center max-w-2xl mx-auto pb-12 text-center">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center mb-5 shadow-[0_0_40px_rgba(99,102,241,0.45)]">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-white mb-3 text-balance">
                Neli Brain Chat
              </h1>
              <p className="text-sm sm:text-base text-slate-400 mb-8 max-w-lg text-balance">
                Test Live TV channels, movies, series, and seeking directly inside chat before connecting your apps.
              </p>

              {/* Centered Composer */}
              <div className="w-full mb-5">
                <ComposerBox
                  textareaRef={textareaRef}
                  value={input}
                  onChange={setInput}
                  onSend={() => void sendMessage()}
                  isSending={isSending}
                  isListening={isListening}
                  onToggleVoice={toggleVoiceInput}
                  centered
                />
              </div>

              {/* Functional Quick Test Actions */}
              <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    onClick={() => void sendMessage(qp.prompt)}
                    className="px-3.5 py-2 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] text-xs font-medium text-slate-200 transition cursor-pointer whitespace-nowrap"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-6 space-y-6 pb-8">
              {activeSession.messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div className={`max-w-[88%] sm:max-w-[78%] ${isUser ? '' : 'w-full'}`}>
                      {isUser ? (
                        <div className="rounded-2xl bg-[#191C2B] border border-white/[0.09] px-4 py-2.5 text-sm text-white leading-relaxed">
                          {msg.text}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="flex items-start gap-3">
                            <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center shrink-0 mt-0.5">
                              <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
                            </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                                {msg.text}
                              </p>

                              {/* Quiet unboxed metadata line */}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                                {msg.intent && <span>{msg.intent}</span>}
                                {typeof msg.confidence === 'number' && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{Math.round(msg.confidence * 100)}% match</span>
                                  </>
                                )}
                                {msg.actionSummary && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-indigo-300">{msg.actionSummary}</span>
                                  </>
                                )}
                                {msg.raw && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedJsonId((cur) => (cur === msg.id ? null : msg.id))
                                      }
                                      className="inline-flex items-center gap-0.5 text-slate-400 hover:text-white transition cursor-pointer"
                                    >
                                      {expandedJsonId === msg.id ? (
                                        <ChevronDown className="w-3 h-3" />
                                      ) : (
                                        <ChevronRight className="w-3 h-3" />
                                      )}
                                      JSON
                                    </button>
                                  </>
                                )}
                              </div>

                              {/* Clickable Search / Channel Result Cards */}
                              {msg.results && msg.results.length > 0 && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                  {msg.results.map((item) => (
                                    <button
                                      key={`${item.source || 'r'}-${item.id}`}
                                      type="button"
                                      onClick={() => void handleOpenResultItem(item)}
                                      className="flex items-center gap-2.5 p-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-left transition cursor-pointer"
                                    >
                                      {item.posterUrl ? (
                                        <img
                                          src={item.posterUrl}
                                          alt={item.title}
                                          referrerPolicy="no-referrer"
                                          className="w-10 h-12 rounded-md object-cover bg-slate-900 shrink-0"
                                        />
                                      ) : (
                                        <div className="w-10 h-12 rounded-md bg-white/[0.05] flex items-center justify-center shrink-0 text-slate-400">
                                          {item.contentType === 'channel' ? (
                                            <Tv className="w-4 h-4" />
                                          ) : (
                                            <Film className="w-4 h-4" />
                                          )}
                                        </div>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-medium text-white truncate">
                                          {item.title}
                                        </div>
                                        <div className="text-[11px] text-slate-400 truncate">
                                          {item.subtitle || item.contentType}
                                        </div>
                                      </div>
                                      <Play className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                                    </button>
                                  ))}
                                </div>
                              )}

                              {/* Expandable raw JSON trace */}
                              {expandedJsonId === msg.id && msg.raw && (
                                <pre className="p-3 rounded-xl bg-[#0B0C14] border border-white/[0.07] text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                                  {JSON.stringify(msg.raw, null, 2)}
                                </pre>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isSending && (
                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-400/25 flex items-center justify-center">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-300 animate-pulse" />
                  </div>
                  Thinking...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}
        </div>

        {/* Pinned Bottom Composer when conversation is active */}
        {hasMessages && (
          <div className="relative z-20 border-t border-white/[0.06] bg-[#07080F]/90 backdrop-blur-md px-4 sm:px-6 py-3 shrink-0">
            <div className="max-w-3xl mx-auto">
              <ComposerBox
                textareaRef={textareaRef}
                value={input}
                onChange={setInput}
                onSend={() => void sendMessage()}
                isSending={isSending}
                isListening={isListening}
                onToggleVoice={toggleVoiceInput}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface ComposerBoxProps {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  isSending: boolean;
  isListening: boolean;
  onToggleVoice: () => void;
  centered?: boolean;
}

const ComposerBox: React.FC<ComposerBoxProps> = ({
  textareaRef,
  value,
  onChange,
  onSend,
  isSending,
  isListening,
  onToggleVoice,
  centered,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };

  return (
    <div
      className={`rounded-2xl bg-[#10121E]/90 backdrop-blur-xl border transition-colors ${
        centered
          ? 'border-indigo-400/35 shadow-[0_0_50px_rgba(99,102,241,0.18)] p-3.5'
          : 'border-white/[0.12] focus-within:border-indigo-400/50 p-2.5'
      }`}
    >
      <textarea
        ref={textareaRef}
        rows={centered ? 2 : 1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Ask Neli to open Azam One, find a movie & seek to 60%, or close player..."
        className="w-full resize-none bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none leading-relaxed px-1"
      />
      <div className="flex items-center justify-between gap-2 pt-2">
        <div className="text-[11px] text-slate-500 px-1 truncate">
          Local Neli Brain · No external AI API
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleVoice}
            title={isListening ? 'Stop voice input' : 'Voice input'}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition cursor-pointer ${
              isListening
                ? 'bg-rose-500/25 text-rose-300 border border-rose-400/40'
                : 'bg-white/[0.05] hover:bg-white/[0.1] text-slate-300'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onSend}
            disabled={isSending || !value.trim()}
            aria-label="Send message"
            className="w-8 h-8 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:bg-white/[0.07] disabled:text-slate-500 text-white flex items-center justify-center transition cursor-pointer"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

interface SessionRowProps {
  session: ChatSession;
  active: boolean;
  onSelect: () => void;
  onPin: () => void;
  onDelete: () => void;
}

const SessionRow: React.FC<SessionRowProps> = ({
  session,
  active,
  onSelect,
  onPin,
  onDelete,
}) => (
  <div
    className={`group flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs transition ${
      active
        ? 'bg-white/[0.08] text-white'
        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
    }`}
  >
    <button
      type="button"
      onClick={onSelect}
      className="flex-1 text-left truncate cursor-pointer min-w-0"
    >
      {session.title}
    </button>
    <button
      type="button"
      onClick={onPin}
      title={session.pinned ? 'Unpin' : 'Pin'}
      className={`p-1 rounded hover:bg-white/10 transition cursor-pointer shrink-0 ${
        session.pinned ? 'text-indigo-300 opacity-100' : 'opacity-0 group-hover:opacity-100 text-slate-500'
      }`}
    >
      <Pin className="w-3 h-3" />
    </button>
    <button
      type="button"
      onClick={onDelete}
      title="Delete chat"
      className="p-1 rounded opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-300 hover:bg-white/10 transition cursor-pointer shrink-0"
    >
      <Trash2 className="w-3 h-3" />
    </button>
  </div>
);
