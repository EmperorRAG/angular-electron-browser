/**
 * The language models Oriel can run, each pinned to one file: where it is, how long it is and what it hashes
 * to. A file that does not match its entry is never loaded. Pure: this is a list and the rule that picks from it.
 */
import type { AiModel } from '@oriel/contract';

/**
 * How a model's conversation is written out for it. The engine has one writer for each (`engine-llama.ts`).
 * `plain` is for a model that was taught no turns of its own, which is what the tests' small model is: no
 * model of the catalogue below has it.
 */
export const CHAT_FORMATS = ['gemma4', 'plain'] as const;
export type ChatFormat = (typeof CHAT_FORMATS)[number];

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
}

const GIB = 1024 ** 3;

/**
 * Largest first. Both are Google's own 4-bit files of Gemma 4, under the Apache License 2.0, and neither asks
 * for an account.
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
 * The model a computer with this much memory is offered: the largest it has room for, or `null` when it has
 * room for none. A memory size that is no number offers nothing.
 */
export function pickModel(
  totalMemoryBytes: number,
  catalogue: readonly CatalogueModel[] = CATALOGUE,
): CatalogueModel | null {
  if (!Number.isFinite(totalMemoryBytes)) {
    return null;
  }
  return catalogue.find((model) => totalMemoryBytes >= model.minMemoryBytes) ?? null;
}

/** A model's id: what names it in the catalogue and in the record of what was checked. */
export function isModelId(id: string): boolean {
  return /^[a-z0-9][a-z0-9.-]{0,63}$/.test(id);
}

/** One part of a path and nothing more, ending in `.gguf`: joined to a folder, it names a file in that folder. */
export function isPlainFileName(name: string): boolean {
  return name.length <= 128 && /^[\w-][\w.-]*\.gguf$/.test(name);
}

/** The most models a catalogue given as JSON may list. */
const MAX_MODELS = 16;
const MAX_TEXT_LENGTH = 200;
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

const isText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= MAX_TEXT_LENGTH &&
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

function readModel(value: unknown): CatalogueModel | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const entry = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(entry);
  if (keys.length !== FIELDS.length || !FIELDS.every((field) => Object.hasOwn(entry, field))) {
    return null;
  }
  const { id, name, publisher, licence, file, sizeBytes, sha256, url } = entry;
  const { minMemoryBytes, format, contextTokens } = entry;
  const chatFormat = CHAT_FORMATS.find((each) => each === format);
  if (
    typeof id !== 'string' ||
    !isModelId(id) ||
    !isText(name) ||
    !isText(publisher) ||
    !isText(licence) ||
    typeof file !== 'string' ||
    !isPlainFileName(file) ||
    !isCount(sizeBytes, 1) ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !isFileAddress(url) ||
    !isCount(minMemoryBytes, 0) ||
    !chatFormat ||
    !isCount(contextTokens, 1, MAX_CONTEXT_TOKENS)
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
    url,
    minMemoryBytes,
    format: chatFormat,
    contextTokens,
  };
}

/**
 * A catalogue given as JSON (parsed, so `unknown`): a list of models, each with every field of `CatalogueModel`
 * and nothing more, in the order `pickModel` reads them. `null` when anything in it is not as it should be, or
 * two models share an id or a file. Whether its addresses may be fetched is the download's rule to decide.
 */
export function readCatalogue(value: unknown): CatalogueModel[] | null {
  if (!Array.isArray(value) || value.length > MAX_MODELS) {
    return null;
  }
  const models: CatalogueModel[] = [];
  for (const raw of value as readonly unknown[]) {
    const model = readModel(raw);
    if (!model || models.some((other) => other.id === model.id || other.file === model.file)) {
      return null;
    }
    models.push(model);
  }
  return models;
}

/** A model as the window UI describes it. `shipped`: its file came with this copy of Oriel, and is not fetched. */
export function describeModel(model: CatalogueModel, shipped: boolean): AiModel {
  return {
    id: model.id,
    name: model.name,
    publisher: model.publisher,
    licence: model.licence,
    sizeBytes: model.sizeBytes,
    source: shipped ? null : new URL(model.url).host,
  };
}
