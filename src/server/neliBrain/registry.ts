import { CHANNELS_DATA } from '../../data/channels.ts';
import { getChannelRouteSlug } from '../../utils/channelRoute.ts';
import { LIVE_BACKEND_CHANNELS } from '../liveBackendRoutes.ts';
import { getCatalogSnapshot, searchWorkerEdge } from '../vodSources.ts';
import { neliAiKnowledge } from '../neliAiBrain.ts';
import { fuzzySimilarity, normalizeText } from './nlp.ts';
import type {
  BrainContentItem,
  BrainContext,
  BrainExecutionResult,
  BrainParamRule,
  BrainValidationResult,
  CommandDefinition,
} from './types.ts';
import type { VodItem } from '../../types/vod.ts';

// ── Real Catalog Mapping Helpers ────────────────────────────────────────────

function vodToBrainItem(item: VodItem): BrainContentItem {
  return {
    id: item.id,
    contentType: item.contentType,
    title: item.title,
    subtitle: [item.year, item.genres?.slice(0, 2).join(' · ')].filter(Boolean).join(' · ') || item.contentType,
    posterUrl: item.posterUrl || item.backdropUrl,
    genres: item.genres || [],
    year: item.year,
    rating: item.rating,
    cast: item.cast?.map((c) => c.name).slice(0, 6),
    route: `/vod/${encodeURIComponent(item.id)}`,
    source: 'vod',
  };
}

function getAllLiveChannels(): Array<{
  id: string;
  name: string;
  slug: string;
  category: string[];
  description: string;
  thumbnailUrl?: string;
}> {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const merged: Array<{
    id: string;
    name: string;
    slug: string;
    category: string[];
    description: string;
    thumbnailUrl?: string;
  }> = [];

  for (const ch of CHANNELS_DATA) {
    seenIds.add(ch.id);
    seenNames.add(normalizeText(ch.name));
    merged.push({
      id: ch.id,
      name: ch.name,
      slug: getChannelRouteSlug(ch),
      category: ch.category || [],
      description: ch.description || ch.currentProgram || 'Live TV',
      thumbnailUrl: ch.thumbnailUrl,
    });
  }
  for (const live of LIVE_BACKEND_CHANNELS) {
    const normName = normalizeText(live.name);
    if (!seenIds.has(live.id) && !seenNames.has(normName)) {
      seenIds.add(live.id);
      seenNames.add(normName);
      merged.push({
        id: live.id,
        name: live.name,
        slug: live.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        category: ['live'],
        description: `Live ${live.streamFormat.toUpperCase()} Channel`,
      });
    }
  }
  return merged;
}

function searchLiveChannelsLocal(query: string, limit = 6): BrainContentItem[] {
  const qNorm = normalizeText(query);
  const all = getAllLiveChannels();
  if (!qNorm) {
    return all.slice(0, limit).map((ch) => ({
      id: ch.id,
      contentType: 'channel',
      title: ch.name,
      subtitle: ch.description,
      posterUrl: ch.thumbnailUrl,
      slug: ch.slug,
      route: `/${ch.slug}`,
      source: 'live_channel',
    }));
  }

  return all
    .map((ch) => {
      const nameNorm = normalizeText(ch.name);
      const slugNorm = ch.slug.replace(/-/g, ' ');
      let score = 0;
      if (nameNorm === qNorm || slugNorm === qNorm) score = 100;
      else if (nameNorm.includes(qNorm)) score = 90;
      else if (qNorm.includes(nameNorm) && nameNorm.length >= 3) score = 82;
      else {
        const sim = Math.max(
          fuzzySimilarity(qNorm, nameNorm),
          fuzzySimilarity(qNorm, slugNorm)
        );
        if (sim >= 0.52) score = Math.round(sim * 80);
      }
      if (score === 0 && ch.category.some((c) => normalizeText(c).includes(qNorm))) {
        score = 55;
      }
      return { ch, score };
    })
    .filter((x) => x.score >= 48)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ ch }) => ({
      id: ch.id,
      contentType: 'channel' as const,
      title: ch.name,
      subtitle: ch.description,
      posterUrl: ch.thumbnailUrl,
      slug: ch.slug,
      route: `/${ch.slug}`,
      source: 'live_channel' as const,
    }));
}

const SEARCH_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from',
  'is', 'it', 'this', 'that', 'my', 'me', 'you', 'your', 'i', 'need', 'want', 'give', 'show',
  'find', 'search', 'play', 'open', 'watch', 'new', 'latest', 'best', 'top', 'good', 'some',
  'all', 'movie', 'movies', 'film', 'series', 'day', 'days', 'night', 'time', 'life', 'world',
  'story', 'love', 'man', 'men', 'woman', 'women', 'girl', 'boy', 'one', 'two', 'part',
  'season', 'episode', 'chapter', 'full', 'hd', 'wa', 'ya', 'za', 'na', 'kwa', 'ni', 'mpya',
  'filamu', 'tamthilia', 'katuni', 'movie', 'please', 'now',
]);

