/**
 * The page script's pictures, for one document: which pictures there are (`pictures`), one picture's pixels
 * where the page itself may read them (`pixels`), the translated text over a picture (`overlay`), and its
 * removal (`clear`). `script.ts` checks the token and wraps each call in `guarded`; what it hands on here is
 * a call with the document's own token. Like the text's calls, each one checks what it finds, does a bounded
 * amount of work and answers plain data.
 *
 * `pictures` lists, in document order, the pictures that have no overlay and that were not gone through: a
 * picture is gone through once `pixels` was asked for it, whatever it answered, until `clear`. So each run
 * reads the next ones. For an `<img>` the mark holds for the address it was listed with: one that shows
 * another address since (a lazy page swaps its placeholder for the picture) is listed again, under its id.
 *
 * What it makes:
 * - for each `pixels`, a canvas of its own, which never joins the page and is emptied afterwards;
 * - for each `overlay`, one host element after the picture (after its `<picture>` when it has one) with an
 *   open shadow root, which holds the text as text. The root adopts one constructed stylesheet and each box is
 *   placed through CSSOM: no `style` attribute is written as markup, and no `<style>` element is made;
 * - while a host is shown, one `ResizeObserver`, which keeps the hosts over their pictures and removes a host
 *   whose picture has gone;
 * - on each `<img>` that has a host, a `load` and an `error` listener of the script's own, added with the host
 *   and removed with it: an `<img>` that loads another picture (a reader that turns its page by its `src`, at
 *   the same size, which the observer does not see) loses the old picture's host at once.
 */
import type { MakeWatch, PictureLayout, SizeWatch } from './layout';
import { PAGE_LIMITS } from './page-shapes';
import {
  PICTURE_LIMITS,
  type Picture,
  type PictureList,
  type Pixels,
  type Shown,
  type ShownLine,
} from './picture-shapes';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
/** What a `pixels` answer's data begins with. */
const PNG_PREFIX = 'data:image/png;base64,';
/** The attribute that marks a host, whose value is its picture's id. */
export const HOST_ATTRIBUTE = 'data-oriel-pictures';
/** The name of the group that holds a picture's lines. */
export const GROUP_NAME = 'Translated text of this picture';
/** Elements one `pictures` call looks at, at most, and how often it asks the clock. */
export const LOOKS_A_CALL = 20_000;
const CLOCK_EVERY = 64;
/** Ancestors with a `translate` attribute climbed past, at most. */
const CLIMB = 4_096;
/** The largest side main may give an overlay, in the reader's pixels. */
const MAX_SIDE = 65_536;
/** A language tag for the overlay's text, such as `en` or `pt-BR`. */
const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
/** A line is at least as wide as its region, and as wide as its text needs up to this measure. */
const MEASURE = '12em';

/**
 * The hosts' and the lines' look. The host keeps the page's styles out (`all: initial`, which wins over the
 * page's own rules from inside the host's shadow root, as `!important` does) and lies over the picture's
 * border box, which it is given in four custom properties: `all` leaves those alone. Each line is centred on
 * its region, in the system's colours, as wide as its text needs between the region's width and a measure,
 * and as tall as its text: it grows and never clips. Nothing takes a pointer.
 */
export const SHEET = `
:host {
  all: initial !important;
  display: block !important;
  position: absolute !important;
  left: var(--oriel-left) !important;
  top: var(--oriel-top) !important;
  width: var(--oriel-width) !important;
  height: var(--oriel-height) !important;
  pointer-events: none !important;
  color-scheme: light dark !important;
}
div {
  position: absolute;
  inset: 0;
}
p {
  position: absolute;
  box-sizing: border-box;
  width: max-content;
  margin: 0;
  padding: 0.125em 0.375em;
  translate: -50% 0;
  border: 1px solid CanvasText;
  background: Canvas;
  color: CanvasText;
  font: 0.875em/1.3 system-ui, sans-serif;
  text-align: center;
  overflow-wrap: break-word;
}
`;

