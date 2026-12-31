/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { CHANNELS_DATA, Channel } from './data/channels.ts';
import { findChannelFromRoute, getChannelRouteSlug } from './utils/channelRoute.ts';
import { getNetworkSnapshot } from './hooks/useNetworkProfile.ts';
import { Navbar } from './components/Navbar.tsx';
import { HomePage } from './pages/HomePage.tsx';

const WatchPage = lazy(() => import('./pages/WatchPage.tsx').then((m) => ({ default: m.WatchPage })));
const SearchPage = lazy(() => import('./pages/SearchPage.tsx').then((m) => ({ default: m.SearchPage })));
const AccountPage = lazy(() => import('./pages/AccountPage.tsx').then((m) => ({ default: m.AccountPage })));
const AboutPage = lazy(() => import('./pages/AboutPage.tsx').then((m) => ({ default: m.AboutPage })));
const DmcaPage = lazy(() => import('./pages/DmcaPage.tsx').then((m) => ({ default: m.DmcaPage })));
const TermsPage = lazy(() => import('./pages/TermsPage.tsx').then((m) => ({ default: m.TermsPage })));
const ContactPage = lazy(() => import('./pages/ContactPage.tsx').then((m) => ({ default: m.ContactPage })));
const ApiPortalPage = lazy(() => import('./pages/ApiPortalPage.tsx').then((m) => ({ default: m.ApiPortalPage })));
const EmbedStudioPage = lazy(() => import('./pages/EmbedStudioPage.tsx').then((m) => ({ default: m.EmbedStudioPage })));
const NeliAiCenterPage = lazy(() => import('./pages/NeliAiCenterPage.tsx').then((m) => ({ default: m.NeliAiCenterPage })));
const BrainChatPage = lazy(() => import('./pages/BrainChatPage.tsx').then((m) => ({ default: m.BrainChatPage })));
const VodCatalogPage = lazy(() => import('./pages/VodCatalogPage.tsx').then((m) => ({ default: m.VodCatalogPage })));
const VodDetailsPage = lazy(() => import('./pages/VodDetailsPage.tsx').then((m) => ({ default: m.VodDetailsPage })));
const VodWatchPage = lazy(() => import('./pages/VodWatchPage.tsx').then((m) => ({ default: m.VodWatchPage })));
const ShortsFeedPage = lazy(() => import('./pages/ShortsFeedPage.tsx').then((m) => ({ default: m.ShortsFeedPage })));
const EmbedPlayerView = lazy(() => import('./components/EmbedPlayerView.tsx').then((m) => ({ default: m.EmbedPlayerView })));
const MobileApkLandingView = lazy(() => import('./components/MobileApkLandingView.tsx').then((m) => ({ default: m.MobileApkLandingView })));
import { DownloadAppModal } from './components/DownloadAppModal.tsx';
import { LoginModal } from './components/LoginModal.tsx';
import { PaywallModal } from './components/PaywallModal.tsx';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal.tsx';
import { AgeGateModal } from './components/AgeGateModal.tsx';
import { CinematicSplash } from './components/CinematicSplash.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { AdsterraGlobalScripts } from './components/AdsterraAds.tsx';
import { isChannelLocked } from './utils/channelAccess.ts';
import type { VodEpisode, VodItem } from './types/vod.ts';
import { isMidnightAgeVerified, setMidnightAgeVerified } from './lib/vodApi.ts';
import { NeliVoiceAssistant } from './components/NeliVoiceAssistant.tsx';
import { readContinueWatching, saveContinueWatching } from './utils/neliVoiceBridge.ts';
import type { BrainContentItem } from './server/neliBrain/types.ts';
import { Home, Search, Download, User } from 'lucide-react';

// Keep Neli AI hidden from regular users upfront for now; admin routes (/neli-ai, /api/brain/chat) remain active.
const SHOW_PUBLIC_AI_ASSISTANT = false;

type ActiveRouteTab =
  | 'home'
  | 'watch'
  | 'movies'
  | 'series'
  | 'shorts'
  | 'anime'
  | 'midnight'
  | 'vod-details'
  | 'vod-watch'
  | 'search'
  | 'account'
  | 'about'
  | 'dmca'
  | 'terms'
  | 'contact'
  | 'api'
  | 'server'
  | 'stream-generator'
  | 'embed'
  | 'neli-ai'
  | 'brain-chat'
  | 'download'
  | 'embed-player';

interface RouteResolution {
  tab: ActiveRouteTab;
  channel: Channel | null;
  vodId?: string | null;
  openPrivacyModal?: boolean;
  openPaywallModal?: boolean;
}

