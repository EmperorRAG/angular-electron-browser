/**
 * The language models Oriel can run, each pinned to one file: where it is, how long it is and what it hashes
 * to. A file that does not match its entry is never loaded. Pure: this is a list, the rule that says which of
 * it a computer is offered, and the rule that picks one of those when the person has not.
 */
import { type AiModel, isAiModelId } from '@oriel/contract';

/**
 * How a model's conversation is written out for it. The engine has one writer for each (`engine-llama.ts`).
 * `chatml` is the way of writing turns that many models of other makers were taught. `plain` is for a model
 * that was taught no turns of its own, which is what the tests' small model is. No model of the catalogue
 * below has either: they are for the files a person adds.
 */
export const CHAT_FORMATS = ['gemma4', 'chatml', 'plain'] as const;
export type ChatFormat = (typeof CHAT_FORMATS)[number];

/**
 * Who may make a model the one a computer uses. `auto`: Oriel may, by the computer's memory, and so may the
 * person. `chosen`: the person alone. Such a model is nobody's unasked.
 */
export const MODEL_PICKS = ['auto', 'chosen'] as const;
export type ModelPick = (typeof MODEL_PICKS)[number];

export interface CatalogueModel {
  readonly id: string;
  /** As its publisher writes it. */
  readonly name: string;
  readonly publisher: string;
  /** The licence it is given under, by name. */
  readonly licence: string;
  /** The file's name on the disk. */
  readonly file: string;
  readonly sizeBytes: number;
  /** SHA-256 of the whole file, in lower-case hex. */
  readonly sha256: string;
  /**
   * Where the file is fetched from. The address names one commit of its repository, so it stands for the same
   * bytes for as long as it answers.
   */
  readonly url: string;
  /** A computer with less memory than this is not offered the model. */
  readonly minMemoryBytes: number;
  readonly format: ChatFormat;
  /** How many tokens one conversation may hold. */
  readonly contextTokens: number;
  /** Who may make it the computer's model. An entry that does not say is `auto`. */
  readonly pick?: ModelPick;
  /**
   * What a person should know of it before they choose it, in a sentence or two that the settings page shows
   * with it. An entry that is what its name says has none.
   */
  readonly note?: string;
}

/**
 * A model whose file came with this copy of Oriel: all that a catalogue says of one, but for an address. It
 * is never fetched. The package wrote its size and hash into the archive (`tools/package.mjs --models`).
 */
export type ShippedModel = Omit<CatalogueModel, 'url'>;

/** A model a computer may be offered: one to fetch, or one that came with Oriel. */
export type OfferedModel = CatalogueModel | ShippedModel;

/**
 * A model from a file the person added (`own-store.ts`). No list of Oriel's names it: what is known of it is
 * what Oriel read in the file's header when it was added (`gguf-rules.ts`), and the name of the file it came
 * from. It is the person's alone to choose, and Oriel keeps a copy of the file under a name of its own.
 */
export interface AddedModel {
  /** `own-` and eight hex digits (`own-models.ts`). */
  readonly id: string;
  /** The name of the file it was added from, made fit to show. */
  readonly name: string;
  readonly sizeBytes: number;
  readonly format: ChatFormat;
  /** How many tokens one conversation may hold. */
  readonly contextTokens: number;
  readonly origin: 'added';
}

/** Any model a computer can use: one it is offered, or one the person added. */
export type KnownModel = OfferedModel | AddedModel;

/** Whether a model is from a file the person added. */
export const isAdded = (model: KnownModel): model is AddedModel => 'origin' in model;
/** Whether a model is one to fetch: it has an address. */
export const isFetched = (model: KnownModel): model is CatalogueModel => 'url' in model;
/** Whether a model's file came with this copy of Oriel. */
export const isShipped = (model: KnownModel): boolean => !isFetched(model) && !isAdded(model);
/** Whether Oriel may make a model the computer's own without being asked. */
export const isAutoPick = (model: OfferedModel): boolean => model.pick !== 'chosen';

const GIB = 1024 ** 3;

