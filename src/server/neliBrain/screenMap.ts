import type {
  BrainPlatform,
  BrainPlaybackState,
  BrainUiSnapshot,
  DetectedScreenInfo,
} from './types.ts';

export interface NeliPlayScreenDefinition {
  id: string;
  label: string;
  aliases: string[];
  routePatterns: string[];
  platforms: BrainPlatform[];
  scrollable: boolean;
  supportsSeeking: boolean;
  supportsHorizontalRails: boolean;
  supportsDpad: boolean;
  tabs: string[];
  sections: string[];
  buttons: string[];
  signalKeywords: string[];
  availableActions: string[];
  descriptionSw: string;
  descriptionEn: string;
}

/**
 * Canonical NeliPlay screen map derived from NeliPlay Mobile, Web/PC, and Smart TV layouts.
 * Strictly local rule-based matching — ZERO external AI/vision API calls.
 */
export const NELIPLAY_SCREEN_MAP: NeliPlayScreenDefinition[] = [
  {
    id: 'vod_watch',
    label: 'Video Player (VOD)',
    aliases: ['vod-watch', 'vod_watch', 'player', 'video_player', 'watch_vod', 'playing'],
    routePatterns: ['/vod/.+/play', '/watch/vod', '/player'],
    platforms: ['mobile', 'tv', 'pc', 'web'],
    scrollable: true,
    supportsSeeking: true,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Episodes', 'Available Versions', 'Resource', 'Cast'],
    sections: ['Video Player', 'Cast', 'Available Versions', 'Resource', 'Episodes'],
    buttons: [
      'Pause', 'Play', 'Next Ep', 'Subtitles', 'CC', 'Settings', 'Fullscreen',
      'Add to list', 'My List', 'Share', 'Download', 'View', 'Info', 'Boost', 'Theater', 'PiP',
    ],
    signalKeywords: [
      'available versions', 'p2p accelerated', 'tap star for filmography',
      'hd server', '360p', '480p', '720p', '1080p', 'next ep', 'boost +',
      'original audio', 'subtitles', 'add to list', 'available now', 'new release',
    ],
    availableActions: [
      'PAUSE_PLAYBACK', 'RESUME_PLAYBACK', 'STOP_PLAYBACK', 'SEEK_TO', 'SEEK_FORWARD',
      'SEEK_BACKWARD', 'NEXT_EPISODE', 'PREVIOUS_EPISODE', 'SELECT_EPISODE',
      'MUTE_AUDIO', 'UNMUTE_AUDIO', 'VOLUME_CONTROL', 'SET_QUALITY', 'TOGGLE_FULLSCREEN',
      'ADD_TO_LIST', 'DOWNLOAD_CONTENT', 'SHARE_CONTENT', 'OPEN_INFO', 'SWITCH_SERVER',
      'OPEN_CAST', 'TOGGLE_SUBTITLES', 'TOGGLE_THEATER', 'TOGGLE_PIP', 'SCROLL_SCREEN', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa kucheza filamu au tamthilia (VOD Player). Unaweza kusogeza kwa asilimia (mf. 50%), kusimamisha, kubadili ubora/seva, kupakua, au kuweka kwenye My List.',
    descriptionEn: 'VOD Video Player screen. You can seek by percentage (e.g. 50%) or seconds, pause/resume, change quality/server, download, or add to My List.',
  },
  {
    id: 'vod_details',
    label: 'Movie / Series Details',
    aliases: ['vod-details', 'vod_details', 'vod-detail', 'details', 'movie_details', 'series_details', 'info'],
    routePatterns: ['/vod/[^/]+$', '/movie/', '/series/detail'],
    platforms: ['mobile', 'tv', 'pc', 'web'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Cast', 'Episodes', 'More Like This', 'Reviews'],
    sections: ['Cast', 'Synopsis', 'Title Information', 'More Like This', 'Available Versions', 'Resource'],
    buttons: [
      'Watch Now', 'My List', 'Add to list', 'Download in App', 'Download',
      'Share', 'Reload', 'Generate Trailer', 'Trailer', 'Back', 'Info',
    ],
    signalKeywords: [
      'title information', 'more like this', 'synopsis', 'download in app',
      'generate trailer', 'cast', 'watch now', 'my list', 'content id',
    ],
    availableActions: [
      'PLAY_HERO', 'PLAY_CONTENT', 'ADD_TO_LIST', 'DOWNLOAD_CONTENT', 'SHARE_CONTENT',
      'OPEN_TRAILER', 'OPEN_CAST', 'SWITCH_SERVER', 'RELOAD_STREAM', 'SCROLL_SCREEN', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa maelezo ya filamu au tamthilia. Unaweza kucheza (Watch Now), kuongeza kwenye My List, kupakua, kushiriki, au kushuka kuona waigizaji na zinazofanana.',
    descriptionEn: 'Movie or Series details page. You can start playback, add to My List, download, share, or scroll to Cast and More Like This.',
  },
  {
    id: 'live_tv',
    label: 'Live TV',
    aliases: ['live', 'live_tv', 'livetv', 'live-tv', 'watch', 'channels'],
    routePatterns: ['/live', '/watch', '/azam', '/sinema-zetu', '/wasafi', '/eatv', '/itv'],
    platforms: ['mobile', 'tv', 'pc', 'web'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['All Channels', 'Movies', 'Kids', 'Music', 'News', 'Sports', 'Local'],
    sections: ['Watch Live Now', 'All Live Channels', 'Featured Channel'],
    buttons: ['Watch Live Now', 'Refresh', 'Mute', 'Fullscreen', 'Quality'],
    signalKeywords: [
      'all live channels', 'watch live now', 'all channels', 'locked', 'live tv',
      'azam one', 'azam sport', 'sinema zetu', 'wasafi', 'live stream',
    ],
    availableActions: [
      'SEARCH_CHANNEL', 'PLAY_CONTENT', 'SELECT_TAB', 'REFRESH_CHANNELS',
      'MUTE_AUDIO', 'UNMUTE_AUDIO', 'VOLUME_CONTROL', 'SET_QUALITY', 'TOGGLE_FULLSCREEN',
      'SCROLL_SCREEN', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa Live TV (vituo vya moja kwa moja). Unaweza kufungua kituo kwa jina, kuchuja aina (Movies, Kids, News, Music), ku-refresh, au kushuka chini.',
    descriptionEn: 'Live TV screen. You can open a channel by name, filter categories (Movies, Kids, News, Music), refresh channels, adjust quality/volume, or scroll.',
  },
  {
    id: 'tv_search',
    label: 'Smart TV Search',
    aliases: ['tv_search', 'tv-search', 'tvsearch'],
    routePatterns: ['/tv/search'],
    platforms: ['tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Movies', 'Series', 'Channels'],
    sections: ['On-Screen Keyboard', 'Suggestions', 'Search Results'],
    buttons: ['SPACE', 'CLEAR', 'SEARCH', 'Voice Mic', 'OK'],
    signalKeywords: ['space', 'clear', 'search keyboard', 'on-screen keyboard', 'voice mic'],
    availableActions: [
      'SEARCH_CONTENT', 'SEARCH_MOVIE', 'SEARCH_SERIES', 'SEARCH_CHANNEL',
      'DPAD_NAVIGATE', 'SCROLL_SCREEN', 'PLAY_CONTENT', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa kutafuta kwenye Smart TV wenye kibodi ya skrini. Tumia D-pad (kushoto/kulia/juu/chini/OK) au sema jina la filamu/kituo.',
    descriptionEn: 'Smart TV Search screen with on-screen keyboard. Use D-pad navigation (left/right/up/down/OK) or speak a title or channel.',
  },
  {
    id: 'discovery',
    label: 'Discovery',
    aliases: ['discover', 'discovery', 'explore', 'browse'],
    routePatterns: ['/discover', '/discovery', '/explore'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Western', 'Chinese', 'K-Drama', 'All Stars', 'Movie', 'Series', 'Short TV'],
    sections: ['Everyone is searching', 'Stars & Cast', 'Rankings'],
    buttons: ['Search', 'All Stars', 'Movie', 'Series', 'Short TV'],
    signalKeywords: [
      'everyone is searching', 'stars & cast', 'all stars', 'western', 'chinese',
      'k-drama', 'search movie / series / tag / cast',
    ],
    availableActions: [
      'SEARCH_CONTENT', 'SEARCH_MOVIE', 'SEARCH_SERIES', 'SEARCH_ACTOR',
      'SELECT_TAB', 'SCROLL_SCREEN', 'PLAY_CONTENT', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa Discovery / Kugundua. Unaweza kutafuta filamu, tamthilia, au waigizaji, kuchagua tab (Western, Chinese, K-Drama), na kushuka chini.',
    descriptionEn: 'Discovery screen. Search movies, series, tags, or cast, switch tabs (Western, Chinese, K-Drama), and scroll rankings.',
  },
  {
    id: 'search',
    label: 'Search',
    aliases: ['search', 'search_page', 'search-results', 'search_results'],
    routePatterns: ['/search'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['All', 'Movies', 'Series', 'Short TV', 'Anime', 'Live TV'],
    sections: ['Search Bar', 'Suggestions', 'Results', 'Trending'],
    buttons: ['Search', 'Clear', 'Mic', 'Load More'],
    signalKeywords: [
      'search results', 'search into content', 'full movie', 're release',
      'everyone is searching', 'no results', 'filter',
    ],
    availableActions: [
      'SEARCH_CONTENT', 'SEARCH_MOVIE', 'SEARCH_SERIES', 'SEARCH_ACTOR', 'SEARCH_CHANNEL',
      'PLAY_CONTENT', 'SELECT_TAB', 'SCROLL_SCREEN', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa Search. Sema jina la filamu/tamthilia/kituo, sema "ya kwanza" kufungua matokeo ya kwanza, au shuka chini kuona zaidi.',
    descriptionEn: 'Search page. Say a title/channel to search, "first one" to open a result, or scroll down to see more.',
  },
  {
    id: 'shorts',
    label: 'ShortTV / Short Dramas',
    aliases: ['shorts', 'shorttv', 'short_tv', 'short-tv', 'short_dramas', 'short-dramas', 'drama'],
    routePatterns: ['/shorts', '/short-tv', '/shorttv'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: true,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['TV Channel', 'Anime', 'ShortTV', 'Kids', 'Education'],
    sections: ['Adults Only', 'Asian Land', 'Short Dramas', 'Trending Shorts'],
    buttons: ['Play', 'Like', 'Share', 'Episodes', 'Search'],
    signalKeywords: ['shorttv', 'short dramas', 'adults only', 'asian land', 'episodes', 'novelhub'],
    availableActions: [
      'SCROLL_SCREEN', 'SELECT_TAB', 'PLAY_CONTENT', 'NEXT_EPISODE',
      'PREVIOUS_EPISODE', 'SHARE_CONTENT', 'SEARCH_CONTENT', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa ShortTV (tamthilia fupi). Unaweza kushuka/kupanda, kusogeza kulia kwenye safu, kuchagua tab, au kutafuta.',
    descriptionEn: 'ShortTV / Short Dramas screen. You can scroll vertically or horizontally across rows, switch tabs, or search.',
  },
  {
    id: 'movies',
    label: 'Movies Catalog',
    aliases: ['movies', 'movie', 'movies_page', 'films'],
    routePatterns: ['/movies'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: [
      'All Genres', 'Action', 'Drama', 'Romance', 'Adult Video (18+)',
      'Comedy', 'Crime', 'Horror', 'Thriller', 'Documentary',
      'Fantasy', 'Sci-Fi', 'Anime', 'Mystery', 'War', 'All Years',
    ],
    sections: ['Movies Grid', 'Genre Filters', 'Country & Audio Filters', 'Year Filter'],
    buttons: ['All Countries', 'All Audio', 'Load More', 'Search into Content'],
    signalKeywords: ['all genres', 'all countries', 'all audio', 'all years', 'load more', 'movies available'],
    availableActions: [
      'SEARCH_MOVIE', 'SEARCH_GENRE', 'SELECT_TAB', 'SCROLL_SCREEN',
      'LOAD_MORE', 'PLAY_CONTENT', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Katalogi ya Movies. Unaweza kuchuja aina (Action, Comedy, Horror, Romance, Sci-Fi...), kushuka chini, au kubonyeza Load More.',
    descriptionEn: 'Movies catalog screen. Filter by genre (Action, Comedy, Horror, Romance, Sci-Fi...), scroll down, or load more titles.',
  },
  {
    id: 'series',
    label: 'Series Catalog',
    aliases: ['series', 'tv_shows', 'tvshows', 'shows', 'kdrama', 'k-drama'],
    routePatterns: ['/series', '/tv-shows'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Popular', 'TOP100', 'Anime', 'K-Drama', 'C-Drama', 'All Genres'],
    sections: ['Series Rankings', 'Latest Series', 'K-Drama', 'C-Drama'],
    buttons: ['All Countries', 'All Audio', 'Load More'],
    signalKeywords: ['series rankings', 'top100', 'k-drama', 'c-drama', 'tv shows', 'seasons'],
    availableActions: [
      'SEARCH_SERIES', 'SEARCH_GENRE', 'SELECT_TAB', 'SCROLL_SCREEN',
      'LOAD_MORE', 'PLAY_CONTENT', 'DPAD_NAVIGATE', 'GO_BACK',
    ],
    descriptionSw: 'Katalogi ya Series & Tamthilia. Unaweza kuchuja (Popular, TOP100, Anime, K-Drama, C-Drama), kutafuta, au kushuka chini.',
    descriptionEn: 'Series catalog screen. Filter by tab (Popular, TOP100, Anime, K-Drama, C-Drama), search, or scroll.',
  },
  {
    id: 'anime',
    label: 'Anime & Animation',
    aliases: ['anime', 'animation', 'cartoons', 'katuni'],
    routePatterns: ['/anime', '/animation'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['Popular', 'Latest', 'Action', 'Fantasy', 'Comedy'],
    sections: ['Anime', 'Animation', 'Top Rated Anime'],
    buttons: ['Load More', 'Search'],
    signalKeywords: ['anime', 'animation', 'katuni', 'top anime'],
    availableActions: ['SEARCH_CONTENT', 'SELECT_TAB', 'SCROLL_SCREEN', 'LOAD_MORE', 'PLAY_CONTENT', 'GO_BACK'],
    descriptionSw: 'Ukurasa wa Anime & Animation. Shuka chini, chuja, au tafuta anime unayotaka.',
    descriptionEn: 'Anime & Animation catalog. Scroll, filter, or search for any anime.',
  },
  {
    id: 'midnight',
    label: 'Midnight (18+)',
    aliases: ['midnight', '18+', 'adult'],
    routePatterns: ['/midnight'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: ['All', 'Popular', 'Latest'],
    sections: ['Midnight 18+'],
    buttons: ['Confirm Age', 'Back'],
    signalKeywords: ['midnight 18+', 'adult video (18+)', 'age verification'],
    availableActions: ['SCROLL_SCREEN', 'SEARCH_CONTENT', 'PLAY_CONTENT', 'GO_BACK'],
    descriptionSw: 'Sehemu ya Midnight (18+) iliyolindwa na uthibitisho wa umri.',
    descriptionEn: 'Age-gated Midnight (18+) section.',
  },
  {
    id: 'downloads',
    label: 'Downloads / Library',
    aliases: ['downloads', 'download', 'library', 'offline', 'downloaded', 'local_files'],
    routePatterns: ['/download', '/downloads', '/library'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: true,
    tabs: ['Downloaded', 'Local files', 'Received', 'MovieBox 3'],
    sections: ['Downloads', 'Downloaded To-Do', 'Downloaded', 'Local files'],
    buttons: ['Play', 'Speed Up', 'Transfer', 'Install NeliPlay App', 'Copy Release Link'],
    signalKeywords: [
      'downloaded', 'local files', 'received', 'speed up', 'transfer',
      'gb available', 'watched', 'install neliplay app', 'get neliplay android app',
    ],
    availableActions: [
      'PLAY_CONTENT', 'SELECT_TAB', 'SCROLL_SCREEN', 'OPEN_TRANSFER',
      'OPEN_SPEED_UP', 'OPEN_GET_APP', 'COPY_LINK', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa Downloads / Maktaba. Unaweza kucheza faili ulizopakua, kubadili tab (Local files / Received), kufungua Transfer au Speed Up.',
    descriptionEn: 'Downloads / Library screen. Play downloaded titles, switch tabs (Local files / Received), open Transfer, or Speed Up.',
  },
  {
    id: 'download_sheet',
    label: 'Download Quality Sheet',
    aliases: ['download_sheet', 'download-sheet', 'download_modal'],
    routePatterns: [],
    platforms: ['mobile', 'pc', 'web'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: false,
    tabs: ['360P', '480P', '720P', '1080P'],
    sections: ['Resources', 'Episodes'],
    buttons: ['360P', '480P', '720P', '1080P', 'Select All', 'Download', 'Close'],
    signalKeywords: ['select all', 'resources uploaded by', '360p', '480p', '720p', '1080p', 'unlock hd'],
    availableActions: ['DOWNLOAD_CONTENT', 'SET_QUALITY', 'CLOSE_MODAL', 'SCROLL_SCREEN', 'GO_BACK'],
    descriptionSw: 'Dirisha la kuchagua ubora (360P, 480P, 720P, 1080P) na episodes za kupakua.',
    descriptionEn: 'Download quality & episode picker sheet (360P, 480P, 720P, 1080P).',
  },
  {
    id: 'profile',
    label: 'Profile / Me',
    aliases: ['profile', 'me', 'account', 'user', 'my_account'],
    routePatterns: ['/account', '/profile', '/me'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: true,
    tabs: ['History', 'My List', 'Downloads'],
    sections: ['Account', 'Watch History', 'My List', 'TV Download & Web Link', 'Mode Switch', 'Settings'],
    buttons: [
      'Log in', 'Switch Account', 'Sign Out', 'Watch History', 'My List',
      'Messages', 'TV Download & Web Link', 'Mode Switch', 'Settings',
      'Feedback', 'Copy link', 'Share NeliPlay APK', 'Check for Update',
    ],
    signalKeywords: [
      'watch history', 'my list', 'tv download & web link', 'mode switch',
      'vip ad-free', 'switch account', 'sign out', 'check for update', 'log in to your account',
    ],
    availableActions: [
      'OPEN_WATCH_HISTORY', 'OPEN_LIBRARY', 'OPEN_DOWNLOADS', 'OPEN_SETTINGS',
      'OPEN_REWARDS', 'OPEN_PREMIUM', 'OPEN_LOGIN', 'SCROLL_SCREEN', 'COPY_LINK', 'GO_BACK',
    ],
    descriptionSw: 'Ukurasa wa Profile / Akaunti (Me). Unaweza kufungua Watch History, My List, Downloads, Settings, au TV Download & Web Link.',
    descriptionEn: 'Profile / Me screen. Open Watch History, My List, Downloads, Settings, or TV Download & Web Link.',
  },
  {
    id: 'settings',
    label: 'App Settings',
    aliases: ['settings', 'preferences', 'mipangilio'],
    routePatterns: ['/settings'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: true,
    tabs: ['Quality', 'Theme', 'Notifications', 'Language'],
    sections: ['App Settings', 'Playback', 'Downloads', 'Privacy'],
    buttons: ['Save', 'Back', 'Clear Cache'],
    signalKeywords: ['app settings', 'clear cache', 'notifications', 'dark mode', 'default quality'],
    availableActions: ['SET_QUALITY', 'CHANGE_LANGUAGE', 'SCROLL_SCREEN', 'GO_BACK'],
    descriptionSw: 'Ukurasa wa Mipangilio (Settings). Badili lugha, ubora chaguomsingi, au rudi nyuma.',
    descriptionEn: 'App Settings screen. Change language, default quality, or go back.',
  },
  {
    id: 'login_modal',
    label: 'Login Sheet',
    aliases: ['login', 'login_modal', 'signin', 'sign_in', 'auth'],
    routePatterns: ['/login', '/signin'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: false,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: true,
    tabs: [],
    sections: ['Sign In'],
    buttons: ['Sign up with email', 'Continue with Google', 'Log in', 'Close'],
    signalKeywords: ['sign up with email', 'continue with google', 'welcome to', 'user agreement', 'privacy policy'],
    availableActions: ['CLOSE_MODAL', 'GO_BACK'],
    descriptionSw: 'Dirisha la kuingia kwenye akaunti (Login). Unaweza kulifunga kwa kusema "close" au "rudi nyuma".',
    descriptionEn: 'Login modal sheet. Say "close" or "go back" to dismiss it.',
  },
  {
    id: 'premium_modal',
    label: 'Premium / VIP',
    aliases: ['premium', 'premium_modal', 'vip', 'subscription'],
    routePatterns: ['/premium', '/vip'],
    platforms: ['mobile', 'pc', 'web', 'tv'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: true,
    tabs: ['Premium Basic', 'Premium TV Pro'],
    sections: ['Unlock Premium Benefits', 'No Ads', 'High Quality', 'Free Downloads'],
    buttons: ['Unlock', 'Subscribe', 'Close'],
    signalKeywords: ['unlock premium benefits', 'premium basic', 'premium tv pro', 'gift friends premium'],
    availableActions: ['CLOSE_MODAL', 'SCROLL_SCREEN', 'GO_BACK'],
    descriptionSw: 'Dirisha la VIP / Premium.',
    descriptionEn: 'Premium / VIP benefits sheet.',
  },
  {
    id: 'get_app_modal',
    label: 'Get NeliPlay App',
    aliases: ['get_app', 'get_app_modal', 'get-app', 'apk_modal'],
    routePatterns: [],
    platforms: ['web', 'pc'],
    scrollable: false,
    supportsSeeking: false,
    supportsHorizontalRails: false,
    supportsDpad: false,
    tabs: [],
    sections: ['QR Code', 'GitHub Latest Release'],
    buttons: ['Install NeliPlay App', 'Get NeliPlay App', 'Copy Release Link', 'Close'],
    signalKeywords: ['get neliplay android app', 'scan with phone camera', 'copy release link', 'github releases'],
    availableActions: ['COPY_LINK', 'CLOSE_MODAL', 'GO_BACK'],
    descriptionSw: 'Dirisha la kupakua NeliPlay Android App kupitia QR code au link.',
    descriptionEn: 'Get NeliPlay Android App modal with QR code and direct release link.',
  },
  {
    id: 'home',
    label: 'Home',
    aliases: ['home', 'homepage', 'home_page', 'main', 'index', 'start', 'neli-ai-lab'],
    routePatterns: ['^/$', '^/home'],
    platforms: ['mobile', 'tv', 'pc', 'web'],
    scrollable: true,
    supportsSeeking: false,
    supportsHorizontalRails: true,
    supportsDpad: true,
    tabs: [
      'LIVE', 'Trending', 'Movie', 'Movies', 'TV', 'Series', 'ShortTV', 'Short Dramas',
      'Midnight 18+', 'Anime', 'Popular', 'Action', 'Crime', 'Horror', 'Romance',
      'TOP100', 'K-Drama', 'C-Drama',
    ],
    sections: [
      'Hero Banner', 'Featured Pick', 'Continue Watching', 'Recommended For You',
      'Most Watched', 'Recently Added - What\'s New', 'Top of the Week',
      'Movie Rankings', 'Series Rankings', 'Action', 'Animation', 'Top picks for you',
    ],
    buttons: ['Watch Now', 'Trailer', 'My List', 'Details', 'See All', 'Search', 'Get App', 'Sign in'],
    signalKeywords: [
      'recommended for you', 'most watched', 'top of the week', 'recently added',
      'movie rankings', 'series rankings', 'featured pick', 'top picks for you',
      'your apps', 'continue watching', 'see all', 'trending',
    ],
    availableActions: [
      'SCROLL_SCREEN', 'SELECT_TAB', 'PLAY_HERO', 'OPEN_TRAILER', 'SEARCH_CONTENT',
      'SEARCH_MOVIE', 'SEARCH_SERIES', 'SEARCH_CHANNEL', 'OPEN_LIVE_TV', 'OPEN_MOVIES',
      'OPEN_SERIES', 'OPEN_SHORT_TV', 'OPEN_ANIME', 'OPEN_DOWNLOADS', 'OPEN_PROFILE',
      'PLAY_CONTENT', 'CONTINUE_WATCHING', 'DPAD_NAVIGATE', 'ADD_TO_LIST',
    ],
    descriptionSw: 'Ukurasa wa Nyumbani (Home). Unaweza kushuka/kupanda (scroll down/up), kusogeza safu kulia/kushoto, kubadili tab (LIVE, Trending, Action, K-Drama...), kufungua filamu kuu, au kutafuta.',
    descriptionEn: 'Home screen. You can scroll down/up, scroll horizontal rails right/left, switch category tabs (LIVE, Trending, Action, K-Drama...), play the hero pick, or search.',
  },
];

const SCREEN_BY_ID = new Map<string, NeliPlayScreenDefinition>();
for (const def of NELIPLAY_SCREEN_MAP) {
  SCREEN_BY_ID.set(def.id, def);
}

function findScreenByAlias(raw?: string | null): NeliPlayScreenDefinition | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '_');
  if (SCREEN_BY_ID.has(cleaned)) return SCREEN_BY_ID.get(cleaned)!;
  const hyphen = cleaned.replace(/_/g, '-');
  for (const def of NELIPLAY_SCREEN_MAP) {
    if (def.aliases.includes(cleaned) || def.aliases.includes(hyphen)) {
      return def;
    }
  }
  return null;
}

export function normalizePlatform(raw?: string | null): BrainPlatform {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'mobile' || v === 'android' || v === 'ios' || v === 'phone') return 'mobile';
  if (v === 'tv' || v === 'android_tv' || v === 'smart_tv' || v === 'firetv' || v === 'googletv') return 'tv';
  if (v === 'pc' || v === 'desktop' || v === 'windows' || v === 'mac') return 'pc';
  return 'web';
}

function toDetectedInfo(
  def: NeliPlayScreenDefinition,
  opts: {
    platform: BrainPlatform;
    confidence: number;
    source: DetectedScreenInfo['source'];
    activeModal: string | null;
    activeTab: string | null;
    matchedSignals: string[];
  }
): DetectedScreenInfo {
  return {
    screenId: def.id,
    label: def.label,
    platform: opts.platform,
    confidence: opts.confidence,
    source: opts.source,
    activeModal: opts.activeModal,
    activeTab: opts.activeTab,
    scrollable: def.scrollable,
    supportsSeeking: def.supportsSeeking,
    supportsHorizontalRails: def.supportsHorizontalRails,
    supportsDpad: def.supportsDpad || opts.platform === 'tv',
    matchedSignals: opts.matchedSignals,
    availableActions: def.availableActions,
    descriptionSw: def.descriptionSw,
    descriptionEn: def.descriptionEn,
  };
}

/**
 * Local deterministic screen recognizer.
 * Priority:
 * 1. Explicit active modal in uiSnapshot (e.g. login_modal, download_sheet, get_app_modal)
 * 2. Active video playback + explicit screen hint
 * 3. Route pattern matching (e.g. /vod/123/play -> vod_watch, /search -> search)
 * 4. UI Snapshot signal scoring (visible text, buttons, tabs, sections, keyboard/player flags)
 * 5. Explicit currentScreen alias fallback
 * 6. Home fallback
 */
export function detectScreenFromContext(opts: {
  currentScreen?: string | null;
  platform?: BrainPlatform | string | null;
  uiSnapshot?: BrainUiSnapshot | null;
  playbackState?: BrainPlaybackState | null;
}): DetectedScreenInfo {
  const snap = opts.uiSnapshot || null;
  const platform = normalizePlatform(snap?.platform || opts.platform);
  const activeModal = snap?.activeModal ? String(snap.activeModal).trim() : null;
  const activeTab = snap?.activeTab ? String(snap.activeTab).trim() : null;

  // 1. Check active modal first (modals intercept user commands like "close" / "download 720p")
  if (activeModal) {
    const modalDef = findScreenByAlias(activeModal);
    if (modalDef) {
      return toDetectedInfo(modalDef, {
        platform,
        confidence: 0.96,
        source: 'snapshot',
        activeModal,
        activeTab,
        matchedSignals: [`activeModal:${activeModal}`],
      });
    }
  }

  // 2. Build searchable signal corpus from uiSnapshot
  const corpusParts: string[] = [];
  if (snap) {
    if (snap.title) corpusParts.push(snap.title);
    if (snap.activeSection) corpusParts.push(snap.activeSection);
    if (snap.activeTab) corpusParts.push(snap.activeTab);
    if (Array.isArray(snap.visibleTabs)) corpusParts.push(...snap.visibleTabs);
    if (Array.isArray(snap.visibleButtons)) corpusParts.push(...snap.visibleButtons);
    if (Array.isArray(snap.visibleSections)) corpusParts.push(...snap.visibleSections);
    if (Array.isArray(snap.visibleText)) corpusParts.push(...snap.visibleText);
  }
  const corpus = corpusParts.join(' ').toLowerCase();

  // 3. Explicit screen match (unless it's generic 'home' / 'neli-ai-lab' and snapshot strongly suggests something else)
  const explicitRaw = (opts.currentScreen || '').trim();
  const explicitDef = findScreenByAlias(explicitRaw);
  const explicitIsSpecific = Boolean(
    explicitDef && explicitRaw.toLowerCase() !== 'home' && explicitRaw.toLowerCase() !== 'neli-ai-lab'
  );

  if (explicitIsSpecific && explicitDef) {
    return toDetectedInfo(explicitDef, {
      platform,
      confidence: 0.97,
      source: 'explicit',
      activeModal,
      activeTab,
      matchedSignals: [`currentScreen:${explicitRaw}`],
    });
  }

  // 4. Route pattern detection
  const route = String(snap?.route || '').trim().toLowerCase();
  if (route) {
    for (const def of NELIPLAY_SCREEN_MAP) {
      for (const pattern of def.routePatterns) {
        if (new RegExp(pattern, 'i').test(route)) {
          return toDetectedInfo(def, {
            platform,
            confidence: 0.94,
            source: 'route',
            activeModal,
            activeTab,
            matchedSignals: [`route:${route}`],
          });
        }
      }
    }
  }

  // 5. Structural snapshot flags (TV keyboard / video player)
  if (snap?.hasKeyboard && platform === 'tv') {
    const tvDef = SCREEN_BY_ID.get('tv_search')!;
    return toDetectedInfo(tvDef, {
      platform,
      confidence: 0.92,
      source: 'snapshot',
      activeModal,
      activeTab,
      matchedSignals: ['hasKeyboard:true', 'platform:tv'],
    });
  }

  if (snap?.hasVideoPlayer || opts.playbackState?.active) {
    const isLive = opts.playbackState?.mediaType === 'live' || corpus.includes('all live channels') || corpus.includes('watch live now');
    const targetDef = SCREEN_BY_ID.get(isLive ? 'live_tv' : 'vod_watch')!;
    return toDetectedInfo(targetDef, {
      platform,
      confidence: 0.91,
      source: 'snapshot',
      activeModal,
      activeTab,
      matchedSignals: [
        snap?.hasVideoPlayer ? 'hasVideoPlayer:true' : 'playbackState.active:true',
        isLive ? 'mediaType:live' : 'mediaType:vod',
      ],
    });
  }

  // 6. Keyword / label scoring across UI snapshot
  if (corpus.trim().length > 0) {
    let best: { def: NeliPlayScreenDefinition; score: number; hits: string[] } | null = null;
    for (const def of NELIPLAY_SCREEN_MAP) {
      let score = 0;
      const hits: string[] = [];
      for (const kw of def.signalKeywords) {
        if (corpus.includes(kw.toLowerCase())) {
          score += kw.includes(' ') ? 3 : 2;
          hits.push(`text:${kw}`);
        }
      }
      if (snap?.visibleButtons?.length) {
        const lowerBtns = snap.visibleButtons.map((b) => b.toLowerCase());
        for (const btn of def.buttons) {
          if (lowerBtns.some((b) => b.includes(btn.toLowerCase()))) {
            score += 1.5;
            if (hits.length < 6) hits.push(`btn:${btn}`);
          }
        }
      }
      if (snap?.visibleTabs?.length) {
        const lowerTabs = snap.visibleTabs.map((t) => t.toLowerCase());
        for (const tab of def.tabs) {
          if (lowerTabs.some((t) => t === tab.toLowerCase())) {
            score += 1.2;
            if (hits.length < 6) hits.push(`tab:${tab}`);
          }
        }
      }
      if (def.platforms.includes(platform)) score += 0.3;

      if (score >= 2.5 && (!best || score > best.score)) {
        best = { def, score, hits };
      }
    }

    if (best) {
      const confidence = Math.min(0.95, Number((0.6 + best.score * 0.04).toFixed(2)));
      return toDetectedInfo(best.def, {
        platform,
        confidence,
        source: 'snapshot',
        activeModal,
        activeTab,
        matchedSignals: best.hits.slice(0, 6),
      });
    }
  }

  // 7. Explicit 'home' or fallback
  if (explicitDef) {
    return toDetectedInfo(explicitDef, {
      platform,
      confidence: 0.85,
      source: 'explicit',
      activeModal,
      activeTab,
      matchedSignals: [`currentScreen:${explicitRaw}`],
    });
  }

  return toDetectedInfo(SCREEN_BY_ID.get('home')!, {
    platform,
    confidence: 0.5,
    source: 'fallback',
    activeModal,
    activeTab,
    matchedSignals: ['default:home'],
  });
}

export function getScreenDefinition(screenId: string): NeliPlayScreenDefinition | undefined {
  return SCREEN_BY_ID.get(screenId);
}

export function getPublicScreenCatalog() {
  return {
    totalScreens: NELIPLAY_SCREEN_MAP.length,
    supportedPlatforms: ['mobile', 'tv', 'pc', 'web'] as BrainPlatform[],
    screens: NELIPLAY_SCREEN_MAP.map((s) => ({
      id: s.id,
      label: s.label,
      platforms: s.platforms,
      scrollable: s.scrollable,
      supportsSeeking: s.supportsSeeking,
      supportsHorizontalRails: s.supportsHorizontalRails,
      supportsDpad: s.supportsDpad,
      tabs: s.tabs,
      sections: s.sections,
      buttons: s.buttons,
      availableActions: s.availableActions,
      descriptionSw: s.descriptionSw,
      descriptionEn: s.descriptionEn,
    })),
    integrationContract: {
      endpoint: 'POST /api/brain/chat',
      recommendedContextFields: {
        sessionId: 'string (stable per device/user session)',
        platform: '"mobile" | "tv" | "pc" | "web"',
        currentScreen: 'optional explicit screen id (auto-detected from uiSnapshot if omitted)',
        uiSnapshot: {
          route: 'e.g. "/vod/123/play" or "/"',
          title: 'visible page/header title',
          activeTab: 'currently selected tab label',
          activeModal: 'optional modal id e.g. "download_sheet" | "login_modal"',
          scrollPercent: '0..100',
          hasVideoPlayer: 'boolean',
          hasKeyboard: 'boolean (true on Smart TV search keyboard)',
          focusedItemTitle: 'currently D-pad focused item on TV',
          visibleTabs: 'string[]',
          visibleButtons: 'string[]',
          visibleSections: 'string[]',
          visibleText: 'string[] (short list of key visible labels)',
          onScreenItems: '[{ index: 1, id, title, type }]',
        },
        playbackState: {
          active: 'boolean',
          mediaType: '"vod" | "live"',
          title: 'string',
          paused: 'boolean',
          currentTime: 'number (seconds)',
          duration: 'number (seconds)',
          quality: 'string',
        },
      },
      actionTypesReturned: [
        'NAVIGATE', 'SEARCH', 'PLAY_VOD', 'PLAY_CHANNEL', 'OPEN_VOD_DETAILS',
        'CONTINUE_WATCHING', 'PLAYER_CONTROL', 'SCROLL', 'SELECT_TAB',
        'DPAD_NAVIGATE', 'UI_ACTION', 'CHANGE_LANGUAGE', 'OPEN_AGE_GATE', 'NONE',
      ],
    },
  };
}
