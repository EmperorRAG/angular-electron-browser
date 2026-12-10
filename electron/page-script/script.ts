/**
 * The page script's functions, for one document: four for its text (`probe`, `collect`, `apply`, `restore`)
 * and four for its pictures (`pictures`, `pixels`, `overlay`, `clear`, in `pictures.ts`). Main calls them in
 * an isolated world of the tab's main frame; the page shares the DOM and may change any node between two
 * calls, so every call checks what it finds, does a bounded amount of work, never throws and answers plain
 * data or `null`.
 *
 * What the text's calls change: `Text.nodeValue` of the nodes they gave, while they hold what was read or
 * last written, and `lang` on `<html>` and on the elements that declared the source language. They create,
 * move and remove no node, and set no other attribute.
 *
 * What the pictures' calls make: a canvas for each `pixels`, which never joins the page; one host element
 * after each picture that shows translated text, which they keep after it and remove again; while a host is
 * shown, one `ResizeObserver`; and on each `<img>` with a host, a `load` and an `error` listener, which take
 * the host away when the `<img>` loads another picture. They change no node of the page's.
 */
import {
  browserPictureLayout,
  browserWatch,
  type Layout,
  type MakeWatch,
  type PictureLayout,
} from './layout';
import {
  PAGE_LIMITS,
  type Applied,
  type Collected,
  type Probe,
  type Unit,
  type Write,
} from './page-shapes';
import type { PictureList, Pixels } from './picture-shapes';
import { createPictureScript } from './pictures';
import { collapse, cut, isBlank } from './text';
import { buildSingle, buildUnit, gather, type Built, type Gathering, type Taken } from './units';
import { openCursor, save, type Cursor, type Place, type Saved, type Step } from './walk';

/** The longest token the script takes. */
const TOKEN_LENGTH = 256;
/** A language main may ask for: a primary subtag. */
const LANGUAGE = /^[a-z]{2,3}$/;
/**
 * The longest text `apply` writes: what the engine may answer for the longest text it takes (6,000 characters,
 * eight times over and 256 more), with room to spare. Main holds answers to their own bounds before this.
 */
export const TEXT_LENGTH = 65_536;
/** The language the page is translated into. */
const TO = 'en';

export interface Budget {
  /** Steps of the walk in one call. */
  readonly stepsACall: number;
  /** Milliseconds of walking in one call, asked of the clock every 256 steps. */
  readonly msACall: number;
  /** Steps of the walk in one document, until it is read again from the top. */
  readonly stepsADocument: number;
  /** Steps of the walk for `probe`'s sample. */
  readonly stepsASample: number;
}

export const BUDGET: Budget = {
  stepsACall: 200_000,
  msACall: 1_000,
  stepsADocument: 20_000_000,
  stepsASample: 50_000,
};

export interface PageScriptDeps {
  readonly document: Document;
  readonly layout: Layout;
  /** Milliseconds, for the time a call may walk. */
  readonly now: () => number;
  readonly budget?: Budget;
  /** What the pictures ask of the layout, and their observer of sizes: the browser's when not given. */
  readonly pictures?: { readonly layout: PictureLayout; readonly watch: MakeWatch };
}

export interface PageScript {
  probe(token: unknown): Probe | null;
  collect(token: unknown, from: unknown): Collected | null;
  apply(token: unknown, writes: unknown): Applied | null;
  restore(token: unknown): true | null;
  pictures(token: unknown): PictureList | null;
  pixels(token: unknown, id: unknown): Pixels | null;
  /**
   * `true`: shown, or hidden until the picture is. `false`: the picture has gone, is not drawn where a host may
   * go, or the document holds as many overlays as it may.
   */
  overlay(token: unknown, shown: unknown): boolean | null;
  clear(token: unknown): true | null;
}

/** A unit given and not yet lost: the nodes, and what each of them holds as far as the script knows. */
interface Held {
  readonly built: Built;
  readonly expect: string[];
}

/** A node the script wrote: what it held before, and what the script last put there. */
interface Written {
  readonly original: string;
  now: string;
}

/** The walk through the document, from the top or from the last `restore`. */
interface Reading {
  from: string;
  saved: Saved | null;
  /** The units of a block over its limits are given text by text until the block ends. */
  singles: boolean;
  done: boolean;
  partial: boolean;
  /** A limit of the document stopped the walk: a later pass gives nothing more. */
  full: boolean;
  units: number;
  chars: number;
  steps: number;
}

