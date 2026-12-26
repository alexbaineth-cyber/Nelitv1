import React from 'react';
import { AdsterraResponsiveBanner } from './AdsterraAds.tsx';
import { useAuth } from '../context/AuthContext.tsx';

export const ADS_ENABLED = true;

interface AdBannerProps {
  className?: string;
  slotId?: string;
  mode?: 'full' | 'compact';
}

/**
 * Responsive Adsterra Leaderboard Banner (728x90 / 468x60 / 320x50)
 * Automatically hidden for paid VIP subscribers (Ad-Free).
 */
export const AdBanner: React.FC<AdBannerProps> = ({
  className = '',
  mode = 'full',
}) => {
  const { isAdFree } = useAuth();
  if (!ADS_ENABLED || isAdFree) {
    return null;
  }

  return <AdsterraResponsiveBanner mode={mode} className={className} />;
};

export default AdBanner;
