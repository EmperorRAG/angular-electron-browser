/**
 * Words Oriel did not choose, made fit to stand in one of Oriel's own sentences: a page's title, the name a
 * server gives a file, what a server calls the place it guards. Whoever chose them must not be able to make the
 * sentence read as something else. So they are kept on one line, without the marks that turn text around, short,
 * and, where they stand between quotation marks, without a quotation mark of their own.
 *
 * Pure, and shared: the main process words its notices and menus with these, the window UI its dialogs.
 */

/** Characters that do not print, the two Unicode line breaks, and the marks that turn the direction of text. */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu;

/**
 * Double quotation marks, in every form Unicode has, and the marks that look like one: the double prime, the
 * double acute, the Hebrew gershayim, the ditto mark, the corner brackets and the ornaments. Words that are
 * shown between such marks must not bring their own: one in the middle would end the quotation early, and the
 * rest would read as Oriel's words. An apostrophe closes nothing and stays.
 */
const DOUBLE_QUOTATION_MARKS = /["«»ʺ˝ˮ˶״“-‟″‴‶‷⁗❝❞❠⹂〃『』〝-〟﹃﹄＂\u{1F676}-\u{1F678}]+/gu;

/** A file name that is not cut is this long at most, unless the caller says otherwise. */
const FILE_NAME_LENGTH = 48;
/**
 * How much of the end of a long file name is kept. The end says what opening the file does, so it is never the
 * part that is cut: this holds the longest extension that runs something (".settingcontent-ms").
 */
const FILE_NAME_END = 20;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Text as the characters a reader sees: a letter with its accents is one, and so is a flag or a family. */
function characters(text: string): string[] {
  return Array.from(graphemes.segment(text), (each) => each.segment);
}

function onOneLine(text: string): string {
  return text.replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Text that a page or a server chose, made fit to read in a sentence: on one line, without control characters,
 * and cut to `max` characters with an ellipsis.
 */
export function readable(text: string, max: number): string {
  const line = onOneLine(text);
  const shown = characters(line);
  return shown.length > max
    ? `${shown
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : line;
}

/**
 * Text that a page or a server chose, made fit to stand between quotation marks: `readable`, and without a
 * double quotation mark of its own.
 */
export function quotable(text: string, max: number): string {
  return readable(text.replace(DOUBLE_QUOTATION_MARKS, ' '), max);
}

/**
 * A file's name, made fit to stand between quotation marks. A name longer than `max` characters loses its
 * middle, never its end: "holiday-photos-from-the-…-and-more.pdf.exe" still says what it is.
 */
export function quotableFileName(name: string, max = FILE_NAME_LENGTH): string {
  const line = onOneLine(name.replace(DOUBLE_QUOTATION_MARKS, ' '));
  const shown = characters(line);
  if (shown.length <= max) {
    return line;
  }
  const end = Math.min(FILE_NAME_END, Math.max(1, max - 2));
  const start = Math.max(1, max - end - 1);
  return `${shown.slice(0, start).join('').trimEnd()}…${shown.slice(-end).join('').trimStart()}`;
}
