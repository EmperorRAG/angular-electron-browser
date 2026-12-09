/**
 * The rules about a model file that a person adds, apart from what its header says (`gguf-rules.ts`): how the
 * model is named in Oriel's list and its copy on Oriel's disk, how many there may be, what the document `ai`
 * keeps of one, and the words of the question Oriel asks before it takes one. Pure.
 */
import { AI_MAX_ADDED, quotableFileName } from '@oriel/contract';
import {
  type AddedModel,
  CHAT_FORMATS,
  type ChatFormat,
  isOwnFileName,
  isOwnId,
} from './catalogue';
import {
  ADDED_CONTEXT_TOKENS,
  type Architecture,
  LEAST_CONTEXT_TOKENS,
  type ModelFileFacts,
} from './gguf-rules';

/**
 * The most files a person may have added at a time. The contract says the number, so that the window UI's
 * stand-in for the main process keeps to the same one.
 */
export const MAX_ADDED = AI_MAX_ADDED;

/** An id for a file that is added now, from four bytes of chance. */
export function ownId(chance: Uint8Array): string {
  const digits = Array.from(chance.subarray(0, 4), (byte) => byte.toString(16).padStart(2, '0'));
  return `own-${digits.join('').padEnd(8, '0')}`;
}

const FILE_END = '.gguf';
/** What the name of a copy ends in while it is being made (`own-files.ts`). */
const PART_END = '.part';

/** The name of Oriel's copy of an added file, in its models folder. Nothing of the file's own name is in it. */
export const ownFileName = (id: string): string => `${id}${FILE_END}`;

/** The name of such a copy while it is being made, and until it was checked. */
export const ownPartName = (id: string): string => `${ownFileName(id)}${PART_END}`;

/**
 * Whose a name in the models folder is, when it is the name of such a copy or of one that is being made: the
 * model's id. `null` for every other name: those are not an added file's, and nothing that tidies up after
 * added files touches them.
 */
export function ownerOfFile(name: string): string | null {
  const copy = name.endsWith(PART_END) ? name.slice(0, -PART_END.length) : name;
  return isOwnFileName(copy) ? copy.slice(0, -FILE_END.length) : null;
}

/** How long a file's name may be in the list before its middle is left out. */
const NAME_LENGTH = 64;
/** Room for the number a second file of the same name gets. */
const NUMBERED_NAME_LENGTH = NAME_LENGTH + 8;
/** What a file is listed as when nothing of its name can be shown. */
const NO_NAME = 'Model file';

const alike = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * The name an added file is listed under: the name of the file it came from, which is what the person knows it
 * by, on one line and fit to stand between quotation marks. Whoever made the file chose that name, so it is
 * held to what a name is. A second file of the same name gets a number: `taken` are the names the list has, and
 * no two entries of it read alike.
 */
export function listedName(fileName: string, taken: readonly string[]): string {
  const name = quotableFileName(fileName, NAME_LENGTH) || NO_NAME;
  const free = (candidate: string): boolean => !taken.some((other) => alike(other, candidate));
  if (free(name)) {
    return name;
  }
  // One of the first `taken.length + 1` numbers is free.
  for (let count = 2; ; count += 1) {
    const numbered = `${name} (${count})`;
    if (free(numbered)) {
      return numbered;
    }
  }
}