function resolveCurrentRoute(): RouteResolution {
  if (typeof window === 'undefined') {
    return { tab: 'home', channel: null };
  }

  const pathname = window.location.pathname || '/';
  const lowerPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const queryChannel = params.get('ch');
  const queryView = params.get('view');

  // Embed player route: /embed/:channelSlug
  if (lowerPath.startsWith('/embed/')) {
    const slug = pathname.slice('/embed/'.length);
    const ch = findChannelFromRoute(slug, CHANNELS_DATA) || CHANNELS_DATA[0] || null;
    return { tab: 'embed-player', channel: ch };
  }

  // Explicit APK / API / Server view query routes
  if (lowerPath === '/download' || lowerPath === '/apk' || queryView === 'apk') {
    return { tab: 'download', channel: null };
  }
  if (queryView === 'api') return { tab: 'api', channel: null };
  if (queryView === 'stream-generator') return { tab: 'stream-generator', channel: null };
  if (queryView === 'server') return { tab: 'server', channel: null };

  // Standalone streaming VOD routes (no ads, no login, no paywall)
  if (lowerPath === '/movies') return { tab: 'movies', channel: null };
  if (lowerPath === '/series') return { tab: 'series', channel: null };
  if (lowerPath === '/shorts' || lowerPath === '/short-drama') return { tab: 'shorts', channel: null };
  if (lowerPath === '/anime' || lowerPath === '/animation') return { tab: 'anime', channel: null };
  if (lowerPath === '/midnight' || lowerPath === '/18+') return { tab: 'midnight', channel: null };
  if (lowerPath.startsWith('/vod/')) {
    const rest = pathname.slice('/vod/'.length).replace(/\/+$/, '');
    if (rest.toLowerCase().endsWith('/play')) {
      const id = decodeURIComponent(rest.slice(0, -'/play'.length));
      if (id) return { tab: 'vod-watch', channel: null, vodId: id };
    }
    const rawId = decodeURIComponent(rest);
    if (rawId) return { tab: 'vod-details', channel: null, vodId: rawId };
  }

  // Static app & legal routes
  if (lowerPath === '/search') return { tab: 'search', channel: null };
  if (lowerPath === '/account') return { tab: 'account', channel: null };
  if (lowerPath === '/about') return { tab: 'about', channel: null };
  if (lowerPath === '/dmca') return { tab: 'dmca', channel: null };
  if (lowerPath === '/terms') return { tab: 'terms', channel: null };
  if (lowerPath === '/contact') return { tab: 'contact', channel: null };
  if (lowerPath === '/api') return { tab: 'api', channel: null };
  if (lowerPath === '/server/stream-generator') return { tab: 'stream-generator', channel: null };
  if (lowerPath === '/server' || lowerPath === '/nelitv-server') return { tab: 'server', channel: null };
  if (lowerPath === '/embed') return { tab: 'embed', channel: null };
  if (lowerPath === '/neli-ai' || queryView === 'neli-ai') return { tab: 'neli-ai', channel: null };
  if (
    lowerPath === '/api/brain/chat' ||
    lowerPath === '/brain-chat' ||
    queryView === 'brain-chat'
  ) {
    return { tab: 'brain-chat', channel: null };
  }
  if (lowerPath === '/privacy') return { tab: 'home', channel: null, openPrivacyModal: true };
  if (lowerPath === '/premium' || lowerPath === '/vip' || lowerPath === '/subscribe') {
    return { tab: 'home', channel: null, openPaywallModal: true };
  }

  // Deep links from Neli AI / Android App Links: /watch/channel/:id or /watch/:id
  if (lowerPath.startsWith('/watch/channel/')) {
    const slugOrId = pathname.slice('/watch/channel/'.length);
    const ch =
      CHANNELS_DATA.find((c) => c.id.toLowerCase() === slugOrId.toLowerCase()) ||
      findChannelFromRoute(slugOrId, CHANNELS_DATA);
    if (ch) return { tab: 'watch', channel: ch };
  }

  // Query param ?ch=slug
  if (queryChannel) {
    const ch = findChannelFromRoute(queryChannel, CHANNELS_DATA);
    if (ch) return { tab: 'watch', channel: ch };
  }

  // Direct channel slug route /:channelSlug
  if (lowerPath !== '/' && lowerPath !== '') {
    const ch = findChannelFromRoute(pathname, CHANNELS_DATA);
    if (ch) return { tab: 'watch', channel: ch };
  }

  return { tab: 'home', channel: null };
}

