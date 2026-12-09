/**
 * Oriel's own addresses. `oriel://chrome/` is the window UI (never shown in a tab); every other host is an Oriel
 * page that the window UI draws in the page area while the tab's native view holds a blank placeholder entry.
 */
export const ORIEL_SCHEME = 'oriel';
export const UI_HOST = 'chrome';
/** Origin of the window UI. IPC is accepted from this origin only. */
export const UI_ORIGIN = `${ORIEL_SCHEME}://${UI_HOST}`;
export const SHELL_URL = `${UI_ORIGIN}/`;
export const INTERNAL_PAGES = [
    'newtab',
    'history',
    'bookmarks',
    'downloads',
    'settings',
    'licences',
];
/** Tab titles of the Oriel pages. Sentence case, as the voice rules ask. */
export const INTERNAL_PAGE_TITLES = {
    newtab: 'New tab',
    history: 'History',
    bookmarks: 'Bookmarks',
    downloads: 'Downloads',
    settings: 'Settings',
    licences: 'Licences',
};
export const NEW_TAB_URL = internalUrl('newtab');
export function internalUrl(page, path = '/') {
    return `${ORIEL_SCHEME}://${page}${path.startsWith('/') ? path : `/${path}`}`;
}
/** Returns the page an `oriel://` address names, or `null` for anything else (the window UI's own host included). */
export function parseInternalUrl(url) {
    if (!URL.canParse(url))
        return null;
    const parsed = new URL(url);
    if (parsed.protocol !== `${ORIEL_SCHEME}:`)
        return null;
    const page = INTERNAL_PAGES.find((name) => name === parsed.hostname);
    return page ? { page, path: parsed.pathname || '/' } : null;
}
export function isInternalUrl(url) {
    return parseInternalUrl(url) !== null;
}
