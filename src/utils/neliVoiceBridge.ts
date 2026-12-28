export interface VoicePlayerCommandDetail {
  type:
    | 'SET_VOLUME'
    | 'STEP_VOLUME'
    | 'MUTE'
    | 'UNMUTE'
    | 'SET_BRIGHTNESS'
    | 'STEP_BRIGHTNESS'
    | 'SET_QUALITY'
    | 'STEP_QUALITY'
    | 'SET_LANGUAGE'
    | 'SET_FULLSCREEN'
    | 'PAUSE'
    | 'PLAY'
    | 'STOP'
    | 'SEEK_FORWARD'
    | 'SEEK_BACKWARD'
    | 'SEEK_TO'
    | 'NEXT_EPISODE'
    | 'PREVIOUS_EPISODE'
    | 'SELECT_EPISODE'
    | 'GET_STATUS'
    | 'DUCK_AUDIO';
  value?: number;
  delta?: number;
  seconds?: number;
  percent?: number;
  episodeNumber?: number;
  direction?: 'up' | 'down';
  quality?: 'auto' | '1080' | '720' | '480' | '360' | '240' | 'saver';
  language?: 'sw' | 'en';
  fullscreen?: boolean;
  ducked?: boolean;
}

export interface ActivePlaybackStatus {
  active: boolean;
  mediaType?: 'vod' | 'live';
  itemId?: string;
  title?: string;
  paused?: boolean;
  muted?: boolean;
  volume?: number;
  currentTime?: number;
  duration?: number;
  episodeNumber?: number;
  totalEpisodes?: number;
  quality?: string;
}

export interface ContinueWatchingEntry {
  id: string;
  contentType: 'movie' | 'series' | 'short_drama' | 'anime' | 'channel';
  title: string;
  episodeId?: string;
  episodeNumber?: number;
  progressSeconds?: number;
  durationSeconds?: number;
  posterUrl?: string;
  slug?: string;
  updatedAt: string;
}

export const NELI_VOICE_PLAYER_EVENT = 'nelitv:voice-player-command';
export const NELI_SEARCH_NAVIGATE_EVENT = 'nelitv:search-navigate';
const CONTINUE_WATCHING_KEY = 'nelitv_continue_watching';
const BRAIN_SESSION_KEY = 'nelitv_brain_session_id';

let latestPlaybackStatus: ActivePlaybackStatus = { active: false };

export function dispatchVoicePlayerCommand(detail: VoicePlayerCommandDetail) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<VoicePlayerCommandDetail>(NELI_VOICE_PLAYER_EVENT, { detail }));
}

export function setActivePlaybackStatus(status: ActivePlaybackStatus) {
  latestPlaybackStatus = status;
}

export function getActivePlaybackStatus(): ActivePlaybackStatus {
  return latestPlaybackStatus;
}

export function readContinueWatching(): ContinueWatchingEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CONTINUE_WATCHING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function saveContinueWatching(entry: Omit<ContinueWatchingEntry, 'updatedAt'>) {
  if (typeof window === 'undefined' || !entry.id || !entry.title) return;
  try {
    const current = readContinueWatching().filter((x) => x.id !== entry.id);
    const next: ContinueWatchingEntry[] = [
      { ...entry, updatedAt: new Date().toISOString() },
      ...current,
    ].slice(0, 12);
    localStorage.setItem(CONTINUE_WATCHING_KEY, JSON.stringify(next));
  } catch {}
}

