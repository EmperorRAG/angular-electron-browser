/**
 * Main's guards on what the page script answers. The script runs in a world of its own, but in a page's
 * document: the page can change every node the script reads, and what comes back to main is a structured clone,
 * which can hold any type, any size and any number of keys (spike 3). So nothing in an answer is trusted, and
 * nothing in it is ever read as markup: each guard takes `unknown` and answers the shape, rebuilt from its own
 * reads, or `null`.
 *
 * Pure: it imports no Electron and no Node.
 */
import {
  type Applied,
  type Collected,
  PAGE_LIMITS,
  type Part,
  type Probe,
  type Unit,
} from '../../page-script/page-shapes';

/** The most parts a unit can have: each of its texts, and each inline element opened and closed. */
const PARTS_A_UNIT = PAGE_LIMITS.textsAUnit + 2 * PAGE_LIMITS.elementsAUnit;

/**
 * The values of `value`'s fields when it is a plain object whose own keys are exactly `keys`, each a plain data
 * property (no getter is run). `null` otherwise.
 */
function fields(value: unknown, keys: readonly string[]): readonly unknown[] | null {
  // `Array.isArray` cannot be the check that refuses an array: an array's own key `length` is none of `keys`,
  // whatever its prototype is made. It stays to say what the guard takes, so that it never leans on that.
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || !keys.every((key) => own.includes(key))) {
    return null;
  }
  const values: unknown[] = [];
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) {
      return null;
    }
    values.push(descriptor.value);
  }
  return values;
}

/** A real array of at most `max` items, read item by item (a hole is `undefined`). `null` otherwise. */
function items(value: unknown, max: number): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length > max) {
    return null;
  }
  const out: unknown[] = [];
  for (let index = 0; index < value.length; index += 1) {
    out.push((value as readonly unknown[])[index]);
  }
  return out;
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

/** A count: a safe integer, not below zero. */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** What `probe` says: whether the document was new to the script, its declared language, and a sample. */
export function readProbe(value: unknown): Probe | null {
  const read = fields(value, ['fresh', 'lang', 'sample']);
  if (!read) {
    return null;
  }
  const [fresh, lang, sample] = read;
  if (
    typeof fresh !== 'boolean' ||
    !isText(lang, PAGE_LIMITS.langLength) ||
    !isText(sample, PAGE_LIMITS.sampleLength)
  ) {
    return null;
  }
  return { fresh, lang, sample };
}

/** An element's number in a unit: `n` opens element `n`, `-n` closes it. */
const isElement = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value !== 0 &&
  Math.abs(value) <= PAGE_LIMITS.elementsAUnit;

/** One unit and the characters of its texts, or `null`. */
function readUnit(value: unknown): { readonly unit: Unit; readonly chars: number } | null {
  const read = fields(value, ['id', 'parts']);
  if (!read) {
    return null;
  }
  const [id, rawParts] = read;
  const list = items(rawParts, PARTS_A_UNIT);
  if (!isCount(id) || !list) {
    return null;
  }
  const parts: Part[] = [];
  let texts = 0;
  let chars = 0;
  for (const part of list) {
    if (typeof part === 'string') {
      texts += 1;
      chars += part.length;
      if (texts > PAGE_LIMITS.textsAUnit || chars > PAGE_LIMITS.charsAUnit) {
        return null;
      }
    } else if (!isElement(part)) {
      return null;
    }
    parts.push(part);
  }
  return { unit: { id, parts }, chars };
}

/** What one `collect` gives: at most a call's units and characters, each unit within its own limits, no id twice. */
export function readCollected(value: unknown): Collected | null {
  const read = fields(value, ['units', 'done', 'partial']);
  if (!read) {
    return null;
  }
  const [rawUnits, done, partial] = read;
  const list = items(rawUnits, PAGE_LIMITS.unitsACall);
  if (!list || typeof done !== 'boolean' || typeof partial !== 'boolean') {
    return null;
  }
  const units: Unit[] = [];
  const ids = new Set<number>();
  let chars = 0;
  for (const raw of list) {
    const unit = readUnit(raw);
    if (!unit || ids.has(unit.unit.id)) {
      return null;
    }
    chars += unit.chars;
    if (chars > PAGE_LIMITS.charsACall) {
      return null;
    }
    ids.add(unit.unit.id);
    units.push(unit.unit);
  }
  return { units, done, partial };
}

/**
 * What `apply` says it did with the `sent` writes: units written and units lost, each unit one or the other or
 * neither, so the two together are at most what was sent.
 */
export function readApplied(value: unknown, sent: number): Applied | null {
  const read = fields(value, ['written', 'lost']);
  if (!read || !isCount(sent)) {
    return null;
  }
  const [written, lost] = read;
  if (!isCount(written) || !isCount(lost) || written + lost > sent) {
    return null;
  }
  return { written, lost };
}

/** What `restore` says: whether it put back what it had changed. */
export function readRestored(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}
