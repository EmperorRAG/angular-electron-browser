/**
 * The walk through a document in document order, one step at a time, entering and leaving each node. It reads
 * the DOM and changes nothing. Its place is a node and a direction, so that a walk can stop after any step and
 * go on in a later call, from wherever the page has put that node in the meantime.
 */
import type { Layout } from './layout';
import { primaryOf } from './text';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
/** Elements whose content is never read: code, fields, other documents, and what is not text. */
const PASSED_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'code',
  'pre',
  'textarea',
  'input',
  'select',
  'option',
  'optgroup',
  'datalist',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'canvas',
  'video',
  'audio',
  'head',
  'title',
]);

/** A walk deeper than this stops: the page counts as read in part. */
export const MAX_DEPTH = 4_096;
/** The ancestors a place keeps, to find its way back when the page removes its node. */
const PATH_LENGTH = 64;

/** What the walk knows inside an element it entered. */
export interface Frame {
  readonly element: Element | null;
  readonly inline: boolean;
  /** Text here is not read: `translate="no"`, or a `lang` that names another language than the source. */
  readonly closed: boolean;
  /** `translate="no"` holds here. */
  readonly untranslated: boolean;
  /** The nearest `lang` names another language. */
  readonly foreign: boolean;
  /** The nearest element below `<html>` whose `lang` names the source language. */
  readonly declares: Element | null;
  /** The inline elements from the nearest block down, outermost first, `MAX_CHAIN` at most. */
  readonly chain: readonly Element[];
}

/** Longer chains than this make the unit text by text anyway. */
export const MAX_CHAIN = 9;

/** Where a walk stands: the next step enters `node`, or leaves it. */
export interface Place {
  readonly node: Node;
  readonly leaving: boolean;
  /** `node` was passed over, not entered: leaving it pops nothing. */
  readonly passed: boolean;
}

export interface Saved extends Place {
  /** `node`'s ancestors, nearest first, when the place was saved. */
  readonly path: readonly Node[];
}

export type Step =
  | { readonly kind: 'none' }
  | { readonly kind: 'end' }
  | { readonly kind: 'boundary' }
  | {
      readonly kind: 'text';
      readonly node: Text;
      readonly chain: readonly Element[];
      readonly declares: Element | null;
    };

const NONE: Step = { kind: 'none' };
const END: Step = { kind: 'end' };
const BOUNDARY: Step = { kind: 'boundary' };

export interface WalkOptions {
  readonly document: Document;
  readonly layout: Layout;
  /** The source language's primary subtag, or `''` to read every language. */
  readonly from: string;
  /** Text nodes the walk passes over: those it has given already. */
  readonly given: ReadonlySet<Text>;
}

export interface Cursor {
  step(): Step;
  place(): Place;
  /** The walk could not go on from where it was saved, and stopped: the page counts as read in part. */
  readonly broken: boolean;
}

/** The element's content is never read, whatever its style. */
export function isPassedOver(element: Element): boolean {
  if (element.namespaceURI !== HTML_NS) {
    return true;
  }
  if (PASSED_TAGS.has(element.localName)) {
    return true;
  }
  if (element.classList.contains('notranslate')) {
    return true;
  }
  return isEditable(element);
}

function isEditable(element: Element): boolean {
  if ((element as HTMLElement).isContentEditable === true) {
    return true;
  }
  const value = element.getAttribute('contenteditable');
  return value !== null && value.toLowerCase() !== 'false';
}

const BASE: Frame = {
  element: null,
  inline: false,
  closed: false,
  untranslated: false,
  foreign: false,
  declares: null,
  chain: [],
};

/** The frame inside `element`, which the walk enters below `parent`. */
function frameOf(options: WalkOptions, element: Element, parent: Frame): Frame {
  const inline = !options.layout.isBlock(element);
  let untranslated = parent.untranslated;
  const translate = element.getAttribute('translate');
  if (translate !== null) {
    const said = translate.trim().toLowerCase();
    if (said === 'no') {
      untranslated = true;
    } else if (said === 'yes' || said === '') {
      untranslated = false;
    }
  }
  let foreign = parent.foreign;
  let declares = parent.declares;
  // `<html lang>` is the page's word for itself, which the source language the person chose overrides.
  const lang = element === options.document.documentElement ? null : element.getAttribute('lang');
  if (lang !== null && options.from !== '') {
    const primary = primaryOf(lang);
    foreign = primary !== '' && primary !== options.from;
    declares = primary === options.from ? element : null;
  }
  // A chain that has reached `MAX_CHAIN` stays as it is: its unit is read text by text anyway.
  const chain = !inline
    ? []
    : parent.chain.length < MAX_CHAIN
      ? [...parent.chain, element]
      : parent.chain;
  return {
    element,
    inline,
    closed: untranslated || foreign,
    untranslated,
    foreign,
    declares,
    chain,
  };
}

