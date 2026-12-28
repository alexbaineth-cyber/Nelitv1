import { detectScreenFromContext, normalizePlatform } from './screenMap.ts';
import type {
  BrainClientContextInput,
  BrainContext,
  BrainUiSnapshot,
  ExecutionHistoryEntry,
} from './types.ts';

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_SESSIONS = 500;
const MAX_HISTORY = 150;

class NeliBrainMemoryStore {
  private sessions = new Map<string, BrainContext>();
  private history: ExecutionHistoryEntry[] = [];
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => this.pruneExpired(), 5 * 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  private sanitizeSessionId(raw?: string): string {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9._:-]/g, '')
      .slice(0, 96);
    return cleaned || 'default-session';
  }

  resolveSessionId(input?: { sessionId?: string; userId?: string }): string {
    if (input?.userId && String(input.userId).trim()) {
      return `user:${this.sanitizeSessionId(input.userId)}`;
    }
    return `sess:${this.sanitizeSessionId(input?.sessionId)}`;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, ctx] of this.sessions.entries()) {
      if (ctx.expiresAt <= now) {
        this.sessions.delete(key);
      }
    }
    while (this.sessions.size > MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.sessions.delete(oldestKey);
    }
  }

  private sanitizeUiSnapshot(raw: BrainUiSnapshot | null | undefined): BrainUiSnapshot | null {
    if (!raw || typeof raw !== 'object') return null;
    const strArr = (val: unknown, maxItems = 24, maxLen = 80): string[] | undefined => {
      if (!Array.isArray(val)) return undefined;
      return val
        .filter((x) => typeof x === 'string' && x.trim())
        .slice(0, maxItems)
        .map((x) => x.trim().slice(0, maxLen));
    };
    const items = Array.isArray(raw.onScreenItems)
      ? raw.onScreenItems
          .slice(0, 20)
          .filter((it) => it && typeof it.title === 'string' && it.title.trim())
          .map((it, idx) => ({
            index: typeof it.index === 'number' && Number.isFinite(it.index) ? it.index : idx + 1,
            id: typeof it.id === 'string' ? it.id.slice(0, 120) : undefined,
            title: it.title.trim().slice(0, 140),
            type: typeof it.type === 'string' ? it.type.slice(0, 40) : undefined,
          }))
      : undefined;

    return {
      platform: raw.platform ? normalizePlatform(raw.platform) : undefined,
      route: typeof raw.route === 'string' ? raw.route.trim().slice(0, 200) : undefined,
      title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : undefined,
      activeTab: typeof raw.activeTab === 'string' ? raw.activeTab.trim().slice(0, 60) : undefined,
      activeSection: typeof raw.activeSection === 'string' ? raw.activeSection.trim().slice(0, 80) : undefined,
      activeModal:
        typeof raw.activeModal === 'string'
          ? raw.activeModal.trim().slice(0, 60) || null
          : raw.activeModal === null
          ? null
          : undefined,
      scrollPercent:
        typeof raw.scrollPercent === 'number' && Number.isFinite(raw.scrollPercent)
          ? Math.max(0, Math.min(100, Math.round(raw.scrollPercent)))
          : undefined,
      scrollY:
        typeof raw.scrollY === 'number' && Number.isFinite(raw.scrollY)
          ? Math.max(0, Math.round(raw.scrollY))
          : undefined,
      canScrollDown: typeof raw.canScrollDown === 'boolean' ? raw.canScrollDown : undefined,
      canScrollUp: typeof raw.canScrollUp === 'boolean' ? raw.canScrollUp : undefined,
      hasVideoPlayer: typeof raw.hasVideoPlayer === 'boolean' ? raw.hasVideoPlayer : undefined,
      hasKeyboard: typeof raw.hasKeyboard === 'boolean' ? raw.hasKeyboard : undefined,
      hasDpadFocus: typeof raw.hasDpadFocus === 'boolean' ? raw.hasDpadFocus : undefined,
      focusedItemTitle: typeof raw.focusedItemTitle === 'string' ? raw.focusedItemTitle.trim().slice(0, 140) : undefined,
      focusedIndex: typeof raw.focusedIndex === 'number' && Number.isFinite(raw.focusedIndex) ? Math.max(0, Math.floor(raw.focusedIndex)) : undefined,
      visibleTabs: strArr(raw.visibleTabs, 24, 48),
      visibleButtons: strArr(raw.visibleButtons, 30, 48),
      visibleSections: strArr(raw.visibleSections, 20, 64),
      visibleText: strArr(raw.visibleText, 30, 100),
      onScreenItems: items,
      availableServers: strArr(raw.availableServers, 16, 60),
      availableQualities: strArr(raw.availableQualities, 10, 20),
      selectedQuality: typeof raw.selectedQuality === 'string' ? raw.selectedQuality.slice(0, 24) : undefined,
      selectedServer: typeof raw.selectedServer === 'string' ? raw.selectedServer.slice(0, 60) : undefined,
    };
  }

  getOrCreate(
    sessionKey: string,
    clientInput?: BrainClientContextInput
  ): BrainContext {
    this.pruneExpired();
    const now = Date.now();
    let ctx = this.sessions.get(sessionKey);

    if (!ctx || ctx.expiresAt <= now) {
      ctx = {
        sessionId: sessionKey,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + SESSION_TTL_MS,
        turnCount: 0,
        preferredLanguage:
          clientInput?.preferredLanguage === 'en' ? 'en' : 'sw',
        lastIntent: null,
        lastCommand: null,
        lastSearchQuery: null,
        lastSearchContentType: null,
        lastSearchGenre: null,
        lastSearchResults: [],
        selectedContent: null,
        currentScreen: 'home',
        platform: normalizePlatform(clientInput?.uiSnapshot?.platform || clientInput?.platform),
        uiSnapshot: null,
        detectedScreen: null,
        currentChannelId: null,
        playbackState: null,
        continueWatching: [],
        pendingSlot: null,
        lastResponse: null,
      };
      this.sessions.set(sessionKey, ctx);
    }

    // Merge fresh client-side runtime state (screen, platform, uiSnapshot, player, continue-watching)
    ctx.updatedAt = now;
    ctx.expiresAt = now + SESSION_TTL_MS;

    if (clientInput) {
      if (typeof clientInput.currentScreen === 'string' && clientInput.currentScreen.trim()) {
        ctx.currentScreen = clientInput.currentScreen.trim().slice(0, 48);
      }
      if (clientInput.platform) {
        ctx.platform = normalizePlatform(clientInput.platform);
      }
      if (clientInput.uiSnapshot !== undefined) {
        const sanitized = this.sanitizeUiSnapshot(clientInput.uiSnapshot);
        ctx.uiSnapshot = sanitized;
        if (sanitized?.platform) {
          ctx.platform = sanitized.platform;
        }
      }
      if (clientInput.currentChannelId !== undefined) {
        ctx.currentChannelId = clientInput.currentChannelId
          ? String(clientInput.currentChannelId).trim().slice(0, 64)
          : null;
      }
      if (
        clientInput.preferredLanguage === 'sw' ||
        clientInput.preferredLanguage === 'en'
      ) {
        ctx.preferredLanguage = clientInput.preferredLanguage;
      }
      if (clientInput.playbackState && typeof clientInput.playbackState === 'object') {
        const ps = clientInput.playbackState;
        ctx.playbackState = {
          active: Boolean(ps.active),
          mediaType: ps.mediaType === 'live' ? 'live' : 'vod',
          itemId: typeof ps.itemId === 'string' ? ps.itemId.slice(0, 128) : undefined,
          title: typeof ps.title === 'string' ? ps.title.slice(0, 180) : undefined,
          paused: typeof ps.paused === 'boolean' ? ps.paused : undefined,
          muted: typeof ps.muted === 'boolean' ? ps.muted : undefined,
          volume: typeof ps.volume === 'number' ? Math.max(0, Math.min(1, ps.volume)) : undefined,
          currentTime: typeof ps.currentTime === 'number' && Number.isFinite(ps.currentTime) ? Math.max(0, ps.currentTime) : undefined,
          duration: typeof ps.duration === 'number' && Number.isFinite(ps.duration) ? Math.max(0, ps.duration) : undefined,
          episodeNumber: typeof ps.episodeNumber === 'number' ? Math.max(1, Math.floor(ps.episodeNumber)) : undefined,
          totalEpisodes: typeof ps.totalEpisodes === 'number' ? Math.max(1, Math.floor(ps.totalEpisodes)) : undefined,
          quality: typeof ps.quality === 'string' ? ps.quality.slice(0, 24) : undefined,
        };
      }
      if (Array.isArray(clientInput.continueWatching)) {
        ctx.continueWatching = clientInput.continueWatching
          .slice(0, 12)
          .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string')
          .map((item) => ({
            id: String(item.id).slice(0, 128),
            contentType:
              item.contentType === 'movie' ||
              item.contentType === 'series' ||
              item.contentType === 'short_drama' ||
              item.contentType === 'anime' ||
              item.contentType === 'channel'
                ? item.contentType
                : 'movie',
            title: String(item.title).slice(0, 180),
            episodeId: item.episodeId ? String(item.episodeId).slice(0, 128) : undefined,
            episodeNumber: typeof item.episodeNumber === 'number' ? Math.max(1, Math.floor(item.episodeNumber)) : undefined,
            progressSeconds: typeof item.progressSeconds === 'number' ? Math.max(0, item.progressSeconds) : undefined,
            durationSeconds: typeof item.durationSeconds === 'number' ? Math.max(0, item.durationSeconds) : undefined,
            posterUrl: typeof item.posterUrl === 'string' ? item.posterUrl.slice(0, 500) : undefined,
            slug: typeof item.slug === 'string' ? item.slug.slice(0, 120) : undefined,
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 64) : undefined,
          }));
      }
    }

    // Recompute local detectedScreen deterministically on every turn
    ctx.detectedScreen = detectScreenFromContext({
      currentScreen: ctx.currentScreen,
      platform: ctx.platform,
      uiSnapshot: ctx.uiSnapshot,
      playbackState: ctx.playbackState,
    });

    // Refresh LRU order
    this.sessions.delete(sessionKey);
    this.sessions.set(sessionKey, ctx);
    return ctx;
  }

  peek(sessionKey: string): BrainContext | null {
    this.pruneExpired();
    return this.sessions.get(sessionKey) || null;
  }

  reset(sessionKey: string): boolean {
    return this.sessions.delete(sessionKey);
  }

  resetAll(): number {
    const count = this.sessions.size;
    this.sessions.clear();
    return count;
  }

  recordHistory(entry: ExecutionHistoryEntry): void {
    this.history.unshift(entry);
    if (this.history.length > MAX_HISTORY) {
      this.history.length = MAX_HISTORY;
    }
  }

  getHistory(limit = 50): ExecutionHistoryEntry[] {
    const safeLimit = Math.max(1, Math.min(MAX_HISTORY, Math.floor(limit) || 50));
    return this.history.slice(0, safeLimit);
  }

  getAdminSummary(): {
    activeSessions: number;
    historyCount: number;
    ttlMinutes: number;
    sessions: Array<{
      sessionId: string;
      turnCount: number;
      currentScreen: string;
      platform: string;
      detectedScreenId: string | null;
      lastIntent: string | null;
      lastCommand: string | null;
      lastResultsCount: number;
      updatedAt: string;
      expiresAt: string;
    }>;
  } {
    this.pruneExpired();
    return {
      activeSessions: this.sessions.size,
      historyCount: this.history.length,
      ttlMinutes: Math.round(SESSION_TTL_MS / 60000),
      sessions: Array.from(this.sessions.values()).map((s) => ({
        sessionId: s.sessionId,
        turnCount: s.turnCount,
        currentScreen: s.currentScreen,
        platform: s.platform,
        detectedScreenId: s.detectedScreen?.screenId || null,
        lastIntent: s.lastIntent,
        lastCommand: s.lastCommand,
        lastResultsCount: s.lastSearchResults.length,
        updatedAt: new Date(s.updatedAt).toISOString(),
        expiresAt: new Date(s.expiresAt).toISOString(),
      })),
    };
  }
}

export const neliBrainMemory = new NeliBrainMemoryStore();
