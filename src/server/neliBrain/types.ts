export type BrainLanguage = 'sw' | 'en' | 'mixed';

export type BrainPermission = 'public' | 'age_gated' | 'admin';

export type BrainSupportStatus = 'supported' | 'partial' | 'unsupported';

export type BrainPlatform = 'mobile' | 'tv' | 'pc' | 'web';

export type BrainCommandCategory =
  | 'navigation'
  | 'discovery'
  | 'playback'
  | 'screen'
  | 'general';

export interface BrainContentItem {
  id: string;
  contentType: 'movie' | 'series' | 'short_drama' | 'anime' | 'channel';
  title: string;
  subtitle?: string;
  posterUrl?: string;
  genres?: string[];
  year?: string;
  rating?: number;
  cast?: string[];
  slug?: string;
  route: string;
  source: 'vod' | 'live_channel' | 'firebase';
}

export interface BrainPlaybackState {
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

export interface BrainContinueWatchingItem {
  id: string;
  contentType: 'movie' | 'series' | 'short_drama' | 'anime' | 'channel';
  title: string;
  episodeId?: string;
  episodeNumber?: number;
  progressSeconds?: number;
  durationSeconds?: number;
  posterUrl?: string;
  slug?: string;
  updatedAt?: string;
}

export interface BrainOnScreenItem {
  index?: number;
  id?: string;
  title: string;
  type?: string;
}

export interface BrainUiSnapshot {
  platform?: BrainPlatform;
  route?: string;
  title?: string;
  activeTab?: string;
  activeSection?: string;
  activeModal?: string | null;
  scrollPercent?: number;
  scrollY?: number;
  canScrollDown?: boolean;
  canScrollUp?: boolean;
  hasVideoPlayer?: boolean;
  hasKeyboard?: boolean;
  hasDpadFocus?: boolean;
  focusedItemTitle?: string;
  focusedIndex?: number;
  visibleTabs?: string[];
  visibleButtons?: string[];
  visibleSections?: string[];
  visibleText?: string[];
  onScreenItems?: BrainOnScreenItem[];
  availableServers?: string[];
  availableQualities?: string[];
  selectedQuality?: string;
  selectedServer?: string;
}

export interface DetectedScreenInfo {
  screenId: string;
  label: string;
  platform: BrainPlatform;
  confidence: number;
  source: 'explicit' | 'route' | 'snapshot' | 'fallback';
  activeModal: string | null;
  activeTab: string | null;
  scrollable: boolean;
  supportsSeeking: boolean;
  supportsHorizontalRails: boolean;
  supportsDpad: boolean;
  matchedSignals: string[];
  availableActions: string[];
  descriptionSw: string;
  descriptionEn: string;
}

export interface BrainContext {
  sessionId: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  turnCount: number;
  preferredLanguage: 'sw' | 'en';
  lastIntent: string | null;
  lastCommand: string | null;
  lastSearchQuery: string | null;
  lastSearchContentType: 'all' | 'movie' | 'series' | 'short_drama' | 'anime' | 'channel' | null;
  lastSearchGenre: string | null;
  lastSearchResults: BrainContentItem[];
  selectedContent: BrainContentItem | null;
  currentScreen: string;
  platform: BrainPlatform;
  uiSnapshot: BrainUiSnapshot | null;
  detectedScreen: DetectedScreenInfo | null;
  currentChannelId: string | null;
  playbackState: BrainPlaybackState | null;
  continueWatching: BrainContinueWatchingItem[];
  pendingSlot: {
    intent: string;
    slotName: 'genre_or_query' | 'query' | 'confirmation';
    partialParams: Record<string, unknown>;
    promptSw: string;
    promptEn: string;
  } | null;
  lastResponse: {
    replySw: string;
    replyEn: string;
    commandName: string | null;
  } | null;
}

export interface BrainClientContextInput {
  sessionId?: string;
  userId?: string;
  currentScreen?: string;
  platform?: BrainPlatform;
  uiSnapshot?: BrainUiSnapshot | null;
  currentChannelId?: string | null;
  playbackState?: BrainPlaybackState | null;
  continueWatching?: BrainContinueWatchingItem[];
  preferredLanguage?: 'sw' | 'en' | 'auto';
  ageVerified?: boolean;
}

export interface BrainParamRule {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'enum';
  required?: boolean;
  enumValues?: string[];
  min?: number;
  max?: number;
  maxLength?: number;
  description: string;
}

export interface BrainCommand {
  commandId: string;
  name: string;
  intent: string;
  category: BrainCommandCategory;
  params: Record<string, unknown>;
}

export type BrainUiActionName =
  | 'add_to_list'
  | 'remove_from_list'
  | 'download'
  | 'download_all'
  | 'share'
  | 'open_info'
  | 'open_comments'
  | 'open_settings'
  | 'refresh_channels'
  | 'switch_server'
  | 'select_cast'
  | 'close_modal'
  | 'play_hero'
  | 'open_trailer'
  | 'toggle_subtitles'
  | 'toggle_pip'
  | 'toggle_theater'
  | 'toggle_boost'
  | 'reload_stream'
  | 'go_back'
  | 'open_transfer'
  | 'open_speed_up'
  | 'open_rewards'
  | 'open_premium'
  | 'open_login'
  | 'open_get_app'
  | 'load_more'
  | 'focus_search'
  | 'open_episode_list'
  | 'copy_link';

export interface BrainClientAction {
  type:
    | 'NAVIGATE'
    | 'SEARCH'
    | 'PLAY_VOD'
    | 'PLAY_CHANNEL'
    | 'OPEN_VOD_DETAILS'
    | 'CONTINUE_WATCHING'
    | 'PLAYER_CONTROL'
    | 'SCROLL'
    | 'SELECT_TAB'
    | 'DPAD_NAVIGATE'
    | 'UI_ACTION'
    | 'CHANGE_LANGUAGE'
    | 'OPEN_AGE_GATE'
    | 'NONE';
  tab?: string;
  route?: string;
  query?: string;
  scope?: string;
  genre?: string;
  sortBy?: 'latest' | 'popular' | 'rating';
  item?: BrainContentItem;
  channelId?: string;
  channelSlug?: string;
  playerCommand?:
    | 'PAUSE'
    | 'PLAY'
    | 'STOP'
    | 'NEXT_EPISODE'
    | 'PREVIOUS_EPISODE'
    | 'SELECT_EPISODE'
    | 'SEEK_FORWARD'
    | 'SEEK_BACKWARD'
    | 'SEEK_TO'
    | 'MUTE'
    | 'UNMUTE'
    | 'STEP_VOLUME'
    | 'SET_VOLUME'
    | 'SET_QUALITY'
    | 'SET_FULLSCREEN'
    | 'GET_STATUS';
  seconds?: number;
  percent?: number;
  episodeNumber?: number;
  volume?: number;
  delta?: number;
  direction?: 'up' | 'down';
  scrollDirection?: 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom';
  scrollAmount?: 'small' | 'page' | 'end';
  scrollTarget?: 'page' | 'rail' | 'list' | 'cast' | 'episodes';
  section?: string;
  tabName?: string;
  dpadAction?: 'up' | 'down' | 'left' | 'right' | 'select' | 'back';
  steps?: number;
  uiAction?: BrainUiActionName;
  server?: string;
  name?: string;
  index?: number;
  quality?: string;
  fullscreen?: boolean;
  language?: 'sw' | 'en';
}

export interface BrainExecutionResult {
  executed: boolean;
  success: boolean;
  supportStatus: BrainSupportStatus;
  messageSw: string;
  messageEn: string;
  data?: {
    results?: BrainContentItem[];
    selectedItem?: BrainContentItem;
    totalFound?: number;
    playbackStatus?: BrainPlaybackState | null;
    detectedScreen?: DetectedScreenInfo | null;
    note?: string;
    alternatives?: BrainContentItem[];
  };
  clientAction: BrainClientAction;
  error?: string;
}

export interface CommandDefinition {
  id: string;
  name: string;
  intent: string;
  category: BrainCommandCategory;
  description: string;
  supportStatus: BrainSupportStatus;
  supportNote?: string;
  permission: BrainPermission;
  paramsSchema: BrainParamRule[];
  examples: string[];
  execute: (
    params: Record<string, unknown>,
    ctx: BrainContext,
    options: { ageVerified: boolean }
  ) => Promise<BrainExecutionResult>;
}

export interface BrainValidationResult {
  valid: boolean;
  errors: string[];
  sanitizedParams: Record<string, unknown>;
}

export interface BrainNlpAnalysis {
  rawInput: string;
  normalizedInput: string;
  strippedInput: string;
  detectedLanguage: BrainLanguage;
  responseLanguage: 'sw' | 'en';
  intent: string;
  confidence: number;
  fuzzyMatched: boolean;
  fuzzyNotes: string[];
  entities: Record<string, unknown>;
  ambiguous: boolean;
  clarificationSw?: string;
  clarificationEn?: string;
  pendingSlotToSet?: BrainContext['pendingSlot'];
}

export interface BrainPipelineResult {
  success: boolean;
  engine: 'neli-brain-local-v1';
  externalAiEnabled: false;
  provider: string;
  sessionId: string;
  timestamp: string;
  durationMs: number;
  input: string;
  detectedScreen: DetectedScreenInfo | null;
  availableActions: string[];
  stages: {
    languageDetection: BrainLanguage;
    normalization: string;
    intentRecognition: {
      intent: string;
      confidence: number;
      fuzzyMatched: boolean;
      fuzzyNotes: string[];
    };
    entityExtraction: Record<string, unknown>;
    contextCheck: {
      usedContext: boolean;
      notes: string[];
      currentScreen: string;
      platform: BrainPlatform;
      detectedScreenId: string;
      detectionSource: 'explicit' | 'route' | 'snapshot' | 'fallback';
      activeModal: string | null;
      lastIntent: string | null;
      lastResultsCount: number;
      pendingSlotResolved: boolean;
    };
    generatedCommand: BrainCommand | null;
    validation: BrainValidationResult | null;
    execution: {
      executed: boolean;
      success: boolean;
      supportStatus: BrainSupportStatus | 'clarification' | 'cancelled';
      commandName: string | null;
      error?: string;
    };
  };
  understood: {
    language: BrainLanguage;
    responseLanguage: 'sw' | 'en';
    intent: string;
    confidence: number;
    params: Record<string, unknown>;
    fuzzyMatched: boolean;
    needsClarification: boolean;
  };
  command: BrainCommand | null;
  validatedCommand: BrainCommand | null;
  executionResult: BrainExecutionResult | null;
  reply: string;
  replySw: string;
  replyEn: string;
  speechText: string;
  clarification?: {
    needed: boolean;
    questionSw: string;
    questionEn: string;
  };
  clientAction: BrainClientAction;
  results: BrainContentItem[];
  contextSnapshot: {
    sessionId: string;
    turnCount: number;
    currentScreen: string;
    platform: BrainPlatform;
    detectedScreenId: string | null;
    activeModal: string | null;
    lastIntent: string | null;
    lastCommand: string | null;
    lastSearchQuery: string | null;
    lastResultsCount: number;
    selectedContentTitle: string | null;
    pendingSlot: string | null;
    preferredLanguage: 'sw' | 'en';
  };
}

export interface ExecutionHistoryEntry {
  id: string;
  timestamp: string;
  sessionId: string;
  input: string;
  language: BrainLanguage;
  intent: string;
  commandName: string | null;
  params: Record<string, unknown>;
  validated: boolean;
  executed: boolean;
  success: boolean;
  supportStatus: string;
  durationMs: number;
  error?: string;
  screenId?: string;
  platform?: BrainPlatform;
}

/**
 * Pluggable interface so a real external AI provider can be added later
 * without changing Neli Brain's command registry, memory, or execution engine.
 * No external provider is active in local mode.
 */
export interface IntelligenceProvider {
  id: string;
  name: string;
  isExternal: boolean;
  analyze: (
    input: string,
    context: BrainContext
  ) => Promise<BrainNlpAnalysis | null>;
}
