export const SUPPORTED_LOCALES = ['eng', 'dev'] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = 'eng';

// Locales served to visitors but kept out of search engines.
export const NOINDEX_LOCALES: readonly SupportedLocale[] = ['dev'];

type TranslationDict = {
  [key: string]: string | TranslationDict;
};

// Type-safe translation keys
type DeepKeys<T> = T extends object
  ? {
      [K in keyof T]: K extends string
        ? T[K] extends object
          ? `${K}.${DeepKeys<T[K]>}`
          : K
        : never;
    }[keyof T]
  : never;

// Helper to generate test translations that display keys
function generateKeyDisplayTranslations(obj: TranslationDict, prefix = ''): TranslationDict {
  const result: TranslationDict = {};
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      result[key] = fullKey;
    } else {
      result[key] = generateKeyDisplayTranslations(value, fullKey);
    }
  }
  return result;
}

const enTranslations = {
  common: {
    http_error: 'HTTP {status}',
    loading: 'Loading',
    error: 'Error',
    close_dialog: 'Close dialog',
    back_to_top: 'Back to top',
    date_formats: {
      saved_at: 'Saved {date}',
      published_at: 'Published {date}',
      captured_at: 'Captured {date}',
      updated_at: 'Updated {date}',
    },
  },
  errors: {
    not_found: 'Not found',
    invalid_response: 'Invalid response',
    failed_to_load: 'Failed to load',
    network_error: 'Network error',
    unauthorized: 'Unauthorized',
  },
  meta: {
    systems_console: 'Systems Console',
    blog: 'Blog',
    contact: 'Contact',
    lyrics: 'Playlist',
    lyric_note: 'Playlist Breakdown',
    projects: 'Projects',
  },
  blog: {
    eyebrow: 'Blog',
    title: 'Writing Log',
    description: 'Project logs, notes, and system documentation.',
    back_to_all: '← ALL POSTS',
    published: 'Published {date}',
    updated: 'Updated {date}',
  },
  nav: {
    home: 'Home',
    blog: 'Blog',
    lyrics: 'Playlist',
    projects: 'Projects',
    contact: 'Contact',
    open_menu: 'Open menu',
  },
  contact: {
    eyebrow: 'Contact',
    title: 'Say Hello',
    description:
      'Open to new opportunities and technical discussions! PGP key available for encryption.',
    email_label: 'Email',
    gpg_label: 'PGP Public Key',
  },
  hero: {
    pronunciation: '/bajˈɾam ʃaˈhin/',
    pronunciation_simple: 'bye-RAHM sha-HEEN',
    subtitle: 'Full-Stack Developer & DevOps Practitioner',
  },
  activity: {
    title: 'Activity Monitor',
    last7Days: 'Last 7 days',
    range: '{start} to {end}',
    github: 'GitHub',
    anki: 'Anki',
    github_aria: 'GitHub activity, last 7 days',
    anki_aria: 'Anki activity, last 7 days',
    github_day_aria: 'GitHub day {day}',
    anki_day_aria: 'Anki day {day}',
    streak_days: 'Streak: {count}',
    no_review_today: 'No reviews yet today',
    last7_days: 'Last 7 days',
    tooltip_with_date: '{label}: {date} ({count} {unit})',
    tooltip_without_date: '{label}: ({count} {unit})',
  },
  playlist: {
    title: 'Playlist',
    no_tracks: 'No saved tracks yet',
    synced_at: 'Synced: {value}',
    lyrics_details: 'READ BREAKDOWN',
  },
  writing: {
    title: 'Writing',
    all_posts: 'All Posts',
  },
  knowledge_graph: {
    title: 'Knowledge Graph',
    source: 'OBSIDIAN',
    stats: '{nodes} nodes · {links} links',
    fullscreen: 'Fullscreen',
    exit_fullscreen: 'Exit fullscreen',
    no_script: 'Enable JavaScript to load the interactive graph.',
  },
  projects_widget: {
    title: 'Projects',
    view_all: 'All Projects',
    empty: 'No projects published yet.',
  },
  health: {
    title: 'Live Infrastructure',
    uptime_label: 'UPTIME',
    availability_label: 'AVAILABILITY',
    latency_label: 'LATENCY',
    recency_label: 'RECENCY',
    runs: {
      one: '{count} run',
      other: '{count} runs',
    },
    checked_at: 'Checked: {value}',
  },
  git_commits: {
    title: 'Latest Updates',
    post_updates_title: 'Post Updates',
    total_changes: 'Total Changes: {value}',
    author: 'AUTHOR',
    date: 'DATE',
    hash: 'HASH',
    open_commit: 'Open commit {hash}',
    revert: 'REVERT',
    breaking: 'BREAKING',
    type_feat: 'FEATURE',
    type_fix: 'FIX',
    type_docs: 'DOCUMENTATION',
    type_chore: 'MAINTENANCE',
    type_refactor: 'REFACTOR',
    type_test: 'TEST',
    type_perf: 'PERFORMANCE',
    empty: 'No commit history available.',
  },
  footer: {
    copyright: '© {year} {name}',
    language: 'Language',
    source: 'Source',
    rss: 'RSS',
    gravity_reset: 'Reset gravity',
  },
  explorer: {
    figure: 'Explore this page in 3D',
    hint: 'Drag me onto a street between the cards to walk this page as a town.',
    explore_here: 'Explore from here',
    dialog: 'Street view of this page',
    back: 'Back to page',
    compass: 'Face north',
    map: 'Map of the town. Hover or tap to enlarge it, then pick a street to go there.',
    near: 'You are at {label}',
    no_webgl: 'The street view needs WebGL, which this browser has turned off.',
    load_failed: "Couldn't load the street view. Reload the page and try again.",
    lost_context: 'The street view stopped because the graphics context was lost.',
    open_page: 'Go to {page}',
    opening_page: 'Walking to {page}…',
    page_failed: "Couldn't open {page}.",
    guess_prompt: 'Guess where I am',
    guess_map: 'World map: pick a country. Press plus or minus to zoom.',
    guess_search: 'Find a country',
    guess_submit: 'Submit guess',
    guess_selected: '{country} selected.',
    guess_wrong: 'Not {country}, {n} guesses left',
    guess_wrong_one: 'Not {country}, 1 guess left',
    guess_zoom_in: 'Zoom in',
    guess_zoom_out: 'Zoom out',
    guess_zoom_reset: 'Show the whole world',
    guess_won: 'Found it!',
    guess_won_in: 'in {n} guesses',
    guess_won_in_one: 'in 1 guess',
    guess_lost: 'Bad luck',
    guess_answer: "I'm in {country}",
    guess_yours: 'Your guesses',
    guess_time: 'Time taken {time}',
    guess_continue: 'Continue',
    guess_offline: 'Guessing is offline right now. Try again in a moment.',
    guess_expired: 'That round expired, so a new one started.',
    guess_limited: 'Too many tries in a row. Wait a few seconds.',
    guess_retry: 'Retry',
  },
  arena: {
    dialog: 'Arena',
    crowbar_give: 'Give the figure the crowbar',
    crowbar_take: 'Take the crowbar back',
    armed_live: 'The figure is holding the crowbar. Drag it onto the page to join the arena.',
    unarmed_live: 'The crowbar is back in its slot.',
    figure_armed: 'Join the arena, a multiplayer game. Needs a GitHub sign-in.',
    hint_join: 'Join the arena',
    hint_walk: 'Walk the street instead',
    drop_here: 'Drop to join the arena',
    crowbar_locked: 'Crowbar locked. Log in with GitHub to unlock it.',
    unlock_title: 'Log in with GitHub to unlock the crowbar for Pegman',
    unlock_body:
      'The arena uses your GitHub login as your name. It reads your public profile only. While you play, it sends frame rate, network and error stats to this site to fix bugs, never keys, chat or positions.',
    unlock_button: 'Log in',
    signin_title: 'Sign in to play',
    signin_body:
      'The arena uses your GitHub login as your name. It reads your public profile only. While you play, it sends frame rate, network and error stats to this site to fix bugs, never keys, chat or positions.',
    signin_button: 'Sign in with GitHub',
    enter: 'Enter the arena',
    click_to_play: 'Click to play',
    tap_to_play: 'Tap to play',
    connecting: 'Connecting…',
    region: 'Server: EU, Nuremberg',
    paused: 'Paused',
    resume: 'Resume',
    settings: 'Settings',
    leave: 'Leave arena',
    sensitivity: 'Mouse sensitivity',
    invert_y: 'Invert mouse Y',
    fov: 'Field of view',
    keyboard_look: 'Turn with arrow keys',
    bob: 'View bob and shake',
    volume: 'Volume',
    mute: 'Mute',
    health: 'Health',
    armour: 'Armour',
    low: 'Low',
    hold: 'HOLD',
    kg: '{n} kg',
    pickup_health: '+{n} health',
    pickup_armour: '+{n} armour',
    fragged_by: 'You were fragged by {login}',
    fragged_self: 'You fragged yourself',
    respawning: 'Respawning…',
    click_respawn: 'Click to respawn',
    tap_respawn: 'Tap to respawn',
    you_fragged: 'You fragged {login} with the {weapon}',
    weapon_crowbar: 'crowbar',
    weapon_gauss: 'gauss gun',
    weapon_shotgun: 'shotgun',
    weapon_bombs: 'bombs',
    weapon_grenade: 'grenade',
    bomb_grenade: 'frag',
    bomb_smoke: 'smoke',
    bomb_flash: 'flash',
    weapon_prop: 'a flying prop',
    weapon_fall: 'a fall',
    scoreboard: 'Scoreboard',
    players: '{n} / {max}',
    col_player: 'Player',
    col_frags: 'Frags',
    col_deaths: 'Deaths',
    col_ping: 'Ping',
    quick_0: 'gg',
    quick_1: 'nice one',
    quick_2: 'oops',
    quick_3: 'over here',
    quick_4: 'π!',
    err_offline: 'The arena is offline right now.',
    err_full: 'The arena is full. Try again in a minute.',
    err_too_new: 'GitHub accounts must be at least 30 days old to play.',
    err_banned: 'This account cannot join the arena.',
    err_admin_only: 'The arena is not open yet.',
    err_updated: 'The arena was updated. Reload the page.',
    err_updating: 'The arena is updating. Reconnecting…',
    err_replaced: 'You are playing in another tab.',
    err_idle: 'Disconnected for inactivity.',
    err_lost: 'Connection lost.',
    retry: 'Try again',
    reload: 'Reload',
    restarting: 'The server is restarting. Reconnecting…',
  },
  lyrics: {
    eyebrow: 'Playlist',
    title: 'Processed Lyrics',
    description:
      'I like dissecting German song lyrics for language learning; here is my playlist processed & served for fun.',
    latest: 'Latest',
    saved_at: 'Saved {date}',
    no_tracks: 'No tracks processed yet.',
    all: 'All',
    total: '{count} total',
    page: 'Page {page} / {totalPages}',
    per_page: '{count}/page',
    could_not_load_page: 'Could not load page: {error}',
    prev: 'PREV',
    next: 'NEXT',
    back_to_all: '← ALL TRACKS',
    loading: 'Loading…',
    could_not_load_note: 'Could not load playlist breakdown',
    note_label: 'Playlist Breakdown',
    open_track: 'OPEN TRACK',
    read_lyrics: 'READ LYRICS',
    updated_at: 'Updated {date}',
    background: 'Background',
    vocabulary: 'Vocabulary',
    flashcards: 'Practice Deck',
    flashcards_flip_hint: 'Tap card to flip',
    flashcards_tap_hint: 'Tap',
    flashcards_rate_hint: 'Swipe card to rate',
    flashcards_known_hint: 'Easy',
    flashcards_review_hint: 'Hard',
    flashcards_round: 'Round {round}',
    flashcards_completed: 'Deck complete',
    flashcards_completed_sub: 'You cleared this track. Reset progress any time to practice again.',
    flashcards_remaining: '{count} cards left',
    flashcards_reset: 'Reset progress',
    flashcards_no_script: 'Enable JavaScript to use the flashcard deck.',
    literal: 'Literal:',
    meaning: 'Meaning:',
    not_found: 'Not found',
    invalid_response: 'Invalid response',
    failed_to_load: 'Failed to load',
  },
  projects: {
    eyebrow: 'Projects',
    title: 'Project Archive',
    description: 'Selected builds, archived experiments, and works in progress.',
    back_to_all: '← ALL PROJECTS',
    gallery_prev: 'Previous image',
    gallery_next: 'Next image',
    gallery_maximize: 'Maximize',
    gallery_image_alt: '{title} image {index}',
    gallery_no_script:
      'JavaScript is disabled, so all project images are listed in place of the gallery.',
  },
};

/** The arena chunks' strings, sent as JSON in <script data-arena-labels> by ExplorerFigure.astro. */
export type ArenaLabels = typeof enTranslations.arena;

export const translations: Record<SupportedLocale, TranslationDict> = {
  eng: enTranslations,
  dev: generateKeyDisplayTranslations(enTranslations),
};

export type TranslationKey = DeepKeys<typeof enTranslations>;

export function t(
  key: TranslationKey,
  params?: Record<string, string | number>,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const keys = key.split('.');
  let value: TranslationDict | string = translations[locale];

  for (const k of keys) {
    if (typeof value === 'string') return key;
    value = value?.[k];
    if (!value) return key;
  }

  if (typeof value !== 'string') return key;

  if (!params) return value;

  return value.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
}

export function plural(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}
