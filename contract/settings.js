import { isAiModelId } from './state';
export const SEARCH_ENGINES = {
    duckduckgo: { name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
    startpage: { name: 'Startpage', template: 'https://www.startpage.com/sp/search?query=%s' },
    ecosia: { name: 'Ecosia', template: 'https://www.ecosia.org/search?q=%s' },
};
export const SEARCH_ENGINE_IDS = [
    'duckduckgo',
    'startpage',
    'ecosia',
    'custom',
];
export const COLOR_SCHEMES = [
    'system',
    'light',
    'dark',
];
export const DEFAULT_SETTINGS = {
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
export const SETTING_NAMES = Object.keys(DEFAULT_SETTINGS);
const MAX_ADDRESS_LENGTH = 2048;
/** A full `http:` or `https:` address. */
export function isWebAddress(value) {
    if (value.length > MAX_ADDRESS_LENGTH || !URL.canParse(value)) {
        return false;
    }
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
}
/** What is wrong with each field, in words the settings page shows as they are. Empty when the value can be saved. */
export function settingsProblems(settings) {
    const problems = {};
    if (settings.homepage !== '' && !isWebAddress(settings.homepage)) {
        problems.homepage = 'Use a full address that starts with https://';
    }
    if (settings.searchEngine === 'custom') {
        if (settings.customSearchUrl === '') {
            problems.customSearchUrl = 'Enter the search address.';
        }
        else if (!settings.customSearchUrl.includes('%s')) {
            problems.customSearchUrl = 'Put %s where the search words go.';
        }
        else if (!isWebAddress(settings.customSearchUrl.replace('%s', 'words'))) {
            problems.customSearchUrl = 'Use a full address that starts with https://';
        }
    }
    return problems;
}
function isOneOf(value, allowed) {
    return typeof value === 'string' && allowed.includes(value);
}
/**
 * Settings from anything: a file on disk, an argument over IPC. A field that is missing or of the wrong type
 * takes its value from `base`; unknown fields are dropped. The result can still have problems
 * (`settingsProblems`): this only makes it the right shape.
 */
export function sanitizeSettings(value, base = DEFAULT_SETTINGS) {
    const source = typeof value === 'object' && value !== null ? value : {};
    const text = (name) => {
        const candidate = source[name];
        return typeof candidate === 'string' && candidate.length <= MAX_ADDRESS_LENGTH
            ? candidate.trim()
            : base[name];
    };
    const flag = (name) => {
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
        aiModel: typeof aiModel === 'string' && (aiModel === '' || isAiModelId(aiModel))
            ? aiModel
            : base.aiModel,
        translationOffer: flag('translationOffer'),
        translationCheck: flag('translationCheck'),
    };
}
/** The search address the omnibox uses, with `%s` where the words go. */
export function searchTemplateOf(settings) {
    if (settings.searchEngine !== 'custom') {
        return SEARCH_ENGINES[settings.searchEngine].template;
    }
    // A custom address that is not usable yet must not break searching.
    return settingsProblems(settings).customSearchUrl
        ? SEARCH_ENGINES[DEFAULT_SETTINGS.searchEngine].template
        : settings.customSearchUrl;
}
/** The search engine's name, for "Search with …" labels. */
export function searchEngineName(settings) {
    if (settings.searchEngine !== 'custom') {
        return SEARCH_ENGINES[settings.searchEngine].name;
    }
    const template = searchTemplateOf(settings);
    return URL.canParse(template) ? new URL(template).hostname : 'your search engine';
}
