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
 * A server as people read it, from the contract's `host:port`: `staff.example:443` is `staff.example`, and a
 * port that says something stays (`localhost:8080`).
 */
export function serverName(hostAndPort: string): string {
  // The contract gives no scheme. Port 80 is http's own; everything else is read as https, whose own is 443.
  const address = `${hostAndPort.endsWith(':80') ? 'http' : 'https'}://${hostAndPort}`;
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

/**
 * What a screen reader says when focus enters a question, as one text: its name, then its description. The
 * layer says this when it must not move focus, so both ways of learning of a question use the same words.
 */
export function spokenText(question: HTMLElement, hint: string): string {
  const owner = question.ownerDocument;
  // Piece by piece, with a space between: `textContent` runs the last word of one paragraph into the first
  // word of the next.
  const words = (element: Element | null): string[] => {
    const pieces: string[] = [];
    const walker = element ? owner.createTreeWalker(element, NodeFilter.SHOW_TEXT) : null;
    while (walker?.nextNode()) {
      pieces.push(walker.currentNode.textContent ?? '');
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
