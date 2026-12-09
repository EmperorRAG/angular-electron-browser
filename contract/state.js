/** A model's id: what names it in the `ai` slice, in the setting `aiModel` and in the requests about it. */
export function isAiModelId(id) {
    return /^[a-z0-9][a-z0-9.-]{0,63}$/.test(id);
}
/**
 * The most model files a person may have added at a time: each is a copy of gigabytes in Oriel's folder. The
 * main process keeps to it, and says through `AiState.canAdd` when it is reached.
 */
export const AI_MAX_ADDED = 8;
/** The order slices are listed in wherever every slice is walked. */
export const SLICE_NAMES = [
    'window',
    'tabs',
    'bookmarks',
    'downloads',
    'prompts',
    'settings',
    'sitePermissions',
    'ai',
    'languages',
];
export const SLICE_NAMES_ARE_COMPLETE = true;
