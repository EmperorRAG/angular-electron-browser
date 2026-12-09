export const PERMISSION_KINDS = [
    'camera',
    'microphone',
    'location',
    'notifications',
    'clipboard',
    'language-model',
];
export const CLEAR_DATA_RANGES = [
    'hour',
    'day',
    'week',
    'month',
    'all',
];
/**
 * How far back each range of "Clear browsing data" reaches, in milliseconds. `all` has no limit. Each is what
 * the dialog calls it: `month` is its "Last 4 weeks".
 */
export const CLEAR_DATA_RANGE_MS = {
    hour: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    month: 4 * 7 * 24 * 60 * 60 * 1000,
    all: Number.POSITIVE_INFINITY,
};
export const KIND_LISTS_ARE_COMPLETE = true;