/** What the document keeps of an added file: the model, and what its file hashed to when it was added. */
export interface AddedRecord extends AddedModel {
  /** SHA-256 of Oriel's copy, in lower-case hex. Only a file that hashes to it is this model's. */
  readonly sha256: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

const isCount = (value: unknown, least: number, most: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= least && value <= most;

/** A record as the document has it, or `null` when it is not one this module wrote. */
function readAddedRecord(value: unknown): AddedRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { id, name, sizeBytes, sha256, format, contextTokens } = value as Readonly<
    Record<string, unknown>
  >;
  const chatFormat: ChatFormat | undefined = CHAT_FORMATS.find((each) => each === format);
  if (
    typeof id !== 'string' ||
    !isOwnId(id) ||
    typeof name !== 'string' ||
    name === '' ||
    // A name as `listedName` writes one, and nothing that only looks like it.
    quotableFileName(name, NUMBERED_NAME_LENGTH) !== name ||
    !isCount(sizeBytes, 1, Number.MAX_SAFE_INTEGER) ||
    typeof sha256 !== 'string' ||
    !SHA256.test(sha256) ||
    !chatFormat ||
    !isCount(contextTokens, LEAST_CONTEXT_TOKENS, ADDED_CONTEXT_TOKENS)
  ) {
    return null;
  }
  return { id, name, sizeBytes, sha256, format: chatFormat, contextTokens, origin: 'added' };
}

/**
 * The added files a saved document lists, oldest first, read as if a stranger wrote the list: only records
 * this module could have written, each id once, and no more of them than a person may add.
 */
export function readAddedRecords(value: unknown): AddedRecord[] {
  const records: AddedRecord[] = [];
  if (!Array.isArray(value)) {
    return records;
  }
  for (const raw of value as readonly unknown[]) {
    const record = readAddedRecord(raw);
    if (record && records.length < MAX_ADDED && !records.some((other) => other.id === record.id)) {
      records.push(record);
    }
  }
  return records;
}

/** A record as it is written. That it is an added file's goes without saying there. */
export function savedAddedRecord(record: AddedRecord): unknown {
  const { id, name, sizeBytes, sha256, format, contextTokens } = record;
  return { id, name, sizeBytes, sha256, format, contextTokens };
}

/** What Oriel found in a file that a person wants to add. */
export interface AddFound {
  /** The file's name as it will be listed (`listedName`). */
  readonly name: string;
  readonly facts: ModelFileFacts;
  readonly sizeBytes: number;
}

/**
 * The words of the question Oriel asks before it adds a model file. Pure: the window turns this into a message
 * box of the system's own, as it does before a downloaded program is opened (`downloads/open-question.ts`).
 */
export interface AddQuestion {
  readonly message: string;
  readonly detail: string;
  /** The first button adds the file. The second does not, and is the one Enter and Escape choose. */
  readonly buttons: readonly [add: string, cancel: string];
}

/** The button that adds the file; any other answer adds nothing. */
export const ADD_BUTTON = 0;
/** The button that adds nothing: the default, so that a key pressed in haste adds nothing. */
export const NOT_ADD_BUTTON = 1;

/** Each kind of model Oriel takes a file of, in words of Oriel's own. Nothing of the file's is repeated. */
const KINDS: Readonly<Record<Architecture, string>> = {
  gemma4: 'Gemma 4',
  llama: 'Llama',
  qwen35: 'Qwen 3.5',
};

/** What each way of writing turns means for the person. */
const WRITTEN: Readonly<Record<ChatFormat, string>> = {
  gemma4: 'Oriel will write conversations for it as Gemma 4 expects them.',
  chatml: 'Oriel will write conversations for it in ChatML, as its template asks.',
  plain:
    'It names no way of writing conversations that Oriel knows, so what a site sends reaches it as plain text, and its answers may be poor.',
};

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/** A size as the settings page writes it: `5.2 GB`, `640 MB`, `999 bytes`. */
export function sizeText(bytes: number): string {
  let value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat('en', {
    style: 'unit',
    unit: UNITS[unit],
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

/**
 * The question. It names the file, says what Oriel read in it in Oriel's own words, what adding does, and why
 * it matters where the file came from: the engine that reads a model file is native code outside the sandbox.
 */
export function addQuestion({ name, facts, sizeBytes }: AddFound): AddQuestion {
  return {
    message: `Add “${name}” as a model?`,
    detail: [
      `By its header, this file holds a model of the ${KINDS[facts.architecture]} kind (${sizeText(sizeBytes)}). ${WRITTEN[facts.format]}`,
      'Oriel makes a copy of the file in its own folder. Your file stays as it is.',
      'A model file is read by the part of Oriel that runs models, which works outside the browser’s sandbox. Add only a file from a source you trust.',
    ].join('\n\n'),
    buttons: ['Add', 'Cancel'],
  };
}
