/**
 * Units out of the texts a walk takes between two block boundaries. A unit's inline elements are numbered in
 * the order they open, and its parts are balanced and nested as the elements are. Over `elementsAUnit` or
 * `textsAUnit`, each text is a unit of its own. Reads nothing of the DOM but the texts' values it is given.
 */
import { PAGE_LIMITS, type Part } from './page-shapes';
import { collapse, isBlank, leadOf, trailOf } from './text';

/** A text the walk took: its node, its value as read, and the inline elements around it. */
export interface Taken {
  readonly node: Text;
  readonly raw: string;
  readonly chain: readonly Element[];
  readonly declares: Element | null;
}

/** A unit as the script keeps it, and its parts as it gives them. */
export interface Built {
  readonly parts: readonly Part[];
  readonly nodes: readonly Text[];
  /** Each node's value as it was read. */
  readonly reads: readonly string[];
  /** The white space the unit's first text starts with and its last one ends with, put back on writing. */
  readonly lead: string;
  readonly trail: string;
  /** The elements whose `lang` named the source language around the unit's texts. */
  readonly declares: readonly Element[];
  /** Its texts' length together. */
  readonly chars: number;
}

const stripStart = (text: string): string => (text.startsWith(' ') ? text.slice(1) : text);
const stripEnd = (text: string): string => (text.endsWith(' ') ? text.slice(0, -1) : text);

function declaresOf(texts: readonly Taken[]): Element[] {
  const found: Element[] = [];
  for (const taken of texts) {
    if (taken.declares !== null && !found.includes(taken.declares)) {
      found.push(taken.declares);
    }
  }
  return found;
}

/** One unit of `texts`, whose first and last are not blank. */
export function buildUnit(texts: readonly Taken[]): Built {
  const parts: Part[] = [];
  const numbers = new Map<Element, number>();
  let open: readonly Element[] = [];
  let chars = 0;
  const last = texts.length - 1;
  texts.forEach((taken, index) => {
    const chain = taken.chain;
    let same = 0;
    while (same < open.length && same < chain.length && open[same] === chain[same]) {
      same += 1;
    }
    for (let at = open.length - 1; at >= same; at -= 1) {
      parts.push(-(numbers.get(open[at] as Element) ?? 0));
    }
    for (let at = same; at < chain.length; at += 1) {
      const number = numbers.size + 1;
      numbers.set(chain[at] as Element, number);
      parts.push(number);
    }
    let text = collapse(taken.raw);
    if (index === 0) {
      text = stripStart(text);
    }
    if (index === last) {
      text = stripEnd(text);
    }
    chars += text.length;
    parts.push(text);
    open = chain;
  });
  for (let at = open.length - 1; at >= 0; at -= 1) {
    parts.push(-(numbers.get(open[at] as Element) ?? 0));
  }
  const first = texts[0];
  const end = texts[last];
  return {
    parts,
    nodes: texts.map((taken) => taken.node),
    reads: texts.map((taken) => taken.raw),
    lead: first === undefined ? '' : leadOf(first.raw),
    trail: end === undefined ? '' : trailOf(end.raw),
    declares: declaresOf(texts),
    chars,
  };
}

/** A unit of one text, which is not blank. */
export const buildSingle = (taken: Taken): Built => buildUnit([{ ...taken, chain: [] }]);

/**
 * The texts of the unit being read. Blank texts before its first text are left out, and blank texts after its
 * last one are held until a text follows them: at the unit's end they are left out too.
 */
export interface Gathering {
  /** Takes a text. `false`: the unit is now over its limits and is to be read text by text. */
  add(taken: Taken): boolean;
  /** The texts so far, from the first that is not blank to the last that is not blank. */
  readonly texts: readonly Taken[];
  readonly empty: boolean;
}

export function gather(): Gathering {
  const texts: Taken[] = [];
  const held: Taken[] = [];
  const elements = new Set<Element>();
  return {
    add(taken) {
      if (isBlank(taken.raw)) {
        if (texts.length > 0 && held.length <= PAGE_LIMITS.textsAUnit) {
          held.push(taken);
        }
        return true;
      }
      for (const kept of [...held, taken]) {
        texts.push(kept);
        for (const element of kept.chain) {
          elements.add(element);
        }
      }
      held.length = 0;
      // Every element of a text's chain is in `elements`, so a chain longer than a unit's elements is over too.
      return texts.length <= PAGE_LIMITS.textsAUnit && elements.size <= PAGE_LIMITS.elementsAUnit;
    },
    get texts() {
      return texts;
    },
    get empty() {
      return texts.length === 0;
    },
  };
}