function MainApp() {
  const { isLoginModalOpen, setLoginModalOpen, hasActiveSubscription, isAdFree, requiresPayment } = useAuth();

  const initialRoute = resolveCurrentRoute();
  const [activeTab, setActiveTabState] = useState<ActiveRouteTab>(initialRoute.tab);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(initialRoute.channel);
  const [isDownloadModalOpen, setDownloadModalOpen] = useState<boolean>(false);
  const [isPrivacyModalOpen, setPrivacyModalOpen] = useState<boolean>(
    Boolean(initialRoute.openPrivacyModal)
  );
  const [paywallOpen, setPaywallOpen] = useState<boolean>(
    Boolean(initialRoute.openPaywallModal)
  );
  const [paywallChannel, setPaywallChannel] = useState<Channel | null>(null);
  const [paywallPlanId, setPaywallPlanId] = useState<string>('plan_7days');

  // VOD state (no auth, no paywall, no ads)
  const [selectedVodId, setSelectedVodId] = useState<string | null>(initialRoute.vodId || null);
  const [selectedVodItem, setSelectedVodItem] = useState<VodItem | null>(null);
  const [selectedVodEpisode, setSelectedVodEpisode] = useState<VodEpisode | null>(null);
  const [vodReturnTab, setVodReturnTab] = useState<ActiveRouteTab>('movies');
  const [ageGateOpen, setAgeGateOpen] = useState<boolean>(
    () => initialRoute.tab === 'midnight' && !isMidnightAgeVerified()
  );
  const [previousTabBeforeGate, setPreviousTabBeforeGate] = useState<ActiveRouteTab>('movies');

  const openPaywall = useCallback((channel?: Channel | null, planId?: string) => {
    if (!requiresPayment) return;
    setPaywallChannel(channel || null);
    if (planId) setPaywallPlanId(planId);
    setPaywallOpen(true);
  }, [requiresPayment]);

  useEffect(() => {
    if (!requiresPayment && paywallOpen) {
      setPaywallOpen(false);
    }
  }, [requiresPayment, paywallOpen]);
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    try {
      if (initialRoute.tab !== 'home') return false;
      return sessionStorage.getItem('nelitv_splash_seen') !== 'true';
    } catch {
      return false;
    }
  });

  const readCachedRuntime = <T,>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };

  const [offlineIds, setOfflineIds] = useState<Set<string>>(
    () => new Set(readCachedRuntime<string[]>('nelitv_cache_offline_ids', []))
  );
  const [proxyPreferredIds, setProxyPreferredIds] = useState<Set<string>>(
    () => new Set(readCachedRuntime<string[]>('nelitv_cache_proxy_ids', []))
  );
  const [syncedEmbeds, setSyncedEmbeds] = useState<Record<string, string>>(
    () => readCachedRuntime<Record<string, string>>('nelitv_cache_embeds', {})
  );
  const [extraEmbedChannels, setExtraEmbedChannels] = useState<Channel[]>(
    () => readCachedRuntime<Channel[]>('nelitv_cache_extra_embeds', [])
  );

  useEffect(() => {
    let active = true;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const fetchJsonWithTimeout = async (url: string, timeoutMs: number) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, { signal: controller.signal });
        if (!resp.ok) return null;
        return await resp.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const syncHealth = async () => {
      const net = getNetworkSnapshot();
      if (net.isOffline) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const data = await fetchJsonWithTimeout('/api/channels/health', net.isSlow ? 10000 : 6000);
      if (!active || !data?.success) return;
      if (Array.isArray(data.offlineIds)) {
        setOfflineIds(new Set(data.offlineIds));
        try { localStorage.setItem('nelitv_cache_offline_ids', JSON.stringify(data.offlineIds)); } catch {}
      }
      if (Array.isArray(data.proxyPreferredIds)) {
        setProxyPreferredIds(new Set(data.proxyPreferredIds));
        try { localStorage.setItem('nelitv_cache_proxy_ids', JSON.stringify(data.proxyPreferredIds)); } catch {}
      }
    };

    const syncEmbeds = async () => {
      const net = getNetworkSnapshot();
      if (net.isOffline) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const data = await fetchJsonWithTimeout('/api/channels/embeds', net.isSlow ? 10000 : 6000);
      if (!active || !data?.success || !data.embeds || typeof data.embeds !== 'object') return;
      setSyncedEmbeds(data.embeds as Record<string, string>);
      try { localStorage.setItem('nelitv_cache_embeds', JSON.stringify(data.embeds)); } catch {}
      if (Array.isArray(data.extraChannels)) {
        setExtraEmbedChannels(data.extraChannels as Channel[]);
        try { localStorage.setItem('nelitv_cache_extra_embeds', JSON.stringify(data.extraChannels)); } catch {}
      }
    };

    const scheduleNextPoll = () => {
      if (!active) return;
      const net = getNetworkSnapshot();
      // Poll less often on 3G; skip polling on Save-Data/2G/offline until user reconnects
      const delayMs = net.isSlow ? 600_000 : 300_000;
      pollTimer = setTimeout(() => {
        const current = getNetworkSnapshot();
        if (!current.isOffline && !current.saveData && !current.isVerySlow) {
          void syncHealth();
          void syncEmbeds();
        }
        scheduleNextPoll();
      }, delayMs);
    };

    const handleOnline = () => {
      void syncHealth();
      void syncEmbeds();
    };

    const initialNet = getNetworkSnapshot();
    if (!initialNet.isOffline && !initialNet.saveData) {
      void syncHealth();
      void syncEmbeds();
    }
    scheduleNextPoll();
    window.addEventListener('online', handleOnline);

    return () => {
      active = false;
      if (pollTimer) clearTimeout(pollTimer);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const applyChannelRuntimeState = useCallback(
    (ch: Channel): Channel => {
      const liveEmbed = syncedEmbeds[ch.id];
      if (liveEmbed && ch.streamFormat === 'embed') {
        return {
          ...ch,
          embedUrl: liveEmbed,
          streamUrl: liveEmbed,
          tokenizedUrl: liveEmbed,
          isOnline: ch.isActive !== false
        };
      }
      return {
        ...ch,
        preferProxy: proxyPreferredIds.has(ch.id) || ch.preferProxy,
        isOnline: !offlineIds.has(ch.id)
      };
    },
    [offlineIds, proxyPreferredIds, syncedEmbeds]
  );

  const healthyChannels = useMemo<Channel[]>(() => {
    const annotated = CHANNELS_DATA.map(applyChannelRuntimeState);
    const filtered = annotated.filter((ch) => ch.isOnline !== false);
    const baseList = filtered.length > 0 ? filtered : annotated;
    const existingIds = new Set(baseList.map((ch) => ch.id));
    const extras = extraEmbedChannels.filter((ch) => !existingIds.has(ch.id));
    return extras.length > 0 ? [...baseList, ...extras] : baseList;
  }, [applyChannelRuntimeState, extraEmbedChannels]);

  const resolvedSelectedChannel = useMemo<Channel>(() => {
    const base = selectedChannel || healthyChannels[0] || CHANNELS_DATA[0];
    return applyChannelRuntimeState(base);
  }, [selectedChannel, healthyChannels, applyChannelRuntimeState]);

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
    try {
      sessionStorage.setItem('nelitv_splash_seen', 'true');
    } catch {}
  }, []);

  const navigateToTab = useCallback((nextTab: ActiveRouteTab) => {
    if (nextTab === 'midnight' && !isMidnightAgeVerified()) {
      setPreviousTabBeforeGate((prev) => (activeTab !== 'midnight' && activeTab !== 'vod-watch' ? activeTab : prev));
      setAgeGateOpen(true);
      return;
    }

    setActiveTabState(nextTab);
    window.scrollTo({ top: 0, behavior: 'auto' });

    try {
      const targetUrl =
        nextTab === 'home'
          ? '/'
          : nextTab === 'stream-generator'
          ? '/server/stream-generator'
          : nextTab === 'brain-chat'
          ? '/api/brain/chat'
          : nextTab === 'watch' && selectedChannel
          ? `/${getChannelRouteSlug(selectedChannel)}`
          : nextTab === 'vod-watch' && selectedVodId
          ? `/vod/${encodeURIComponent(selectedVodId)}`
          : `/${nextTab}`;

      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: nextTab }, '', targetUrl);
      }
    } catch {}
  }, [activeTab, selectedChannel, selectedVodId]);

  const handleSelectVodItem = useCallback((item: VodItem, returnTab: string) => {
    const safeReturn = (returnTab || 'movies') as ActiveRouteTab;
    setVodReturnTab(safeReturn);
    setSelectedVodId(item.id);
    setSelectedVodItem(item);
    setSelectedVodEpisode(null);
    setActiveTabState('vod-details');
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const targetUrl = `/vod/${encodeURIComponent(item.id)}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: 'vod-details', vodId: item.id, returnTab: safeReturn }, '', targetUrl);
      }
    } catch {}
  }, []);

  const handlePlayVodItem = useCallback((item: VodItem, episode?: VodEpisode, returnTab?: string) => {
    if (returnTab) {
      setVodReturnTab(returnTab as ActiveRouteTab);
    }
    setSelectedVodId(item.id);
    setSelectedVodItem(item);
    setSelectedVodEpisode(episode || item.episodes?.[0] || null);
    setActiveTabState('vod-watch');
    saveContinueWatching({
      id: item.id,
      contentType: item.contentType,
      title: item.title,
      episodeId: episode?.id || item.episodes?.[0]?.id,
      episodeNumber: episode?.episodeNumber || item.episodes?.[0]?.episodeNumber,
      posterUrl: item.posterUrl || item.backdropUrl,
    });
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const targetUrl = `/vod/${encodeURIComponent(item.id)}/play`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: 'vod-watch', vodId: item.id }, '', targetUrl);
      }
    } catch {}
  }, []);

  const handleBackFromVodDetails = useCallback(() => {
    setActiveTabState(vodReturnTab);
    try {
      const targetUrl = vodReturnTab === 'home' ? '/' : `/${vodReturnTab}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: vodReturnTab }, '', targetUrl);
      }
    } catch {}
  }, [vodReturnTab]);

  const handleBackFromVodWatch = useCallback(() => {
    setActiveTabState('vod-details');
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const targetUrl = selectedVodId ? `/vod/${encodeURIComponent(selectedVodId)}` : `/${vodReturnTab}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: 'vod-details', vodId: selectedVodId }, '', targetUrl);
      }
    } catch {}
  }, [selectedVodId, vodReturnTab]);

  const handleSelectChannel = useCallback((channel: Channel) => {
    if (isChannelLocked(channel, hasActiveSubscription, requiresPayment)) {
      setSelectedChannel(channel);
      openPaywall(channel);
      return;
    }
    setSelectedChannel(channel);
    setActiveTabState('watch');
    saveContinueWatching({
      id: channel.id,
      contentType: 'channel',
      title: channel.name,
      posterUrl: channel.thumbnailUrl,
      slug: getChannelRouteSlug(channel),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const slug = getChannelRouteSlug(channel);
      const targetUrl = `/${slug}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: 'watch', channelId: channel.id }, '', targetUrl);
      }
    } catch {}
  }, [hasActiveSubscription, requiresPayment, openPaywall]);

  const handleBrainSearch = useCallback((query: string, scope?: string) => {
    setActiveTabState('search');
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (scope && scope !== 'all') params.set('scope', scope);
      const qs = params.toString();
      const targetUrl = qs ? `/search?${qs}` : '/search';
      if (window.location.pathname + window.location.search !== targetUrl) {
        window.history.pushState({ tab: 'search' }, '', targetUrl);
      }
    } catch {}
  }, []);

  const handleBrainOpenVodItem = useCallback((item: BrainContentItem, autoPlay: boolean) => {
    setSelectedVodId(item.id);
    setSelectedVodItem(null);
    setSelectedVodEpisode(null);
    const targetTab: ActiveRouteTab = autoPlay ? 'vod-watch' : 'vod-details';
    setActiveTabState(targetTab);
    if (autoPlay) {
      saveContinueWatching({
        id: item.id,
        contentType: item.contentType,
        title: item.title,
        posterUrl: item.posterUrl,
      });
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const targetUrl = autoPlay
        ? `/vod/${encodeURIComponent(item.id)}/play`
        : `/vod/${encodeURIComponent(item.id)}`;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({ tab: targetTab, vodId: item.id }, '', targetUrl);
      }
    } catch {}
  }, []);

  const handleBrainContinueWatching = useCallback((item?: BrainContentItem) => {
    const entry = item || (() => {
      const recent = readContinueWatching()[0];
      if (!recent) return undefined;
      return {
        id: recent.id,
        contentType: recent.contentType,
        title: recent.title,
        posterUrl: recent.posterUrl,
        slug: recent.slug,
        route: recent.contentType === 'channel' ? `/${recent.slug || ''}` : `/vod/${encodeURIComponent(recent.id)}/play`,
        source: recent.contentType === 'channel' ? 'live_channel' as const : 'vod' as const,
      };
    })();
    if (!entry) return;
    if (entry.contentType === 'channel') {
      const ch = healthyChannels.find((c) => c.id === entry.id || getChannelRouteSlug(c) === entry.slug);
      if (ch) handleSelectChannel(ch);
      return;
    }
    handleBrainOpenVodItem(entry, true);
  }, [handleBrainOpenVodItem, handleSelectChannel, healthyChannels]);

  // Browser back/forward button support
  useEffect(() => {
    const handlePopState = () => {
      const resolved = resolveCurrentRoute();
      if (resolved.tab === 'midnight' && !isMidnightAgeVerified()) {
        setAgeGateOpen(true);
        return;
      }
      setActiveTabState(resolved.tab);
      setSelectedChannel(resolved.channel);
      if (resolved.vodId) setSelectedVodId(resolved.vodId);
      if (resolved.openPrivacyModal) {
        setPrivacyModalOpen(true);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Update document title, description, OG tags, and canonical URL for SEO
  useEffect(() => {
    const syncHeadMeta = (title: string, description?: string) => {
      document.title = title;
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle) ogTitle.setAttribute('content', title);
      const twTitle = document.querySelector('meta[name="twitter:title"]');
      if (twTitle) twTitle.setAttribute('content', title);
      if (description) {
        const metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc) metaDesc.setAttribute('content', description);
        const ogDesc = document.querySelector('meta[property="og:description"]');
        if (ogDesc) ogDesc.setAttribute('content', description);
      }
      try {
        const canonUrl = `${window.location.origin}${window.location.pathname}`;
        const canon = document.querySelector('link[rel="canonical"]');
        if (canon) canon.setAttribute('href', canonUrl);
        const ogUrl = document.querySelector('meta[property="og:url"]');
        if (ogUrl) ogUrl.setAttribute('content', canonUrl);
      } catch {}
    };

    if (activeTab === 'watch' && selectedChannel) {
      syncHeadMeta(
        `${selectedChannel.name} Live | Watch For Free On NeliTv`,
        selectedChannel.description || `Watch ${selectedChannel.name} live TV in HD on NeliTv.`
      );
      return;
    }
    if (activeTab === 'download') {
      syncHeadMeta(
        'Download NeliTv App & APK | Watch For Free On NeliTv',
        'Download the latest NeliTv Android App & APK for phones and Smart TVs.'
      );
    } else if (activeTab === 'home') {
      syncHeadMeta(
        'NeliTv | Watch Movies, Series, Anime, Shorts & Live TV Free',
        'Stream thousands of Movies, TV Series, Short Dramas, Anime, and Live TV Sports in HD on NeliTv.'
      );
    } else if (activeTab === 'movies') {
      syncHeadMeta(
        'Latest Movies & HD Cinema | Watch For Free On NeliTv',
        'Browse and stream thousands of full-length movies in HD for free on NeliTv.'
      );
    } else if (activeTab === 'series') {
      syncHeadMeta(
        'TV Series & K-Dramas | Watch For Free On NeliTv',
        'Binge multi-episode TV series and K-Dramas in HD with subtitles for free on NeliTv.'
      );
    } else if (activeTab === 'shorts') {
      syncHeadMeta(
        'Short Dramas & Mini-Series | Watch For Free On NeliTv',
        'Watch vertical and widescreen short dramas and mini-series for free on NeliTv.'
      );
    } else if (activeTab === 'anime') {
      syncHeadMeta(
        'Anime, Donghua & Animation | Watch For Free On NeliTv',
        'Stream anime, donghua, and animated movies in HD for free on NeliTv.'
      );
    } else if (activeTab === 'midnight') {
      syncHeadMeta('Midnight (18+) | Watch For Free On NeliTv');
    } else if ((activeTab === 'vod-watch' || activeTab === 'vod-details') && selectedVodItem) {
      syncHeadMeta(
        `${selectedVodItem.title} | Watch For Free On NeliTv`,
        selectedVodItem.synopsis ||
          `Watch ${selectedVodItem.title}${selectedVodItem.year ? ` (${selectedVodItem.year})` : ''} in HD with subtitles for free on NeliTv.`
      );
    } else if (activeTab === 'vod-watch' || activeTab === 'vod-details') {
      syncHeadMeta('Stream Online | Watch For Free On NeliTv');
    } else if (activeTab === 'search') {
      syncHeadMeta('Search Movies, Series & Live TV | Watch For Free On NeliTv');
    } else if (activeTab === 'about') {
      syncHeadMeta('About Us | NeliTv');
    } else if (activeTab === 'dmca') {
      syncHeadMeta('DMCA & Copyright Policy | NeliTv');
    } else if (activeTab === 'terms') {
      syncHeadMeta('Terms of Service | NeliTv');
    } else if (activeTab === 'contact') {
      syncHeadMeta('Contact Us | NeliTv');
    } else if (activeTab === 'account') {
      syncHeadMeta('My Account | NeliTv');
    } else if (activeTab === 'server') {
      syncHeadMeta('NeliTv Server — Live Token & App Sync | NeliTv');
    } else if (activeTab === 'stream-generator') {
      syncHeadMeta('Temporary Stream Generator — NeliTv Server | NeliTv');
    } else if (activeTab === 'api') {
      syncHeadMeta('NeliTv API & SDK | NeliTv');
    } else if (activeTab === 'neli-ai') {
      syncHeadMeta('NeliTv AI Data Center & Voice API | NeliTv');
    } else if (activeTab === 'brain-chat') {
      syncHeadMeta('Neli Brain Chat — Admin Console | NeliTv');
    }
  }, [activeTab, selectedChannel, selectedVodItem]);

  // Isolated full-bleed embed player (no nav, no ads)
  if (activeTab === 'embed-player' && selectedChannel) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#050611]" />}>
        <EmbedPlayerView channel={selectedChannel} />
      </Suspense>
    );
  }

  // Dedicated mobile APK download landing page (/download or /apk)
  if (activeTab === 'download') {
    return (
      <div className="min-h-screen bg-[#050611] text-slate-100">
        <Suspense fallback={<div className="min-h-screen bg-[#050611]" />}>
          <MobileApkLandingView
            onContinueInBrowser={() => navigateToTab('home')}
            onOpenPrivacyPolicy={() => setPrivacyModalOpen(true)}
          />
        </Suspense>
        <PrivacyPolicyModal
          isOpen={isPrivacyModalOpen}
          onClose={() => setPrivacyModalOpen(false)}
        />
      </div>
    );
  }

  // Isolated admin Neli Brain Chat testing console (no global nav, no ads, no floating assistant)
  if (activeTab === 'brain-chat') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#07080F]" />}>
        <BrainChatPage
          channels={healthyChannels}
          onBack={() => navigateToTab('home')}
          onNavigateAiCenter={() => navigateToTab('neli-ai')}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0A0F] text-slate-100 selection:bg-[#F41E83] selection:text-white flex flex-col">
      <AdsterraGlobalScripts
        enabled={
          !isAdFree &&
          !paywallOpen &&
          !isLoginModalOpen &&
          !ageGateOpen &&
          (activeTab === 'home' ||
            (activeTab === 'watch' &&
              !isChannelLocked(resolvedSelectedChannel, hasActiveSubscription, requiresPayment)))
        }
      />
      {showSplash && <CinematicSplash onComplete={handleSplashComplete} />}

      <Navbar
        activeTab={activeTab}
        setActiveTab={(tab) => navigateToTab(tab as ActiveRouteTab)}
        onOpenDownloadModal={() => setDownloadModalOpen(true)}
        onOpenPaywall={() => openPaywall(null)}
      />

      <main className="flex-1">
        <Suspense
          fallback={
            <div className="min-h-[60vh] flex items-center justify-center">
              <div className="w-7 h-7 rounded-full border-2 border-white/15 border-t-[#F41E83] animate-spin" />
            </div>
          }
        >
        {activeTab === 'home' && (
          <HomePage
            channels={healthyChannels}
            onSelectChannel={handleSelectChannel}
            onNavigateToPremium={() => openPaywall(null)}
          />
        )}

        {activeTab === 'watch' && resolvedSelectedChannel && (
          <WatchPage
            currentChannel={resolvedSelectedChannel}
            channels={healthyChannels}
            onBack={() => navigateToTab('home')}
            onSelectChannel={handleSelectChannel}
            onNavigateToPremium={(planId) => openPaywall(resolvedSelectedChannel, planId)}
            onOpenLoginModal={() => setLoginModalOpen(true)}
          />
        )}

        {activeTab === 'movies' && (
          <VodCatalogPage
            contentType="movie"
            onSelectItem={handleSelectVodItem}
            onPlayItem={(item, tab) => handlePlayVodItem(item, item.episodes?.[0], tab)}
          />
        )}

        {activeTab === 'series' && (
          <VodCatalogPage
            contentType="series"
            onSelectItem={handleSelectVodItem}
            onPlayItem={(item, tab) => handlePlayVodItem(item, item.episodes?.[0], tab)}
          />
        )}

        {activeTab === 'shorts' && (
          <ShortsFeedPage
            onOpenDetails={(item) => handleSelectVodItem(item, 'shorts')}
          />
        )}

        {activeTab === 'anime' && (
          <VodCatalogPage
            contentType="anime"
            onSelectItem={handleSelectVodItem}
            onPlayItem={(item, tab) => handlePlayVodItem(item, item.episodes?.[0], tab)}
          />
        )}

        {activeTab === 'midnight' && isMidnightAgeVerified() && (
          <VodCatalogPage
            contentType="midnight"
            onSelectItem={handleSelectVodItem}
            onPlayItem={(item, tab) => handlePlayVodItem(item, item.episodes?.[0], tab)}
          />
        )}

        {activeTab === 'vod-details' && selectedVodId && (
          <VodDetailsPage
            itemId={selectedVodId}
            initialItem={selectedVodItem}
            onBack={handleBackFromVodDetails}
            onPlay={(item, ep) => handlePlayVodItem(item, ep)}
            onSelectRelated={(next) => handleSelectVodItem(next, vodReturnTab)}
          />
        )}

        {activeTab === 'vod-watch' && selectedVodId && (
          <VodWatchPage
            itemId={selectedVodId}
            initialItem={selectedVodItem}
            initialEpisode={selectedVodEpisode}
            onBack={handleBackFromVodWatch}
            onSelectRelated={(next) => handlePlayVodItem(next, next.episodes?.[0], vodReturnTab)}
          />
        )}

        {activeTab === 'search' && (
          <SearchPage
            channels={healthyChannels}
            onSelectChannel={handleSelectChannel}
            onSelectVodItem={handleSelectVodItem}
          />
        )}

        {activeTab === 'account' && (
          <AccountPage
            onNavigateToPremium={(planId?: string) => openPaywall(null, planId)}
            onOpenLoginModal={() => setLoginModalOpen(true)}
            onNavigateToPage={(page) => {
              if (page === 'privacy') {
                setPrivacyModalOpen(true);
              } else {
                navigateToTab(page);
              }
            }}
          />
        )}

        {activeTab === 'about' && (
          <AboutPage
            onBack={() => navigateToTab('home')}
            onNavigateHome={() => navigateToTab('home')}
          />
        )}

        {activeTab === 'dmca' && (
          <DmcaPage onBack={() => navigateToTab('home')} />
        )}

        {activeTab === 'terms' && (
          <TermsPage onBack={() => navigateToTab('home')} />
        )}

        {activeTab === 'contact' && (
          <ContactPage onBack={() => navigateToTab('home')} />
        )}

        {(activeTab === 'api' || activeTab === 'server' || activeTab === 'stream-generator') && (
          <ApiPortalPage
            initialView={
              activeTab === 'stream-generator'
                ? 'stream-generator'
                : activeTab === 'server'
                ? 'server'
                : 'api'
            }
            onBack={() => navigateToTab('home')}
            onNavigateToEmbed={() => navigateToTab('embed')}
            onChangeRouteTab={(nextTab) => navigateToTab(nextTab)}
          />
        )}

        {activeTab === 'embed' && (
          <EmbedStudioPage
            channels={healthyChannels}
            onBack={() => navigateToTab('home')}
            onNavigateToApi={() => navigateToTab('api')}
          />
        )}

        {activeTab === 'neli-ai' && (
          <NeliAiCenterPage onBack={() => navigateToTab('home')} />
        )}
        </Suspense>
      </main>

      {/* Clean Footer Navigation for Legal, Privacy & Tools */}
      {activeTab !== 'watch' && activeTab !== 'vod-watch' && activeTab !== 'shorts' && activeTab !== 'api' && activeTab !== 'server' && activeTab !== 'stream-generator' && activeTab !== 'embed' && activeTab !== 'neli-ai' && (
        <footer className="border-t border-white/[0.08] bg-[#08080D] text-slate-400 pb-24 md:pb-8 pt-7 px-4 sm:px-8">
          <div className="max-w-[1680px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
            <div className="text-center sm:text-left">
              <span className="font-bold text-white text-sm mr-1.5">
                Neli<span className="neli-neon-text">Tv</span>
              </span> · Live TV, Sports &amp; Cinema · Tanzania
            </div>

            <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
              <button
                onClick={() => navigateToTab('about')}
                className="hover:text-white transition cursor-pointer"
              >
                About Us
              </button>
              <button
                onClick={() => setPrivacyModalOpen(true)}
                className="hover:text-white transition cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                onClick={() => navigateToTab('terms')}
                className="hover:text-white transition cursor-pointer"
              >
                Terms
              </button>
              <button
                onClick={() => navigateToTab('dmca')}
                className="hover:text-white transition cursor-pointer"
              >
                DMCA
              </button>
              <button
                onClick={() => navigateToTab('contact')}
                className="hover:text-white transition cursor-pointer"
              >
                Contact
              </button>
            </nav>
          </div>
        </footer>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0A0A0F]/95 backdrop-blur-md border-t border-white/[0.08] px-2 py-1.5 flex items-center justify-around"
      >
        <button
          onClick={() => navigateToTab('home')}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10px] font-semibold transition cursor-pointer ${
            activeTab === 'home' || activeTab === 'watch' ? 'text-white' : 'text-slate-400'
          }`}
        >
          <Home className="w-5 h-5" />
          <span>Home</span>
        </button>

        <button
          onClick={() => navigateToTab('search')}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10px] font-semibold transition cursor-pointer ${
            activeTab === 'search' ? 'text-white' : 'text-slate-400'
          }`}
        >
          <Search className="w-5 h-5" />
          <span>Search</span>
        </button>

        <button
          onClick={() => setDownloadModalOpen(true)}
          className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10px] font-semibold text-[#F41E83] transition cursor-pointer"
        >
          <Download className="w-5 h-5" />
          <span>Get App</span>
        </button>

        <button
          onClick={() => navigateToTab('account')}
          className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[10px] font-semibold transition cursor-pointer ${
            activeTab === 'account' ? 'text-white' : 'text-slate-400'
          }`}
        >
          <User className="w-5 h-5" />
          <span>Account</span>
        </button>
      </nav>

      {/* Modals & Offline Indicator */}
      <DownloadAppModal
        isOpen={isDownloadModalOpen}
        onClose={() => setDownloadModalOpen(false)}
      />

      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setLoginModalOpen(false)}
      />

      <PaywallModal
        isOpen={paywallOpen}
        onClose={() => setPaywallOpen(false)}
        channel={paywallChannel}
        initialPlanId={paywallPlanId}
        onSuccess={() => {
          if (paywallChannel) {
            setSelectedChannel(paywallChannel);
            setActiveTabState('watch');
            try {
              const slug = getChannelRouteSlug(paywallChannel);
              window.history.pushState({ tab: 'watch', channelId: paywallChannel.id }, '', `/${slug}`);
            } catch {}
          }
        }}
      />

      <PrivacyPolicyModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setPrivacyModalOpen(false)}
      />

      <AgeGateModal
        isOpen={ageGateOpen}
        onConfirm={() => {
          setMidnightAgeVerified(true);
          setAgeGateOpen(false);
          setActiveTabState('midnight');
          window.scrollTo({ top: 0, behavior: 'auto' });
          try {
            window.history.pushState({ tab: 'midnight' }, '', '/midnight');
          } catch {}
        }}
        onCancel={() => {
          setAgeGateOpen(false);
          if (activeTab === 'midnight') {
            setActiveTabState(previousTabBeforeGate);
            try {
              window.history.pushState({}, '', previousTabBeforeGate === 'home' ? '/' : `/${previousTabBeforeGate}`);
            } catch {}
          }
        }}
      />

      <OfflineIndicator />

      {SHOW_PUBLIC_AI_ASSISTANT && activeTab !== 'neli-ai' && (
        <NeliVoiceAssistant
          channels={healthyChannels}
          currentScreen={activeTab}
          currentChannel={activeTab === 'watch' ? resolvedSelectedChannel : null}
          onSelectChannel={handleSelectChannel}
          onNavigateTab={(tab) => navigateToTab(tab as ActiveRouteTab)}
          onSearchQuery={handleBrainSearch}
          onOpenVodItem={handleBrainOpenVodItem}
          onContinueWatching={handleBrainContinueWatching}
          onRequestAgeGate={() => setAgeGateOpen(true)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
