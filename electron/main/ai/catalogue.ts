/**
 * The language models Oriel can run, each pinned to one file: where it is, how long it is and what it hashes
 * to. A file that does not match its entry is never loaded. Pure: this is a list and the rule that picks from it.
 */
import type { AiModel } from '@oriel/contract';

/** How a model's conversation is written out for it. The engine has one writer for each. */
export const CHAT_FORMATS = ['gemma4'] as const;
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
