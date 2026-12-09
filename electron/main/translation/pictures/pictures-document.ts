/**
 * The document `pictures` (`<userData>/oriel/pictures.json`): for each file of a picture reader by its id
 * (`ja.detector`), what the file was when it last hashed to its pin: its size, its two times, its number on the
 * disk, its SHA-256 (as `ai.json` keeps a model's, `ai/ai-document.ts`). Nothing else.
 *
 *   { "checked": { "ja.detector": { "size": …, "mtimeMs": …, "ctimeMs": …, "ino": …, "sha256": "…" }, … } }
 *
 * Each file's store writes its own record, so the document is read whole, one record is changed, and it is written
 * back whole: a writer that wrote its own record alone would erase the others.
 *
 * It is read as if a stranger wrote it: only what this module could have written survives a read, and only its
 * own fields. Pure: the document comes in as a `JsonFile`, and a file as what its disk says of it.
 */
import { asItWas, type Checked, type CheckedRecord } from '../../ai/ai-document';
import type { JsonFile } from '../../services';
import { isReaderPartId, MAX_READERS, READER_KINDS } from './reader-catalogue';

/** More records than files Oriel will ever list: a document with more was not written by Oriel. */
const MAX_RECORDS = MAX_READERS * READER_KINDS.length;
const SHA256 = /^[0-9a-f]{64}$/;

export interface PicturesDocument {
  /** What each reader's file was when it last hashed to its pin, by the file's id. */
  readonly checked: ReadonlyMap<string, Checked>;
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

/** What a saved document holds. Whatever is not as this module writes it is dropped. */
export function readPicturesDocument(saved: unknown): PicturesDocument {
  const checked = new Map<string, Checked>();
  const entries = isRecord(saved) ? saved['checked'] : undefined;
  if (isRecord(entries)) {
    for (const [id, value] of Object.entries(entries)) {
      const entry = readEntry(value);
      if (entry && isReaderPartId(id) && checked.size < MAX_RECORDS) {
        checked.set(id, entry);
      }
    }
  }
  return { checked };
}

/** The document as it is written, or `undefined` for no document when it holds no record. */
export function savedPicturesDocument(document: PicturesDocument): unknown {
  return document.checked.size ? { checked: Object.fromEntries(document.checked) } : undefined;
}

/**
 * Changes the document in `file`. It is read anew, since each file's store writes to it, and written back whole
 * when `change` gives another document than it was given.
 */
export function changePicturesDocument(
  file: JsonFile,
  change: (now: PicturesDocument) => PicturesDocument,
): void {
  const now = readPicturesDocument(file.read());
  const next = change(now);
  if (next !== now) {
    file.write(savedPicturesDocument(next));
  }
}

/**
 * The record of one reader's file in the document `file`: what it was when it last hashed to its pin. It is what
 * `createModelStore` is given for such a file in place of the document `ai`.
 */
export function readerRecord(
  file: JsonFile,
  part: { readonly id: string; readonly sha256: string },
): CheckedRecord {
  return {
    holds(stats) {
      const record = readPicturesDocument(file.read()).checked.get(part.id);
      return record !== undefined && record.sha256 === part.sha256 && asItWas(record, stats);
    },
    keep(checked) {
      changePicturesDocument(file, (now) => ({
        checked: new Map(now.checked).set(part.id, checked),
      }));
    },
    forget() {
      changePicturesDocument(file, (now) => {
        if (!now.checked.has(part.id)) {
          return now;
        }
        const checked = new Map(now.checked);
        checked.delete(part.id);
        return { checked };
      });
    },
  };
}
