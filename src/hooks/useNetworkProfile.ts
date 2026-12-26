import { useEffect, useState } from 'react';

export type NetworkTier = 'good' | 'slow' | 'offline';

export interface NetworkProfile {
  tier: NetworkTier;
  isOffline: boolean;
  isSlow: boolean;
  isVerySlow: boolean;
  saveData: boolean;
  effectiveType: string | null;
  downlinkMbps: number | null;
  rttMs: number | null;
}

interface BrowserNetworkConnection {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

function getNavigatorConnection(): BrowserNetworkConnection | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: BrowserNetworkConnection;
    mozConnection?: BrowserNetworkConnection;
    webkitConnection?: BrowserNetworkConnection;
  };
  return nav.connection || nav.mozConnection || nav.webkitConnection || null;
}

export function getNetworkSnapshot(): NetworkProfile {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!isOnline) {
    return {
      tier: 'offline',
      isOffline: true,
      isSlow: true,
      isVerySlow: true,
      saveData: false,
      effectiveType: null,
      downlinkMbps: 0,
      rttMs: null,
    };
  }

  const conn = getNavigatorConnection();
  const effectiveType = typeof conn?.effectiveType === 'string' ? conn.effectiveType.toLowerCase() : null;
  const downlinkMbps = typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null;
  const rttMs = typeof conn?.rtt === 'number' && Number.isFinite(conn.rtt) ? conn.rtt : null;
  const saveData = Boolean(conn?.saveData);

  const isVerySlow =
    effectiveType === 'slow-2g' ||
    effectiveType === '2g' ||
    (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 0.45) ||
    (rttMs !== null && rttMs >= 900);

  const isSlow =
    isVerySlow ||
    saveData ||
    effectiveType === '3g' ||
    (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 1.2) ||
    (rttMs !== null && rttMs >= 450);

  return {
    tier: isSlow ? 'slow' : 'good',
    isOffline: false,
    isSlow,
    isVerySlow,
    saveData,
    effectiveType,
    downlinkMbps,
    rttMs,
  };
}

/**
 * Estimates a safe startup video bitrate (bps) using live Network Information API
 * signals before falling back to saved historical ABR estimates.
 */
export function getAdaptiveStartBandwidthBps(savedEstimateBps?: number): number {
  const snap = getNetworkSnapshot();
  if (snap.isVerySlow || snap.saveData) {
    return 320_000;
  }
  if (snap.isSlow) {
    if (snap.downlinkMbps && snap.downlinkMbps > 0) {
      return Math.max(320_000, Math.min(720_000, Math.round(snap.downlinkMbps * 600_000)));
    }
    return 520_000;
  }
  if (Number.isFinite(savedEstimateBps) && (savedEstimateBps as number) > 250_000) {
    return Math.max(650_000, Math.min(1_550_000, Math.round(savedEstimateBps as number)));
  }
  return 950_000;
}

/**
 * Subscribes to online/offline and Network Information API changes so UI and
 * video players adapt immediately when signal strength drops or recovers.
 */
export function useNetworkProfile(): NetworkProfile {
  const [profile, setProfile] = useState<NetworkProfile>(() => getNetworkSnapshot());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const conn = getNavigatorConnection();

    const sync = () => {
      const next = getNetworkSnapshot();
      setProfile((prev) =>
        prev.tier === next.tier &&
        prev.isOffline === next.isOffline &&
        prev.isSlow === next.isSlow &&
        prev.isVerySlow === next.isVerySlow &&
        prev.saveData === next.saveData &&
        prev.effectiveType === next.effectiveType &&
        prev.downlinkMbps === next.downlinkMbps &&
        prev.rttMs === next.rttMs
          ? prev
          : next
      );
    };

    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    conn?.addEventListener?.('change', sync);
    sync();

    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      conn?.removeEventListener?.('change', sync);
    };
  }, []);

  return profile;
}
