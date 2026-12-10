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
 * another address since (a lazy page swaps its placeholder for the picture) is listed again, under its id. A
 * canvas has no address, and no event tells of its new drawing: one that was gone through or has an overlay is
 * listed again at every call, after the others while the list has room, and `more` does not count it. `pixels`
 * for a picture that has an overlay takes that overlay away first, since the picture is read anew.
 *
 * What it makes:
 * - for each `pixels`, a canvas of its own, which never joins the page and is emptied afterwards;
 * - for each `overlay`, one host element after the picture (after its `<picture>` when it has one) with an
 *   open shadow root, which holds the text as text. The root adopts one constructed stylesheet and each box is
 *   placed through CSSOM: no `style` attribute is written as markup, and no `<style>` element is made. Each
 *   line's box is as tall as its text and centred on its region; each time a host is placed, the boxes that
 *   would cover each other are moved apart, and into the picture's sides (`settleBoxes`). A host
 *   is put only where its picture is drawn: never into a parent that draws nothing of what it holds, or reads
 *   it as something else than an element (`NO_HOST_IN`, and every parent outside HTML's namespace), nor where
 *   the picture has no box. When the page moves a picture with a host there, the host does not follow: the
 *   overlay is taken away, and the picture counts as not gone through;
 * - while a host is shown, one `ResizeObserver`, which keeps the hosts over their pictures and removes a host
 *   whose picture has gone;
 * - on each `<img>` that has a host, a `load` and an `error` listener of the script's own, added with the host
 *   and removed with it: an `<img>` that loads another picture (a reader that turns its page by its `src`, at
 *   the same size, which the observer does not see) loses the old picture's host at once.
 *
 * A host is hidden, by an attribute of its own that its stylesheet reads, while its picture has no box or is not
 * shown, and shown again over the picture when it is. The observer sees a picture lose its box (`display: none`,
 * or a size of nothing) and get it back. A picture that `visibility` or `opacity` hides changes no size and
 * fires nothing: it is looked at in each call of main's (`pictures`, `pixels`, `overlay`) and at each change the
 * observer sees, and between such moments its boxes can stay.
 */
import type { MakeWatch, PictureLayout, Placement, SizeWatch } from './layout';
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
/** The attribute a host has while it is hidden. */
export const HIDDEN_ATTRIBUTE = 'data-oriel-hidden';
/**
 * Parents a host is never put into: they draw nothing of what they hold, or read it as something else than an
 * element (a script that an insertion starts, a style, a field's text, a template's content).
 */
export const NO_HOST_IN: ReadonlySet<string> = new Set([
  'audio',
  'canvas',
  'datalist',
  'frameset',
  'head',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'object',
  'optgroup',
  'option',
  'script',
  'select',
  'style',
  'template',
  'textarea',
  'title',
  'video',
]);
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
const MEASURE = '8em';
/** The room left between two lines' boxes when one is moved away from the other, in CSS pixels. */
export const BOX_GAP = 2;

/**
 * The hosts' and the lines' look. The host keeps the page's styles out (`all: initial`, which wins over the
 * page's own rules from inside the host's shadow root, as `!important` does) and lies over the picture's
 * box, which it is given in four custom properties: `all` leaves those alone. While it has the hidden
 * attribute it has no box at all. Its colour scheme is the page's: `all: initial` would make it `normal`,
 * which is light whatever the page says, so it is inherited again. Each line is centred on its region both
 * ways, in the system's colours for that scheme, as wide as its text needs between the region's width and a
 * measure, and as tall as its text: it grows and never clips. The settling of the lines moves a box by two
 * custom properties of its own (`--oriel-x`, `--oriel-y`). Nothing takes a pointer.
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
  color-scheme: inherit !important;
}
:host([${HIDDEN_ATTRIBUTE}]) {
  display: none !important;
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
  translate: calc(var(--oriel-x, 0px) - 50%) calc(var(--oriel-y, 0px) - 50%);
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
  /** Its lines' boxes, in the order main gave the lines. */
  readonly lines: readonly HTMLElement[];
  /** The `load` and `error` listener on an `<img>`. */
  readonly heard: () => void;
  /** The element the host is placed in (its `offsetParent`), watched with the picture. */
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

/** The element a host may be put into after `anchor`: its parent, when that is HTML's and draws what it holds. */
function hostParentOf(anchor: Element): Element | null {
  const parent = anchor.parentElement;
  return parent !== null && parent.namespaceURI === HTML_NS && !NO_HOST_IN.has(parent.localName)
    ? parent
    : null;
}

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

/** A rectangle in a host's own pixels. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How far a line's box is moved, in a host's own pixels. */
export interface Shift {
  readonly x: number;
  readonly y: number;
}

/** A box with an area, given in finite numbers: jsdom's are empty. */
const hasArea = (box: Box): boolean =>
  [box.left, box.top, box.width, box.height].every(Number.isFinite) &&
  box.width > 0 &&
  box.height > 0;

/** The two boxes overlap: they share more than an edge. */
const meets = (one: Box, other: Box): boolean =>
  one.left < other.left + other.width &&
  other.left < one.left + one.width &&
  one.top < other.top + other.height &&
  other.top < one.top + one.height;

/** `start` moved so that `length` lies within the `room` that begins at `low`, where it fits; where it does not, unmoved. */
const within = (start: number, length: number, low: number, room: number): number =>
  length > room ? start : clamp(start, low, low + room - length);

/**
 * The top at which `box` meets none of `settled`, moving down past each box it meets (`down`), or up past it.
 * Each move passes every box met, so a box is passed once at most, and the moves end.
 */
function clearTop(box: Box, settled: readonly Box[], down: boolean): number {
  let top = box.top;
  for (let moves = 0; moves <= settled.length; moves += 1) {
    const met = settled.filter((other) => meets({ ...box, top }, other));
    if (met.length === 0) {
      break;
    }
    top = down
      ? Math.max(...met.map((other) => other.top + other.height)) + BOX_GAP
      : Math.min(...met.map((other) => other.top)) - BOX_GAP - box.height;
  }
  return top;
}

/**
 * Where the boxes of one picture's lines go, as each line's shift from where it was laid out: a pure function of
 * the boxes and the picture's own box, all in the host's pixels.
 *
 * Each box that fits within the picture's width is moved inside its sides, and one that fits within its height
 * inside its top and bottom. Then, in the order of their tops, each box that meets one already settled is moved
 * below it, a gap away, or above it when below would leave the picture and above does not, until it meets none;
 * below the bottom edge only when nothing else is left. A box with no area (as jsdom lays out every one), or a
 * picture with none, moves nothing.
 */
export function settleBoxes(boxes: readonly Box[], picture: Box): Shift[] {
  const shifts: Shift[] = boxes.map(() => ({ x: 0, y: 0 }));
  if (!hasArea(picture)) {
    return shifts;
  }
  const bottom = picture.top + picture.height;
  const inside = boxes
    .map((box, index) => ({ index, box }))
    .filter(({ box }) => hasArea(box))
    .map(({ index, box }) => ({
      index,
      box: {
        left: within(box.left, box.width, picture.left, picture.width),
        top: within(box.top, box.height, picture.top, picture.height),
        width: box.width,
        height: box.height,
      },
    }))
    .sort((one, other) => one.box.top - other.box.top || one.box.left - other.box.left);
  const settled: Box[] = [];
  for (const { index, box } of inside) {
    const below = clearTop(box, settled, true);
    let top = below;
    if (below + box.height > bottom) {
      const above = clearTop(box, settled, false);
      top = above >= picture.top ? above : below;
    }
    settled.push({ ...box, top });
    const laid = boxes[index] as Box;
    shifts[index] = { x: box.left - laid.left, y: top - laid.top };
  }
  return shifts;
}

/**
 * A line's box as it is laid out in its host, without the moves of the sheet's `translate` (offsets are taken
 * before transforms): its offsets less half its size, which the sheet takes off to centre it.
 */
function boxOf(line: HTMLElement): Box {
  const width = line.offsetWidth;
  const height = line.offsetHeight;
  return { left: line.offsetLeft - width / 2, top: line.offsetTop - height / 2, width, height };
}

/** Writes one of a line's two shifts where it changed: as pixels, or none for no shift. */
function shiftBy(style: CSSStyleDeclaration, name: string, by: number): void {
  const value = by === 0 ? '' : `${by}px`;
  if (style.getPropertyValue(name) === value) {
    return;
  }
  if (value === '') {
    style.removeProperty(name);
  } else {
    style.setProperty(name, value);
  }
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

  /** The picture has a box with an area: it and every ancestor are displayed, and it has a size. */
  function hasBox(element: PictureElement): boolean {
    const size = layout.shownSize(element);
    return size.width > 0 && size.height > 0;
  }

  /**
   * The picture's own size when it may be listed: large enough each way, not a strip, where a host may follow
   * it, shown, read.
   */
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
    if (isClosed(element) || hostParentOf(anchorOf(element)) === null) {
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
    /** The canvases read before, listed again after the others while there is room. */
    const again: [PictureElement, { width: number; height: number }][] = [];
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
      const read = wasRead(element);
      if (read && (isImage(element) || again.length === PICTURE_LIMITS.aCall)) {
        continue;
      }
      const own = listable(element);
      if (own === null) {
        continue;
      }
      if (read) {
        again.push([element, own]);
        continue;
      }
      if (list.length === PICTURE_LIMITS.aCall) {
        more = true;
        break;
      }
      list.push(describe(element, own));
    }
    for (const [element, own] of again.slice(0, PICTURE_LIMITS.aCall - list.length)) {
      list.push(describe(element, own));
    }
    return { pictures: list, more };
  }

  /** The picture has an overlay, or was gone through as it is shown now. */
  function wasRead(element: PictureElement): boolean {
    const id = ids.get(element);
    return (id !== undefined && overlays.has(id)) || goneThrough.get(element) === srcOf(element);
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
    tidy();
    // The picture is read anew: new lines bring a new overlay, and no lines leave none.
    drop(id);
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

  /**
   * Shows the host over its picture's box and watches what the host is placed in, or hides it while the picture
   * has no box or is not shown, or the host finds no place. `true`: shown.
   */
  function place(overlay: Overlay): boolean {
    const { element, host } = overlay;
    let placement: Placement | null = null;
    if (hasBox(element) && layout.isShown(element)) {
      // The host is measured where it is, and a hidden one has no box: it is shown first.
      host.toggleAttribute(HIDDEN_ATTRIBUTE, false);
      placement = layout.placeOver(element, host);
    }
    if (placement === null) {
      host.toggleAttribute(HIDDEN_ATTRIBUTE, true);
      return false;
    }
    const style = host.style;
    style.setProperty('--oriel-left', `${placement.left}px`);
    style.setProperty('--oriel-top', `${placement.top}px`);
    style.setProperty('--oriel-width', `${placement.width}px`);
    style.setProperty('--oriel-height', `${placement.height}px`);
    if (placement.container !== overlay.container) {
      watchOff(overlay.container);
      watchOn(placement.container);
      overlay.container = placement.container;
    }
    return true;
  }

  /**
   * Settles the lines of shown hosts (`settleBoxes`): every line's box of every host is read first, in one go,
   * then every shift is written, so the page is laid out once for all of them. jsdom lays out nothing: every
   * box is empty there, and nothing is written.
   */
  function settle(shown: readonly Overlay[]): void {
    const measured = shown.map(({ host, lines }) => ({
      lines,
      picture: { left: 0, top: 0, width: host.offsetWidth, height: host.offsetHeight },
      boxes: lines.map(boxOf),
    }));
    for (const { lines, picture, boxes } of measured) {
      settleBoxes(boxes, picture).forEach((shift, index) => {
        const style = (lines[index] as HTMLElement).style;
        shiftBy(style, '--oriel-x', shift.x);
        shiftBy(style, '--oriel-y', shift.y);
      });
    }
  }

  /** Takes an overlay away, and stops the observer when it was the last. */
  function drop(id: number): void {
    remove(id);
    if (overlays.size === 0) {
      stopWatching();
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
   * Removes the hosts whose picture has gone or shows another, forgets the ones the page took away, puts the
   * others back after their picture where it is drawn, shows or hides each over its picture's box, and
   * settles the lines of those shown.
   */
  function tidy(): void {
    const shown: Overlay[] = [];
    for (const [id, overlay] of overlays) {
      if (!inPage(overlay.host) || !isSame(overlay)) {
        remove(id);
        continue;
      }
      const anchor = anchorOf(overlay.element);
      if (anchor.nextSibling !== overlay.host) {
        // The picture moved, or the host did. The host follows only to where the picture is drawn; elsewhere
        // the picture may be read again once it is drawn.
        const parent = hostParentOf(anchor);
        if (parent === null || !hasBox(overlay.element)) {
          remove(id);
          goneThrough.delete(overlay.element);
          continue;
        }
        parent.insertBefore(overlay.host, anchor.nextSibling);
      }
      if (place(overlay)) {
        shown.push(overlay);
      }
    }
    settle(shown);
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
        drop(id);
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
    // Centred on its region both ways (the sheet takes half its size off), as tall as its text.
    style.setProperty('left', percent(x + w / 2, shown.width));
    style.setProperty('top', percent(y + h / 2, shown.height));
    style.setProperty('min-width', percent(w, shown.width));
    style.setProperty('max-width', `max(${percent(w, shown.width)}, ${MEASURE})`);
    return paragraph;
  }

  /** A host, hidden until it is placed, and its lines. */
  function hostOf(
    shown: Shown,
    styles: CSSStyleSheet,
  ): { host: HTMLElement; lines: readonly HTMLElement[] } {
    const host = document.createElement('div');
    host.setAttribute(HOST_ATTRIBUTE, String(shown.id));
    host.setAttribute(HIDDEN_ATTRIBUTE, '');
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [styles];
    const lines = shown.lines.map((line) => lineOf(line, shown));
    if (lines.length > 0) {
      const group = document.createElement('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', GROUP_NAME);
      group.setAttribute('lang', shown.lang);
      group.setAttribute('dir', 'ltr');
      group.append(...lines);
      root.append(group);
    }
    return { host, lines };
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
    const parent = hostParentOf(anchor);
    // A host is put only where its picture is drawn.
    if (styles === null || parent === null || !hasBox(picture.element)) {
      return false;
    }
    const { host, lines } = hostOf(shown, styles);
    parent.insertBefore(host, anchor.nextSibling);
    const id = shown.id;
    const made: Overlay = {
      element: picture.element,
      src: picture.src,
      host,
      lines,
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
    if (place(made)) {
      settle([made]);
    }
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
