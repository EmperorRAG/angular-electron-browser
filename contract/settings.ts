/**
 * The browser's settings: their shape, their defaults and the rules a value must meet. The settings page checks
 * a form against these rules and the main process checks again before it saves, with the same functions.
 */
import type { OriColorScheme } from '../projects/oriel-ui/src/lib/models';
import { isAiModelId } from './state';

export const SEARCH_ENGINES = {
  duckduckgo: { name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  startpage: { name: 'Startpage', template: 'https://www.startpage.com/sp/search?query=%s' },
  ecosia: { name: 'Ecosia', template: 'https://www.ecosia.org/search?q=%s' },
} as const;

export type BuiltInSearchEngine = keyof typeof SEARCH_ENGINES;
export type SearchEngineId = BuiltInSearchEngine | 'custom';

export const SEARCH_ENGINE_IDS = [
  'duckduckgo',
  'startpage',
  'ecosia',
  'custom',
] as const satisfies readonly SearchEngineId[];

export const COLOR_SCHEMES = [
  'system',
  'light',
  'dark',
] as const satisfies readonly OriColorScheme[];

export interface Settings {
  /** Where the Home button and new windows go. Empty means the new tab page. */
  readonly homepage: string;
  readonly searchEngine: SearchEngineId;
  /** The search address when `searchEngine` is `custom`, with `%s` where the words go. */
  readonly customSearchUrl: string;
  readonly appearance: OriColorScheme;
  /** Continue where you left off: reopen the last session's tabs at start. */
  readonly restoreTabs: boolean;
  readonly blockThirdPartyCookies: boolean;
  readonly showBookmarksBar: boolean;
  readonly showHomeButton: boolean;
  /**
   * Sites the person allows may use the language model on this computer. It only opens the door: the model's
   * file is fetched when the person asks for it, and where that stands is in the `ai` slice.
   */
  readonly onDeviceAi: boolean;
  /**
   * The model the person chose for this computer, by its id in the `ai` slice. Empty: Oriel picks one, which
   * is how it starts. An id that names no model this computer can run counts as empty, and main sets it so.
   */
  readonly aiModel: string;
  /** Oriel offers to translate a page in a language it can translate into English. */
  readonly translationOffer: boolean;
  /**
   * Check translations with the model on this computer: it reads translated sentences and may correct them.
   * It only opens the door, as `onDeviceAi` does: main decides for every check whether one is made.
   */
  readonly translationCheck: boolean;
}

export type SettingName = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  homepage: '',
  searchEngine: 'duckduckgo',
  customSearchUrl: '',
  appearance: 'system',
  restoreTabs: true,
  blockThirdPartyCookies: true,
  showBookmarksBar: true,
  showHomeButton: false,
  onDeviceAi: false,
  aiModel: '',
  translationOffer: true,
  translationCheck: false,
};

export const SETTING_NAMES = Object.keys(DEFAULT_SETTINGS) as readonly SettingName[];

const MAX_ADDRESS_LENGTH = 2048;

/** A full `http:` or `https:` address. */
export function isWebAddress(value: string): boolean {
  if (value.length > MAX_ADDRESS_LENGTH || !URL.canParse(value)) {
    return false;
  }
  const { protocol } = new URL(value);
  return protocol === 'https:' || protocol === 'http:';
}

/** What is wrong with each field, in words the settings page shows as they are. Empty when the value can be saved. */
export function settingsProblems(settings: Settings): { readonly [K in SettingName]?: string } {
  const problems: { [K in SettingName]?: string } = {};
  if (settings.homepage !== '' && !isWebAddress(settings.homepage)) {
    problems.homepage = 'Use a full address that starts with https://';
  }
  if (settings.searchEngine === 'custom') {
    if (settings.customSearchUrl === '') {
      problems.customSearchUrl = 'Enter the search address.';
    } else if (!settings.customSearchUrl.includes('%s')) {
      problems.customSearchUrl = 'Put %s where the search words go.';
    } else if (!isWebAddress(settings.customSearchUrl.replace('%s', 'words'))) {
      problems.customSearchUrl = 'Use a full address that starts with https://';
    }
  }
  return problems;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/**
 * Settings from anything: a file on disk, an argument over IPC. A field that is missing or of the wrong type
 * takes its value from `base`; unknown fields are dropped. The result can still have problems
 * (`settingsProblems`): this only makes it the right shape.
 */
export function sanitizeSettings(value: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const source: Readonly<Record<string, unknown>> =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const text = (name: 'homepage' | 'customSearchUrl'): string => {
    const candidate = source[name];
    return typeof candidate === 'string' && candidate.length <= MAX_ADDRESS_LENGTH
      ? candidate.trim()
      : base[name];
  };
  const flag = (
    name:
      | 'restoreTabs'
      | 'blockThirdPartyCookies'
      | 'showBookmarksBar'
      | 'showHomeButton'
      | 'onDeviceAi'
      | 'translationOffer'
      | 'translationCheck',
  ): boolean => {
    const candidate = source[name];
    return typeof candidate === 'boolean' ? candidate : base[name];
  };
  const searchEngine = source['searchEngine'];
  const appearance = source['appearance'];
  const aiModel = source['aiModel'];
  return {
    homepage: text('homepage'),
    searchEngine: isOneOf(searchEngine, SEARCH_ENGINE_IDS) ? searchEngine : base.searchEngine,
    customSearchUrl: text('customSearchUrl'),
    appearance: isOneOf(appearance, COLOR_SCHEMES) ? appearance : base.appearance,
    restoreTabs: flag('restoreTabs'),
    blockThirdPartyCookies: flag('blockThirdPartyCookies'),
    showBookmarksBar: flag('showBookmarksBar'),
    showHomeButton: flag('showHomeButton'),
    onDeviceAi: flag('onDeviceAi'),
    aiModel:
      typeof aiModel === 'string' && (aiModel === '' || isAiModelId(aiModel))
        ? aiModel
        : base.aiModel,
    translationOffer: flag('translationOffer'),
    translationCheck: flag('translationCheck'),
  };
}

/** The search address the omnibox uses, with `%s` where the words go. */
export function searchTemplateOf(settings: Settings): string {
  if (settings.searchEngine !== 'custom') {
    return SEARCH_ENGINES[settings.searchEngine].template;
  }
  // A custom address that is not usable yet must not break searching.
  return settingsProblems(settings).customSearchUrl
    ? SEARCH_ENGINES[DEFAULT_SETTINGS.searchEngine as BuiltInSearchEngine].template
    : settings.customSearchUrl;
}

/** The search engine's name, for "Search with …" labels. */
export function searchEngineName(settings: Settings): string {
  if (settings.searchEngine !== 'custom') {
    return SEARCH_ENGINES[settings.searchEngine].name;
  }
  const template = searchTemplateOf(settings);
  return URL.canParse(template) ? new URL(template).hostname : 'your search engine';
}