export function getBrainSessionId(): string {
  if (typeof window === 'undefined') return 'web-ssr';
  try {
    let existing = sessionStorage.getItem(BRAIN_SESSION_KEY);
    if (!existing) {
      existing = `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
      sessionStorage.setItem(BRAIN_SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return 'web-ephemeral';
  }
}

export const NELI_UI_ACTION_EVENT = 'nelitv:ui-action';

export type ClientPlatform = 'mobile' | 'tv' | 'pc' | 'web';

export function detectClientPlatform(): ClientPlatform {
  if (typeof window === 'undefined') return 'web';
  const ua = navigator.userAgent || '';
  if (/\b(SmartTV|SMART-TV|Android TV|GoogleTV|FireTV|AFT|HbbTV|Web0S|Tizen|BRAVIA|AppleTV)\b/i.test(ua)) {
    return 'tv';
  }
  const w = window.innerWidth || 1280;
  if (w < 768 || /\b(Android|iPhone|iPod|Mobile)\b/i.test(ua)) {
    return 'mobile';
  }
  if (w >= 1024) return 'pc';
  return 'web';
}

export function captureCurrentScreenSnapshot(opts?: {
  currentScreen?: string;
  playback?: ActivePlaybackStatus;
}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      platform: 'web' as ClientPlatform,
      route: '/',
    };
  }
  const platform = detectClientPlatform();
  const scrollY = Math.round(window.scrollY || document.documentElement.scrollTop || 0);
  const maxScroll = Math.max(
    1,
    (document.documentElement.scrollHeight || 0) - window.innerHeight
  );
  const scrollPercent = Math.max(0, Math.min(100, Math.round((scrollY / maxScroll) * 100)));

  const collectText = (selector: string, limit: number, maxLen = 48): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const nodes = document.querySelectorAll(selector);
    for (let i = 0; i < nodes.length && out.length < limit; i++) {
      const el = nodes[i] as HTMLElement;
      if (el.getAttribute('data-player-ui') === 'true') continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
      if (txt.length >= 2 && !seen.has(txt.toLowerCase())) {
        seen.add(txt.toLowerCase());
        out.push(txt);
      }
    }
    return out;
  };

  const hasVideoPlayer = Boolean(
    opts?.playback?.active || document.querySelector('video')
  );
  const modalEl = document.querySelector('[role="dialog"], [aria-modal="true"]');
  const modalText = modalEl ? (modalEl.textContent || '').toLowerCase() : '';
  let activeModal: string | null = null;
  if (modalEl) {
    if (modalText.includes('download') && modalText.includes('360p')) activeModal = 'download_sheet';
    else if (modalText.includes('sign in') || modalText.includes('log in')) activeModal = 'login_modal';
    else if (modalText.includes('neliplay android app') || modalText.includes('qr')) activeModal = 'get_app_modal';
    else if (modalText.includes('premium') || modalText.includes('vip')) activeModal = 'premium_modal';
  }

  return {
    platform,
    route: window.location.pathname || '/',
    title: collectText('h1, h2', 1, 80)[0] || opts?.currentScreen || 'NeliPlay',
    activeModal,
    scrollY,
    scrollPercent,
    canScrollDown: scrollPercent < 98,
    canScrollUp: scrollPercent > 2,
    hasVideoPlayer,
    visibleSections: collectText('h1, h2, h3', 10, 60),
    visibleButtons: collectText('button', 16, 36),
    visibleTabs: collectText('[role="tab"], nav a, nav button', 14, 32),
  };
}

export function executeWebScrollAction(opts: {
  direction: 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom';
  amount?: 'small' | 'page' | 'end';
  target?: 'page' | 'rail' | 'list' | 'cast' | 'episodes';
  section?: string;
}): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const { direction, amount = 'page', target = 'page', section } = opts;

  if (section && target === 'cast') {
    const heading = Array.from(document.querySelectorAll('h1, h2, h3, h4')).find((el) =>
      (el.textContent || '').toLowerCase().includes(section.toLowerCase())
    );
    if (heading) {
      heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }
  }

  if (direction === 'top') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  }
  if (direction === 'bottom') {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    return true;
  }
  if (direction === 'down' || direction === 'up') {
    const step =
      amount === 'small'
        ? Math.round(window.innerHeight * 0.38)
        : Math.round(window.innerHeight * 0.78);
    window.scrollBy({ top: direction === 'down' ? step : -step, behavior: 'smooth' });
    return true;
  }
  // Horizontal rail / carousel scrolling
  const scrollers = Array.from(document.querySelectorAll<HTMLElement>('div, section, ul')).filter(
    (el) => el.scrollWidth > el.clientWidth + 40 && getComputedStyle(el).overflowX !== 'hidden'
  );
  const rail = scrollers[0];
  if (rail) {
    const hStep = Math.round(rail.clientWidth * 0.75);
    rail.scrollBy({ left: direction === 'right' ? hStep : -hStep, behavior: 'smooth' });
    return true;
  }
  return false;
}

