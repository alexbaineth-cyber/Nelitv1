import React from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  Search,
  User,
  LogIn,
  Download,
  Home,
  Tv,
  Film,
  Clapperboard,
  Smartphone,
  Sparkles,
  Flame,
  Crown,
} from 'lucide-react';
import { NeliTvBrandMark } from './NeliTvBrandMark.tsx';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: any) => void;
  onOpenIntro?: () => void;
  onOpenDownloadModal?: () => void;
  onOpenPaywall?: () => void;
}

const STREAM_TABS = [
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'series', label: 'Series', icon: Clapperboard },
  { id: 'shorts', label: 'Shorts', icon: Smartphone },
  { id: 'anime', label: 'Anime', icon: Sparkles },
  { id: 'midnight', label: '18+', icon: Flame },
];

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenDownloadModal,
  onOpenPaywall,
}) => {
  const { isLoggedIn, isAdFree, requiresPayment, phone, displayName, photoURL, setLoginModalOpen } = useAuth();
  const isVodView =
    activeTab === 'movies' ||
    activeTab === 'series' ||
    activeTab === 'shorts' ||
    activeTab === 'anime' ||
    activeTab === 'midnight' ||
    activeTab === 'vod-details' ||
    activeTab === 'vod-watch';

  const goHome = () => {
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      if (window.location.pathname !== '/' && window.location.pathname !== '/download') {
        window.history.pushState({}, '', '/');
      }
    } catch {}
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-[#0A0A0F]/95 backdrop-blur-md border-b border-white/[0.08]">
      <div className="max-w-[1680px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3 sm:gap-5">
        {/* Brand Wordmark */}
        <button
          onClick={goHome}
          className="flex items-center gap-2 focus:outline-none cursor-pointer whitespace-nowrap shrink-0"
          title="NeliTv Home"
        >
          <NeliTvBrandMark size="sm" />
        </button>

        {/* Primary Desktop Navigation (Live TV preserved + new VOD tabs) */}
        <nav className="hidden md:flex items-center gap-0.5 lg:gap-1 text-xs lg:text-sm font-semibold overflow-x-auto scrollbar-none">
          <button
            onClick={goHome}
            className={`px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
              activeTab === 'home' || activeTab === 'watch'
                ? 'text-white bg-white/[0.1]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Live TV</span>
          </button>

          {STREAM_TABS.map((tab) => {
            const TabIcon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  active
                    ? 'text-white bg-[#F41E83]/20 border border-[#F41E83]/40'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <TabIcon className={`w-3.5 h-3.5 ${active ? 'text-[#F41E83]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}

          <button
            onClick={() => setActiveTab('search')}
            className={`px-3 py-2 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
              activeTab === 'search'
                ? 'text-white bg-white/[0.1]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            <Tv className="w-4 h-4" />
            <span>Channels</span>
          </button>
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            onClick={() => setActiveTab('search')}
            title="Global Search"
            className="flex items-center gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-slate-300 hover:text-white text-xs font-medium transition whitespace-nowrap cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <span className="hidden xl:inline">Search...</span>
          </button>

          {/* Keep VIP / Pakua / Account on Live TV pages; keep new VOD tabs clean with zero paywall/promo buttons */}
          {!isVodView && (
            <>
              {isAdFree ? (
                <button
                  onClick={() => setActiveTab('account')}
                  title="Active VIP — Ad-Free"
                  className="py-1.5 px-3 rounded-lg bg-[#1ce783]/15 border border-[#1ce783]/40 text-[#1ce783] text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Crown className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">VIP</span>
                </button>
              ) : (
                requiresPayment && onOpenPaywall && (
                  <button
                    onClick={onOpenPaywall}
                    title="Unlock All Channels + Ad-Free"
                    className="py-1.5 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0b0e14] text-xs font-extrabold flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">VIP</span>
                  </button>
                )
              )}

              {onOpenDownloadModal && (
                <button
                  onClick={onOpenDownloadModal}
                  title="Get NeliTv Android App"
                  className="py-1.5 px-3 rounded-lg neli-neon-gradient hover:brightness-110 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap shrink-0 cursor-pointer shadow-sm shadow-[#F41E83]/30"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Get App</span>
                </button>
              )}

              {isLoggedIn ? (
                <button
                  onClick={() => setActiveTab('account')}
                  title={displayName || phone || 'Account'}
                  className={`w-9 h-9 rounded-full border flex items-center justify-center overflow-hidden transition shrink-0 cursor-pointer ${
                    activeTab === 'account'
                      ? 'border-white ring-2 ring-white/25'
                      : 'border-white/20 hover:border-white/50 bg-[#141923]'
                  }`}
                >
                  {photoURL ? (
                    <img
                      src={photoURL}
                      alt={displayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xs font-bold text-white">
                      {displayName?.charAt(0).toUpperCase() || <User className="w-4 h-4" />}
                    </span>
                  )}
                </button>
              ) : (
                <button
                  onClick={() => setLoginModalOpen(true)}
                  title="Sign In or Register"
                  className="w-9 h-9 md:w-auto md:px-3 md:py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition shrink-0 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span className="hidden md:inline whitespace-nowrap">Sign In</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mobile Horizontal Quick Tab Strip for Streaming Categories */}
      <div className="md:hidden border-t border-white/[0.06] px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto scrollbar-none bg-[#0A0A0F]/95">
        <button
          onClick={goHome}
          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
            activeTab === 'home' || activeTab === 'watch'
              ? 'bg-white text-[#0b0e14]'
              : 'bg-white/[0.05] text-slate-300'
          }`}
        >
          Live TV
        </button>
        {STREAM_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={`mob-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                active
                  ? 'neli-neon-gradient text-white shadow-sm'
                  : 'bg-white/[0.05] text-slate-300'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </header>
  );
};