function compactAlphaNum(s: string): string {
  return normalizeText(s).replace(/[\s-]+/g, '');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWordMatch(haystackNorm: string, token: string): boolean {
  if (!haystackNorm || !token) return false;
  if (token.length <= 2) {
    return new RegExp(`(?:^|\\s)${escapeRegExp(token)}(?:$|\\s)`).test(haystackNorm);
  }
  // Strict whole-word match (allow simple trailing plural 's' only on words >= 4 chars)
  const wordRe =
    token.length >= 4
      ? new RegExp(`(?:^|[\\s-])${escapeRegExp(token)}s?(?:$|[\\s-])`)
      : new RegExp(`(?:^|[\\s-])${escapeRegExp(token)}(?:$|[\\s-])`);
  return wordRe.test(haystackNorm);
}

function tokenizeQueryWords(qNorm: string): string[] {
  return qNorm
    .replace(/-/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function matchesGenreStrict(genreStr: string, contentType: string, genreNorm: string): boolean {
  if (!genreNorm) return true;
  if (genreNorm === 'animation' || genreNorm === 'anime' || genreNorm === 'cartoon' || genreNorm === 'katuni') {
    return (
      contentType === 'anime' ||
      /\b(animation|animated|anime|cartoon)\b/.test(genreStr)
    );
  }
  return new RegExp(`\\b${escapeRegExp(genreNorm)}\\b`).test(genreStr);
}

function computeTitleRelevanceScore(
  qNorm: string,
  titleNorm: string,
  origNorm: string,
  requireStrongMatch: boolean
): number {
  if (!qNorm) return 10;

  const qCompact = compactAlphaNum(qNorm);
  const titleCompact = compactAlphaNum(titleNorm);
  const origCompact = compactAlphaNum(origNorm);

  // 1. Exact title or exact compact match (e.g. "spider-man" === "spiderman")
  if (titleNorm === qNorm || origNorm === qNorm || titleCompact === qCompact || (origCompact && origCompact === qCompact)) {
    return 120;
  }

  // 2. Full query phrase as a clean word-boundary substring inside title
  if (qNorm.length >= 3) {
    const phraseRe = new RegExp(`(?:^|\\s)${escapeRegExp(qNorm)}(?:$|\\s)`);
    if (phraseRe.test(titleNorm) || (origNorm && phraseRe.test(origNorm))) {
      return 100;
    }
    if (qCompact.length >= 5 && (titleCompact.includes(qCompact) || (origCompact && origCompact.includes(qCompact)))) {
      return 92;
    }
  }

  // 3. Token-level word-boundary scoring with stopword & weak-token protection
  const allTokens = tokenizeQueryWords(qNorm);
  const significantTokens = allTokens.filter((t) => !SEARCH_STOP_WORDS.has(t));
  const tokensToUse = significantTokens.length > 0 ? significantTokens : allTokens;

  if (tokensToUse.length === 0) return 0;

  // Check if the query merges adjacent tokens in title or vice versa ("dooms day" <-> "doomsday", "spider man" <-> "spiderman")
  const titleSpaced = titleNorm.replace(/-/g, ' ');
  const origSpaced = origNorm.replace(/-/g, ' ');

  let matchedTokens = 0;
  let strongMatched = 0;
  let matchedChars = 0;
  let totalChars = 0;

  // Primary anchor token = longest non-stopword token (e.g. "spider", "avengers", "doomsday")
  const anchor = [...tokensToUse].sort((a, b) => b.length - a.length)[0];
  let anchorMatched = false;

  for (const tok of tokensToUse) {
    totalChars += tok.length;
    const hitTitle =
      hasWordMatch(titleSpaced, tok) ||
      hasWordMatch(origSpaced, tok);

    if (hitTitle) {
      matchedTokens++;
      matchedChars += tok.length;
      if (!SEARCH_STOP_WORDS.has(tok)) strongMatched++;
      if (tok === anchor) anchorMatched = true;
    }
  }

  // Also test joined bigrams for compounds like "dooms day" -> "doomsday" or "spider man" -> "spiderman"
  if (!anchorMatched && allTokens.length >= 2) {
    for (let i = 0; i < allTokens.length - 1; i++) {
      const pair = allTokens[i] + allTokens[i + 1];
      if (pair.length >= 6 && (titleCompact.includes(pair) || (origCompact && origCompact.includes(pair)))) {
        matchedTokens += 2;
        strongMatched += 1;
        matchedChars += pair.length;
        anchorMatched = true;
        break;
      }
    }
  }

  // Single-token query
  if (tokensToUse.length === 1) {
    if (matchedTokens === 1) return requireStrongMatch ? 82 : 76;
    // Allow high fuzzy similarity ONLY for single-word queries >= 5 chars (typos like "avngers")
    if (qCompact.length >= 5) {
      const titleWords = titleSpaced.split(/\s+/).filter((w) => w.length >= 4);
      let bestSim = fuzzySimilarity(qCompact, titleCompact);
      for (const w of titleWords) {
        bestSim = Math.max(bestSim, fuzzySimilarity(qCompact, w));
      }
      if (bestSim >= 0.84) return Math.round(bestSim * 78);
    }
    return 0;
  }

  // Multi-word query: NEVER match solely on weak/generic words like "day", "days", "brand", "new"!
  if (strongMatched === 0) return 0;

  const tokenRatio = Math.min(1, matchedTokens / tokensToUse.length);
  const charRatio = Math.min(1, matchedChars / Math.max(1, totalChars));

  // If the anchor token (e.g. "avengers", "spider") didn't match at all, reject!
  if (!anchorMatched && tokenRatio < 0.75) return 0;

  // Strict threshold for direct PLAY or multi-word queries
  if (requireStrongMatch) {
    if (tokenRatio < 0.65 && charRatio < 0.65) return 0;
  } else {
    if (tokenRatio < 0.5 && !anchorMatched) return 0;
    if (tokenRatio < 0.45 && charRatio < 0.45) return 0;
  }

  return Math.round(tokenRatio * 68 + (anchorMatched ? 16 : 0) + charRatio * 10);
}

function dedupeBrainItems(items: BrainContentItem[]): BrainContentItem[] {
  const seen = new Set<string>();
  const out: BrainContentItem[] = [];
  for (const item of items) {
    const key = `${compactAlphaNum(item.title)}|${item.year || ''}|${item.contentType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function searchVodCatalogReal(opts: {
  query?: string;
  contentType?: 'all' | 'movie' | 'series' | 'short_drama' | 'anime' | 'adult';
  genre?: string;
  actor?: string;
  sortBy?: 'latest' | 'popular' | 'rating';
  limit?: number;
  allowAdult?: boolean;
  strictMatch?: boolean;
}): Promise<BrainContentItem[]> {
  const limit = Math.max(1, Math.min(20, opts.limit ?? 8));
  const qNorm = normalizeText(opts.query || '');
  const genreNorm = normalizeText(opts.genre || '');
  const actorNorm = normalizeText(opts.actor || '');
  const includeAdult = Boolean(opts.allowAdult || opts.contentType === 'adult');
  const strictMatch = Boolean(opts.strictMatch);

  const snap = getCatalogSnapshot();
  const basePool = snap.items.filter((item) => {
    const isAdultItem = Boolean(item.isAdult || item.ageRating === '18+');
    if (!includeAdult && isAdultItem) return false;
    if (opts.contentType === 'adult') return isAdultItem;
    if (opts.contentType && opts.contentType !== 'all' && item.contentType !== opts.contentType) {
      return false;
    }
    return true;
  });

  const scoreItem = (item: VodItem): number => {
    let score = 0;
    const titleNorm = normalizeText(item.title);
    const origNorm = normalizeText(item.originalTitle || '');
    const genreStr = normalizeText([...(item.genres || []), item.genre || ''].join(' '));
    const synNorm = normalizeText(item.synopsis || '');
    const castNames = (item.cast || []).map((c) => normalizeText(c.name));

    if (genreNorm) {
      if (matchesGenreStrict(genreStr, item.contentType, genreNorm)) {
        score += 45;
      } else {
        return 0; // strict genre match — never return Action/Reality when user asked for Animation
      }
    }

    if (actorNorm) {
      const castHit = castNames.some(
        (cn) => cn.includes(actorNorm) || fuzzySimilarity(actorNorm, cn) >= 0.78
      );
      if (castHit) score += 75;
      else if (hasWordMatch(synNorm, actorNorm) || hasWordMatch(titleNorm, actorNorm)) score += 28;
      else return 0;
    }

    if (qNorm) {
      const titleScore = computeTitleRelevanceScore(qNorm, titleNorm, origNorm, strictMatch);
      if (titleScore === 0) return 0;
      score += titleScore;
    }

    if (!qNorm && !genreNorm && !actorNorm) {
      score += 10;
    }

    // Ranking boost
    if (opts.sortBy === 'latest') {
      const yearNum = parseInt(item.year || '0', 10) || 0;
      score += Math.min(25, Math.max(0, yearNum - 2005));
      if (item.updatedAt) score += 4;
    } else if (opts.sortBy === 'rating' || !opts.sortBy) {
      score += (item.rating || 0) * 1.4;
    }
    if (item.posterUrl) score += 3;
    return score;
  };

  let scoredItems = basePool
    .map((item) => ({ item, score: scoreItem(item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => {
      if (opts.sortBy === 'latest') {
        const ya = parseInt(a.item.year || '0', 10) || 0;
        const yb = parseInt(b.item.year || '0', 10) || 0;
        if (yb !== ya) return yb - ya;
      }
      return b.score - a.score;
    })
    .map((x) => vodToBrainItem(x.item));

  let scored = dedupeBrainItems(scoredItems).slice(0, limit);

  // If query gave few hits locally, try live Worker edge search — AND apply the EXACT same strict filter!
  if (qNorm && scored.length < Math.min(3, limit) && !actorNorm) {
    try {
      const edgeItems = await Promise.race([
        searchWorkerEdge(opts.query || qNorm),
        new Promise<VodItem[]>((resolve) => setTimeout(() => resolve([]), 3500)),
      ]);
      const extraCandidates: Array<{ item: BrainContentItem; score: number }> = [];
      for (const item of edgeItems) {
        const isAdultItem = Boolean(item.isAdult || item.ageRating === '18+');
        if (!includeAdult && isAdultItem) continue;
        if (opts.contentType === 'adult' && !isAdultItem) continue;
        if (
          opts.contentType &&
          opts.contentType !== 'all' &&
          opts.contentType !== 'adult' &&
          item.contentType !== opts.contentType
        ) {
          continue;
        }
        const s = scoreItem(item);
        if (s > 0) {
          extraCandidates.push({ item: vodToBrainItem(item), score: s });
        }
      }
      extraCandidates.sort((a, b) => b.score - a.score);
      scored = dedupeBrainItems([...scored, ...extraCandidates.map((x) => x.item)]).slice(0, limit);
    } catch {
      // Keep local hits cleanly
    }
  }

  // Also check cached Firebase items with the SAME strict genre/title match
  if (scored.length < limit) {
    const fbPool = [
      ...neliAiKnowledge.getMovies(),
      ...neliAiKnowledge.getSeries(),
    ];
    const fbCandidates: Array<{ item: BrainContentItem; score: number }> = [];
    for (const fb of fbPool) {
      const mappedType = fb.type === 'series' ? 'series' : 'movie';
      if (opts.contentType && opts.contentType !== 'all' && mappedType !== opts.contentType) continue;
      const fbTitle = normalizeText(fb.title);
      const fbGenres = normalizeText((fb.genres || []).join(' '));
      if (genreNorm && !matchesGenreStrict(fbGenres, mappedType, genreNorm)) continue;
      let s = 10;
      if (qNorm) {
        s = computeTitleRelevanceScore(qNorm, fbTitle, '', strictMatch);
        if (s === 0) continue;
      }
      if (opts.sortBy === 'latest' && fb.year) {
        s += Math.min(25, Math.max(0, Number(fb.year) - 2005));
      } else {
        s += (fb.rating || 0) * 1.4;
      }
      fbCandidates.push({
        score: s,
        item: {
          id: fb.id,
          contentType: mappedType,
          title: fb.title,
          subtitle: [fb.year, fb.genres?.slice(0, 2).join(' · ')].filter(Boolean).join(' · '),
          posterUrl: fb.posterPath,
          genres: fb.genres,
          year: fb.year ? String(fb.year) : undefined,
          rating: fb.rating || undefined,
          route: `/vod/${encodeURIComponent(fb.id)}`,
          source: 'firebase',
        },
      });
    }
    fbCandidates.sort((a, b) => b.score - a.score);
    scored = dedupeBrainItems([...scored, ...fbCandidates.map((x) => x.item)]).slice(0, limit);
  }

  return dedupeBrainItems(scored).slice(0, limit);
}

// ── Parameter Validator (NO eval / NO Function) ─────────────────────────────

export function validateCommandParams(
  def: CommandDefinition,
  rawParams: Record<string, unknown>
): BrainValidationResult {
  const errors: string[] = [];
  const sanitizedParams: Record<string, unknown> = {};

  for (const rule of def.paramsSchema) {
    const rawVal = rawParams[rule.name];
    if (rawVal === undefined || rawVal === null || rawVal === '') {
      if (rule.required) {
        errors.push(`Missing required parameter "${rule.name}".`);
      }
      continue;
    }

    if (rule.type === 'string') {
      if (typeof rawVal !== 'string') {
        errors.push(`Parameter "${rule.name}" must be a string.`);
        continue;
      }
      const trimmed = rawVal.trim().slice(0, rule.maxLength ?? 160);
      if (rule.required && !trimmed) {
        errors.push(`Parameter "${rule.name}" cannot be empty.`);
        continue;
      }
      sanitizedParams[rule.name] = trimmed;
    } else if (rule.type === 'number') {
      const n = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(n)) {
        errors.push(`Parameter "${rule.name}" must be a valid number.`);
        continue;
      }
      if (rule.min !== undefined && n < rule.min) {
        errors.push(`Parameter "${rule.name}" must be >= ${rule.min}.`);
        continue;
      }
      if (rule.max !== undefined && n > rule.max) {
        errors.push(`Parameter "${rule.name}" must be <= ${rule.max}.`);
        continue;
      }
      sanitizedParams[rule.name] = n;
    } else if (rule.type === 'boolean') {
      if (typeof rawVal !== 'boolean') {
        errors.push(`Parameter "${rule.name}" must be a boolean.`);
        continue;
      }
      sanitizedParams[rule.name] = rawVal;
    } else if (rule.type === 'enum') {
      const str = String(rawVal).trim();
      if (!rule.enumValues || !rule.enumValues.includes(str)) {
        errors.push(
          `Parameter "${rule.name}" must be one of: ${(rule.enumValues || []).join(', ')}.`
        );
        continue;
      }
      sanitizedParams[rule.name] = str;
    }
  }

  return { valid: errors.length === 0, errors, sanitizedParams };
}

// ── Helper to build simple navigation commands ──────────────────────────────

function makeNavCommand(cfg: {
  id: string;
  name: string;
  tab: string;
  route: string;
  labelSw: string;
  labelEn: string;
  description: string;
  examples: string[];
}): CommandDefinition {
  return {
    id: cfg.id,
    name: cfg.name,
    intent: cfg.name,
    category: 'navigation',
    description: cfg.description,
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: cfg.examples,
    execute: async (_params, ctx) => {
      ctx.currentScreen = cfg.tab;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimefungua ${cfg.labelSw}.`,
        messageEn: `Opening ${cfg.labelEn}.`,
        clientAction: { type: 'NAVIGATE', tab: cfg.tab, route: cfg.route },
      };
    },
  };
}

// ── Central Extensible Command Registry ─────────────────────────────────────

const COMMAND_DEFINITIONS: CommandDefinition[] = [
  // Navigation
  makeNavCommand({
    id: 'nav.home',
    name: 'OPEN_HOME',
    tab: 'home',
    route: '/',
    labelSw: 'ukurasa wa nyumbani',
    labelEn: 'Home',
    description: 'Open the NeliTv home page with Live TV and featured channels.',
    examples: ['Open Home', 'Fungua nyumbani'],
  }),
  makeNavCommand({
    id: 'nav.movies',
    name: 'OPEN_MOVIES',
    tab: 'movies',
    route: '/movies',
    labelSw: 'sehemu ya Movies',
    labelEn: 'Movies',
    description: 'Open the standalone Movies catalog.',
    examples: ['Fungua movies', 'Open movies'],
  }),
  makeNavCommand({
    id: 'nav.series',
    name: 'OPEN_SERIES',
    tab: 'series',
    route: '/series',
    labelSw: 'sehemu ya Series',
    labelEn: 'Series',
    description: 'Open the standalone Series & K-Dramas catalog.',
    examples: ['Fungua series', 'Open series'],
  }),
  makeNavCommand({
    id: 'nav.live_tv',
    name: 'OPEN_LIVE_TV',
    tab: 'home',
    route: '/',
    labelSw: 'Live TV',
    labelEn: 'Live TV',
    description: 'Open Live TV channels section on NeliTv.',
    examples: ['Open Live TV', 'Fungua Live TV'],
  }),
  makeNavCommand({
    id: 'nav.short_tv',
    name: 'OPEN_SHORT_TV',
    tab: 'shorts',
    route: '/shorts',
    labelSw: 'Short TV / Dramas',
    labelEn: 'Short TV',
    description: 'Open vertical Short Dramas feed.',
    examples: ['Open Short TV', 'Fungua shorts'],
  }),
  makeNavCommand({
    id: 'nav.anime',
    name: 'OPEN_ANIME',
    tab: 'anime',
    route: '/anime',
    labelSw: 'Anime & Animation',
    labelEn: 'Anime',
    description: 'Open the Anime & Animation catalog.',
    examples: ['Open anime', 'Fungua katuni'],
  }),
  {
    id: 'nav.midnight',
    name: 'OPEN_MIDNIGHT',
    intent: 'OPEN_MIDNIGHT',
    category: 'navigation',
    description: 'Open Midnight (18+) section after client-side age gate confirmation.',
    supportStatus: 'partial',
    supportNote: 'Requires 18+ age verification confirmation on the device before unlocking.',
    permission: 'age_gated',
    paramsSchema: [],
    examples: ['Open Midnight', 'Fungua 18+'],
    execute: async (_params, _ctx, opts) => {
      if (!opts.ageVerified) {
        return {
          executed: true,
          success: true,
          supportStatus: 'partial',
          messageSw: 'Sehemu ya Midnight (18+) inahitaji uthibitisho wa umri kwanza. Nimefungua dirisha la uthibitisho.',
          messageEn: 'Midnight (18+) requires age confirmation first. Opening the age verification prompt.',
          clientAction: { type: 'OPEN_AGE_GATE', tab: 'midnight', route: '/midnight' },
          data: { note: 'Age verification required before Midnight unlocks.' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Nimefungua sehemu ya Midnight (18+).',
        messageEn: 'Opening Midnight (18+).',
        clientAction: { type: 'NAVIGATE', tab: 'midnight', route: '/midnight' },
      };
    },
  },
  makeNavCommand({
    id: 'nav.search',
    name: 'OPEN_SEARCH',
    tab: 'search',
    route: '/search',
    labelSw: 'ukurasa wa Search',
    labelEn: 'Search',
    description: 'Open Global Search across Movies, Series, Shorts, Anime, and Live TV.',
    examples: ['Open search', 'Fungua search'],
  }),
  makeNavCommand({
    id: 'nav.downloads',
    name: 'OPEN_DOWNLOADS',
    tab: 'download',
    route: '/download',
    labelSw: 'ukurasa wa Downloads / APK',
    labelEn: 'Downloads',
    description: 'Open the official NeliTv Android & Smart TV APK download page.',
    examples: ['Open downloads', 'Fungua download'],
  }),
  makeNavCommand({
    id: 'nav.profile',
    name: 'OPEN_PROFILE',
    tab: 'account',
    route: '/account',
    labelSw: 'akaunti / Profile yako',
    labelEn: 'Profile / Account',
    description: 'Open the user account and profile page.',
    examples: ['Open profile', 'Fungua akaunti'],
  }),
  {
    id: 'nav.library',
    name: 'OPEN_LIBRARY',
    intent: 'OPEN_LIBRARY',
    category: 'navigation',
    description: 'Saved/Liked items library.',
    supportStatus: 'partial',
    supportNote: 'No dedicated /library page exists yet. Saved & liked titles are stored locally on your device from each watch page.',
    permission: 'public',
    paramsSchema: [],
    examples: ['Open library', 'Fungua zilizohifadhiwa'],
    execute: async () => ({
      executed: true,
      success: true,
      supportStatus: 'partial',
      messageSw: 'Bado hakuna ukurasa maalum wa Library. Unaweza kuhifadhi na ku-like video ukiwa kwenye ukurasa wa kutazama (zinahifadhiwa kwenye kifaa chako). Nimefungua Search ili utafute haraka.',
      messageEn: 'There is no dedicated Library page yet. Saved and liked titles are stored locally on your device from the watch page. Opening Search for quick access.',
      clientAction: { type: 'NAVIGATE', tab: 'search', route: '/search' },
      data: { note: 'No dedicated /library route implemented yet.' },
    }),
  },
  {
    id: 'nav.watch_history',
    name: 'OPEN_WATCH_HISTORY',
    intent: 'OPEN_WATCH_HISTORY',
    category: 'navigation',
    description: 'Watch history and continue-watching list.',
    supportStatus: 'partial',
    supportNote: 'No dedicated /history page exists yet. Recent playback is stored locally and can be resumed with "Endelea nilipoishia".',
    permission: 'public',
    paramsSchema: [],
    examples: ['Open watch history', 'Fungua historia'],
    execute: async (_params, ctx) => {
      const items: BrainContentItem[] = ctx.continueWatching.map((c) => ({
        id: c.id,
        contentType: c.contentType,
        title: c.title,
        subtitle: c.episodeNumber ? `Episode ${c.episodeNumber}` : c.contentType,
        posterUrl: c.posterUrl,
        slug: c.slug,
        route: c.contentType === 'channel' ? `/${c.slug || ''}` : `/vod/${encodeURIComponent(c.id)}/play`,
        source: c.contentType === 'channel' ? 'live_channel' : 'vod',
      }));
      if (items.length > 0) {
        ctx.lastSearchResults = items;
        return {
          executed: true,
          success: true,
          supportStatus: 'partial',
          messageSw: `Bado hakuna ukurasa maalum wa Historia, lakini nimepata vitu ${items.length} ulivyotazama hivi karibuni. Sema "Endelea nilipoishia" au "ya kwanza" kuendelea.`,
          messageEn: `There is no dedicated History page yet, but I found ${items.length} recently watched item(s). Say "Continue watching" or "first one" to resume.`,
          data: { results: items, totalFound: items.length, note: 'Stored in browser localStorage.' },
          clientAction: { type: 'NONE' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'partial',
        messageSw: 'Bado hakuna ukurasa maalum wa Historia na huna video ulizotazama hivi karibuni kwenye kifaa hiki.',
        messageEn: 'There is no dedicated History page yet, and no recent watch history was found on this device.',
        data: { note: 'No dedicated /history route implemented yet.' },
        clientAction: { type: 'NONE' },
      };
    },
  },

  // Content Discovery
  {
    id: 'discovery.search_content',
    name: 'SEARCH_CONTENT',
    intent: 'SEARCH_CONTENT',
    category: 'discovery',
    description: 'Search Movies, Series, Shorts, Anime, and Live TV channels.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Search keyword or title.' },
      { name: 'genre', type: 'string', required: false, maxLength: 40, description: 'Optional genre filter.' },
      { name: 'sortBy', type: 'enum', enumValues: ['latest', 'popular', 'rating'], required: false, description: 'Optional sort order.' },
      { name: 'limit', type: 'number', required: false, min: 1, max: 20, description: 'Optional max results count.' },
    ],
    examples: ['Tafuta Spider-Man', 'Search Batman'],
    execute: async (params, ctx, opts) => {
      const query = String(params.query || '');
      const genre = params.genre ? String(params.genre) : undefined;
      const sortBy = params.sortBy as 'latest' | 'popular' | 'rating' | undefined;
      const limit = typeof params.limit === 'number' ? params.limit : 8;
      const qLower = query.toLowerCase();
      const wantsAdult = /\b(adult|18\+|midnight|wakubwa|xxx)\b/i.test(qLower);
      const wantsShort = /\b(short\s*drama|short\s*tv|shorts?)\b/i.test(qLower);
      const wantsAnime = /\b(anime|katuni|animations?|cartoons?)\b/i.test(qLower);
      const inferredType = wantsAdult
        ? 'adult'
        : wantsShort
        ? 'short_drama'
        : wantsAnime
        ? 'anime'
        : 'all';

      const [vodHits, liveHits] = await Promise.all([
        searchVodCatalogReal({
          query: wantsAdult && /^(adult|18\+|midnight|wakubwa)$/i.test(qLower.trim()) ? '' : query,
          contentType: inferredType,
          genre,
          sortBy,
          limit,
          allowAdult: wantsAdult && Boolean(opts?.ageVerified || wantsAdult),
        }),
        Promise.resolve(query && !wantsAdult ? searchLiveChannelsLocal(query, 3) : []),
      ]);
      const combined = dedupeBrainItems([...liveHits, ...vodHits]).slice(0, limit);
      ctx.lastSearchQuery = query || genre || null;
      ctx.lastSearchContentType = 'all';
      ctx.lastSearchGenre = genre || null;
      ctx.lastSearchResults = combined;
      if (combined.length > 0) ctx.selectedContent = combined[0];

      if (combined.length === 0) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Sijapata matokeo ya "${query || genre || ''}". Nimefungua ukurasa wa Search ili ujaribu jina lingine.`,
          messageEn: `I found no matches for "${query || genre || ''}". Opening Search so you can try another keyword.`,
          data: { results: [], totalFound: 0 },
          clientAction: { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(query)}`, query, scope: 'all' },
        };
      }

      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimepata matokeo ${combined.length} kwa "${query || genre}". Ya kwanza ni "${combined[0].title}". Sema "ya kwanza" ili kuifungua.`,
        messageEn: `Found ${combined.length} result(s) for "${query || genre}". The first is "${combined[0].title}". Say "first one" to open it.`,
        data: { results: combined, totalFound: combined.length, selectedItem: combined[0] },
        clientAction: { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(query)}`, query, scope: 'all' },
      };
    },
  },
  {
    id: 'discovery.search_movie',
    name: 'SEARCH_MOVIE',
    intent: 'SEARCH_MOVIE',
    category: 'discovery',
    description: 'Search Movies by title, genre, or latest releases.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Movie title keyword.' },
      { name: 'genre', type: 'string', required: false, maxLength: 40, description: 'Movie genre (e.g. action, comedy).' },
      { name: 'sortBy', type: 'enum', enumValues: ['latest', 'popular', 'rating'], required: false, description: 'Sort order.' },
      { name: 'limit', type: 'number', required: false, min: 1, max: 20, description: 'Optional max results count.' },
    ],
    examples: ['Nataka kuangalia action movies', 'Movie za comedy'],
    execute: async (params, ctx) => {
      const query = params.query ? String(params.query) : undefined;
      const genre = params.genre ? String(params.genre) : undefined;
      const sortBy = params.sortBy as 'latest' | 'popular' | 'rating' | undefined;
      const limit = typeof params.limit === 'number' ? params.limit : 8;

      const results = await searchVodCatalogReal({
        contentType: 'movie',
        query,
        genre,
        sortBy,
        limit,
      });
      ctx.lastSearchQuery = query || genre || null;
      ctx.lastSearchContentType = 'movie';
      ctx.lastSearchGenre = genre || null;
      ctx.lastSearchResults = results;
      if (results[0]) ctx.selectedContent = results[0];

      const label = [genre, query].filter(Boolean).join(' ') || 'movies';
      if (results.length === 0) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Sijapata movie za "${label}" kwenye katalogi ya sasa. Nimefungua sehemu ya Movies.`,
          messageEn: `I couldn't find "${label}" movies right now. Opening the Movies section.`,
          data: { results: [], totalFound: 0 },
          clientAction: { type: 'NAVIGATE', tab: 'movies', route: '/movies', genre },
        };
      }

      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimepata movie ${results.length} za ${label}. Ya kwanza ni "${results[0].title}". Sema "ya kwanza" ili kuicheza.`,
        messageEn: `Found ${results.length} ${label} movie(s). Top match: "${results[0].title}". Say "first one" to watch it.`,
        data: { results, totalFound: results.length, selectedItem: results[0] },
        clientAction: query
          ? { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(query)}&scope=movie`, query, scope: 'movie', genre }
          : { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(genre || '')}&scope=movie`, query: genre || '', scope: 'movie', genre },
      };
    },
  },
  {
    id: 'discovery.search_series',
    name: 'SEARCH_SERIES',
    intent: 'SEARCH_SERIES',
    category: 'discovery',
    description: 'Search Series & K-Dramas by title, genre, or latest releases.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Series title keyword.' },
      { name: 'genre', type: 'string', required: false, maxLength: 40, description: 'Optional genre.' },
      { name: 'sortBy', type: 'enum', enumValues: ['latest', 'popular', 'rating'], required: false, description: 'Sort order.' },
      { name: 'limit', type: 'number', required: false, min: 1, max: 20, description: 'Optional max results count.' },
    ],
    examples: ['Nipe series mpya', 'Search comedy series'],
    execute: async (params, ctx) => {
      const query = params.query ? String(params.query) : undefined;
      const genre = params.genre ? String(params.genre) : undefined;
      const sortBy = (params.sortBy as 'latest' | 'popular' | 'rating' | undefined) || 'latest';
      const limit = typeof params.limit === 'number' ? params.limit : 8;

      const results = await searchVodCatalogReal({
        contentType: 'series',
        query,
        genre,
        sortBy,
        limit,
      });
      ctx.lastSearchQuery = query || genre || 'latest series';
      ctx.lastSearchContentType = 'series';
      ctx.lastSearchGenre = genre || null;
      ctx.lastSearchResults = results;
      if (results[0]) ctx.selectedContent = results[0];

      if (results.length === 0) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Sijapata series zinazolingana kwa sasa. Nimefungua ukurasa wa Series.',
          messageEn: 'No matching series found right now. Opening the Series section.',
          data: { results: [], totalFound: 0 },
          clientAction: { type: 'NAVIGATE', tab: 'series', route: '/series' },
        };
      }

      const sortWordSw = sortBy === 'latest' ? 'mpya' : '';
      const sortWordEn = sortBy === 'latest' ? 'latest ' : '';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimepata series ${sortWordSw} ${results.length}. Ya kwanza ni "${results[0].title}". Sema "ya kwanza" ili kuifungua.`,
        messageEn: `Found ${results.length} ${sortWordEn}series. First pick: "${results[0].title}". Say "first one" to open it.`,
        data: { results, totalFound: results.length, selectedItem: results[0] },
        clientAction: query
          ? { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(query)}&scope=series`, query, scope: 'series', sortBy }
          : { type: 'NAVIGATE', tab: 'series', route: '/series', sortBy },
      };
    },
  },
  {
    id: 'discovery.search_actor',
    name: 'SEARCH_ACTOR',
    intent: 'SEARCH_ACTOR',
    category: 'discovery',
    description: 'Search movies and series featuring a specific actor/cast member.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'actor', type: 'string', required: true, maxLength: 80, description: 'Actor or actress name.' },
    ],
    examples: ['Tafuta movie za Tom Cruise', 'Actor Keanu Reeves'],
    execute: async (params, ctx) => {
      const actor = String(params.actor);
      const results = await searchVodCatalogReal({ actor, limit: 8 });
      ctx.lastSearchQuery = actor;
      ctx.lastSearchResults = results;
      if (results[0]) ctx.selectedContent = results[0];

      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: results.length > 0
          ? `Nimepata filamu ${results.length} zinazohusiana na ${actor}.`
          : `Sijapata filamu za "${actor}" kwenye katalogi ya sasa (baadhi ya majina hayana cast metadata bado).`,
        messageEn: results.length > 0
          ? `Found ${results.length} title(s) featuring ${actor}.`
          : `No titles matched actor "${actor}" in the currently loaded cast metadata.`,
        data: { results, totalFound: results.length },
        clientAction: { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(actor)}`, query: actor, scope: 'all' },
      };
    },
  },
  {
    id: 'discovery.search_genre',
    name: 'SEARCH_GENRE',
    intent: 'SEARCH_GENRE',
    category: 'discovery',
    description: 'Filter Movies & Series by genre.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'genre', type: 'string', required: true, maxLength: 40, description: 'Genre name.' },
      { name: 'sortBy', type: 'enum', enumValues: ['latest', 'popular', 'rating'], required: false, description: 'Optional sort order.' },
      { name: 'limit', type: 'number', required: false, min: 1, max: 20, description: 'Optional max results count.' },
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Optional extra title filter.' },
    ],
    examples: ['Action', 'Horror', 'Vichekesho', 'I need 5 new animations'],
    execute: async (params, ctx) => {
      const genre = String(params.genre);
      const sortBy = params.sortBy as 'latest' | 'popular' | 'rating' | undefined;
      const limit = typeof params.limit === 'number' ? params.limit : 8;
      const query = params.query ? String(params.query) : undefined;
      const results = await searchVodCatalogReal({ genre, query, sortBy, limit });
      ctx.lastSearchGenre = genre;
      ctx.lastSearchResults = results;
      if (results[0]) ctx.selectedContent = results[0];

      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: results.length > 0
          ? `Nimepata maudhui ${results.length} ya aina ya ${genre}${sortBy === 'latest' ? ' mapya' : ''}. Ya kwanza ni "${results[0].title}".`
          : `Sijapata maudhui ya aina ya ${genre} kwa sasa.`,
        messageEn: results.length > 0
          ? `Found ${results.length} ${sortBy === 'latest' ? 'new ' : ''}${genre} title(s). Top match: "${results[0].title}".`
          : `No ${genre} titles found right now.`,
        data: { results, totalFound: results.length, selectedItem: results[0] },
        clientAction: { type: 'SEARCH', tab: 'search', route: `/search?q=${encodeURIComponent(genre)}`, query: genre, scope: 'all', genre, sortBy },
      };
    },
  },
  {
    id: 'discovery.search_channel',
    name: 'SEARCH_CHANNEL',
    intent: 'SEARCH_CHANNEL',
    category: 'discovery',
    description: 'Find and open a Live TV channel by name (supports fuzzy matching).',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'query', type: 'string', required: true, maxLength: 80, description: 'Channel name.' },
    ],
    examples: ['Open Azam Sport 1', 'Fungua Sinema Zetu'],
    execute: async (params, ctx) => {
      const query = String(params.query);
      const matches = searchLiveChannelsLocal(query, 5);
      ctx.lastSearchQuery = query;
      ctx.lastSearchContentType = 'channel';
      ctx.lastSearchResults = matches;

      if (matches.length === 0) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Sijapata kituo kinacholingana na "${query}".`,
          messageEn: `I couldn't find a Live TV channel matching "${query}".`,
          data: { results: [], totalFound: 0 },
          clientAction: { type: 'NAVIGATE', tab: 'search', route: `/search?q=${encodeURIComponent(query)}&scope=livetv` },
        };
      }

      const top = matches[0];
      ctx.selectedContent = top;
      ctx.currentChannelId = top.id;
      ctx.currentScreen = 'watch';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Ninafungua kituo cha ${top.title}.`,
        messageEn: `Opening ${top.title} live.`,
        data: { results: matches, selectedItem: top, totalFound: matches.length },
        clientAction: {
          type: 'PLAY_CHANNEL',
          tab: 'watch',
          channelId: top.id,
          channelSlug: top.slug,
          route: `/${top.slug}`,
          item: top,
        },
      };
    },
  },
  {
    id: 'discovery.details',
    name: 'GET_CONTENT_DETAILS',
    intent: 'GET_CONTENT_DETAILS',
    category: 'discovery',
    description: 'Get details for a title or the last selected result.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Optional title.' },
    ],
    examples: ['Tell me about this movie', 'Maelezo ya hii'],
    execute: async (params, ctx) => {
      let target = ctx.selectedContent;
      if (params.query) {
        const hits = await searchVodCatalogReal({ query: String(params.query), limit: 3 });
        if (hits[0]) {
          target = hits[0];
          ctx.selectedContent = target;
          ctx.lastSearchResults = hits;
        }
      }
      if (!target) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Tafadhali chagua au tafuta filamu/tamthilia kwanza ili nikupe maelezo yake.',
          messageEn: 'Please search or select a title first so I can show its details.',
          clientAction: { type: 'NONE' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `${target.title}${target.year ? ` (${target.year})` : ''}${target.rating ? ` · Rating ${target.rating.toFixed(1)}` : ''}. Ninafungua ukurasa wa maelezo.`,
        messageEn: `${target.title}${target.year ? ` (${target.year})` : ''}${target.rating ? ` · Rating ${target.rating.toFixed(1)}` : ''}. Opening details page.`,
        data: { selectedItem: target, results: [target] },
        clientAction: target.contentType === 'channel'
          ? { type: 'PLAY_CHANNEL', channelId: target.id, channelSlug: target.slug, item: target }
          : { type: 'OPEN_VOD_DETAILS', item: target, route: target.route },
      };
    },
  },
  {
    id: 'discovery.recommendations',
    name: 'GET_RECOMMENDATIONS',
    intent: 'GET_RECOMMENDATIONS',
    category: 'discovery',
    description: 'Recommend top-rated Movies or Series from the NeliTv catalog.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'contentType', type: 'enum', enumValues: ['all', 'movie', 'series', 'short_drama', 'anime'], required: false, description: 'Content category.' },
      { name: 'genre', type: 'string', required: false, maxLength: 40, description: 'Optional genre.' },
    ],
    examples: ['Recommend a movie', 'Nipendekezee series'],
    execute: async (params, ctx) => {
      const contentType = (params.contentType as 'all' | 'movie' | 'series' | undefined) || 'all';
      const genre = params.genre ? String(params.genre) : undefined;
      const results = await searchVodCatalogReal({ contentType, genre, sortBy: 'rating', limit: 6 });
      ctx.lastSearchResults = results;
      if (results[0]) ctx.selectedContent = results[0];

      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: results.length > 0
          ? `Ninakupendekezea "${results[0].title}"${results[1] ? ` au "${results[1].title}"` : ''}. Sema "ya kwanza" ili kuifungua.`
          : 'Katalogi bado inapakia. Jaribu tena baada ya sekunde chache.',
        messageEn: results.length > 0
          ? `I recommend "${results[0].title}"${results[1] ? ` or "${results[1].title}"` : ''}. Say "first one" to open it.`
          : 'The catalog is still loading. Please try again shortly.',
        data: { results, totalFound: results.length },
        clientAction: { type: 'NONE' },
      };
    },
  },

  // Playback Controls
  {
    id: 'playback.play_content',
    name: 'PLAY_CONTENT',
    intent: 'PLAY_CONTENT',
    category: 'playback',
    description: 'Play a movie, series, channel, or select an item from the last search results by ordinal.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'ordinal', type: 'number', required: false, min: 1, max: 20, description: '1-based index in last search results.' },
      { name: 'query', type: 'string', required: false, maxLength: 120, description: 'Title or channel name.' },
    ],
    examples: ['Nipe matokeo ya kwanza', 'First one', 'Play Spider-Man'],
    execute: async (params, ctx) => {
      if (typeof params.ordinal === 'number') {
        const idx = params.ordinal - 1;
        let item = ctx.lastSearchResults[idx];
        // Fallback to visible on-screen items reported by NeliPlay Mobile/TV/PC app
        if (!item && ctx.uiSnapshot?.onScreenItems?.[idx]) {
          const vis = ctx.uiSnapshot.onScreenItems[idx];
          const isChan = vis.type === 'channel' || vis.type === 'live';
          item = {
            id: vis.id || `screen_item_${idx + 1}`,
            contentType: isChan ? 'channel' : vis.type === 'series' ? 'series' : vis.type === 'short_drama' ? 'short_drama' : vis.type === 'anime' ? 'anime' : 'movie',
            title: vis.title,
            route: isChan ? `/${vis.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : `/vod/${encodeURIComponent(vis.id || vis.title)}/play`,
            source: isChan ? 'live_channel' : 'vod',
          };
        }
        if (!item) {
          const available = Math.max(ctx.lastSearchResults.length, ctx.uiSnapshot?.onScreenItems?.length || 0);
          return {
            executed: false,
            success: false,
            supportStatus: 'supported',
            messageSw: `Sina matokeo namba ${params.ordinal}. Vitu vilivyopo ni ${available}.`,
            messageEn: `Item #${params.ordinal} is not available. There are ${available} item(s) available.`,
            error: 'Ordinal out of range for lastSearchResults and onScreenItems.',
            clientAction: { type: 'NONE' },
          };
        }
        ctx.selectedContent = item;
        if (item.contentType === 'channel') {
          ctx.currentChannelId = item.id;
          ctx.currentScreen = 'live_tv';
          return {
            executed: true,
            success: true,
            supportStatus: 'supported',
            messageSw: `Ninafungua "${item.title}" sasa.`,
            messageEn: `Opening "${item.title}" now.`,
            data: { selectedItem: item, results: [item] },
            clientAction: { type: 'PLAY_CHANNEL', channelId: item.id, channelSlug: item.slug, route: item.route, item, index: params.ordinal },
          };
        }
        ctx.currentScreen = 'vod-watch';
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Ninafungua na kucheza "${item.title}".`,
          messageEn: `Opening and playing "${item.title}".`,
          data: { selectedItem: item, results: [item] },
          clientAction: { type: 'PLAY_VOD', item, route: `/vod/${encodeURIComponent(item.id)}/play`, index: params.ordinal },
        };
      }

      const query = String(params.query || '');
      if (!query && ctx.selectedContent) {
        const item = ctx.selectedContent;
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Ninacheza "${item.title}".`,
          messageEn: `Playing "${item.title}".`,
          data: { selectedItem: item },
          clientAction: item.contentType === 'channel'
            ? { type: 'PLAY_CHANNEL', channelId: item.id, channelSlug: item.slug, item }
            : { type: 'PLAY_VOD', item, route: `/vod/${encodeURIComponent(item.id)}/play` },
        };
      }

      const live = searchLiveChannelsLocal(query, 2);
      if (live.length > 0 && fuzzySimilarity(normalizeText(query), normalizeText(live[0].title)) >= 0.75) {
        ctx.selectedContent = live[0];
        ctx.lastSearchResults = live;
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Ninafungua "${live[0].title}".`,
          messageEn: `Opening "${live[0].title}".`,
          data: { selectedItem: live[0], results: live },
          clientAction: { type: 'PLAY_CHANNEL', channelId: live[0].id, channelSlug: live[0].slug, item: live[0] },
        };
      }

      const vodHits = await searchVodCatalogReal({ query, limit: 6, strictMatch: true });
      if (vodHits.length > 0) {
        ctx.lastSearchResults = vodHits;
        ctx.selectedContent = vodHits[0];
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Ninacheza "${vodHits[0].title}".`,
          messageEn: `Playing "${vodHits[0].title}".`,
          data: { selectedItem: vodHits[0], results: vodHits },
          clientAction: { type: 'PLAY_VOD', item: vodHits[0], route: `/vod/${encodeURIComponent(vodHits[0].id)}/play` },
        };
      }

      return {
        executed: true,
        success: false,
        supportStatus: 'supported',
        messageSw: `Sijapata "${query}" kwenye katalogi ya sasa. Jaribu jina kamili au tafuta kitu kingine.`,
        messageEn: `I couldn't find "${query}" in the current catalog. Try a different title or check spelling.`,
        error: 'No high-confidence matching content found.',
        data: { results: [], totalFound: 0 },
        clientAction: { type: 'NONE' },
      };
    },
  },
  {
    id: 'playback.continue_watching',
    name: 'CONTINUE_WATCHING',
    intent: 'CONTINUE_WATCHING',
    category: 'playback',
    description: 'Resume the most recently watched movie, series, or live channel from local watch history.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Endelea nilipoishia', 'Continue watching'],
    execute: async (_params, ctx) => {
      const latest = ctx.continueWatching[0];
      if (!latest) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Bado huna video ya kuendelea nayo kwenye kifaa hiki. Tafuta filamu au fungua Live TV kuanza.',
          messageEn: 'There is no recent playback saved on this device yet. Search for a movie or open Live TV to start watching.',
          data: { note: 'Client continue-watching history is currently empty.' },
          clientAction: { type: 'CONTINUE_WATCHING' },
        };
      }
      const item: BrainContentItem = {
        id: latest.id,
        contentType: latest.contentType,
        title: latest.title,
        posterUrl: latest.posterUrl,
        slug: latest.slug,
        route: latest.contentType === 'channel'
          ? `/${latest.slug || ''}`
          : `/vod/${encodeURIComponent(latest.id)}/play`,
        source: latest.contentType === 'channel' ? 'live_channel' : 'vod',
      };
      ctx.selectedContent = item;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Naendelea na "${latest.title}" pale ulipoishia.`,
        messageEn: `Resuming "${latest.title}" where you left off.`,
        data: { selectedItem: item },
        clientAction: latest.contentType === 'channel'
          ? { type: 'PLAY_CHANNEL', channelId: latest.id, channelSlug: latest.slug, item }
          : { type: 'CONTINUE_WATCHING', item, route: item.route },
      };
    },
  },
  {
    id: 'playback.pause',
    name: 'PAUSE_PLAYBACK',
    intent: 'PAUSE_PLAYBACK',
    category: 'playback',
    description: 'Pause the active video player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Pause', 'Simamisha'],
    execute: async (_params, ctx) => {
      if (ctx.playbackState) ctx.playbackState.paused = true;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Video imesimamishwa.',
        messageEn: 'Playback paused.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'PAUSE' },
      };
    },
  },
  {
    id: 'playback.resume',
    name: 'RESUME_PLAYBACK',
    intent: 'RESUME_PLAYBACK',
    category: 'playback',
    description: 'Resume the active video player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Resume', 'Endelea'],
    execute: async (_params, ctx) => {
      if (ctx.playbackState) ctx.playbackState.paused = false;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Video inaendelea kucheza.',
        messageEn: 'Playback resumed.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'PLAY' },
      };
    },
  },
  {
    id: 'playback.stop',
    name: 'STOP_PLAYBACK',
    intent: 'STOP_PLAYBACK',
    category: 'playback',
    description: 'Stop current video playback and exit player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Stop', 'Funga video'],
    execute: async (_params, ctx) => {
      if (ctx.playbackState) ctx.playbackState.active = false;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Nimesimamisha na kufunga video.',
        messageEn: 'Playback stopped.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'STOP' },
      };
    },
  },
  {
    id: 'playback.next_episode',
    name: 'NEXT_EPISODE',
    intent: 'NEXT_EPISODE',
    category: 'playback',
    description: 'Switch to the next episode of the currently playing series.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Next episode', 'Episode inayofuata'],
    execute: async () => ({
      executed: true,
      success: true,
      supportStatus: 'supported',
      messageSw: 'Nabadilisha kwenda episode inayofuata.',
      messageEn: 'Switching to the next episode.',
      clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'NEXT_EPISODE' },
    }),
  },
  {
    id: 'playback.prev_episode',
    name: 'PREVIOUS_EPISODE',
    intent: 'PREVIOUS_EPISODE',
    category: 'playback',
    description: 'Switch to the previous episode of the currently playing series.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Previous episode', 'Episode iliyopita'],
    execute: async () => ({
      executed: true,
      success: true,
      supportStatus: 'supported',
      messageSw: 'Narudi kwenye episode iliyopita.',
      messageEn: 'Going back to the previous episode.',
      clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'PREVIOUS_EPISODE' },
    }),
  },
  {
    id: 'playback.select_episode',
    name: 'SELECT_EPISODE',
    intent: 'SELECT_EPISODE',
    category: 'playback',
    description: 'Jump directly to a numbered episode in the current series.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'episodeNumber', type: 'number', required: true, min: 1, max: 2000, description: 'Episode number.' },
    ],
    examples: ['Play episode 3', 'Weka episode 5'],
    execute: async (params) => {
      const ep = Number(params.episodeNumber);
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Ninafungua episode ya ${ep}.`,
        messageEn: `Switching to episode ${ep}.`,
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SELECT_EPISODE', episodeNumber: ep },
      };
    },
  },
  {
    id: 'playback.seek_to',
    name: 'SEEK_TO',
    intent: 'SEEK_TO',
    category: 'playback',
    description: 'Seek directly to a percentage (0%–100%) or timestamp in the active VOD player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'percent', type: 'number', required: false, min: 0, max: 100, description: 'Percentage position (0-100).' },
      { name: 'seconds', type: 'number', required: false, min: 0, max: 36000, description: 'Absolute timestamp in seconds.' },
    ],
    examples: ['Seek to 50%', 'Seek for 50%', 'Jump to halfway', 'Sogeza hadi 50%', 'Seek to 12:30'],
    execute: async (params, ctx) => {
      const hasPercent = typeof params.percent === 'number';
      const hasSeconds = typeof params.seconds === 'number';
      if (!hasPercent && !hasSeconds) {
        return {
          executed: false,
          success: false,
          supportStatus: 'supported',
          messageSw: 'Niambie asilimia (mfano 50%) au dakika unayotaka kusogeza.',
          messageEn: 'Tell me the percentage (e.g. 50%) or timestamp you want to seek to.',
          error: 'Missing percent or seconds.',
          clientAction: { type: 'NONE' },
        };
      }
      if (ctx.playbackState && !ctx.playbackState.active) {
        return {
          executed: false,
          success: false,
          supportStatus: 'supported',
          messageSw: 'Hakuna video inayocheza kwa sasa ya kusogeza.',
          messageEn: 'No video is currently playing to seek.',
          error: 'No active playback session.',
          clientAction: { type: 'NONE' },
        };
      }
      if (ctx.playbackState?.mediaType === 'live') {
        return {
          executed: false,
          success: false,
          supportStatus: 'supported',
          messageSw: 'Live TV haiwezi kusogezwa mbele au nyuma kwa asilimia.',
          messageEn: 'Live TV cannot be seeked to a percentage position.',
          error: 'Cannot seek live stream.',
          clientAction: { type: 'NONE' },
        };
      }
      if (hasPercent) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(params.percent))));
        if (ctx.playbackState?.duration && ctx.playbackState.duration > 0) {
          ctx.playbackState.currentTime = (pct / 100) * ctx.playbackState.duration;
        }
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Nimesogeza video hadi ${pct}%.`,
          messageEn: `Seeked video to ${pct}%.`,
          clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SEEK_TO', percent: pct },
        };
      }
      const sec = Math.max(0, Math.round(Number(params.seconds)));
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      const formatted = `${mins}:${String(rem).padStart(2, '0')}`;
      if (ctx.playbackState) ctx.playbackState.currentTime = sec;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimesogeza video hadi dakika ${formatted}.`,
        messageEn: `Seeked video to ${formatted}.`,
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SEEK_TO', seconds: sec },
      };
    },
  },
  {
    id: 'playback.seek_forward',
    name: 'SEEK_FORWARD',
    intent: 'SEEK_FORWARD',
    category: 'playback',
    description: 'Seek forward in the active VOD player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'seconds', type: 'number', required: true, min: 1, max: 600, description: 'Seconds to jump forward.' },
    ],
    examples: ['Seek forward 30 seconds', 'Sogeza mbele sekunde 15'],
    execute: async (params, ctx) => {
      if (ctx.playbackState?.mediaType === 'live' || ctx.detectedScreen?.screenId === 'live_tv') {
        return {
          executed: false,
          success: false,
          supportStatus: 'supported',
          messageSw: 'Live TV haiwezi kusogezwa mbele (ni matangazo ya moja kwa moja).',
          messageEn: 'Live TV cannot be seeked forward because it is a live broadcast.',
          error: 'Cannot seek live stream.',
          clientAction: { type: 'NONE' },
        };
      }
      const seconds = Number(params.seconds);
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimesogeza mbele sekunde ${seconds}.`,
        messageEn: `Skipped forward ${seconds} seconds.`,
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SEEK_FORWARD', seconds },
      };
    },
  },
  {
    id: 'playback.seek_backward',
    name: 'SEEK_BACKWARD',
    intent: 'SEEK_BACKWARD',
    category: 'playback',
    description: 'Rewind / seek backward in the active VOD player.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'seconds', type: 'number', required: true, min: 1, max: 600, description: 'Seconds to rewind.' },
    ],
    examples: ['Rewind 15 seconds', 'Rudisha nyuma sekunde 30'],
    execute: async (params, ctx) => {
      if (ctx.playbackState?.mediaType === 'live' || ctx.detectedScreen?.screenId === 'live_tv') {
        return {
          executed: false,
          success: false,
          supportStatus: 'supported',
          messageSw: 'Live TV haiwezi kurudishwa nyuma (ni matangazo ya moja kwa moja).',
          messageEn: 'Live TV cannot be rewound because it is a live broadcast.',
          error: 'Cannot seek live stream.',
          clientAction: { type: 'NONE' },
        };
      }
      const seconds = Number(params.seconds);
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimerudisha nyuma sekunde ${seconds}.`,
        messageEn: `Rewound ${seconds} seconds.`,
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SEEK_BACKWARD', seconds },
      };
    },
  },
  {
    id: 'playback.status',
    name: 'GET_PLAYBACK_STATUS',
    intent: 'GET_PLAYBACK_STATUS',
    category: 'playback',
    description: 'Report what is currently playing and its playback state.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Playback status', 'Hali ya video'],
    execute: async (_params, ctx) => {
      const ps = ctx.playbackState;
      if (!ps || !ps.active) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Kwa sasa hakuna video inayocheza.',
          messageEn: 'Nothing is currently playing right now.',
          data: { playbackStatus: ps || { active: false } },
          clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'GET_STATUS' },
        };
      }
      const stateSw = ps.paused ? 'imesimamishwa' : 'inacheza';
      const stateEn = ps.paused ? 'paused' : 'playing';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Sasa hivi ${ps.title || 'video'} ${stateSw}${ps.quality ? ` (${ps.quality})` : ''}.`,
        messageEn: `Currently ${stateEn}: ${ps.title || 'video'}${ps.quality ? ` (${ps.quality})` : ''}.`,
        data: { playbackStatus: ps },
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'GET_STATUS' },
      };
    },
  },
  {
    id: 'playback.mute',
    name: 'MUTE_AUDIO',
    intent: 'MUTE_AUDIO',
    category: 'playback',
    description: 'Mute player audio.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Mute', 'Zima sauti'],
    execute: async (_params, ctx) => {
      if (ctx.playbackState) ctx.playbackState.muted = true;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Sauti imezimwa.',
        messageEn: 'Audio muted.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'MUTE' },
      };
    },
  },
  {
    id: 'playback.unmute',
    name: 'UNMUTE_AUDIO',
    intent: 'UNMUTE_AUDIO',
    category: 'playback',
    description: 'Unmute player audio.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Unmute', 'Washa sauti'],
    execute: async (_params, ctx) => {
      if (ctx.playbackState) ctx.playbackState.muted = false;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Sauti imewashwa.',
        messageEn: 'Audio unmuted.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'UNMUTE' },
      };
    },
  },
  {
    id: 'playback.volume',
    name: 'VOLUME_CONTROL',
    intent: 'VOLUME_CONTROL',
    category: 'playback',
    description: 'Raise, lower, or set player volume.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'direction', type: 'enum', enumValues: ['up', 'down'], required: false, description: 'Volume step direction.' },
      { name: 'delta', type: 'number', required: false, min: -1, max: 1, description: 'Volume delta.' },
      { name: 'level', type: 'number', required: false, min: 0, max: 100, description: 'Target volume percentage.' },
    ],
    examples: ['Ongeza sauti', 'Set volume to 70%'],
    execute: async (params) => {
      if (typeof params.level === 'number') {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Sauti imewekwa ${params.level}%.`,
          messageEn: `Volume set to ${params.level}%.`,
          clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SET_VOLUME', volume: params.level / 100 },
        };
      }
      const dir = params.direction === 'down' ? 'down' : 'up';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: dir === 'down' ? 'Nimepunguza sauti.' : 'Nimeongeza sauti.',
        messageEn: dir === 'down' ? 'Lowering volume.' : 'Raising volume.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'STEP_VOLUME', direction: dir, delta: dir === 'down' ? -0.2 : 0.2 },
      };
    },
  },
  {
    id: 'playback.quality',
    name: 'SET_QUALITY',
    intent: 'SET_QUALITY',
    category: 'playback',
    description: 'Change playback video quality (auto, 1080, 720, 480, 360, saver).',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'quality', type: 'enum', enumValues: ['auto', '1080', '720', '480', '360', '240', 'saver'], required: true, description: 'Quality preset.' },
    ],
    examples: ['Set quality 720p', 'Weka data saver'],
    execute: async (params) => {
      const quality = String(params.quality);
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Ubora wa video umewekwa ${quality}.`,
        messageEn: `Video quality set to ${quality}.`,
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SET_QUALITY', quality },
      };
    },
  },
  {
    id: 'playback.fullscreen',
    name: 'TOGGLE_FULLSCREEN',
    intent: 'TOGGLE_FULLSCREEN',
    category: 'playback',
    description: 'Enter or exit fullscreen playback.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'fullscreen', type: 'boolean', required: true, description: 'True to enter fullscreen.' },
    ],
    examples: ['Fullscreen', 'Skrini nzima'],
    execute: async (params) => {
      const enable = Boolean(params.fullscreen);
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: enable ? 'Nimeweka skrini nzima.' : 'Nimetoka kwenye skrini nzima.',
        messageEn: enable ? 'Entering fullscreen.' : 'Exiting fullscreen.',
        clientAction: { type: 'PLAYER_CONTROL', playerCommand: 'SET_FULLSCREEN', fullscreen: enable },
      };
    },
  },

  // General Interaction
  {
    id: 'general.change_language',
    name: 'CHANGE_LANGUAGE',
    intent: 'CHANGE_LANGUAGE',
    category: 'general',
    description: 'Switch Neli Brain response language between Kiswahili and English.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'language', type: 'enum', enumValues: ['sw', 'en'], required: true, description: 'Target language code.' },
    ],
    examples: ['Switch language to English', 'Badili lugha Kiswahili'],
    execute: async (params, ctx) => {
      const lang = params.language === 'en' ? 'en' : 'sw';
      ctx.preferredLanguage = lang;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: lang === 'sw' ? 'Sawa, nitatumia Kiswahili.' : 'Okay, I will reply in English.',
        messageEn: lang === 'sw' ? 'Okay, I will reply in Kiswahili.' : 'Okay, I will reply in English.',
        clientAction: { type: 'CHANGE_LANGUAGE', language: lang },
      };
    },
  },
  {
    id: 'general.explain_feature',
    name: 'EXPLAIN_FEATURE',
    intent: 'EXPLAIN_FEATURE',
    category: 'general',
    description: 'Explain NeliTv features like Live TV, Movies, Short TV, Downloads, or Neli Brain.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'topic', type: 'string', required: false, maxLength: 60, description: 'Feature topic.' },
    ],
    examples: ['Explain Live TV', 'Nielezee Neli Brain'],
    execute: async (params) => {
      const t = normalizeText(String(params.topic || 'nelitv'));
      if (t.includes('live') || t.includes('tv') || t.includes('channel')) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Live TV ya NeliTv inacheza vituo moja kwa moja bila iframe kwa kutumia Shaka Player na HLS.js na udhibiti wa ubora.',
          messageEn: 'NeliTv Live TV streams channels directly with Shaka Player and HLS.js (no iframes) including quality control.',
          clientAction: { type: 'NONE' },
        };
      }
      if (t.includes('brain') || t.includes('neli') || t.includes('voice')) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Neli Brain ni injini ya ndani ya NeliTv isiyotumia API ya AI ya nje. Inatambua Kiswahili na Kiingereza na kutekeleza amri za app moja kwa moja.',
          messageEn: 'Neli Brain is NeliTv’s local command engine with no external AI API. It understands Swahili and English and runs verified app commands directly.',
          clientAction: { type: 'NONE' },
        };
      }
      if (t.includes('download') || t.includes('apk')) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Unaweza kupakua NeliTv APK kwa simu ya Android na Smart TV kupitia ukurasa wa Downloads.',
          messageEn: 'You can download the NeliTv APK for Android phones and Smart TVs on the Downloads page.',
          clientAction: { type: 'NAVIGATE', tab: 'download', route: '/download' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'NeliTv ina Live TV, Movies, Series, Short Dramas, Anime, na Search ya haraka yenye shortcuts za YouTube player.',
        messageEn: 'NeliTv includes Live TV, Movies, Series, Short Dramas, Anime, and fast global search with a YouTube-style player.',
        clientAction: { type: 'NONE' },
      };
    },
  },
  {
    id: 'general.greeting',
    name: 'GREETING',
    intent: 'GREETING',
    category: 'general',
    description: 'Respond warmly to greetings, thanks, acknowledgments, and small talk without running a movie search.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'greeting', type: 'string', required: false, maxLength: 60, description: 'Normalized greeting phrase.' },
    ],
    examples: ['Hello', 'Hi', 'Habari', 'Mambo', 'Asante'],
    execute: async (params) => {
      const g = String(params.greeting || '').toLowerCase();
      if (/\b(thanks?|thank you|asante|shukran)\b/.test(g)) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Karibu sana! Unahitaji nikufungulie movie, series, au channel gani nyingine?',
          messageEn: 'You’re welcome! What movie, series, or live channel would you like next?',
          clientAction: { type: 'NONE' },
        };
      }
      if (/\b(bye|goodbye|see you|kwaheri|baadaye)\b/.test(g)) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Kwaheri! Karibu tena muda wowote kwenye NeliTv.',
          messageEn: 'Goodbye! Come back anytime on NeliTv.',
          clientAction: { type: 'NONE' },
        };
      }
      if (/^(ok|okay|sawa|poa|fresh|cool|nice|great|awesome|perfect)$/.test(g.trim())) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Sawa kabisa! Nambie amri inayofuata — mfano: "open azam one", "search spider-man", au "i need 5 new animations".',
          messageEn: 'Got it! Tell me your next command — e.g. "open azam one", "search spider-man", or "i need 5 new animations".',
          clientAction: { type: 'NONE' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Habari! Mimi ni Neli Brain. Naweza kukufungulia Live TV (mfano "open azam one"), kutafuta filamu, series, katuni, au kusogeza video (mfano "seek to 60%"). Nikusaidie nini leo?',
        messageEn: 'Hello! I’m Neli Brain. I can open Live TV (e.g. "open azam one"), find movies, series, or animations (e.g. "i need 5 new animations"), and control playback (e.g. "seek to 60%"). How can I help?',
        clientAction: { type: 'NONE' },
      };
    },
  },
  {
    id: 'general.help',
    name: 'HELP',
    intent: 'HELP',
    category: 'general',
    description: 'Show supported Neli Brain commands.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Help', 'Msaada'],
    execute: async () => ({
      executed: true,
      success: true,
      supportStatus: 'supported',
      messageSw: 'Jaribu: "Fungua movies", "Nataka kuangalia action movies", "Open Live TV", "Tafuta Spider-Man", "Nipe series mpya", "Endelea nilipoishia", "Pause", "Resume", "Ya kwanza", au "Cancel".',
      messageEn: 'Try: "Open movies", "Action movies", "Open Live TV", "Search Spider-Man", "Latest series", "Continue watching", "Pause", "Resume", "First one", or "Cancel".',
      clientAction: { type: 'NONE' },
    }),
  },
  {
    id: 'general.cancel',
    name: 'CANCEL_COMMAND',
    intent: 'CANCEL_COMMAND',
    category: 'general',
    description: 'Cancel the pending flow or clarification step safely without running a command.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Sitaki kuendelea, cancel', 'Cancel'],
    execute: async (_params, ctx) => {
      ctx.pendingSlot = null;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: 'Sawa, nimeghairi amri iliyokuwa inaendelea.',
        messageEn: 'Okay, I canceled that request.',
        clientAction: { type: 'NONE' },
      };
    },
  },
  {
    id: 'general.repeat',
    name: 'REPEAT_RESPONSE',
    intent: 'REPEAT_RESPONSE',
    category: 'general',
    description: 'Repeat Neli Brain’s previous reply from session context.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Repeat', 'Rudia'],
    execute: async (_params, ctx) => {
      if (!ctx.lastResponse) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: 'Bado sijatoa jibu la kurudia. Niambie unachotaka kufanya.',
          messageEn: 'I have not given a reply to repeat yet. Tell me what you would like to do.',
          clientAction: { type: 'NONE' },
        };
      }
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: ctx.lastResponse.replySw,
        messageEn: ctx.lastResponse.replyEn,
        clientAction: { type: 'NONE' },
      };
    },
  },
  // Screen-Aware UI & Multi-Platform Commands (NeliPlay Mobile / Smart TV / PC / Web)
  {
    id: 'screen.where_am_i',
    name: 'WHERE_AM_I',
    intent: 'WHERE_AM_I',
    category: 'screen',
    description: 'Identify the current NeliPlay screen, platform, active modal, and available contextual actions.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Niko wapi?', 'What screen am I on?', 'Soma screen'],
    execute: async (_params, ctx) => {
      const det = ctx.detectedScreen;
      if (!det) {
        return {
          executed: true,
          success: true,
          supportStatus: 'supported',
          messageSw: `Uko kwenye ukurasa wa ${ctx.currentScreen}.`,
          messageEn: `You are on the ${ctx.currentScreen} screen.`,
          clientAction: { type: 'NONE' },
        };
      }
      const platformLabel = det.platform.toUpperCase();
      const scrollNote =
        typeof ctx.uiSnapshot?.scrollPercent === 'number'
          ? ` (scroll ${ctx.uiSnapshot.scrollPercent}%)`
          : '';
      const tabNoteSw = det.activeTab ? ` · tab: ${det.activeTab}` : '';
      const tabNoteEn = det.activeTab ? ` · tab: ${det.activeTab}` : '';
      const modalNoteSw = det.activeModal ? ` · dirisha wazi: ${det.activeModal}` : '';
      const modalNoteEn = det.activeModal ? ` · modal open: ${det.activeModal}` : '';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Uko kwenye ${det.label} (${platformLabel})${tabNoteSw}${modalNoteSw}${scrollNote}. ${det.descriptionSw}`,
        messageEn: `You are on ${det.label} (${platformLabel})${tabNoteEn}${modalNoteEn}${scrollNote}. ${det.descriptionEn}`,
        data: { detectedScreen: det },
        clientAction: { type: 'NONE' },
      };
    },
  },
  {
    id: 'screen.scroll',
    name: 'SCROLL_SCREEN',
    intent: 'SCROLL_SCREEN',
    category: 'screen',
    description: 'Scroll vertically (up/down/top/bottom) or horizontally (left/right across rails/cast) on the current screen.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'direction', type: 'enum', enumValues: ['up', 'down', 'left', 'right', 'top', 'bottom'], required: true, description: 'Scroll direction.' },
      { name: 'amount', type: 'enum', enumValues: ['small', 'page', 'end'], required: false, description: 'Scroll distance.' },
      { name: 'target', type: 'enum', enumValues: ['page', 'rail', 'list', 'cast', 'episodes'], required: false, description: 'Scroll target area.' },
      { name: 'section', type: 'string', required: false, maxLength: 60, description: 'Optional section name.' },
    ],
    examples: ['Scroll down', 'Shuka chini', 'Scroll right', 'Go to top'],
    execute: async (params, ctx) => {
      const dir = String(params.direction) as 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom';
      const amount = (params.amount as 'small' | 'page' | 'end' | undefined) || 'page';
      const target = (params.target as 'page' | 'rail' | 'list' | 'cast' | 'episodes' | undefined) || 'page';
      const section = params.section ? String(params.section) : undefined;
      const screenLabel = ctx.detectedScreen?.label || ctx.currentScreen;

      const labelsSw: Record<string, string> = {
        down: `Nashuka chini kwenye ${screenLabel}.`,
        up: `Napanda juu kwenye ${screenLabel}.`,
        top: `Narudi juu kabisa kwenye ${screenLabel}.`,
        bottom: `Nashuka chini kabisa kwenye ${screenLabel}.`,
        right: target === 'cast' ? 'Nasogeza orodha ya waigizaji kulia.' : 'Nasogeza safu kulia.',
        left: target === 'cast' ? 'Nasogeza orodha ya waigizaji kushoto.' : 'Nasogeza safu kushoto.',
      };
      const labelsEn: Record<string, string> = {
        down: `Scrolling down on ${screenLabel}.`,
        up: `Scrolling up on ${screenLabel}.`,
        top: `Scrolling to the top of ${screenLabel}.`,
        bottom: `Scrolling to the bottom of ${screenLabel}.`,
        right: target === 'cast' ? 'Scrolling cast row right.' : 'Scrolling rail right.',
        left: target === 'cast' ? 'Scrolling cast row left.' : 'Scrolling rail left.',
      };
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: labelsSw[dir] || 'Nasogeza skrini.',
        messageEn: labelsEn[dir] || 'Scrolling screen.',
        clientAction: {
          type: 'SCROLL',
          scrollDirection: dir,
          scrollAmount: amount,
          scrollTarget: target,
          section,
        },
      };
    },
  },
  {
    id: 'screen.select_tab',
    name: 'SELECT_TAB',
    intent: 'SELECT_TAB',
    category: 'screen',
    description: 'Switch category tabs or filter chips on Home, Live TV, Discovery, Movies, Series, or Downloads.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [
      { name: 'tabName', type: 'string', required: true, maxLength: 48, description: 'Tab or filter label.' },
      { name: 'section', type: 'string', required: false, maxLength: 48, description: 'Optional tab bar section.' },
    ],
    examples: ['Switch to Action', 'Filter Kids', 'Chagua K-Drama'],
    execute: async (params, ctx) => {
      const tabName = String(params.tabName);
      const section = params.section ? String(params.section) : undefined;
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimechagua tab ya "${tabName}" kwenye ${ctx.detectedScreen?.label || ctx.currentScreen}.`,
        messageEn: `Switching to the "${tabName}" tab on ${ctx.detectedScreen?.label || ctx.currentScreen}.`,
        clientAction: {
          type: 'SELECT_TAB',
          tabName,
          section,
        },
      };
    },
  },
  {
    id: 'screen.dpad_navigate',
    name: 'DPAD_NAVIGATE',
    intent: 'DPAD_NAVIGATE',
    category: 'screen',
    description: 'Smart TV remote D-pad navigation (up, down, left, right, select/OK, back).',
    supportStatus: 'partial',
    supportNote: 'Executed natively by NeliPlay Smart TV / Android TV clients; web returns the structured DPAD_NAVIGATE action.',
    permission: 'public',
    paramsSchema: [
      { name: 'action', type: 'enum', enumValues: ['up', 'down', 'left', 'right', 'select', 'back'], required: true, description: 'D-pad remote key.' },
      { name: 'steps', type: 'number', required: false, min: 1, max: 10, description: 'Number of steps.' },
    ],
    examples: ['Move right', 'Move down', 'Press OK', 'Bonyeza sawa'],
    execute: async (params, ctx) => {
      const action = String(params.action) as 'up' | 'down' | 'left' | 'right' | 'select' | 'back';
      const steps = typeof params.steps === 'number' ? Math.max(1, Math.min(10, Math.round(params.steps))) : 1;
      const focused = ctx.uiSnapshot?.focusedItemTitle;
      const swMap: Record<string, string> = {
        right: 'Nasogeza focus kulia.',
        left: 'Nasogeza focus kushoto.',
        up: 'Nasogeza focus juu.',
        down: 'Nasogeza focus chini.',
        select: focused ? `Nabonyeza OK kwenye "${focused}".` : 'Nabonyeza OK.',
        back: 'Narudi nyuma.',
      };
      const enMap: Record<string, string> = {
        right: 'Moving focus right.',
        left: 'Moving focus left.',
        up: 'Moving focus up.',
        down: 'Moving focus down.',
        select: focused ? `Selecting "${focused}".` : 'Pressing OK.',
        back: 'Going back.',
      };
      return {
        executed: true,
        success: true,
        supportStatus: ctx.platform === 'tv' ? 'supported' : 'partial',
        messageSw: swMap[action],
        messageEn: enMap[action],
        clientAction: { type: 'DPAD_NAVIGATE', dpadAction: action, steps },
      };
    },
  },
  {
    id: 'screen.go_back',
    name: 'GO_BACK',
    intent: 'GO_BACK',
    category: 'navigation',
    description: 'Navigate back to the previous screen or dismiss the active overlay.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Go back', 'Rudi nyuma'],
    execute: async () => ({
      executed: true,
      success: true,
      supportStatus: 'supported',
      messageSw: 'Narudi ukurasa uliopita.',
      messageEn: 'Going back.',
      clientAction: { type: 'UI_ACTION', uiAction: 'go_back' },
    }),
  },
  {
    id: 'screen.close_modal',
    name: 'CLOSE_MODAL',
    intent: 'CLOSE_MODAL',
    category: 'screen',
    description: 'Close the active modal, sheet, or popup overlay.',
    supportStatus: 'supported',
    permission: 'public',
    paramsSchema: [],
    examples: ['Close modal', 'Funga dirisha'],
    execute: async (_params, ctx) => {
      const modal = ctx.detectedScreen?.activeModal || 'dirisha';
      return {
        executed: true,
        success: true,
        supportStatus: 'supported',
        messageSw: `Nimefunga ${modal}.`,
        messageEn: `Closing ${ctx.detectedScreen?.activeModal || 'modal'}.`,
        clientAction: { type: 'UI_ACTION', uiAction: 'close_modal' },
      };
    },
  },
  {
    id: 'screen.add_to_list',
    name: 'ADD_TO_LIST',
    intent: 'ADD_TO_LIST',
    category: 'screen',
    description: 'Add or remove the active title on Home/Details/Player from My List.',
    supportStatus: 'partial',
    supportNote: 'Dispatched as a UI_ACTION for the active NeliPlay client (Mobile/TV/PC/Web) to toggle My List.',
    permission: 'public',
    paramsSchema: [
      { name: 'remove', type: 'boolean', required: false, description: 'True to remove instead of add.' },
    ],
    examples: ['Add to list', 'Weka kwenye orodha', 'Remove from list'],
    execute: async (params, ctx) => {
      const remove = Boolean(params.remove);
      const title = ctx.playbackState?.title || ctx.selectedContent?.title || 'hii';
      return {
        executed: true,
        success: true,
        supportStatus: 'partial',
        messageSw: remove
          ? `Nimeondoa "${title}" kwenye My List.`
          : `Nimeongeza "${title}" kwenye My List.`,
        messageEn: remove
          ? `Removing "${title === 'hii' ? 'this title' : title}" from My List.`
          : `Adding "${title === 'hii' ? 'this title' : title}" to My List.`,
        clientAction: {
          type: 'UI_ACTION',
          uiAction: remove ? 'remove_from_list' : 'add_to_list',
        },
      };
    },
  },
  {
    id: 'screen.download_content',
    name: 'DOWNLOAD_CONTENT',
    intent: 'DOWNLOAD_CONTENT',
    category: 'screen',
    description: 'Trigger download or open the Download Quality sheet (360P/480P/720P/1080P) in NeliPlay App.',
    supportStatus: 'partial',
    supportNote: 'Offline downloads run natively inside the NeliPlay Android/PC app; web opens the download action/APK sheet.',
    permission: 'public',
    paramsSchema: [
      { name: 'quality', type: 'string', required: false, maxLength: 16, description: 'Optional quality (360P, 480P, 720P, 1080P).' },
      { name: 'allEpisodes', type: 'boolean', required: false, description: 'Select all episodes.' },
    ],
    examples: ['Download 720p', 'Pakua hii', 'Download all episodes'],
    execute: async (params, ctx) => {
      const quality = params.quality ? String(params.quality).toUpperCase() : undefined;
      const allEpisodes = Boolean(params.allEpisodes);
      const title = ctx.playbackState?.title || ctx.selectedContent?.title || '';
      return {
        executed: true,
        success: true,
        supportStatus: 'partial',
        messageSw: allEpisodes
          ? `Nafungua kupakua episodes zote${quality ? ` (${quality})` : ''}${title ? ` za "${title}"` : ''}.`
          : `Nafungua chaguo la kupakua${quality ? ` ubora wa ${quality}` : ''}${title ? ` "${title}"` : ''}.`,
        messageEn: allEpisodes
          ? `Selecting all episodes to download${quality ? ` in ${quality}` : ''}${title ? ` for "${title}"` : ''}.`
          : `Opening download${quality ? ` in ${quality}` : ''}${title ? ` for "${title}"` : ''}.`,
        clientAction: {
          type: 'UI_ACTION',
          uiAction: allEpisodes ? 'download_all' : 'download',
          quality,
        },
      };
    },
  },
  {
    id: 'screen.switch_server',
    name: 'SWITCH_SERVER',
    intent: 'SWITCH_SERVER',
    category: 'playback',
    description: 'Switch playback source server / Available Versions (e.g. P2P Accelerated, Backup, HD Server 1).',
    supportStatus: 'partial',
    supportNote: 'Dispatched as UI_ACTION switch_server for connected NeliPlay players.',
    permission: 'public',
    paramsSchema: [
      { name: 'server', type: 'string', required: false, maxLength: 60, description: 'Optional target server name.' },
    ],
    examples: ['Switch server', 'Use backup server', 'Badili seva'],
    execute: async (params) => {
      const server = params.server ? String(params.server) : undefined;
      return {
        executed: true,
        success: true,
        supportStatus: 'partial',
        messageSw: server ? `Nabadili kwenda seva "${server}".` : 'Nabadili kwenda seva nyingine inayopatikana.',
        messageEn: server ? `Switching to server "${server}".` : 'Switching to the next available server.',
        clientAction: { type: 'UI_ACTION', uiAction: 'switch_server', server },
      };
    },
  },
  {
    id: 'screen.ui_action',
    name: 'UI_ACTION_COMMAND',
    intent: 'UI_ACTION_COMMAND',
    category: 'screen',
    description: 'Execute a contextual UI control (share, open_info, refresh_channels, play_hero, open_trailer, toggle_subtitles, toggle_theater, toggle_pip, reload_stream, load_more, transfer, speed_up, copy_link).',
    supportStatus: 'partial',
    supportNote: 'Returns a structured UI_ACTION payload for NeliPlay Mobile, TV, PC, and Web clients.',
    permission: 'public',
    paramsSchema: [
      {
        name: 'uiAction',
        type: 'enum',
        required: true,
        enumValues: [
          'add_to_list', 'remove_from_list', 'download', 'download_all', 'share',
          'open_info', 'open_comments', 'open_settings', 'refresh_channels',
          'switch_server', 'select_cast', 'close_modal', 'play_hero', 'open_trailer',
          'toggle_subtitles', 'toggle_pip', 'toggle_theater', 'toggle_boost',
          'reload_stream', 'go_back', 'open_transfer', 'open_speed_up',
          'open_rewards', 'open_premium', 'open_login', 'open_get_app',
          'load_more', 'focus_search', 'open_episode_list', 'copy_link',
        ],
        description: 'Target UI action.',
      },
    ],
    examples: ['Share this', 'Refresh channels', 'Play hero', 'Toggle subtitles', 'Load more'],
    execute: async (params) => {
      const uiAction = String(params.uiAction) as any;
      const copy: Record<string, { sw: string; en: string }> = {
        share: { sw: 'Nafungua chaguo la kushiriki (Share).', en: 'Opening share menu.' },
        copy_link: { sw: 'Nimenakili link.', en: 'Copying link.' },
        open_info: { sw: 'Nafungua maelezo zaidi.', en: 'Opening details info.' },
        refresh_channels: { sw: 'Napakia upya vituo vya Live TV.', en: 'Refreshing Live TV channels.' },
        reload_stream: { sw: 'Napakia upya video.', en: 'Reloading stream.' },
        play_hero: { sw: 'Nacheza filamu kuu iliyo mbele.', en: 'Playing the featured hero title.' },
        open_trailer: { sw: 'Nafungua trailer.', en: 'Opening trailer.' },
        toggle_subtitles: { sw: 'Nabadili manukuu (Subtitles/CC).', en: 'Toggling subtitles.' },
        toggle_theater: { sw: 'Nabadili Theater Mode.', en: 'Toggling theater mode.' },
        toggle_pip: { sw: 'Nabadili Picture-in-Picture.', en: 'Toggling Picture-in-Picture.' },
        toggle_boost: { sw: 'Nawasha Boost ya buffer.', en: 'Boosting stream buffer.' },
        open_transfer: { sw: 'Nafungua sehemu ya Transfer.', en: 'Opening file transfer.' },
        open_speed_up: { sw: 'Nafungua Speed Up.', en: 'Opening Speed Up.' },
        open_login: { sw: 'Nafungua dirisha la Login.', en: 'Opening login sheet.' },
        open_premium: { sw: 'Nafungua dirisha la VIP / Premium.', en: 'Opening Premium benefits.' },
        open_get_app: { sw: 'Nafungua dirisha la kupakua NeliPlay App.', en: 'Opening Get NeliPlay App modal.' },
        load_more: { sw: 'Napakia maudhui zaidi.', en: 'Loading more items.' },
        open_episode_list: { sw: 'Nafungua orodha ya episodes.', en: 'Opening episode list.' },
      };
      const msg = copy[uiAction] || { sw: 'Natekeleza kitendo hicho.', en: 'Executing UI action.' };
      return {
        executed: true,
        success: true,
        supportStatus: 'partial',
        messageSw: msg.sw,
        messageEn: msg.en,
        clientAction: { type: 'UI_ACTION', uiAction },
      };
    },
  },
];

const COMMAND_MAP = new Map<string, CommandDefinition>();
for (const def of COMMAND_DEFINITIONS) {
  COMMAND_MAP.set(def.name, def);
}

export function getCommandDefinition(name: string): CommandDefinition | undefined {
  return COMMAND_MAP.get(String(name || '').trim().toUpperCase());
}

export function listRegisteredCommands(): Array<Omit<CommandDefinition, 'execute'>> {
  return COMMAND_DEFINITIONS.map(({ execute: _exec, ...rest }) => rest);
}

export function getRegistryCounts() {
  let supported = 0;
  let partial = 0;
  let unsupported = 0;
  for (const def of COMMAND_DEFINITIONS) {
    if (def.supportStatus === 'supported') supported++;
    else if (def.supportStatus === 'partial') partial++;
    else unsupported++;
  }
  return {
    total: COMMAND_DEFINITIONS.length,
    supported,
    partial,
    unsupported,
  };
}

export function getCatalogBreakdown() {
  const stats = neliAiKnowledge.getStats();
  return {
    total: stats.totalCatalogItems,
    movies: stats.moviesCount,
    series: stats.seriesCount,
    shorts: stats.shortsCount,
    anime: stats.animeCount,
    adult: stats.adultCount,
    firebase: stats.firebaseMovies + stats.firebaseSeries,
    channels: getAllLiveChannels().length,
    vodShardsLoaded: stats.vodShardsLoaded,
  };
}