const GONE: Pixels = { ok: false, why: 'gone' };
const EMPTY: Pixels = { ok: false, why: 'empty' };
const TAINTED: Pixels = { ok: false, why: 'tainted' };

type PictureElement = HTMLImageElement | HTMLCanvasElement;

/** A picture as it was listed last. */
interface Listed {
  readonly element: PictureElement;
  /** `currentSrc` then, `''` for a canvas: an `<img>` that shows another address shows another picture. */
  readonly src: string;
}

/** A host shown over a picture. */
interface Overlay extends Listed {
  readonly host: HTMLElement;
  /** The `load` and `error` listener on an `<img>`. */
  readonly heard: () => void;
  /** The element the picture's offsets are measured from, watched with the picture. */
  container: Element | null;
}

export interface PictureDeps {
  readonly document: Document;
  readonly layout: PictureLayout;
  readonly watch: MakeWatch;
  /** Milliseconds, for the time `pictures` may look. */
  readonly now: () => number;
  readonly msACall: number;
}

export interface PictureScript {
  pictures(): PictureList;
  pixels(id: unknown): Pixels | null;
  overlay(shown: unknown): boolean | null;
  clear(): true;
}

const isImage = (element: PictureElement): element is HTMLImageElement =>
  element.localName === 'img';

/** An `<img>` or a `<canvas>` of HTML's. */
function pictureOf(node: Element | undefined): PictureElement | null {
  if (node === undefined || node.namespaceURI !== HTML_NS) {
    return null;
  }
  return node.localName === 'img' || node.localName === 'canvas' ? (node as PictureElement) : null;
}

/** The picture's own pixels: an `<img>` only once it is complete. */
function ownSize(element: PictureElement): { width: number; height: number } | null {
  if (isImage(element)) {
    return element.complete ? { width: element.naturalWidth, height: element.naturalHeight } : null;
  }
  return { width: element.width, height: element.height };
}

const srcOf = (element: PictureElement): string => (isImage(element) ? element.currentSrc : '');

/** The address an `<img>` was loaded from, when it is an `http:` or `https:` one within its length. */
function addressOf(src: string): string | null {
  if (src.length > PICTURE_LIMITS.urlLength) {
    return null;
  }
  const url = URL.parse(src);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    return null;
  }
  return url.href.length <= PICTURE_LIMITS.urlLength ? url.href : null;
}

/**
 * Oriel leaves the picture alone: it is in a part that is not translated (`translate="no"`, by the nearest
 * `translate` that says yes or no, or `.notranslate`), in an editable part, whose content an overlay would
 * join, or inside SVG or MathML.
 */
function isClosed(element: Element): boolean {
  if (element.closest('.notranslate, svg, math') !== null) {
    return true;
  }
  if ((element as HTMLElement).isContentEditable === true) {
    return true;
  }
  const editable = element.closest('[contenteditable]');
  if (
    editable !== null &&
    editable.getAttribute('contenteditable')?.trim().toLowerCase() !== 'false'
  ) {
    return true;
  }
  let at = element.closest('[translate]');
  for (let climbed = 0; at !== null && climbed < CLIMB; climbed += 1) {
    const said = at.getAttribute('translate')?.trim().toLowerCase();
    if (said === 'no') {
      return true;
    }
    if (said === 'yes' || said === '') {
      return false;
    }
    at = at.parentElement?.closest('[translate]') ?? null;
  }
  return false;
}

/** The size `pixels` draws at: the picture's own, made smaller so that its longer side is `side` at most. */
function drawnSize(width: number, height: number): { width: number; height: number } {
  const longer = Math.max(width, height);
  if (longer <= PICTURE_LIMITS.side) {
    return { width, height };
  }
  const scale = PICTURE_LIMITS.side / longer;
  const side = (value: number): number =>
    Math.min(PICTURE_LIMITS.side, Math.max(1, Math.round(value * scale)));
  return { width: side(width), height: side(height) };
}

const isSecurityError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { name?: unknown }).name === 'SecurityError';

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isSide = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= MAX_SIDE;

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** `value` as a percentage of `whole`, to a thousandth. */
const percent = (value: number, whole: number): string =>
  `${Math.round((value / whole) * 100_000) / 1000}%`;

