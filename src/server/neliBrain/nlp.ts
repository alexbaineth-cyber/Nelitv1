import type { BrainContext, BrainLanguage, BrainNlpAnalysis } from './types.ts';

// ── Fuzzy & String Helpers ──────────────────────────────────────────────────

export function normalizeText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/['’`]/g, "'")
    .replace(/[^\p{L}\p{N}\s:'+-]/gu, ' ')
    .replace(/\b(uh+|um+|erm+|hmm+|mhm+|ah+|eh+|eee+|ati|yaani)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripWakeAndPoliteness(normalized: string): string {
  return normalized
    .replace(/^(?:hey|hi|hello|yo|ok|okay|habari|mambo|samahani|tafadhali|please|eh|oy|basi)\s+/i, '')
    .replace(/^(?:neli|nelly|nelitv|neli tv|nely|nel)\b[\s,:-]*/i, '')
    .replace(/^(?:please|tafadhali|hebu|naomba|nataka|ningependa|unaweza|can you|could you)\s+/i, '')
    .replace(/^(?:ku)?(?:ni)?(?:omba|pe)\s+/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function fuzzySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshtein(a, b) / maxLen;
}

// ── Synonym Maps (Swahili + English + Informal) ─────────────────────────────

export const GENRE_MAP: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'action', aliases: ['action', 'aktioni', 'akshon', 'mapigano', 'ngumi', 'vita', 'kupigana', 'fighting', 'martial arts', 'war'] },
  { canonical: 'comedy', aliases: ['comedy', 'komedi', 'vichekesho', 'ucheshi', 'kucheka', 'funny'] },
  { canonical: 'romance', aliases: ['romance', 'romantic', 'mapenzi', 'mahaba', 'upendo', 'love'] },
  { canonical: 'horror', aliases: ['horror', 'kutisha', 'hofu', 'mzimu', 'mizimu', 'scary', 'ghost', 'zombie'] },
  { canonical: 'thriller', aliases: ['thriller', 'suspense', 'kusisimua', 'misisimko'] },
  { canonical: 'drama', aliases: ['drama', 'maigizo', 'tamthilia nzuri', 'emotional'] },
  { canonical: 'sci-fi', aliases: ['sci-fi', 'scifi', 'science fiction', 'sayansi', 'anga', 'robots', 'alien'] },
  { canonical: 'animation', aliases: ['animation', 'animations', 'animated', 'anime', 'katuni', 'cartoon', 'cartoons'] },
  { canonical: 'crime', aliases: ['crime', 'uhalifu', 'polisi', 'mafia', 'gangster', 'detective'] },
  { canonical: 'adventure', aliases: ['adventure', 'matukio', 'safari'] },
  { canonical: 'family', aliases: ['family', 'familia', 'watoto'] },
  { canonical: 'fantasy', aliases: ['fantasy', 'uchawi', 'mazingaombwe', 'magic'] },
  { canonical: 'mystery', aliases: ['mystery', 'fumbo', 'siri'] },
  { canonical: 'documentary', aliases: ['documentary', 'makala'] },
];

const FUZZY_VOCAB: Record<string, string> = {
  mvies: 'movies',
  moveis: 'movies',
  movis: 'movies',
  muv: 'movie',
  muvi: 'movie',
  fiamu: 'filamu',
  flamu: 'filamu',
  siris: 'series',
  sirees: 'series',
  seris: 'series',
  tamtila: 'tamthilia',
  tamtiria: 'tamthilia',
  aktioni: 'action',
  akshon: 'action',
  acton: 'action',
  comdy: 'comedy',
  komdy: 'comedy',
  horor: 'horror',
  romanc: 'romance',
  episod: 'episode',
  epsode: 'episode',
  spderman: 'spider-man',
  spidermn: 'spider-man',
  spiderman: 'spider-man',
  sppiderman: 'spider-man',
  animatons: 'animations',
  animaton: 'animation',
  avngers: 'avengers',
  avnger: 'avengers',
  chanel: 'channel',
  chaneli: 'channel',
  fungu: 'fungua',
  fngua: 'fungua',
  tafua: 'tafuta',
  tftuta: 'tafuta',
  endlea: 'endelea',
  puse: 'pause',
  paue: 'pause',
  resum: 'resume',
  cancle: 'cancel',
  cansel: 'cancel',
  hom: 'home',
  downlod: 'download',
  donwload: 'download',
  profle: 'profile',
  histori: 'history',
};

function applyFuzzyTokenCorrection(text: string): {
  corrected: string;
  notes: string[];
} {
  const tokens = text.split(/\s+/).filter(Boolean);
  const notes: string[] = [];
  const correctedTokens = tokens.map((tok) => {
    if (tok.length < 3) return tok;
    if (FUZZY_VOCAB[tok]) {
      notes.push(`"${tok}" -> "${FUZZY_VOCAB[tok]}"`);
      return FUZZY_VOCAB[tok];
    }
    // Check edit-distance <= 1 against known short domain keywords
    for (const [typo, canonical] of Object.entries(FUZZY_VOCAB)) {
      if (Math.abs(tok.length - canonical.length) <= 1 && tok !== canonical && canonical.length >= 5) {
        if (levenshtein(tok, canonical) === 1 && tok !== typo) {
          // Avoid altering common unrelated English/Swahili words
          if ([
            'home', 'show', 'live', 'play', 'open', 'stop', 'next', 'back', 'make', 'more', 'some', 'from', 'with',
            'move', 'left', 'right', 'down', 'load', 'list', 'info', 'save', 'seek', 'skip', 'cast', 'tabs',
            'share', 'close', 'sheet', 'modal', 'press', 'click', 'focus', 'refresh', 'reload', 'filter',
            'scroll', 'channels', 'movies', 'series', 'short', 'shorts', 'anime', 'watch', 'screen', 'sound',
            'funga', 'zima', 'washa', 'toka', 'rudi', 'acha', 'maliza', 'weka', 'nenda', 'sogeza', 'peleka',
            'ruka', 'shuka', 'panda', 'simama', 'tafuta', 'chagua', 'onyesha', 'punguza', 'ongeza', 'nyumbani',
            'cheza', 'futa', 'fungua',
            'hello', 'habari', 'mambo', 'niaje', 'asante', 'thanks', 'brand', 'need', 'want', 'days', 'good',
          ].includes(tok)) {
            return tok;
          }
          notes.push(`"${tok}" ~= "${canonical}"`);
          return canonical;
        }
      }
    }
    return tok;
  });
  return { corrected: correctedTokens.join(' '), notes };
}

// ── Language Detection ──────────────────────────────────────────────────────

const SW_MARKERS = /\b(fungua|weka|niwekee|nipe|nataka|natafuta|tafuta|angalia|kuangalia|tazama|cheza|simamisha|simama|endelea|nilipoishia|sitaki|ghairi|acha|rudia|matokeo|ya kwanza|la kwanza|ya pili|ya tatu|namba|kipindi|kituo|chaneli|filamu|tamthilia|mpya|za|ya|kwa|kwenye|sauti|mwanga|ubora|punguza|ongeza|zima|washa|nyumbani|rudi|msaada|lugha|kiswahili|historia|pakua|akaunti|mapigano|vichekesho|ucheshi|mapenzi|kutisha|uhalifu|watoto|katuni|mbele|nyuma|sogeza|peleka|asilimia|ruka|iliyopita|inayofuata|nani|gani|ipi|sasa|bure|ndani|hali|kuhusu|nielezee|elezea|shuka|panda|chini|juu|kulia|kushoto|mwisho|mwanzo|onyesha|hifadhi|orodha|shirikisha|bonyeza|chagua|seva|waigizaji|muigizaji|niko|wapi|soma|skrini|dirisha|funga|sawa)\b/gi;

const EN_MARKERS = /\b(open|play|watch|want|search|find|show|give|movie|movies|film|series|shows|live|tv|short|shorts|drama|anime|midnight|home|download|downloads|profile|account|library|history|continue|watching|resume|pause|stop|next|previous|episode|seek|forward|backward|rewind|status|first|second|third|details|recommend|recommendations|latest|new|action|comedy|romance|horror|thriller|sci-fi|actor|channel|cancel|nevermind|repeat|help|explain|language|english|swahili|mute|unmute|volume|quality|fullscreen|from|where|left|off|one|scroll|down|up|top|bottom|right|left|tab|switch|list|watchlist|share|server|cast|refresh|close|back|ok|press|select|screen|more|subtitles|theater|pip|trailer|reload|boost|transfer)\b/gi;

export function detectLanguage(raw: string, hint?: 'sw' | 'en' | 'auto'): {
  language: BrainLanguage;
  responseLanguage: 'sw' | 'en';
} {
  const swHits = (raw.match(SW_MARKERS) || []).length;
  const enHits = (raw.match(EN_MARKERS) || []).length;

  let language: BrainLanguage = 'en';
  if (swHits > 0 && enHits > 0) language = 'mixed';
  else if (swHits > 0) language = 'sw';
  else if (enHits > 0) language = 'en';
  else language = hint === 'sw' ? 'sw' : 'en';

  const responseLanguage: 'sw' | 'en' =
    hint === 'sw'
      ? 'sw'
      : hint === 'en'
      ? 'en'
      : swHits > 0
      ? 'sw'
      : 'en';

  return { language, responseLanguage };
}

// ── Entity Extractors ───────────────────────────────────────────────────────

function extractGenre(text: string): string | null {
  for (const g of GENRE_MAP) {
    for (const alias of g.aliases) {
      const re = new RegExp(`\\b${alias.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'i');
      if (re.test(text)) return g.canonical;
    }
  }
  return null;
}

function extractOrdinal(text: string): number | null {
  if (/\b(ya kwanza|la kwanza|wa kwanza|kwanza|first one|first|1st|namba moja|namba 1|#1)\b/i.test(text)) return 1;
  if (/\b(ya pili|la pili|wa pili|pili|second one|second|2nd|namba mbili|namba 2|#2)\b/i.test(text)) return 2;
  if (/\b(ya tatu|la tatu|wa tatu|tatu|third one|third|3rd|namba tatu|namba 3|#3)\b/i.test(text)) return 3;
  if (/\b(ya nne|la nne|fourth|4th|namba nne|namba 4|#4)\b/i.test(text)) return 4;
  if (/\b(ya tano|la tano|fifth|5th|namba tano|namba 5|#5)\b/i.test(text)) return 5;
  const m = text.match(/\b(?:result|matokeo|namba|number|item)\s*(\d{1,2})\b/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 20) return n;
  }
  return null;
}

function extractEpisodeNumber(text: string): number | null {
  const m = text.match(/\b(?:episode|ep|kipindi|sehemu)\s*(?:ya|no|number|#)?\s*(\d{1,4})\b/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 2000) return n;
  }
  return null;
}

function extractSeconds(text: string): number | null {
  const minMatch = text.match(/\b(\d{1,2})\s*(?:min|mins|minute|minutes|dakika)\b/i);
  if (minMatch) return parseInt(minMatch[1], 10) * 60;
  const secMatch = text.match(/\b(\d{1,3})\s*(?:s|sec|secs|second|seconds|sekunde)\b/i);
  if (secMatch) return parseInt(secMatch[1], 10);
  return null;
}

function extractPercentOrNumber(text: string): number | null {
  const m = text.match(/\b(\d{1,3})\s*%?\b/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

function extractSeekTarget(
  rawInput: string,
  text: string
): { percent?: number; seconds?: number } | null {
  const rawLower = String(rawInput || '').toLowerCase();

  // Exclude volume/brightness percentages
  if (/\b(volume|sauti|sound|brightness|mwanga)\b/i.test(text)) return null;

  // Explicit percentage from raw input (preserves %) or spoken words ("percent" / "asilimia")
  const pctRaw = rawLower.match(/\b(\d{1,3})\s*%/);
  if (pctRaw) {
    const pct = Math.max(0, Math.min(100, parseInt(pctRaw[1], 10)));
    return { percent: pct };
  }
  const pctWord = text.match(/\b(\d{1,3})\s*(?:percent|per cent|pct)\b/i) || text.match(/\basilimia\s*(\d{1,3})\b/i);
  if (pctWord) {
    const pct = Math.max(0, Math.min(100, parseInt(pctWord[1], 10)));
    return { percent: pct };
  }

  // Named positions when paired with seek/jump/skip/go/sogeza/peleka/nenda
  const hasSeekVerb = /\b(seek|sik|skip|jump|scrub|go|move|sogeza|peleka|ruka|nenda|weka|fika)\b/i.test(text);
  if (hasSeekVerb) {
    if (/\b(halfway|half way|half|middle|katikati|nusu)\b/i.test(text)) return { percent: 50 };
    if (/\b(quarter|robo)\b/i.test(text)) return { percent: 25 };
    if (/\b(beginning|start|mwanzo)\b/i.test(text)) return { percent: 0 };
    if (/\b(end|mwisho)\b/i.test(text)) return { percent: 98 };

    // HH:MM:SS or MM:SS timestamp (e.g. "seek to 12:30", "jump to 1:05:10")
    const tsMatch = rawLower.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/);
    if (tsMatch) {
      if (tsMatch[3] !== undefined) {
        return { seconds: parseInt(tsMatch[1], 10) * 3600 + parseInt(tsMatch[2], 10) * 60 + parseInt(tsMatch[3], 10) };
      }
      return { seconds: parseInt(tsMatch[1], 10) * 60 + parseInt(tsMatch[2], 10) };
    }

    // Bare number after "seek to/for/at 50" (treat 0-100 as percentage if no unit)
    const unitPresent = /\b(sec|secs|second|seconds|sekunde|min|mins|minute|minutes|dakika|hour|hours|saa|ep|episode|kipindi|sehemu)\b/i.test(text);
    const bareSeekNum = text.match(/\b(?:seek|jump|scrub|sogeza|peleka)\s*(?:to|for|at|hadi|kwenye|mpaka)?\s*(\d{1,3})\b/i);
    if (bareSeekNum && !unitPresent) {
      const val = parseInt(bareSeekNum[1], 10);
      if (val >= 0 && val <= 100) return { percent: val };
    }

    // Absolute time with "to/hadi/kwenye/at" (e.g. "seek to 10 minutes", "nenda dakika ya 20")
    const isAbsolute = /\b(to|at|hadi|kwenye|mpaka|ya)\b/i.test(text) && !/\b(forward|back|backward|rewind|ahead|mbele|nyuma)\b/i.test(text);
    if (isAbsolute) {
      const hr = text.match(/\b(\d{1,2})\s*(?:hour|hours|hr|hrs|saa)\b/i);
      const min = text.match(/\b(\d{1,3})\s*(?:min|mins|minute|minutes|dakika)\b/i);
      const sec = text.match(/\b(\d{1,4})\s*(?:s|sec|secs|second|seconds|sekunde)\b/i);
      if (hr || min || sec) {
        const total =
          (hr ? parseInt(hr[1], 10) * 3600 : 0) +
          (min ? parseInt(min[1], 10) * 60 : 0) +
          (sec ? parseInt(sec[1], 10) : 0);
        return { seconds: total };
      }
    }
  }

  return null;
}

function extractRequestedLimit(text: string): number | null {
  // Match count before category words: "5 animations", "top 5 movies", "3 new series"
  const beforeCat = text.match(
    /\b(?:top\s+)?(\d{1,2})\s+(?:new|latest|recent|best|good|top|popular|action|comedy|horror|romance|drama|crime|thriller|sci-fi|fantasy|mystery|family|adventure|documentary|movie|movies|muvi|filamu|film|films|series|tamthilia|tv show|tv shows|short|shorts|short drama|anime|animation|animations|animated|cartoon|cartoons|katuni)\b/i
  );
  if (beforeCat) {
    const n = parseInt(beforeCat[1], 10);
    if (n >= 1 && n <= 20) return n;
  }
  // Match category before count (Swahili): "filamu 5", "katuni 3", "movie 5 mpya"
  const afterCat = text.match(
    /\b(?:movie|movies|muvi|filamu|film|films|series|tamthilia|short|shorts|anime|animation|animations|cartoon|cartoons|katuni)\s+(\d{1,2})\b/i
  );
  if (afterCat) {
    const n = parseInt(afterCat[1], 10);
    if (n >= 1 && n <= 20) return n;
  }
  return null;
}

function extractSearchQuery(text: string, genre: string | null): string {
  let q = text
    // Strip trailing redundant playback phrases: "... and play", "... play it", "... please", "... now"
    .replace(/\s+(?:and|then|kisha|halafu|na)\s+(?:play|watch|open|show|cheza|fungua)(?:\s+(?:it|this|that|now|hii))?\s*$/i, ' ')
    .replace(/\s+(?:play\s+it|watch\s+it|right\s+now|now|please|tafadhali)\s*$/i, ' ')
    // Strip count expressions paired with category words ("5 animations", "top 10 movies") without eating sequel numbers ("Spider-Man 2")
    .replace(/\btop\s+\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}\s+(?=(?:new|latest|recent|best|good|popular|action|comedy|horror|romance|drama|crime|thriller|sci-fi|fantasy|mystery|family|adventure|documentary|movie|movies|muvi|filamu|film|films|series|tamthilia|short|shorts|anime|animation|animations|animated|cartoon|cartoons|katuni)\b)/gi, ' ')
    .replace(/\b(fungua|open|play|cheza|watch|tazama|angalia|kuangalia|nataka|natafuta|tafuta|search|find|nipe|give me|give|show me|show|nionyeshe|nipendekezee|recommend|recommendations|suggest|list|niwekee|weka|please|tafadhali|naomba|want to|want|need|i need|i want|looking for|movie|movies|muvi|filamu|film|films|series|tamthilia|tv show|tv shows|short|shorts|short tv|short drama|anime|animation|animations|animated|cartoon|cartoons|katuni|channel|chaneli|kituo|live tv|actor|muigizaji|msanii|starring|cast|wa|ya|za|zenye|mpya|latest|new|recent|best|top|bora|nzuri|vizuri|zote|all|some|any|the|a|an|i|me|my|for|in|on|about|kuhusu|na|au|of|like|by|and|it|this|that|to|get|fetch|bring)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (genre) {
    for (const g of GENRE_MAP) {
      if (g.canonical === genre) {
        for (const alias of g.aliases) {
          const re = new RegExp(`\\b${alias.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'gi');
          q = q.replace(re, ' ');
        }
      }
    }
    q = q.replace(/\s+/g, ' ').trim();
  }
  // Remove stray standalone numbers left only if a category word was present and it's just a lone count
  if (genre && /^\d{1,2}$/.test(q)) {
    q = '';
  }
  // Normalize "dooms day" -> "doomsday" and "spider man" consistency handled by compact matching in registry.ts
  return q;
}

// ── Main NLP Analyzer ───────────────────────────────────────────────────────

export function analyzeInput(
  rawInput: string,
  ctx: BrainContext,
  localeHint?: 'sw' | 'en' | 'auto'
): BrainNlpAnalysis {
  const normalized = normalizeText(rawInput);
  const stripped = stripWakeAndPoliteness(normalized);
  const { corrected, notes: fuzzyNotes } = applyFuzzyTokenCorrection(stripped || normalized);
  const text = corrected || stripped || normalized;

  const { language, responseLanguage } = detectLanguage(
    `${rawInput} ${text}`,
    localeHint
  );

  const genre = extractGenre(text);
  const ordinal = extractOrdinal(text);
  const episodeNumber = extractEpisodeNumber(text);
  const seconds = extractSeconds(text);
  const requestedLimit = extractRequestedLimit(text);
  const wantsLatest = /\b(mpya|latest|new|recent|hivi karibuni|za sasa|trending)\b/i.test(text);
  const wantsMovies = /\b(movie|movies|muvi|filamu|film|films|cinema|sinema)\b/i.test(text) && !/\bsinema zetu\b/i.test(text);
  const wantsSeries = /\b(series|tamthilia|tv show|tv shows|k-drama|kdrama|seasons?)\b/i.test(text);
  const wantsShorts = /\b(short tv|shorts|short drama|short dramas|drama fupi|tamthilia fupi)\b/i.test(text);
  const wantsAnime = /\b(anime|animations?|animated|katuni|cartoons?)\b/i.test(text);
  const wantsMidnight = /\b(midnight|18\+|adult|wakubwa)\b/i.test(text);
  const wantsLiveTv = /\b(live tv|live|vituo|channels|chaneli za live|tv ya moja kwa moja|moja kwa moja)\b/i.test(text);
  const wantsChannel = /\b(channel|chaneli|kituo|azam|sinema zetu|wasafi|eatv|itv|zbc|utv|crown|nickelodeon|baby shark|catholic tv|tom and jerry|tiny pop|pop animation)\b/i.test(text);

  const base = {
    rawInput,
    normalizedInput: normalized,
    strippedInput: text,
    detectedLanguage: language,
    responseLanguage,
    fuzzyMatched: fuzzyNotes.length > 0,
    fuzzyNotes,
    ambiguous: false,
  };

  // 0. GREETINGS & SMALL TALK (must precede fallback content search!)
  if (
    /^(?:hi+|hello+|hey+|helo+|hullo+|yo+|sup|wassup|greetings?|good\s+(?:morning|afternoon|evening|night)|habari(?:\s+zako|\s+ya\s+leo|\s+g\w*)?|mambo(?:\s+vipi|\s+poa)?|niaje|salamu|hujambo|hamjambo|shikamoo|vipi|oy+|salama|uko\s+poa|how\s+are\s+you|how\s+r\s+u|whats?\s+up|what's\s+up|thank\s*you|thanks?|asante(?:\s+sana)?|shukran|bye+|goodbye|see\s+you|kwaheri|baadaye|ok|okay|sawa|poa|fresh|cool|nice|great|awesome|perfect|neli|nelitv|neli\s*tv|neli\s*brain)(?:[\s!.?]+(?:neli|nelitv|neli\s*tv|bro|boss|rafiki|my\s+friend))?$/i.test(normalized)
  ) {
    return {
      ...base,
      intent: 'GREETING',
      confidence: 0.99,
      entities: { greeting: normalized },
    };
  }

  // Empty / wake-only input
  if (!text) {
    return {
      ...base,
      intent: 'GREETING',
      confidence: 0.95,
      entities: { greeting: normalized || 'hello' },
    };
  }

  // 1. CANCEL COMMAND (high priority — works mid-flow)
  if (/\b(cancel|nevermind|never mind|forget it|sitaki kuendelea|sitaki|ghairi|futa amri|stop that|acha tu|basi acha)\b/i.test(text)) {
    return {
      ...base,
      intent: 'CANCEL_COMMAND',
      confidence: 0.98,
      entities: {},
    };
  }

  // 2. FOLLOW-UP SLOT FILLING (e.g. User said "Natafuta movie." -> then "Action.")
  if (ctx.pendingSlot && ctx.pendingSlot.slotName === 'genre_or_query') {
    const cleanFollowUp = extractSearchQuery(text, genre);
    const isShortSlotAnswer = text.split(/\s+/).length <= 4;
    if (isShortSlotAnswer && (genre || cleanFollowUp)) {
      const targetIntent = ctx.pendingSlot.intent || 'SEARCH_MOVIE';
      return {
        ...base,
        intent: targetIntent,
        confidence: 0.93,
        entities: {
          ...ctx.pendingSlot.partialParams,
          ...(genre ? { genre } : {}),
          ...(cleanFollowUp ? { query: cleanFollowUp } : {}),
          ...(wantsLatest ? { sortBy: 'latest' } : {}),
          _resolvedPendingSlot: true,
        },
      };
    }
  }

  // 3. REPEAT RESPONSE
  if (/\b(repeat|say again|rudia|rudia tena|sijasikia|nini umesema|what did you say)\b/i.test(text)) {
    return {
      ...base,
      intent: 'REPEAT_RESPONSE',
      confidence: 0.95,
      entities: {},
    };
  }

  // 4. HELP
  if (/^(help|msaada|nisaidie|unaweza nini|what can you do|commands|amri|guide|muongozo)$/i.test(text) || /\b(what can you do|unaweza kufanya nini|niambie amri)\b/i.test(text)) {
    return {
      ...base,
      intent: 'HELP',
      confidence: 0.96,
      entities: {},
    };
  }

  // 5. EXPLAIN FEATURE
  if (/\b(explain|what is|how does|how do i|nielezee|elezea|niambie kuhusu|inafanya kazi vipi|vipi kuhusu)\b/i.test(text)) {
    const topic = text
      .replace(/\b(explain|what is|how does|how do i|nielezee|elezea|niambie kuhusu|inafanya kazi vipi|vipi kuhusu|about|kuhusu|the|a)\b/gi, ' ')
      .trim();
    return {
      ...base,
      intent: 'EXPLAIN_FEATURE',
      confidence: 0.9,
      entities: { topic: topic || 'nelitv' },
    };
  }

  // 6. CHANGE LANGUAGE
  if (/\b(change language|switch language|badili lugha|badilisha lugha|use swahili|use english|ongea kiswahili|ongea kiingereza|tumia kiswahili|tumia kiingereza|speak swahili|speak english)\b/i.test(text)) {
    const targetLang: 'sw' | 'en' = /\b(english|kiingereza)\b/i.test(text) ? 'en' : 'sw';
    return {
      ...base,
      intent: 'CHANGE_LANGUAGE',
      confidence: 0.96,
      entities: { language: targetLang },
    };
  }

  // 6b. SCREEN READING / CONTEXT INTROSPECTION ("Niko wapi?", "What screen am I on?", "Soma screen")
  if (/\b(niko wapi|nipo wapi|what screen|which screen|where am i|read screen|soma screen|soma skrini|what is on screen|what can i do here|hapa naweza|skrini gani|ukurasa gani)\b/i.test(text)) {
    return {
      ...base,
      intent: 'WHERE_AM_I',
      confidence: 0.98,
      entities: {},
    };
  }

  // Context flags from local NeliPlay screen detector
  const screenId = ctx.detectedScreen?.screenId || ctx.currentScreen || 'home';
  const activeModal = ctx.detectedScreen?.activeModal || ctx.uiSnapshot?.activeModal || null;
  const isPlayerScreen = screenId === 'vod_watch' || Boolean(ctx.playbackState?.active);
  const isLiveScreen = screenId === 'live_tv' || ctx.playbackState?.mediaType === 'live';
  const isTvPlatform = ctx.platform === 'tv';

  // 6c. CLOSE MODAL ("close", "dismiss", "funga dirisha")
  if (/\b(close modal|close sheet|close popup|dismiss|funga dirisha|funga hii)\b/i.test(text) || (activeModal && /^(close|funga|exit|toka)$/i.test(text))) {
    return {
      ...base,
      intent: 'CLOSE_MODAL',
      confidence: 0.97,
      entities: {},
    };
  }

  // 6d. TV D-PAD / REMOTE COMMANDS (explicit remote actions or directional nav on TV)
  if (/\b(press ok|hit ok|click ok|bonyeza ok|bonyeza sawa|press select|press enter|dpad ok)\b/i.test(text) || (isTvPlatform && /^(ok|sawa|select|chagua|enter)$/i.test(text))) {
    return {
      ...base,
      intent: 'DPAD_NAVIGATE',
      confidence: 0.96,
      entities: { action: 'select', steps: 1 },
    };
  }
  if (/\b(move right|focus right|go right|step right|sogea kulia)\b/i.test(text) || (isTvPlatform && /^(right|kulia)$/i.test(text))) {
    return {
      ...base,
      intent: 'DPAD_NAVIGATE',
      confidence: 0.95,
      entities: { action: 'right', steps: 1 },
    };
  }
  if (/\b(move left|focus left|go left|step left|sogea kushoto)\b/i.test(text) || (isTvPlatform && /^(left|kushoto)$/i.test(text))) {
    return {
      ...base,
      intent: 'DPAD_NAVIGATE',
      confidence: 0.95,
      entities: { action: 'left', steps: 1 },
    };
  }
  if (/\b(move down|focus down|step down)\b/i.test(text)) {
    return {
      ...base,
      intent: 'DPAD_NAVIGATE',
      confidence: 0.94,
      entities: { action: 'down', steps: 1 },
    };
  }
  if (/\b(move up|focus up|step up)\b/i.test(text)) {
    return {
      ...base,
      intent: 'DPAD_NAVIGATE',
      confidence: 0.94,
      entities: { action: 'up', steps: 1 },
    };
  }

  // 6e. SCREEN-AWARE SCROLLING (works on Home, Movies, Series, Live TV, Discovery, Details, Downloads, Profile)
  if (/\b(scroll to top|go to top|back to top|nenda juu|rudi juu|mwanzo wa ukurasa|top of page|scroll top)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.97,
      entities: { direction: 'top', amount: 'end', target: 'page' },
    };
  }
  if (/\b(scroll to bottom|go to bottom|nenda chini kabisa|mwisho wa ukurasa|bottom of page|scroll bottom)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.97,
      entities: { direction: 'bottom', amount: 'end', target: 'page' },
    };
  }
  if (/\b(scroll down|shuka chini|shuka|sogeza chini|page down|next row|safu inayofuata|show more below|see more below|scroll chini|scrolldown)\b/i.test(text) || (!isPlayerScreen && /^(down|chini)$/i.test(text))) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.96,
      entities: { direction: 'down', amount: 'page', target: 'page' },
    };
  }
  if (/\b(scroll up|panda juu|panda|sogeza juu|page up|previous row|scroll juu|scrollup)\b/i.test(text) || (!isPlayerScreen && /^(up|juu)$/i.test(text))) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.96,
      entities: { direction: 'up', amount: 'page', target: 'page' },
    };
  }
  if (/\b(scroll right|sogeza kulia|swipe right|more right|next slide|slide right|kulia kwenye safu)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.96,
      entities: {
        direction: 'right',
        amount: 'page',
        target: screenId === 'vod_watch' || screenId === 'vod_details' ? 'cast' : 'rail',
      },
    };
  }
  if (/\b(scroll left|sogeza kushoto|swipe left|previous slide|slide left)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.96,
      entities: {
        direction: 'left',
        amount: 'page',
        target: screenId === 'vod_watch' || screenId === 'vod_details' ? 'cast' : 'rail',
      },
    };
  }
  if (/\b(scroll to cast|show cast|onyesha waigizaji|nenda kwa waigizaji)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SCROLL_SCREEN',
      confidence: 0.95,
      entities: { direction: 'down', amount: 'small', target: 'cast', section: 'Cast' },
    };
  }
  if (/\b(scroll to episodes|show episodes|open episode list|onyesha episodes|orodha ya vipindi|nenda episodes)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'open_episode_list' },
    };
  }

  // 6f. LOAD MORE (Movies / Series / Search grids)
  if (/\b(load more|more movies|more results|onyesha zaidi|zaidi|pakia zaidi)\b/i.test(text) && !/\bright\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'load_more' },
    };
  }

  // 6g. CONTEXTUAL "GO BACK" (closes modal if open, seeks back ONLY if user says rewind/seek back)
  if (/^(go back|back|return|rudi|rudi nyuma|nyuma|previous page|ukurasa uliopita)$/i.test(text)) {
    if (activeModal) {
      return {
        ...base,
        intent: 'CLOSE_MODAL',
        confidence: 0.97,
        entities: {},
      };
    }
    if (isTvPlatform) {
      return {
        ...base,
        intent: 'DPAD_NAVIGATE',
        confidence: 0.95,
        entities: { action: 'back', steps: 1 },
      };
    }
    return {
      ...base,
      intent: 'GO_BACK',
      confidence: 0.96,
      entities: {},
    };
  }

  // 6h. SCREEN-SPECIFIC UI ACTIONS (Add to list, Download, Share, Info, Server, Trailer, Subtitles, Refresh, Play Hero, Transfer, Speed Up)
  if (/\b(add to list|add to my list|save to list|bookmark|favorite|favourite|weka kwenye orodha|hifadhi kwenye orodha|hifadhi hii|save this)\b/i.test(text)) {
    return {
      ...base,
      intent: 'ADD_TO_LIST',
      confidence: 0.96,
      entities: { remove: false },
    };
  }
  if (/\b(remove from list|remove from my list|unsave|toa kwenye orodha|ondoa kwenye orodha)\b/i.test(text)) {
    return {
      ...base,
      intent: 'ADD_TO_LIST',
      confidence: 0.95,
      entities: { remove: true },
    };
  }
  if (/\b(download all|select all episodes|pakua zote|pakua episodes zote)\b/i.test(text)) {
    const qMatch = text.match(/\b(360|480|720|1080)p?\b/);
    return {
      ...base,
      intent: 'DOWNLOAD_CONTENT',
      confidence: 0.96,
      entities: { allEpisodes: true, ...(qMatch ? { quality: `${qMatch[1]}P` } : {}) },
    };
  }
  if (/\b(download this|download movie|download series|download episode|download in app|pakua hii|pakua movie|pakua filamu|pakua episode)\b/i.test(text) || (/\b(download|pakua)\b/i.test(text) && (/\b(360|480|720|1080)p?\b/.test(text) || isPlayerScreen || screenId === 'vod_details' || screenId === 'download_sheet'))) {
    const qMatch = text.match(/\b(360|480|720|1080)p?\b/);
    return {
      ...base,
      intent: 'DOWNLOAD_CONTENT',
      confidence: 0.95,
      entities: { allEpisodes: false, ...(qMatch ? { quality: `${qMatch[1]}P` } : {}) },
    };
  }
  if (/\b(share this|share movie|share video|share link|shirikisha|tuma kwa rafiki|share)\b/i.test(text) && !/\bapk\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'share' },
    };
  }
  if (/\b(copy link|copy release link|nakili link)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'copy_link' },
    };
  }
  if (/\b(switch server|change server|next server|backup server|p2p|badili seva|badilisha seva|seva nyingine|available versions)\b/i.test(text)) {
    const srvMatch = text.match(/\b(server\s*\d+|p2p(?:\s*backup|\s*accelerated)?|hd\s*server\s*\d+)\b/i);
    return {
      ...base,
      intent: 'SWITCH_SERVER',
      confidence: 0.95,
      entities: { ...(srvMatch ? { server: srvMatch[1] } : {}) },
    };
  }
  if (/\b(refresh channels?|reload channels?|refresh live|reload list|pakia upya vituo|fanya refresh)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.96,
      entities: { uiAction: 'refresh_channels' },
    };
  }
  if (/\b(reload stream|reload player|reload video|pakia upya video|refresh stream)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'reload_stream' },
    };
  }
  if (/\b(play hero|watch hero|play featured|watch featured|open featured|watch now|cheza hii kuu|fungua featured)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'play_hero' },
    };
  }
  if (/\b(open trailer|play trailer|watch trailer|generate trailer|fungua trailer|onyesha trailer)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'open_trailer' },
    };
  }
  if (/\b(subtitles|captions|toggle cc|turn on subtitles|turn off subtitles|manukuu|washe manukuu|zima manukuu)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.95,
      entities: { uiAction: 'toggle_subtitles' },
    };
  }
  if (/\b(theater mode|theatre mode|cinema mode|wide mode)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'toggle_theater' },
    };
  }
  if (/\b(picture in picture|pip mode|mini player|toggle pip)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'toggle_pip' },
    };
  }
  if (/\b(boost stream|boost buffer|boost)\b/i.test(text) && isPlayerScreen) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.93,
      entities: { uiAction: 'toggle_boost' },
    };
  }
  if (/\b(open transfer|transfer files|send file|receive file|tuma faili)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'open_transfer' },
    };
  }
  if (/\b(speed up|ongeza kasi)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.93,
      entities: { uiAction: 'open_speed_up' },
    };
  }
  if (/\b(open info|more info|tap info|show info|maelezo zaidi)\b/i.test(text) && (isPlayerScreen || screenId === 'vod_details' || screenId === 'home')) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'open_info' },
    };
  }
  if (/\b(open login|sign in|log in|ingia kwenye akaunti)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'open_login' },
    };
  }
  if (/\b(open premium|upgrade vip|unlock premium|unlock hd|jiunge vip)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'open_premium' },
    };
  }
  if (/\b(get app|get neliplay app|install app|qr code|pakua app)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UI_ACTION_COMMAND',
      confidence: 0.94,
      entities: { uiAction: 'open_get_app' },
    };
  }

  // 6i. SELECT TAB / FILTER CHIP (contextual to Home, Live TV, Discovery, Movies, Series, Downloads)
  const tabMatch = text.match(/\b(?:switch to|open tab|select tab|filter by|filter|tab|badili tab|chagua tab|chagua|chuja|onyesha)\s+(all channels|movies|movie|kids|music|news|sports|trending|popular|action|crime|horror|romance|comedy|thriller|sci-fi|top100|top 100|k-drama|kdrama|c-drama|cdrama|anime|shorttv|short tv|western|chinese|all stars|local files|received|live)\b/i);
  if (tabMatch) {
    const rawTab = tabMatch[1].trim();
    return {
      ...base,
      intent: 'SELECT_TAB',
      confidence: 0.95,
      entities: {
        tabName: rawTab,
        section: isLiveScreen ? 'live_filter' : screenId === 'discovery' ? 'stars_or_rank' : screenId === 'downloads' ? 'downloads' : 'category',
      },
    };
  }

  // 7. CONTINUE WATCHING (must precede generic RESUME!)
  if (/\b(endelea nilipoishia|nilipoishia|continue watching|where i left off|pick up where|resume watching|rudi nilipoishia)\b/i.test(text)) {
    return {
      ...base,
      intent: 'CONTINUE_WATCHING',
      confidence: 0.97,
      entities: {},
    };
  }

  // 8. PLAYBACK CONTROLS
  if (/\b(playback status|what am i watching|what is playing|hali ya video|inacheza nini|player status|time left|dakika ngapi)\b/i.test(text)) {
    return {
      ...base,
      intent: 'GET_PLAYBACK_STATUS',
      confidence: 0.94,
      entities: {},
    };
  }
  if (/^(pause|simamisha|simama|pause video|simamisha video|pumzisha)$/i.test(text) || /\b(pause playback|pause the video|simamisha kidogo)\b/i.test(text)) {
    return {
      ...base,
      intent: 'PAUSE_PLAYBACK',
      confidence: 0.97,
      entities: {},
    };
  }
  if (/^(resume|endelea|unpause|play|continue|endelea kucheza|cheza tena)$/i.test(text) || /\b(resume playback|resume video|continue playback)\b/i.test(text)) {
    return {
      ...base,
      intent: 'RESUME_PLAYBACK',
      confidence: 0.96,
      entities: {},
    };
  }
  if (
    /^(stop|stop playback|stop video|stop player|close|close player|close video|close channel|close movie|close stream|funga|funga video|funga player|funga channel|funga chaneli|funga movie|funga filamu|maliza|acha kucheza|stop watching|exit player|dismiss player)$/i.test(text) ||
    /\b(close|stop|funga|zima)\s+(?:the\s+)?(?:mini\s*player|player|stream|channel|chaneli|movie|filamu|video|azam\s*\w*|sinema\s*\w*)\b/i.test(text) ||
    (isPlayerScreen && /^(close|funga|stop|simamisha na funga|toka|dismiss)$/i.test(text))
  ) {
    return {
      ...base,
      intent: 'STOP_PLAYBACK',
      confidence: 0.96,
      entities: {},
    };
  }
  if (/\b(next episode|kipindi kijacho|sehemu inayofuata|episode inayofuata|ep inayofuata|skip episode)\b/i.test(text)) {
    return {
      ...base,
      intent: 'NEXT_EPISODE',
      confidence: 0.96,
      entities: {},
    };
  }
  if (/\b(previous episode|prev episode|last episode|kipindi kilichopita|sehemu iliyopita|episode iliyopita|ep iliyopita)\b/i.test(text)) {
    return {
      ...base,
      intent: 'PREVIOUS_EPISODE',
      confidence: 0.96,
      entities: {},
    };
  }
  if (episodeNumber !== null && /\b(play|watch|open|select|go to|fungua|weka|cheza|nenda)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SELECT_EPISODE',
      confidence: 0.94,
      entities: { episodeNumber },
    };
  }
  // Relative SEEK_FORWARD / SEEK_BACKWARD
  if (/\b(seek forward|skip forward|fast forward|skip ahead|forward|sogeza mbele|ruka mbele|peleka mbele|nenda mbele)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SEEK_FORWARD',
      confidence: 0.95,
      entities: { seconds: seconds ?? 15 },
    };
  }
  if (/\b(seek backward|seek back|skip back|rewind|go back|rudisha nyuma|sogeza nyuma|ruka nyuma|rudi nyuma)\b/i.test(text)) {
    return {
      ...base,
      intent: 'SEEK_BACKWARD',
      confidence: 0.95,
      entities: { seconds: seconds ?? 15 },
    };
  }
  // Absolute / percentage SEEK_TO (e.g. "seek for 50%", "seek to 50%", "halfway", "seek to 12:30")
  const seekTarget = extractSeekTarget(rawInput, text);
  if (seekTarget) {
    return {
      ...base,
      intent: 'SEEK_TO',
      confidence: 0.96,
      entities: seekTarget,
    };
  }
  // If user says "seek/skip" with seconds (e.g. "skip 30 seconds"), default to forward seek
  if (/\b(seek|skip|scrub|peleka|sogeza)\b/i.test(text) && seconds !== null) {
    return {
      ...base,
      intent: 'SEEK_FORWARD',
      confidence: 0.93,
      entities: { seconds },
    };
  }
  // Bare "seek" / "sogeza" while watching -> clarify instead of searching for a movie called "seek"
  if (/^(?:seek|scrub|sogeza|peleka)$/i.test(text)) {
    return {
      ...base,
      intent: 'SEEK_TO',
      confidence: 0.8,
      entities: {},
      ambiguous: true,
      clarificationSw: 'Ungependa kusogeza video hadi asilimia ngapi (mfano 50%) au sekunde/dakika gani?',
      clarificationEn: 'Where should I seek to? For example: "50%", "12:30", or "forward 30 seconds".',
    };
  }
  if (/\b(mute|zima sauti|nyamazisha)\b/i.test(text) && !/\b(unmute|washa sauti)\b/i.test(text)) {
    return {
      ...base,
      intent: 'MUTE_AUDIO',
      confidence: 0.97,
      entities: {},
    };
  }
  if (/\b(unmute|washa sauti|fungua sauti|rudisha sauti)\b/i.test(text)) {
    return {
      ...base,
      intent: 'UNMUTE_AUDIO',
      confidence: 0.97,
      entities: {},
    };
  }
  if (/\b(volume|sauti|sound)\b/i.test(text)) {
    const num = extractPercentOrNumber(text);
    const dir = /\b(down|lower|decrease|reduce|punguza|shusha|chini)\b/i.test(text) ? 'down' : 'up';
    return {
      ...base,
      intent: 'VOLUME_CONTROL',
      confidence: 0.94,
      entities: num !== null && /\b(set|weka|to|hadi|kwenye)\b/i.test(text)
        ? { level: Math.max(0, Math.min(100, num)) }
        : { direction: dir, delta: dir === 'down' ? -0.2 : 0.2 },
    };
  }
  if (/\b(quality|resolution|ubora|1080p?|720p?|480p?|360p?|data saver|okoa bando)\b/i.test(text)) {
    let quality = 'auto';
    if (/1080/.test(text)) quality = '1080';
    else if (/720/.test(text)) quality = '720';
    else if (/480/.test(text)) quality = '480';
    else if (/360/.test(text)) quality = '360';
    else if (/saver|okoa/.test(text)) quality = 'saver';
    return {
      ...base,
      intent: 'SET_QUALITY',
      confidence: 0.93,
      entities: { quality },
    };
  }
  if (/\b(fullscreen|full screen|skrini nzima|exit fullscreen|toa fullscreen)\b/i.test(text)) {
    const enable = !/\b(exit|leave|off|toa|punguza)\b/i.test(text);
    return {
      ...base,
      intent: 'TOGGLE_FULLSCREEN',
      confidence: 0.94,
      entities: { fullscreen: enable },
    };
  }

  // 9. ORDINAL RESULT SELECTION ("Nipe matokeo ya kwanza", "first one", "play the second one")
  if (ordinal !== null) {
    const visibleItems = ctx.uiSnapshot?.onScreenItems || [];
    if (ctx.lastSearchResults.length > 0 || visibleItems.length > 0) {
      return {
        ...base,
        intent: 'PLAY_CONTENT',
        confidence: 0.95,
        entities: { ordinal },
      };
    }
    return {
      ...base,
      intent: 'PLAY_CONTENT',
      confidence: 0.72,
      entities: { ordinal },
      ambiguous: true,
      clarificationSw: 'Sina matokeo ya utafutaji bado. Tafadhali tafuta filamu, tamthilia, au kituo kwanza.',
      clarificationEn: 'There are no recent search results yet. Please search for a movie, series, or channel first.',
    };
  }

  // 10. DETAILS / RECOMMENDATIONS
  if (/\b(details|info|about this|tell me about|maelezo|taarifa|kuhusu hii)\b/i.test(text)) {
    const q = extractSearchQuery(text, genre).replace(/\b(details|info|maelezo|taarifa|this|hii)\b/gi, '').trim();
    return {
      ...base,
      intent: 'GET_CONTENT_DETAILS',
      confidence: 0.9,
      entities: { ...(q ? { query: q } : {}) },
    };
  }
  if (/\b(recommend|recommendations|suggest|nipendekezee|pendekeza|what should i watch|niangalie nini|movie nzuri|series nzuri)\b/i.test(text)) {
    return {
      ...base,
      intent: 'GET_RECOMMENDATIONS',
      confidence: 0.92,
      entities: {
        ...(wantsSeries ? { contentType: 'series' } : wantsMovies ? { contentType: 'movie' } : {}),
        ...(genre ? { genre } : {}),
      },
    };
  }

  // 11. ACTOR SEARCH
  if (/\b(actor|actress|starring|muigizaji|msanii|movies (?:of|with|by)|filamu za)\b/i.test(text) && !genre) {
    const actor = text
      .replace(/\b(tafuta|search|find|nipe|show|movies|movie|filamu|series|of|with|by|za|ya|actor|actress|starring|muigizaji|msanii)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (actor) {
      return {
        ...base,
        intent: 'SEARCH_ACTOR',
        confidence: 0.91,
        entities: { actor },
      };
    }
  }

  // 12. CHANNEL SEARCH / PLAY
  if (wantsChannel && !wantsLiveTv) {
    const channelQuery = text
      .replace(/\b(fungua|open|play|cheza|weka|niwekee|watch|tazama|angalia|tafuta|search|find|channel|chaneli|kituo|live|show|me|please)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (channelQuery) {
      return {
        ...base,
        intent: 'SEARCH_CHANNEL',
        confidence: 0.95,
        entities: { query: channelQuery },
      };
    }
  }

  // 13. PURE NAVIGATION (no genre, no latest, no specific query)
  const isNavVerb = /\b(fungua|open|go to|nenda|rudi|show|take me to|navigate)\b/i.test(text);
  const queryCandidate = extractSearchQuery(text, genre);
  const hasFilter = Boolean(genre || wantsLatest || queryCandidate);

  if (!hasFilter) {
    if (/\b(home|home page|nyumbani|mwanzo|main page)\b/i.test(text)) {
      return { ...base, intent: 'OPEN_HOME', confidence: 0.97, entities: {} };
    }
    if (wantsLiveTv) {
      return { ...base, intent: 'OPEN_LIVE_TV', confidence: 0.96, entities: {} };
    }
    if (wantsShorts) {
      return { ...base, intent: 'OPEN_SHORT_TV', confidence: 0.95, entities: {} };
    }
    if (wantsAnime) {
      return { ...base, intent: 'OPEN_ANIME', confidence: 0.95, entities: {} };
    }
    if (wantsMidnight) {
      return { ...base, intent: 'OPEN_MIDNIGHT', confidence: 0.94, entities: {} };
    }
    if (/\b(downloads?|apk|pakua|app)\b/i.test(text)) {
      return { ...base, intent: 'OPEN_DOWNLOADS', confidence: 0.95, entities: {} };
    }
    if (/\b(watch history|history|historia|nilizoangalia)\b/i.test(text)) {
      return { ...base, intent: 'OPEN_WATCH_HISTORY', confidence: 0.93, entities: {} };
    }
    if (/\b(library|saved|favorites|favourites|watchlist|maktaba|zilizohifadhiwa)\b/i.test(text)) {
      return { ...base, intent: 'OPEN_LIBRARY', confidence: 0.92, entities: {} };
    }
    if (/\b(profile|account|akaunti|wasifu|settings|mipangilio)\b/i.test(text)) {
      return { ...base, intent: 'OPEN_PROFILE', confidence: 0.95, entities: {} };
    }
    if (/\b(search|tafuta)\b/i.test(text) && !wantsMovies && !wantsSeries) {
      return { ...base, intent: 'OPEN_SEARCH', confidence: 0.94, entities: {} };
    }
    // Check if user said "Natafuta movie." / "Looking for a movie." (slot-filling prompt!)
    const isSeekingVerb = /\b(natafuta|looking for|nataka kuangalia|i want to watch|find me|nipe)\b/i.test(text);
    if (wantsMovies && isSeekingVerb && !isNavVerb) {
      return {
        ...base,
        intent: 'SEARCH_MOVIE',
        confidence: 0.85,
        entities: { contentType: 'movie' },
        ambiguous: true,
        clarificationSw: 'Ungependa movie ya aina gani? Kwa mfano: Action, Comedy, Horror, Romance, au jina maalum.',
        clarificationEn: 'What kind of movie are you looking for? For example: Action, Comedy, Horror, Romance, or a specific title.',
        pendingSlotToSet: {
          intent: 'SEARCH_MOVIE',
          slotName: 'genre_or_query',
          partialParams: { contentType: 'movie' },
          promptSw: 'Ungependa movie ya aina gani?',
          promptEn: 'What kind of movie are you looking for?',
        },
      };
    }
    if (wantsMovies) {
      return { ...base, intent: 'OPEN_MOVIES', confidence: 0.96, entities: {} };
    }
    if (wantsSeries) {
      return { ...base, intent: 'OPEN_SERIES', confidence: 0.96, entities: {} };
    }
  }

  // 14. DISCOVERY: ANIMATION / ANIME ("i need new 5 animations", "latest anime", "katuni mpya")
  if (wantsAnime && (wantsLatest || requestedLimit !== null || queryCandidate || /\b(need|want|give|show|find|search|tafuta|nipe|nataka|recommend|suggest|list)\b/i.test(text))) {
    return {
      ...base,
      intent: 'SEARCH_GENRE',
      confidence: 0.95,
      entities: {
        genre: 'animation',
        ...(wantsLatest ? { sortBy: 'latest' } : {}),
        ...(requestedLimit !== null ? { limit: requestedLimit } : {}),
        ...(queryCandidate ? { query: queryCandidate } : {}),
      },
    };
  }

  // 15. DISCOVERY: SERIES ("Nipe series mpya", "latest series", "comedy series")
  if (wantsSeries && (genre || wantsLatest || requestedLimit !== null || queryCandidate)) {
    return {
      ...base,
      intent: 'SEARCH_SERIES',
      confidence: 0.95,
      entities: {
        contentType: 'series',
        ...(genre ? { genre } : {}),
        ...(queryCandidate ? { query: queryCandidate } : {}),
        ...(wantsLatest ? { sortBy: 'latest' } : {}),
        ...(requestedLimit !== null ? { limit: requestedLimit } : {}),
      },
    };
  }

  // 16. DISCOVERY: MOVIES ("Nataka kuangalia action movies", "movie za action", "latest horror movie")
  if (wantsMovies && (genre || wantsLatest || requestedLimit !== null || queryCandidate)) {
    return {
      ...base,
      intent: 'SEARCH_MOVIE',
      confidence: 0.95,
      entities: {
        contentType: 'movie',
        ...(genre ? { genre } : {}),
        ...(queryCandidate ? { query: queryCandidate } : {}),
        ...(wantsLatest ? { sortBy: 'latest' } : {}),
        ...(requestedLimit !== null ? { limit: requestedLimit } : {}),
      },
    };
  }

  // 17. DISCOVERY: GENRE ONLY (e.g. "action", "movie za mapigano" after stripping)
  if (genre && !queryCandidate) {
    return {
      ...base,
      intent: 'SEARCH_GENRE',
      confidence: 0.92,
      entities: {
        genre,
        ...(wantsLatest ? { sortBy: 'latest' } : {}),
        ...(requestedLimit !== null ? { limit: requestedLimit } : {}),
      },
    };
  }

  // 18. DIRECT PLAY BY TITLE ("Play Spider-Man", "Cheza Sinema Zetu")
  if (/\b(play|cheza)\b/i.test(text) && queryCandidate) {
    return {
      ...base,
      intent: 'PLAY_CONTENT',
      confidence: 0.9,
      entities: { query: queryCandidate },
    };
  }

  // 19. GENERAL CONTENT SEARCH ("Tafuta Spider-Man", "Find Batman")
  if (/\b(tafuta|search|find|nipe|show|angalia|kuangalia|nataka|need|want|give)\b/i.test(text) && queryCandidate) {
    return {
      ...base,
      intent: 'SEARCH_CONTENT',
      confidence: 0.93,
      entities: {
        query: queryCandidate,
        ...(genre ? { genre } : {}),
        ...(wantsLatest ? { sortBy: 'latest' } : {}),
        ...(requestedLimit !== null ? { limit: requestedLimit } : {}),
      },
    };
  }

  // 20. FALLBACK: If non-trivial text looks like a title search, search; otherwise ask clarification
  if (queryCandidate && queryCandidate.length >= 2) {
    return {
      ...base,
      intent: 'SEARCH_CONTENT',
      confidence: 0.65,
      entities: { query: queryCandidate },
    };
  }

  return {
    ...base,
    intent: 'UNKNOWN',
    confidence: 0.25,
    entities: {},
    ambiguous: true,
    clarificationSw: 'Samahani, sijaelewa vizuri ombi lako. Jaribu kusema: "Fungua movies", "Tafuta Spider-Man", "Open Live TV", au "Msaada".',
    clarificationEn: 'Sorry, I did not quite understand that. Try saying: "Open movies", "Search Spider-Man", "Open Live TV", or "Help".',
  };
}
