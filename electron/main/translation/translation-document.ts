/**
 * The document `translation` (`<userData>/oriel/translation.json`), as one thing. It has two parts with writers
 * of their own, so the document is read whole, one part of it is changed, and it is written back whole: a writer
 * that wrote its own part alone would erase the other.
 *
 *   checked   for each language file by its id (`de-en.model`), what the packed file was when it last hashed to
 *             its pin: its size, its two times, its number on the disk, its SHA-256 (as `ai.json` keeps a
 *             model's, `ai/ai-document.ts`)
 *   always    the languages marked "Always translate", by their code, in the order they were marked
 *
 * It is read as if a stranger wrote it: only what this module could have written survives a read, and only its
 * own fields. Pure: the document comes in as a `JsonFile`, and a file as what its disk says of it.
 */
import { isLanguageCode } from '@oriel/contract';
import { asItWas, type Checked, type CheckedRecord } from '../ai/ai-document';
import type { JsonFile } from '../services';
import { isPartId } from './language-catalogue';

/** More records than files Oriel will ever list: a document with more was not written by Oriel. */
const MAX_RECORDS = 64;
/** More languages than Oriel will ever translate from. */
export const MAX_ALWAYS = 32;
const SHA256 = /^[0-9a-f]{64}$/;

export interface TranslationDocument {
  /** What each language file was when it last hashed to its pin, by the file's id. */
  readonly checked: ReadonlyMap<string, Checked>;
  /** The languages marked "Always translate". */
  readonly always: readonly string[];
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A time or a file's number as the disk gives it: a number that is not below nothing. */
const isMeasure = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function readEntry(value: unknown): Checked | null {
  if (!isRecord(value)) {
    return null;
  }
  const { size, mtimeMs, ctimeMs, ino, sha256 } = value;
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !isMeasure(mtimeMs) ||
    !isMeasure(ctimeMs) ||
    !isMeasure(ino) ||
    typeof sha256 !== 'string' ||
    !SHA256.test(sha256)
  ) {
    return null;
  }
  return { size, mtimeMs, ctimeMs, ino, sha256 };
}

function readChecked(entries: unknown): Map<string, Checked> {
  const checked = new Map<string, Checked>();
  if (!isRecord(entries)) {
    return checked;
  }
  for (const [id, value] of Object.entries(entries)) {
    const entry = readEntry(value);
    if (entry && isPartId(id) && checked.size < MAX_RECORDS) {
      checked.set(id, entry);
    }
  }
  return checked;
}

/** Each language code once, in its first place, and no more than `MAX_ALWAYS` of them. Anything else is dropped. */
function readAlways(list: unknown): string[] {
  if (!Array.isArray(list)) {
    return [];
  }
  const always: string[] = [];
  for (const code of list as readonly unknown[]) {
    if (isLanguageCode(code) && !always.includes(code) && always.length < MAX_ALWAYS) {
      always.push(code);
    }
  }
  return always;
}

/** What a saved document holds, part by part. A part that is not as this module writes it is empty. */
export function readTranslationDocument(saved: unknown): TranslationDocument {
  const parts = isRecord(saved) ? saved : {};
  return { checked: readChecked(parts['checked']), always: readAlways(parts['always']) };
}

/** The document as it is written, or `undefined` for no document when no part holds anything. */
export function savedTranslationDocument(document: TranslationDocument): unknown {
  const saved: Record<string, unknown> = {};
  if (document.checked.size) {
    saved['checked'] = Object.fromEntries(document.checked);
  }
  if (document.always.length) {
    saved['always'] = [...document.always];
  }
  return Object.keys(saved).length ? saved : undefined;
}

/**
 * Changes the document in `file`. It is read anew, since it has other writers, and written back whole when
 * `change` gives another document than it was given: so a change says only what it changes, and every other part
 * stays as it was.
 */
export function changeTranslationDocument(
  file: JsonFile,
  change: (now: TranslationDocument) => TranslationDocument,
): void {
  const now = readTranslationDocument(file.read());
  const next = change(now);
  if (next !== now) {
    file.write(savedTranslationDocument(next));
  }
}

/**
 * The record of one language file in the document `file`: what it was when it last hashed to its pin. It is
 * what `createModelStore` is given for such a file in place of the document `ai`.
 */
export function languageRecord(
  file: JsonFile,
  part: { readonly id: string; readonly sha256: string },
): CheckedRecord {
  return {
    holds(stats) {
      const record = readTranslationDocument(file.read()).checked.get(part.id);
      return record !== undefined && record.sha256 === part.sha256 && asItWas(record, stats);
    },
    keep(checked) {
      changeTranslationDocument(file, (now) => ({
        ...now,
        checked: new Map(now.checked).set(part.id, checked),
      }));
    },
    forget() {
      changeTranslationDocument(file, (now) => {
        if (!now.checked.has(part.id)) {
          return now;
        }
        const checked = new Map(now.checked);
        checked.delete(part.id);
        return { ...now, checked };
      });
    },
  };
}

/** The languages marked "Always translate", as the translation service is given them. */
export interface AlwaysTranslate {
  get(): readonly string[];
  /** Keeps `list`: each language code once, in its order. Anything that is not a language code is dropped. */
  set(list: readonly string[]): void;
}

/** The list "Always translate" in the document `file`. */
export function alwaysTranslate(file: JsonFile): AlwaysTranslate {
  return {
    get: () => readTranslationDocument(file.read()).always,
    set(list) {
      const always = readAlways(list);
      changeTranslationDocument(file, (now) =>
        always.length === now.always.length && always.every((code, at) => now.always[at] === code)
          ? now
          : { ...now, always },
      );
    },
  };
}
