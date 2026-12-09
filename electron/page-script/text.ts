/**
 * Text as the page script reads it: HTML's white space made single spaces, the white space at a text's ends
 * kept aside, and cuts that never split a character in two. Pure: no DOM.
 */

/** HTML's white space: space, tab, line feed, form feed and carriage return. A no-break space is a letter. */
const RUN = /[\t\n\f\r ]+/g;
const LEAD = /^[\t\n\f\r ]*/;
const TRAIL = /[\t\n\f\r ]*$/;
const BLANK = /^[\t\n\f\r ]*$/;

/** Each run of white space made one space. */
export const collapse = (value: string): string => value.replace(RUN, ' ');

/** The text holds nothing but white space, or nothing at all. */
export const isBlank = (value: string): boolean => BLANK.test(value);

/** The white space a text starts with, as it stands. */
export const leadOf = (value: string): string => LEAD.exec(value)?.[0] ?? '';

/** The white space a text ends with, as it stands. */
export const trailOf = (value: string): string => TRAIL.exec(value)?.[0] ?? '';

/** At most `length` UTF-16 units, without leaving half of a surrogate pair at the end. */
export function cut(value: string, length: number): string {
  if (value.length <= length) {
    return value;
  }
  const end = value.charCodeAt(length - 1);
  const high = end >= 0xd800 && end <= 0xdbff;
  return value.slice(0, high ? length - 1 : length);
}

/**
 * The primary subtag of a `lang` value, in lower case: `de` for `de-AT`. Empty when the value is empty, which
 * in HTML means that the language is unknown.
 */
export const primaryOf = (lang: string): string =>
  (lang.trim().split(/[-_]/)[0] ?? '').toLowerCase();