/**
 * Largest first. E4B and E2B are Google's own 4-bit files of Gemma 4. E4B Heretic is a copy of E4B that somebody
 * else changed: it is the person's alone to pick, and its entry says what it is and who made it. All three are
 * under the Apache License 2.0, and none asks for an account.
 *
 * The memory a model needs is counted against what the system reports, which is less than what the computer
 * was sold with: firmware and built-in graphics keep some back. A computer sold with 16 GB reports between 13.9
 * and 16 GiB, one sold with 8 GB between 7.2 and 8.
 */
export const CATALOGUE: readonly CatalogueModel[] = [
  {
    id: 'gemma-4-e4b',
    name: 'Gemma 4 E4B',
    publisher: 'Google',
    licence: 'Apache License 2.0',
    file: 'gemma-4-E4B_q4_0-it.gguf',
    sizeBytes: 5_154_941_280,
    sha256: '676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee',
    url: 'https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf/resolve/4b4a2c1d584be7264f87aac328a1bc739ce81b6c/gemma-4-E4B_q4_0-it.gguf',
    minMemoryBytes: 13 * GIB,
    format: 'gemma4',
    contextTokens: 8192,
  },
  {
    id: 'gemma-4-e4b-heretic',
    name: 'E4B Heretic',
    publisher: 'igorls',
    licence: 'Apache License 2.0',
    file: 'gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf',
    sizeBytes: 5_154_939_200,
    sha256: '53c0148162ad198784ddf49caa7b1f4497085429b86482143bf898daf4f80050',
    url: 'https://huggingface.co/igorls/gemma-4-E4B-it-qat-q4_0-unquantized-heretic-GGUF/resolve/ec364adda837e01d00a125afc6014c1fc98af1e4/gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf',
    // As much as the model it was made from: its file is as long, to within 2,080 bytes.
    minMemoryBytes: 13 * GIB,
    format: 'gemma4',
    contextTokens: 8192,
    pick: 'chosen',
    note: 'A changed copy of Google’s Gemma 4 E4B. The tool Heretic took out its refusals, so it answers what the original declines. Made by igorls, not by Google or by Oriel.',
  },
  {
    id: 'gemma-4-e2b',
    name: 'Gemma 4 E2B',
    publisher: 'Google',
    licence: 'Apache License 2.0',
    file: 'gemma-4-E2B_q4_0-it.gguf',
    sizeBytes: 3_349_516_256,
    sha256: 'fa401b55b07ee70a54c6dae3903c783a6e65064312529ea57175cb5f8dec6634',
    url: 'https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf/resolve/675cff42a74c774d6cb76f76d8eacb49b48c9b93/gemma-4-E2B_q4_0-it.gguf',
    minMemoryBytes: 7 * GIB,
    format: 'gemma4',
    contextTokens: 8192,
  },
];

/**
 * The models a computer with this much memory is offered: every one it has room for, in the order they are
 * listed, none when it has room for none. A memory size that is no number offers nothing. What came with Oriel
 * goes before the catalogue: a file that is there already need not be fetched. For the same reason a model of
 * the catalogue that also came with Oriel, under the same id, is offered once, as the one that came with it.
 */
export function offeredModels(
  totalMemoryBytes: number,
  catalogue: readonly CatalogueModel[] = CATALOGUE,
  shipped: readonly ShippedModel[] = [],
): OfferedModel[] {
  if (!Number.isFinite(totalMemoryBytes)) {
    return [];
  }
  const offered: OfferedModel[] = [];
  for (const model of [...shipped, ...catalogue]) {
    if (
      totalMemoryBytes >= model.minMemoryBytes &&
      !offered.some((other) => other.id === model.id)
    ) {
      offered.push(model);
    }
  }
  return offered;
}

/**
 * The model Oriel picks for a computer that is offered these: the first that it may pick unasked, or `null`
 * when there is none. With `offeredModels` before it, that is the largest model the computer has room for.
 */
export function pickModel(offered: readonly OfferedModel[]): OfferedModel | null {
  return offered.find(isAutoPick) ?? null;
}

/**
 * The models that may check a translated page (`checks.ts`): Google's Gemma 4 E4B and E2B. A check is work of
 * Oriel's own on text of pages the person never allowed for the model, so it is given only to a model whose
 * tokenizer and turns were read for it: E4B's file as the catalogue pins it, read whole for the markers on
 * 9 December 2026. E2B's header, as the catalogue pins it, holds E4B's tokenizer byte for byte (every
 * `tokenizer.*` entry: tokens, their types and scores, the merges, the chat template and the special ids), so
 * what was read of E4B's holds for it. A model joins this list only after the same reading.
 */
