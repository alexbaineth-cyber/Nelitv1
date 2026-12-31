import type { Channel } from '../data/channels.ts';

/**
 * Channels intentionally kept FREE (open to all viewers without subscription):
 * - Azam One
 * - Sinema Zetu
 * - Selected Kids channels (Baby TV, Cartoon Network, LEGO Channel, Moonbug Kids, Tom and Jerry)
 * - Selected News channels (TBC 1, BBC News, CNN International, SABC News)
 *
 * All other channels (including Azam Sports 1-5 HD, Azam Two, ZBC, UTV, Crown TV, Wasafi TV,
 * KIX Movies, extra kids/news, movies, sports, music, documentary, and auto-imported channels)
 * require an active VIP subscription paid via HarakaPay.
 */
export const FREE_CHANNEL_IDS = new Set<string>([
  'c405ae74-c4c5-4842-9f26-130ce380b307', // Azam One
  'f56ca8c1-3d3f-4dd2-8d9d-b0b54b559f6e', // Sinema Zetu
  // Selected Kids
  '68354b4a-d06c-4c8b-b6be-85cc3e95a43b', // Baby TV
  '80212719-1b5c-45b3-9e52-b59e533705f1', // Cartoon Network
  'lego-channel',                         // LEGO Channel
  'moonbug-kids',                         // Moonbug Kids
  'tom-and-jerry',                        // Tom and Jerry
  // Selected News
  'tbc-1-live',                           // TBC 1
  '9mFG4jZCtlXCEKfv5TF6',                 // BBC News
  'DBSsfqWBXJRSnbCtaImk',                 // CNN International
  'sVQCJNWwkyHclXVuCPpL',                 // SABC News
]);

export function isChannelFree(channel: Pick<Channel, 'id' | 'requiredPackages'>): boolean {
  if (FREE_CHANNEL_IDS.has(channel.id)) return true;
  if (Array.isArray(channel.requiredPackages) && channel.requiredPackages.length > 0) {
    return false;
  }
  return false;
}

export function isChannelLocked(
  channel: Pick<Channel, 'id' | 'requiredPackages'>,
  hasActiveSubscription: boolean,
  requiresPayment = true
): boolean {
  if (!requiresPayment) return false;
  if (hasActiveSubscription) return false;
  return !isChannelFree(channel);
}

export function getFreeFallbackChannels(channels: Channel[]): Channel[] {
  return channels.filter((ch) => FREE_CHANNEL_IDS.has(ch.id));
}
