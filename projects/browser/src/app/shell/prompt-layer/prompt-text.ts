import { toDisplayUrl } from 'oriel-ui';

/**
 * Characters that do not print, and the ones that turn the direction of text. A page chooses the words it is
 * quoted with, and must not be able to use these to make a question read as something else.
 */
const UNPRINTABLE = /[\p{Cc}\p{Bidi_Control}]+/gu;

/**
 * Text that a page or a server chose, made fit to read in a sentence: on one line, without control characters,
 * and cut to `max` characters with an ellipsis.
 */
export function readable(text: string, max: number): string {
  const plain = text.replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim();
  // By character, not by code unit: a cut must not land inside a surrogate pair.
  const characters = [...plain];
  return characters.length > max
    ? `${characters
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : plain;
}

/**
 * Double quotation marks, in every form Unicode has. Words that are shown between such marks must not bring
 * their own: one in the middle would end the quotation early, and the rest would read as Oriel's words. An
 * apostrophe closes nothing and stays.
 */
const DOUBLE_QUOTATION_MARKS =
  /["\u00AB\u00BB\u201C-\u201F\u2033\u2036\u275D\u275E\u2E42\u301D-\u301F\uFF02]+/g;

/**
 * Text that a page or a server chose, made fit to stand between quotation marks: `readable`, and without a
 * double quotation mark of its own.
 */
export function quotable(text: string, max: number): string {
  return readable(text.replace(DOUBLE_QUOTATION_MARKS, ' '), max);
}

/**
 * A server as people read it, from the contract's `host:port`: `staff.example:443` is `staff.example`, and a
 * port that says something stays (`localhost:8080`).
 *
 * @param insecure The server is reached over plain http, whose own port is 80. Otherwise the port that goes
 *   without saying is 443.
 */
export function serverName(hostAndPort: string, insecure = false): string {
  const address = `${insecure ? 'http' : 'https'}://${hostAndPort}`;
  return URL.canParse(address) ? toDisplayUrl(address, 'host') : hostAndPort;
}

/**
 * The site behind an origin, by its host as everywhere else in Oriel. Empty when the origin is not a website's
 * (a file, an opaque origin): there is no host to name.
 */
export function siteName(origin: string): string {
  return URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol)
    ? toDisplayUrl(origin, 'host')
    : '';
}

/** The elements that start a line of their own: a break between two of them is a pause when read out. */
const PARAGRAPH = 'p, div, li, section, header, h1, h2, h3, h4, h5, h6';

/**
 * What a screen reader says when focus enters a question, as one text: its name, then its description. The
 * layer says this when it must not move focus, so both ways of learning of a question use the same words.
 */
export function spokenText(question: HTMLElement, hint: string): string {
  const owner = question.ownerDocument;
  // Paragraph by paragraph, with a space between: `textContent` runs the last word of one paragraph into the
  // first word of the next. Within a paragraph the text is taken as it stands, so that a part of a sentence
  // that has an element of its own (a quoted name, say) stays against the marks around it.
  const words = (element: Element | null): string[] => {
    const pieces: string[] = [];
    let paragraph: Element | null | undefined;
    const walker = element ? owner.createTreeWalker(element, NodeFilter.SHOW_TEXT) : null;
    while (walker?.nextNode()) {
      const text = walker.currentNode.textContent ?? '';
      const within = walker.currentNode.parentElement?.closest(PARAGRAPH) ?? null;
      if (within === paragraph && pieces.length) {
        pieces[pieces.length - 1] += text;
      } else {
        pieces.push(text);
      }
      paragraph = within;
    }
    return pieces;
  };
  const read = (attribute: string): string =>
    (question.getAttribute(attribute) ?? '')
      .split(/\s+/)
      .flatMap((id) => (id ? words(owner.getElementById(id)) : []))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const name = read('aria-labelledby');
  const description = read('aria-describedby');
  // A heading has no full stop of its own; before what it heads, a colon gives the pause the line break gives
  // the eye.
  const lead = !name || !description || /[.?!:]$/.test(name) ? name : `${name}:`;
  const text = [lead, description].filter(Boolean).join(' ');
  const sentence = !text || /[.?!]$/.test(text) ? text : `${text}.`;
  return [sentence, hint].filter(Boolean).join(' ');
}