const freshReading = (from: string): Reading => ({
  from,
  saved: null,
  singles: false,
  done: false,
  partial: false,
  full: false,
  units: 0,
  chars: 0,
  steps: 0,
});

/** The language `<html lang>` declares, or else the content-language meta. */
function declaredLanguage(document: Document): string {
  const own = document.documentElement?.getAttribute('lang')?.trim() ?? '';
  if (own !== '') {
    return cut(own, PAGE_LIMITS.langLength);
  }
  const head = document.head;
  if (head === null) {
    return '';
  }
  const children = head.children;
  const count = Math.min(children.length, 512);
  for (let index = 0; index < count; index += 1) {
    const child = children[index];
    if (
      child !== undefined &&
      child.localName === 'meta' &&
      child.getAttribute('http-equiv')?.trim().toLowerCase() === 'content-language'
    ) {
      return cut(child.getAttribute('content')?.trim() ?? '', PAGE_LIMITS.langLength);
    }
  }
  return '';
}

export function createPageScript(deps: PageScriptDeps): PageScript {
  const { document, layout, now } = deps;
  const budget = deps.budget ?? BUDGET;
  let token: string | null = null;
  let nextId = 1;
  let reading: Reading | null = null;
  /** Every text node given in this reading: none is given twice. */
  let given = new Set<Text>();
  let held = new Map<number, Held>();
  let written = new Map<Text, Written>();
  /** The elements whose `lang` the script set, and what they had. */
  let langs = new Map<Element, string | null>();
  const pictureScript = createPictureScript({
    document,
    layout: deps.pictures?.layout ?? browserPictureLayout(),
    watch: deps.pictures?.watch ?? browserWatch(document.defaultView),
    now,
    msACall: budget.msACall,
  });

  const isToken = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= TOKEN_LENGTH;
  const owns = (value: unknown): boolean => token !== null && value === token;

  function sample(): string {
    const cursor = openCursor({ document, layout, from: '', given: new Set() }, null);
    let text = '';
    for (let steps = 0; steps < budget.stepsASample; steps += 1) {
      const step = cursor.step();
      if (step.kind === 'end') {
        break;
      }
      if (step.kind === 'boundary') {
        if (text !== '' && !text.endsWith(' ')) {
          text += ' ';
        }
      } else if (step.kind === 'text') {
        const piece = collapse(step.node.nodeValue ?? '');
        text += text.endsWith(' ') && piece.startsWith(' ') ? piece.slice(1) : piece;
        if (text.length > PAGE_LIMITS.sampleLength + 1) {
          break;
        }
      }
    }
    return cut(text.trim(), PAGE_LIMITS.sampleLength);
  }

  function probe(value: unknown): Probe | null {
    let fresh = false;
    if (token === null) {
      if (!isToken(value)) {
        return null;
      }
      token = value;
      fresh = true;
    } else if (!owns(value)) {
      return null;
    }
    return { fresh, lang: declaredLanguage(document), sample: sample() };
  }

  /** Gives the units of the current block, or of the next ones, as far as the limits of a call allow. */
  function collectFrom(read: Reading): Collected {
    const units: Unit[] = [];
    if (read.done) {
      if (read.full) {
        return { units, done: true, partial: read.partial };
      }
      // Asked again after the end: a new pass from the top, which gives only what no pass has given, such
      // as text the page has added since.
      read.done = false;
      read.saved = null;
      read.singles = false;
    }
    const cursor: Cursor = openCursor({ document, layout, from: read.from, given }, read.saved);
    if (cursor.broken) {
      read.done = true;
      read.full = true;
      read.partial = true;
      return { units, done: true, partial: true };
    }
    let callChars = 0;
    let gathering: Gathering = gather();
    /** Where the walk goes on from if it stops before the block being read is given. */
    let commit: { place: Place; singles: boolean } = {
      place: cursor.place(),
      singles: read.singles,
    };
    /** A boundary past the call's start was committed: going back to it is still progress. */
    let committed = false;
    const start = commit.place;
    const started = now();
    let steps = 0;

    const stop = (place: Place, singles: boolean, done = false): Collected => {
      read.saved = save(place, document);
      read.singles = singles;
      read.steps += steps;
      if (read.steps > budget.stepsADocument) {
        read.done = true;
        read.full = true;
        read.partial = true;
      }
      if (done) {
        read.done = true;
      }
      return { units, done: read.done, partial: read.partial };
    };

    /** Gives a unit if the limits allow: `call` and `document` say which limit stopped it. */
    const give = (built: Built): 'given' | 'left' | 'call' | 'document' => {
      if (built.chars > PAGE_LIMITS.charsAUnit) {
        read.partial = true;
        return 'left';
      }
      if (
        read.units + 1 > PAGE_LIMITS.unitsADocument ||
        read.chars + built.chars > PAGE_LIMITS.charsADocument
      ) {
        read.partial = true;
        read.full = true;
        return 'document';
      }
      if (
        units.length + 1 > PAGE_LIMITS.unitsACall ||
        callChars + built.chars > PAGE_LIMITS.charsACall
      ) {
        return 'call';
      }
      const id = nextId;
      nextId += 1;
      held.set(id, { built, expect: [...built.reads] });
      for (const node of built.nodes) {
        given.add(node);
      }
      units.push({ id, parts: built.parts });
      callChars += built.chars;
      read.units += 1;
      read.chars += built.chars;
      return 'given';
    };

    /**
     * Gives `texts` one by one. Answers `null` when all are given, or the call's answer when a limit stopped
     * it: the walk then goes on at the first text not given.
     */
    const giveSingles = (texts: readonly Taken[], after: Place): Collected | null => {
      for (const taken of texts) {
        if (isBlank(taken.raw)) {
          continue;
        }
        const answer = give(buildSingle(taken));
        if (answer === 'call') {
          return stop({ node: taken.node, leaving: false, passed: false }, true);
        }
        if (answer === 'document') {
          return stop(after, true, true);
        }
      }
      return null;
    };

    for (;;) {
      if (
        steps >= budget.stepsACall ||
        (steps > 0 && steps % 256 === 0 && now() - started > budget.msACall)
      ) {
        if (gathering.empty) {
          return stop(cursor.place(), read.singles);
        }
        if (committed) {
          return stop(commit.place, commit.singles);
        }
        // A whole call's walk without a boundary: the block is left as it is, and the walk goes on after it.
        read.partial = true;
        return stop(cursor.place(), false);
      }
      const before = cursor.place();
      const step: Step = cursor.step();
      steps += 1;
      if (step.kind === 'text') {
        const taken: Taken = {
          node: step.node,
          raw: step.node.nodeValue ?? '',
          chain: step.chain,
          declares: step.declares,
        };
        if (read.singles) {
          const answer = giveSingles([taken], cursor.place());
          if (answer !== null) {
            return answer;
          }
          commit = { place: cursor.place(), singles: true };
          committed = true;
        } else if (!gathering.add(taken)) {
          // Over the limits of a unit: from here to the block's end, each text is a unit of its own.
          const texts = gathering.texts;
          gathering = gather();
          read.singles = true;
          const answer = giveSingles(texts, cursor.place());
          if (answer !== null) {
            return answer;
          }
          commit = { place: cursor.place(), singles: true };
          committed = true;
        }
        continue;
      }
      if (step.kind === 'boundary' || step.kind === 'end') {
        if (!gathering.empty) {
          const answer = give(buildUnit(gathering.texts));
          if (answer === 'call') {
            return stop(commit.place, commit.singles);
          }
          if (answer === 'document') {
            return stop(before, false, true);
          }
        }
        gathering = gather();
        read.singles = false;
        if (step.kind === 'end') {
          if (cursor.broken) {
            read.partial = true;
            read.full = true;
          }
          return stop(cursor.place(), false, true);
        }
        commit = { place: before, singles: false };
        // The boundary a call starts at is the one it went back to: committing it again is no progress.
        committed ||= before.node !== start.node || before.leaving !== start.leaving;
      }
    }
  }

  function collect(value: unknown, from: unknown): Collected | null {
    if (!owns(value) || typeof from !== 'string' || !LANGUAGE.test(from)) {
      return null;
    }
    if (reading === null || reading.from !== from) {
      reading = freshReading(from);
    }
    return collectFrom(reading);
  }

  /** A write main sent, checked: an integer id and texts that are strings within their limit. */
  function readWrite(value: unknown): Write | null {
    if (typeof value !== 'object' || value === null) {
      return null;
    }
    const { id, texts } = value as { id?: unknown; texts?: unknown };
    // No id that is not a safe integer is ever held, so `held.get` would refuse one too. The check stays to
    // keep a write's shape plain before anything is looked up by it, whatever main sends.
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || !Array.isArray(texts)) {
      return null;
    }
    if (texts.length > PAGE_LIMITS.textsAUnit) {
      return null;
    }
    const checked: string[] = [];
    for (const text of texts as unknown[]) {
      if (typeof text !== 'string' || text.length > TEXT_LENGTH) {
        return null;
      }
      checked.push(text);
    }
    return { id, texts: checked };
  }

  const inDocument = (node: Node): boolean => node.isConnected && node.ownerDocument === document;

  function apply(value: unknown, writes: unknown): Applied | null {
    if (!owns(value) || !Array.isArray(writes) || writes.length > PAGE_LIMITS.unitsADocument) {
      return null;
    }
    let count = 0;
    let lost = 0;
    const declared: Element[] = [];
    for (const raw of writes as unknown[]) {
      const write = readWrite(raw);
      const unit = write === null ? undefined : held.get(write.id);
      if (write === null || unit === undefined) {
        lost += 1;
        continue;
      }
      const { nodes, lead, trail } = unit.built;
      const whole =
        write.texts.length === nodes.length &&
        nodes.every((node, index) => inDocument(node) && node.nodeValue === unit.expect[index]);
      if (!whole) {
        held.delete(write.id);
        lost += 1;
        continue;
      }
      const last = nodes.length - 1;
      nodes.forEach((node, index) => {
        const text =
          (index === 0 ? lead : '') + (write.texts[index] ?? '') + (index === last ? trail : '');
        const before = unit.expect[index] ?? '';
        node.nodeValue = text;
        const now = node.nodeValue ?? '';
        unit.expect[index] = now;
        const record = written.get(node);
        if (record === undefined) {
          written.set(node, { original: before, now });
        } else {
          record.now = now;
        }
      });
      count += 1;
      for (const element of unit.built.declares) {
        if (!declared.includes(element)) {
          declared.push(element);
        }
      }
    }
    if (count > 0) {
      // After the texts: setting an attribute may run the page's own code for a custom element.
      const root = document.documentElement;
      for (const element of root === null ? declared : [root, ...declared]) {
        if (!langs.has(element) && inDocument(element)) {
          langs.set(element, element.getAttribute('lang'));
          element.setAttribute('lang', TO);
        }
      }
    }
    return { written: count, lost };
  }

  function restore(value: unknown): true | null {
    if (!owns(value)) {
      return null;
    }
    for (const [node, record] of written) {
      if (node.nodeValue === record.now) {
        node.nodeValue = record.original;
      }
    }
    for (const [element, had] of langs) {
      if (element.getAttribute('lang') === TO) {
        if (had === null) {
          element.removeAttribute('lang');
        } else {
          element.setAttribute('lang', had);
        }
      }
    }
    given = new Set();
    held = new Map();
    written = new Map();
    langs = new Map();
    reading = null;
    return true;
  }

  const pictures = (value: unknown): PictureList | null =>
    owns(value) ? pictureScript.pictures() : null;
  const pixels = (value: unknown, id: unknown): Pixels | null =>
    owns(value) ? pictureScript.pixels(id) : null;
  const overlay = (value: unknown, shown: unknown): boolean | null =>
    owns(value) ? pictureScript.overlay(shown) : null;
  const clear = (value: unknown): true | null => (owns(value) ? pictureScript.clear() : null);

  /** Every call answers `null` rather than throw. */
  const guarded =
    <A extends unknown[], R>(call: (...args: A) => R) =>
    (...args: A): R | null => {
      try {
        return call(...args);
      } catch {
        return null;
      }
    };

  return Object.freeze({
    probe: guarded(probe),
    collect: guarded(collect),
    apply: guarded(apply),
    restore: guarded(restore),
    pictures: guarded(pictures),
    pixels: guarded(pixels),
    overlay: guarded(overlay),
    clear: guarded(clear),
  });
}