/** The node is in the document, and not in a shadow tree or another document. */
function inDocument(document: Document, node: Node): boolean {
  if (node === document) {
    return true;
  }
  // The climb below refuses a node of another document too, since it never reaches `document`; these two
  // checks answer at once for a node that is out of the document or in another one, without the climb.
  if (!node.isConnected || node.ownerDocument !== document) {
    return false;
  }
  let at: Node | null = node.parentNode;
  for (let depth = 0; at !== null && depth <= MAX_DEPTH; depth += 1) {
    if (at === document) {
      return true;
    }
    at = at.parentNode;
  }
  return false;
}

/** The place's ancestors, nearest first, for `Saved.path`. */
export function pathOf(node: Node, document: Document): readonly Node[] {
  const path: Node[] = [];
  let at = node.parentNode;
  while (at !== null && at !== document && path.length < PATH_LENGTH) {
    path.push(at);
    at = at.parentNode;
  }
  return path;
}

export function save(place: Place, document: Document): Saved {
  return { ...place, path: pathOf(place.node, document) };
}

/**
 * A cursor at `saved`, or at the document's start. The frames are made again from the place's ancestors as
 * they are now: the page may have changed anything between two calls. A place whose node the page took out
 * of the document goes on from its nearest ancestor that is still in it, and a place inside something that
 * is no longer read goes on after that.
 */
export function openCursor(options: WalkOptions, saved: Saved | null): Cursor {
  const { document, layout, given } = options;
  let node: Node = document;
  let leaving = false;
  let passed = false;
  let broken = false;
  let frames: Frame[] = [BASE];

  if (saved !== null) {
    if (inDocument(document, saved.node)) {
      node = saved.node;
      leaving = saved.leaving;
      passed = saved.passed;
    } else {
      const back = saved.path.find((at) => inDocument(document, at));
      if (back !== undefined) {
        node = back;
      }
    }
    // The elements around the place, outermost first.
    const around: Element[] = [];
    if (leaving && !passed && node.nodeType === ELEMENT_NODE) {
      around.push(node as Element);
    }
    for (let at = node.parentNode; at !== null && at !== document; at = at.parentNode) {
      if (around.length > MAX_DEPTH || at.nodeType !== ELEMENT_NODE) {
        broken = true;
        break;
      }
      around.push(at as Element);
    }
    around.reverse();
    if (!broken) {
      for (const element of around) {
        if (isPassedOver(element) || !layout.isShown(element)) {
          // The page has made this part one that is not read: go on after it.
          node = element;
          leaving = true;
          passed = true;
          break;
        }
        frames.push(frameOf(options, element, frames[frames.length - 1] ?? BASE));
      }
    }
  }

  const top = (): Frame => frames[frames.length - 1] ?? BASE;

  function enter(): Step {
    if (node.nodeType === TEXT_NODE) {
      leaving = true;
      passed = true;
      const text = node as Text;
      const frame = top();
      if (frame.closed || given.has(text) || (text.nodeValue ?? '') === '') {
        return NONE;
      }
      return { kind: 'text', node: text, chain: frame.chain, declares: frame.declares };
    }
    if (node === document) {
      const first = node.firstChild;
      if (first === null) {
        leaving = true;
        return NONE;
      }
      node = first;
      return NONE;
    }
    if (node.nodeType !== ELEMENT_NODE) {
      leaving = true;
      passed = true;
      return NONE;
    }
    const element = node as Element;
    if (element.localName === 'br' && element.namespaceURI === HTML_NS) {
      leaving = true;
      passed = true;
      return BOUNDARY;
    }
    if (isPassedOver(element)) {
      leaving = true;
      passed = true;
      return layout.isShown(element) && layout.isBlock(element) ? BOUNDARY : NONE;
    }
    if (!layout.isShown(element)) {
      leaving = true;
      passed = true;
      return NONE;
    }
    if (frames.length > MAX_DEPTH) {
      broken = true;
      return END;
    }
    const frame = frameOf(options, element, top());
    frames.push(frame);
    const first = element.firstChild;
    if (first === null) {
      leaving = true;
      passed = false;
    } else {
      node = first;
    }
    return frame.inline ? NONE : BOUNDARY;
  }

  function leave(): Step {
    let step = NONE;
    if (!passed && node.nodeType === ELEMENT_NODE) {
      // Pop this element's frame. Within one call the DOM holds still, so it is the top one.
      let frame = frames.pop();
      while (frame !== undefined && frame.element !== node && frames.length > 1) {
        frame = frames.pop();
      }
      if (frames.length === 0) {
        frames = [BASE];
      }
      step = frame !== undefined && !frame.inline ? BOUNDARY : NONE;
    }
    if (node === document) {
      return END;
    }
    const next = node.nextSibling;
    if (next !== null) {
      node = next;
      leaving = false;
      passed = false;
      return step;
    }
    const parent = node.parentNode;
    if (parent === null) {
      return END;
    }
    node = parent;
    leaving = true;
    passed = false;
    return step;
  }

  return {
    step: () => (broken ? END : leaving ? leave() : enter()),
    place: () => ({ node, leaving, passed }),
    get broken() {
      return broken;
    },
  };
}
