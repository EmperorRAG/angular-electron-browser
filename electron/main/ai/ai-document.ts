/**
 * The document `ai` (`<userData>/oriel/ai.json`), as one thing. It has parts, and each part has writers of its
 * own in this folder. So the document is read whole, one part of it is changed, and it is written back whole:
 * a writer that wrote its own part alone would erase the others.
 *
 *   checked   for each model id, what the model's file was when it last hashed to its pin: its size, its two
 *             times, its number on the disk, its SHA-256
 *   added     the model files the person added, oldest first: for each its id, the name of the file it came
 *             from, its size, how its conversations are written and how long one may be, and the SHA-256 of
 *             Oriel's copy, which is that model's pin from then on (`own-models.ts`)
 *
 * It is read as if a stranger wrote it: only what this module could have written survives a read, and only its
 * own fields. Pure: the document comes in as a `JsonFile`, and a file as what its disk says of it.
 */
import type { JsonFile } from '../services';
import { isModelId } from './catalogue';
import { type AddedRecord, MAX_ADDED, readAddedRecords, savedAddedRecord } from './own-models';

/** More records than models Oriel will ever list: a document with more was not written by Oriel. */
const MAX_RECORDS = 64;
const SHA256 = /^[0-9a-f]{64}$/;

/** What a disk says of a file, as far as a record goes by it. Node's `Stats` has all four. */
export interface FileStamp {
  readonly size: number;
  readonly mtimeMs: number;
  /**
   * When anything of the file last changed: its bytes, its name, its times. The system keeps it; on macOS and
   * Linux no program can set it, and on Windows few do.
   */
  readonly ctimeMs: number;
  /** The file's number on its disk. Another file moved under the same name has another. */
  readonly ino: number;
}

/**
 * What a file was when it was hashed. A file is taken for the hashed one only while all of it still holds.
 * Size and modification time alone would not do: any program can write a file again and set that time back.
 */
export interface Checked extends FileStamp {
  readonly sha256: string;
}

/** The document's parts, as this module holds them. */
export interface AiDocument {
  /** What each model's file was when it last hashed to its pin, by model id. */
  readonly checked: ReadonlyMap<string, Checked>;
  /** The model files the person added, oldest first. */
  readonly added: readonly AddedRecord[];
}

/** A time or a file's number as the disk gives it: a number that is not below nothing. */
const isMeasure = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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
    if (entry && isModelId(id) && checked.size < MAX_RECORDS) {
      checked.set(id, entry);
    }
  }
  return checked;
}

/** What a saved document holds, part by part. A part that is not as this module writes it is empty. */
export function readAiDocument(saved: unknown): AiDocument {
  const parts = isRecord(saved) ? saved : {};
  return { checked: readChecked(parts['checked']), added: readAddedRecords(parts['added']) };
}

/** The document as it is written, or `undefined` for no document when no part holds anything. */
export function savedAiDocument(document: AiDocument): unknown {
  const saved: Record<string, unknown> = {};
  if (document.checked.size) {
    saved['checked'] = Object.fromEntries(document.checked);
  }
  if (document.added.length) {
    saved['added'] = document.added.map(savedAddedRecord);
  }
  return Object.keys(saved).length ? saved : undefined;
}

/**
 * Changes the document in `file`. It is read anew, since it has other writers, and written back whole when
 * `change` gives another document than it was given: so a change says only what it changes, and every other
 * part stays as it was.
 */
export function changeAiDocument(file: JsonFile, change: (now: AiDocument) => AiDocument): void {
  const now = readAiDocument(file.read());
  const next = change(now);
  if (next !== now) {
    file.write(savedAiDocument(next));
  }
}

/** Whether `stats` are of the very file `checked` was taken from, with nothing of it changed since. */
export function asItWas(checked: Checked, stats: FileStamp): boolean {
  return (
    checked.size === stats.size &&
    checked.mtimeMs === stats.mtimeMs &&
    checked.ctimeMs === stats.ctimeMs &&
    checked.ino === stats.ino
  );
}

/** What the document holds of one model's file: what it was when it last hashed to the model's pin. */
export interface CheckedRecord {
  /** Whether `stats` are those of the file when it hashed to the pin. */
  holds(stats: FileStamp): boolean;
  keep(checked: Checked): void;
  forget(): void;
}

/** The record of a model's file in the document `file`. */
export function checkedRecord(
  file: JsonFile,
  model: { readonly id: string; readonly sha256: string },
): CheckedRecord {
  return {
    holds(stats) {
      const record = readAiDocument(file.read()).checked.get(model.id);
      return record !== undefined && record.sha256 === model.sha256 && asItWas(record, stats);
    },
    keep(checked) {
      changeAiDocument(file, (now) => ({
        ...now,
        checked: new Map(now.checked).set(model.id, checked),
      }));
    },
    forget() {
      changeAiDocument(file, (now) => {
        if (!now.checked.has(model.id)) {
          return now;
        }
        const checked = new Map(now.checked);
        checked.delete(model.id);
        return { ...now, checked };
      });
    },
  };
}

/** What the document holds of the model files the person added. */
export interface AddedRecords {
  /** Oldest first. */
  list(): readonly AddedRecord[];
  /**
   * Lists a file that was added, with what its copy was when it was hashed: both are written in one step, so
   * that the document never names a model without its file's record. A file that is listed already is listed
   * anew, in its old place. `false`, and nothing is written, when the list is full.
   */
  keep(record: AddedRecord, checked: Checked): boolean;
  /** Takes a file off the list, and with it what was recorded of its copy. */
  forget(id: string): void;
}

/** The added files in the document `file`. */
export function addedRecords(file: JsonFile): AddedRecords {
  return {
    list: () => readAiDocument(file.read()).added,

    keep(record, checked) {
      let kept = false;
      changeAiDocument(file, (now) => {
        const listed = now.added.some((other) => other.id === record.id);
        if (!listed && now.added.length >= MAX_ADDED) {
          return now;
        }
        kept = true;
        return {
          checked: new Map(now.checked).set(record.id, checked),
          added: listed
            ? now.added.map((other) => (other.id === record.id ? record : other))
            : [...now.added, record],
        };
      });
      return kept;
    },

    forget(id) {
      changeAiDocument(file, (now) => {
        if (!now.checked.has(id) && !now.added.some((other) => other.id === id)) {
          return now;
        }
        const checked = new Map(now.checked);
        checked.delete(id);
        return { checked, added: now.added.filter((other) => other.id !== id) };
      });
    },
  };
}