/** One line main sent, checked: four finite numbers and a text within its length. */
function readLine(value: unknown): ShownLine | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { x, y, w, h, text } = value as Record<string, unknown>;
  if (!isNumber(x) || !isNumber(y) || !isNumber(w) || !isNumber(h)) {
    return null;
  }
  if (typeof text !== 'string' || text.length > PICTURE_LIMITS.lineLength) {
    return null;
  }
  return { x, y, w, h, text };
}

/** What main sent to `overlay`, checked: every field of `Shown` within its limit, or `null`. */
function readShown(value: unknown): Shown | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { id, width, height, lang, lines } = value as Record<string, unknown>;
  if (!isId(id) || !isSide(width) || !isSide(height)) {
    return null;
  }
  if (typeof lang !== 'string' || lang.length > PAGE_LIMITS.langLength || !LANG.test(lang)) {
    return null;
  }
  if (!Array.isArray(lines) || lines.length > PICTURE_LIMITS.lines) {
    return null;
  }
  const read: ShownLine[] = [];
  for (const line of lines as unknown[]) {
    const checked = readLine(line);
    if (checked === null) {
      return null;
    }
    read.push(checked);
  }
  return { id, width, height, lang, lines: read };
}

export function createPictureScript(deps: PictureDeps): PictureScript {
  const { document, layout, now } = deps;
  /** Ids only grow, and an element keeps its id for the document. */
  let nextId = 1;
  const ids = new WeakMap<Element, number>();
  const listed = new Map<number, Listed>();
  const overlays = new Map<number, Overlay>();
  /**
   * The pictures gone through since the last `clear`: each one `pixels` was asked for, whatever it answered,
   * with the `currentSrc` it was listed with. A picture that was skipped, or read and found without text, has
   * no overlay, and without this mark every call would list the same first ones again.
   */
  let goneThrough = new WeakMap<Element, string>();
  let sheet: CSSStyleSheet | null = null;
  let watch: SizeWatch | null = null;
  /** How many overlays watch each element. */
  const watched = new Map<Element, number>();

  /** In this document's own tree: not out of it, in another document, or in a shadow tree. */
  const inPage = (element: Element): boolean => element.getRootNode() === document;

  /** The picture is still in the page and shows what it showed when it was listed. */
  const isSame = (picture: Listed): boolean =>
    inPage(picture.element) && srcOf(picture.element) === picture.src;

  /** The element a host goes after: the picture, or its `<picture>`. */
  function anchorOf(element: PictureElement): Element {
    const parent = element.parentElement;
    return parent !== null && parent.namespaceURI === HTML_NS && parent.localName === 'picture'
      ? parent
      : element;
  }

  /** The picture's own size when it may be listed: large enough each way, not a strip, shown, read. */
  function listable(element: PictureElement): { width: number; height: number } | null {
    const own = ownSize(element);
    if (own === null) {
      return null;
    }
    const shorter = Math.min(own.width, own.height);
    const longer = Math.max(own.width, own.height);
    if (!(shorter >= PICTURE_LIMITS.ownSide) || longer > shorter * PICTURE_LIMITS.ratio) {
      return null;
    }
    if (isClosed(element)) {
      return null;
    }
    const shown = layout.shownSize(element);
    if (!(Math.min(shown.width, shown.height) >= PICTURE_LIMITS.shownSide)) {
      return null;
    }
    return layout.isShown(element) ? own : null;
  }

  function describe(element: PictureElement, own: { width: number; height: number }): Picture {
    let id = ids.get(element);
    if (id === undefined) {
      id = nextId;
      nextId += 1;
      ids.set(element, id);
    }
    const src = srcOf(element);
    listed.set(id, { element, src });
    const image = isImage(element);
    return {
      id,
      kind: image ? 'img' : 'canvas',
      url: image ? addressOf(src) : null,
      width: own.width,
      height: own.height,
    };
  }

  function pictures(): PictureList {
    tidy();
    for (const [id, picture] of listed) {
      if (!inPage(picture.element)) {
        listed.delete(id);
      }
    }
    const found = document.querySelectorAll('img, canvas');
    const list: Picture[] = [];
    const started = now();
    let more = false;
    for (let index = 0; index < found.length; index += 1) {
      if (
        index >= LOOKS_A_CALL ||
        (index > 0 && index % CLOCK_EVERY === 0 && now() - started > deps.msACall)
      ) {
        more = true;
        break;
      }
      const element = pictureOf(found[index]);
      if (element === null) {
        continue;
      }
      const id = ids.get(element);
      if ((id !== undefined && overlays.has(id)) || goneThrough.get(element) === srcOf(element)) {
        continue;
      }
      const own = listable(element);
      if (own === null) {
        continue;
      }
      if (list.length === PICTURE_LIMITS.aCall) {
        more = true;
        break;
      }
      list.push(describe(element, own));
    }
    return { pictures: list, more };
  }

  /** Draws the picture on a canvas of the script's own and answers it as a PNG. */
  function draw(source: PictureElement, width: number, height: number): Pixels {
    // A new canvas for every picture: one that has drawn another site's picture stays unreadable.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext('2d');
      if (context === null) {
        return EMPTY;
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, width, height);
      const data = canvas.toDataURL('image/png');
      // At `side` pixels a PNG's data URL stays under `dataLength` however the pixels fall: this holds the
      // answer to the limit main holds it to, whatever the browser makes.
      if (!data.startsWith(PNG_PREFIX) || data.length > PICTURE_LIMITS.dataLength) {
        return EMPTY;
      }
      return { ok: true, width, height, data };
    } catch (error) {
      return isSecurityError(error) ? TAINTED : EMPTY;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  function pixels(id: unknown): Pixels | null {
    if (!isId(id)) {
      return null;
    }
    const picture = listed.get(id);
    if (picture === undefined) {
      return GONE;
    }
    goneThrough.set(picture.element, picture.src);
    if (!isSame(picture)) {
      return GONE;
    }
    const own = ownSize(picture.element);
    if (own === null || !(own.width >= 1 && own.height >= 1)) {
      return EMPTY;
    }
    const size = drawnSize(own.width, own.height);
    return draw(picture.element, size.width, size.height);
  }

  function watchOn(element: Element | null): void {
    if (element === null || watch === null) {
      return;
    }
    const count = watched.get(element) ?? 0;
    if (count === 0) {
      watch.observe(element);
    }
    watched.set(element, count + 1);
  }

  function watchOff(element: Element | null): void {
    if (element === null || watch === null) {
      return;
    }
    const count = watched.get(element) ?? 0;
    if (count <= 1) {
      watched.delete(element);
      watch.unobserve(element);
    } else {
      watched.set(element, count - 1);
    }
  }

  function stopWatching(): void {
    watch?.disconnect();
    watch = null;
    watched.clear();
  }

  /** Puts the host over its picture's box, and watches what the box is measured from. */
  function place(overlay: Overlay): void {
    const box = layout.offsetBox(overlay.element);
    const style = overlay.host.style;
    style.setProperty('--oriel-left', `${box.left}px`);
    style.setProperty('--oriel-top', `${box.top}px`);
    style.setProperty('--oriel-width', `${box.width}px`);
    style.setProperty('--oriel-height', `${box.height}px`);
    const container = box.parent ?? document.documentElement;
    if (container !== overlay.container) {
      watchOff(overlay.container);
      watchOn(container);
      overlay.container = container;
    }
  }

  function remove(id: number): void {
    const overlay = overlays.get(id);
    if (overlay === undefined) {
      return;
    }
    overlays.delete(id);
    overlay.host.remove();
    overlay.element.removeEventListener('load', overlay.heard);
    overlay.element.removeEventListener('error', overlay.heard);
    watchOff(overlay.element);
    watchOff(overlay.container);
  }

  /**
   * Removes the hosts whose picture has gone or shows another, forgets the ones the page took away, and puts
   * the others back after their picture and over its box.
   */
  function tidy(): void {
    for (const [id, overlay] of overlays) {
      if (!inPage(overlay.host) || !isSame(overlay)) {
        remove(id);
        continue;
      }
      const anchor = anchorOf(overlay.element);
      if (anchor.nextSibling !== overlay.host) {
        anchor.parentNode?.insertBefore(overlay.host, anchor.nextSibling);
      }
      place(overlay);
    }
    if (overlays.size === 0) {
      stopWatching();
    }
  }

  /**
   * An `<img>` with a host loaded a picture, or failed to: when it shows another address than the host was
   * made for, the host goes. A listener's call, so it never throws into the page's frame.
   */
  function heard(id: number, overlay: Overlay): void {
    try {
      if (srcOf(overlay.element) !== overlay.src) {
        remove(id);
        if (overlays.size === 0) {
          stopWatching();
        }
      }
    } catch {
      // The next call or change tidies.
    }
  }

  /** The observer's call: it runs in no call of main's, so it must never throw into the page's frame. */
  function changed(): void {
    try {
      tidy();
    } catch {
      // The page changed something under the walk; the next change or call tidies again.
    }
  }

  function styleSheet(): CSSStyleSheet | null {
    const view = document.defaultView;
    if (sheet === null && view !== null) {
      const made = new view.CSSStyleSheet();
      made.replaceSync(SHEET);
      sheet = made;
    }
    return sheet;
  }

  function lineOf(line: ShownLine, shown: Shown): HTMLElement {
    const x = clamp(line.x, 0, shown.width);
    const y = clamp(line.y, 0, shown.height);
    const w = clamp(line.w, 0, shown.width - x);
    const h = clamp(line.h, 0, shown.height - y);
    const paragraph = document.createElement('p');
    paragraph.textContent = line.text;
    const style = paragraph.style;
    style.setProperty('left', percent(x + w / 2, shown.width));
    style.setProperty('top', percent(y, shown.height));
    style.setProperty('min-width', percent(w, shown.width));
    style.setProperty('min-height', percent(h, shown.height));
    style.setProperty('max-width', `max(${percent(w, shown.width)}, ${MEASURE})`);
    return paragraph;
  }

  function hostOf(shown: Shown, styles: CSSStyleSheet): HTMLElement {
    const host = document.createElement('div');
    host.setAttribute(HOST_ATTRIBUTE, String(shown.id));
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [styles];
    if (shown.lines.length > 0) {
      const group = document.createElement('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', GROUP_NAME);
      group.setAttribute('lang', shown.lang);
      group.setAttribute('dir', 'ltr');
      for (const line of shown.lines) {
        group.append(lineOf(line, shown));
      }
      root.append(group);
    }
    return host;
  }

  function overlay(value: unknown): boolean | null {
    const shown = readShown(value);
    if (shown === null) {
      return null;
    }
    tidy();
    const picture = listed.get(shown.id);
    if (picture === undefined || !isSame(picture)) {
      return false;
    }
    // A second overlay for a picture takes the first one's place.
    remove(shown.id);
    if (overlays.size >= PICTURE_LIMITS.overlays) {
      return false;
    }
    const styles = styleSheet();
    const anchor = anchorOf(picture.element);
    const parent = anchor.parentNode;
    if (styles === null || parent === null) {
      return false;
    }
    const host = hostOf(shown, styles);
    parent.insertBefore(host, anchor.nextSibling);
    const id = shown.id;
    const made: Overlay = {
      element: picture.element,
      src: picture.src,
      host,
      heard: () => heard(id, made),
      container: null,
    };
    overlays.set(id, made);
    if (isImage(made.element)) {
      made.element.addEventListener('load', made.heard);
      made.element.addEventListener('error', made.heard);
    }
    watch ??= deps.watch(changed);
    watchOn(made.element);
    place(made);
    return true;
  }

  function clear(): true {
    for (const id of overlays.keys()) {
      remove(id);
    }
    goneThrough = new WeakMap();
    stopWatching();
    return true;
  }

  return { pictures, pixels, overlay, clear };
}