export const CHECK_MODEL_IDS: readonly string[] = ['gemma-4-e4b', 'gemma-4-e2b'];

/**
 * Whether the model in use may check a translated page: it is one of `CHECK_MODEL_IDS`, written in Gemma 4's
 * turns, and an entry of `pinned` by its id and its SHA-256 alike, so a model to fetch whose file is pinned
 * there. `pinned` is the catalogue the computer is offered models from: Oriel's own, or the tests' one that an
 * unpackaged Oriel reads.
 *
 * Never a file the person added, never a model that came with a package (even under the same id and hash: its
 * list was written by whoever made the package), never a model only the person may pick (E4B Heretic is one,
 * under an id of its own), and never a model that shares an id with an entry of `pinned` but not its hash.
 */
export function isCheckModel(model: KnownModel | null, pinned: readonly CatalogueModel[]): boolean {
  if (
    model === null ||
    isAdded(model) ||
    !isFetched(model) ||
    !CHECK_MODEL_IDS.includes(model.id) ||
    model.format !== 'gemma4' ||
    !isAutoPick(model)
  ) {
    return false;
  }
  const entry = pinned.find((each) => each.id === model.id);
  return (
    entry !== undefined &&
    entry.sha256 === model.sha256 &&
    entry.format === 'gemma4' &&
    isAutoPick(entry)
  );
}

/**
 * A model's id: what names it in the catalogue, in the record of what was checked, and to the window UI, which
 * is why the contract has the rule.
 */
export const isModelId: (id: string) => boolean = isAiModelId;

const OWN_ID = /^own-[0-9a-f]{8}$/;

/**
 * Whether an id is one of a file the person added: `own-` and eight hex digits. Such ids are kept for those
 * files, and no entry of a catalogue or of a package's list may have one: it would name two models.
 */
export const isOwnId = (id: string): boolean => OWN_ID.test(id);

const MODEL_FILE_END = '.gguf';

/**
 * Whether a file name is the one Oriel gives its copy of a file the person added: the id, and `.gguf`. Such
 * names are kept for those copies as the ids are, since the copies lie in the folder the fetched files lie in.
 */
export const isOwnFileName = (name: string): boolean =>
  name.endsWith(MODEL_FILE_END) && isOwnId(name.slice(0, -MODEL_FILE_END.length));

/** One part of a path and nothing more, ending in `.gguf`: joined to a folder, it names a file in that folder. */
export function isPlainFileName(name: string): boolean {
  return name.length <= 128 && /^[\w-][\w.-]*\.gguf$/.test(name);
}

/** The most models a catalogue given as JSON may list. */
const MAX_MODELS = 16;
const MAX_TEXT_LENGTH = 200;
const MAX_NOTE_LENGTH = 400;
const MAX_URL_LENGTH = 2048;
const MAX_CONTEXT_TOKENS = 1 << 20;
const FIELDS: readonly (keyof CatalogueModel)[] = [
  'id',
  'name',
  'publisher',
  'licence',
  'file',
  'sizeBytes',
  'sha256',
  'url',
  'minMemoryBytes',
  'format',
  'contextTokens',
];
const SHIPPED_FIELDS = FIELDS.filter((field) => field !== 'url');
/** What an entry may say, and need not. */
const OPTIONAL_FIELDS: readonly (keyof CatalogueModel)[] = ['pick', 'note'];

const isText = (value: unknown, most = MAX_TEXT_LENGTH): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= most &&
  !/[\u0000-\u001f\u007f]/.test(value);

const isCount = (value: unknown, least: number, most = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= least && value <= most;

/** An address a file can be fetched from: http or https, without a user name or a password. */
function isFileAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.username === '' &&
    url.password === ''
  );
}

/**
 * `value` when it is an object with every one of these fields, whatever they hold, and beside them none but
 * those an entry may have.
 */
function entryWith(
  value: unknown,
  fields: readonly string[],
): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const entry = value as Readonly<Record<string, unknown>>;
  const allowed: readonly string[] = [...fields, ...OPTIONAL_FIELDS];
  return fields.every((field) => Object.hasOwn(entry, field)) &&
    Object.keys(entry).every((field) => allowed.includes(field))
    ? entry
    : null;
}

