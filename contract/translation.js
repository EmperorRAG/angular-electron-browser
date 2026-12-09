/** A language by its primary subtag, in lower case: `de`, `ja`, `en`. */
export const isLanguageCode = (value) => typeof value === 'string' && /^[a-z]{2,3}$/.test(value);
export const NO_TRANSLATION = {
    phase: 'none',
    from: null,
    to: 'en',
    done: 0,
    total: 0,
    partial: false,
    checked: 0,
    changed: 0,
    problem: null,
};