/** What an entry says of a model besides where it is fetched from, or `null` when a field is not as it should be. */
function readFields(entry: Readonly<Record<string, unknown>>): ShippedModel | null {
  const { id, name, publisher, licence, file, sizeBytes, sha256 } = entry;
  const { minMemoryBytes, format, contextTokens } = entry;
  const chatFormat = CHAT_FORMATS.find((each) => each === format);
  const pick = Object.hasOwn(entry, 'pick')
    ? MODEL_PICKS.find((each) => each === entry['pick'])
    : 'auto';
  const note = entry['note'];
  if (
    typeof id !== 'string' ||
    !isModelId(id) ||
    isOwnId(id) ||
    !isText(name) ||
    !isText(publisher) ||
    !isText(licence) ||
    typeof file !== 'string' ||
    !isPlainFileName(file) ||
    isOwnFileName(file) ||
    !isCount(sizeBytes, 1) ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !isCount(minMemoryBytes, 0) ||
    !chatFormat ||
    !isCount(contextTokens, 1, MAX_CONTEXT_TOKENS) ||
    !pick ||
    (Object.hasOwn(entry, 'note') && !isText(note, MAX_NOTE_LENGTH))
  ) {
    return null;
  }
  return {
    id,
    name,
    publisher,
    licence,
    file,
    sizeBytes,
    sha256,
    minMemoryBytes,
    format: chatFormat,
    contextTokens,
    // Only an entry that says so is the person's alone to pick: `auto` is not written into what is read.
    ...(pick === 'chosen' ? { pick } : {}),
    ...(isText(note, MAX_NOTE_LENGTH) ? { note } : {}),
  };
}

function readModel(value: unknown): CatalogueModel | null {
  const entry = entryWith(value, FIELDS);
  const model = entry && readFields(entry);
  const url = entry?.['url'];
  return model && isFileAddress(url) ? { ...model, url } : null;
}

function readShippedModel(value: unknown): ShippedModel | null {
  const entry = entryWith(value, SHIPPED_FIELDS);
  return entry && readFields(entry);
}

/** A list of models, each read by `read`: `null` for one that is not as it should be, or two with one id or file. */
function readList<M extends ShippedModel>(
  value: unknown,
  read: (raw: unknown) => M | null,
): M[] | null {
  if (!Array.isArray(value) || value.length > MAX_MODELS) {
    return null;
  }
  const models: M[] = [];
  for (const raw of value as readonly unknown[]) {
    const model = read(raw);
    if (!model || models.some((other) => other.id === model.id || other.file === model.file)) {
      return null;
    }
    models.push(model);
  }
  return models;
}

/**
 * A catalogue given as JSON (parsed, so `unknown`): a list of models, each with every field of `CatalogueModel`
 * that an entry must have and nothing that it may not have, in the order they are offered. `null` when anything
 * in it is not as it should be, or two models share an id or a file. Whether its addresses may be fetched is the
 * download's rule to decide.
 */
export function readCatalogue(value: unknown): CatalogueModel[] | null {
  return readList(value, readModel);
}

/**
 * The list of the models that came with a package, given as JSON: as a catalogue, with the fields of
 * `ShippedModel`, so without an address. `null` when anything in it is not as it should be.
 */
export function readShipped(value: unknown): ShippedModel[] | null {
  return readList(value, readShippedModel);
}

/**
 * A model as the window UI describes it. One that came with this copy of Oriel has no source: it is not fetched.
 * Of a file the person added only its name and its size are said: nobody stands behind what such a file says
 * of its maker or its licence.
 */
export function describeModel(model: KnownModel): AiModel {
  if (isAdded(model)) {
    return {
      id: model.id,
      name: model.name,
      publisher: '',
      licence: '',
      sizeBytes: model.sizeBytes,
      origin: 'added',
      source: null,
      note: null,
    };
  }
  const fetched = isFetched(model);
  return {
    id: model.id,
    name: model.name,
    publisher: model.publisher,
    licence: model.licence,
    sizeBytes: model.sizeBytes,
    origin: fetched ? 'fetched' : 'shipped',
    source: fetched ? new URL(model.url).host : null,
    note: model.note ?? null,
  };
}
