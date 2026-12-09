import type { ElectronApplication, Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AiModelState, AiStatus } from '@oriel/contract';
import { launchApp, SITE, slice, uiOf } from './app';

/**
 * A small model for the tests, offered through a catalogue that an unpackaged Oriel reads from the file named in
 * ORIEL_AI_CATALOGUE and fetched from the fixture site's `/models/` routes. No test fetches a model from
 * anywhere else. Most tests use 3 MiB of made bytes, which no engine could run; `tinyCatalogueFor` offers the
 * real one of `e2e/fixtures/models/`, and `catalogueOfTwo` offers the made one twice, as two models.
 */

export const MODEL_ID = 'fixture-small';
export const MODEL_FILE = 'fixture-small.gguf';
/** The second model of `catalogueOfTwo`: one that only the person picks. */
export const SECOND_ID = 'fixture-second';
export const SECOND_FILE = 'fixture-second.gguf';
/** What the catalogue of two says of its second model, for Settings to show. */
export const SECOND_NOTE = 'A copy of Fixture Small that somebody changed.';
/** Long enough for 3 MiB at 640 KiB a second, and a wait between tries. */
export const DOWNLOAD = { timeout: 30_000 };

export interface ModelInfo {
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** The size and the hash of the fixture site's model. */
export async function modelInfo(): Promise<ModelInfo> {
  return (await (await fetch(`${SITE}/models/info`)).json()) as ModelInfo;
}

/** An id that keeps one test's requests apart from every other's, this time and the next. */
export const newRun = (): string =>
  `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

type Entry = Readonly<Record<string, string | number>>;

/** Writes a catalogue into the profile, its models in this order, and returns the environment that names it. */
function writeCatalogue(profile: string, entries: readonly Entry[]): Record<string, string> {
  const file = path.join(profile, 'catalogue.json');
  writeFileSync(file, JSON.stringify(entries.map((entry) => ({ minMemoryBytes: 1, ...entry }))));
  return { ORIEL_AI_CATALOGUE: file };
}

/**
 * The made model as a catalogue's entry: pinned to the fixture's bytes, fetched from `name` in run `run`, and
 * kept on the disk as `file`.
 */
function smallModel(info: ModelInfo, run: string, name: string, file = MODEL_FILE): Entry {
  return {
    id: MODEL_ID,
    file,
    name: 'Fixture Small',
    publisher: 'Fieldwork',
    licence: 'Apache License 2.0',
    sizeBytes: info.sizeBytes,
    sha256: info.sha256,
    url: `${SITE}/models/${run}/pinned/${name}`,
    format: 'gemma4',
    contextTokens: 2048,
  };
}

/**
 * Writes a catalogue of one small model, pinned to the fixture's made model and fetched from `name`
 * (model.gguf, drop.gguf, slow.gguf, other.gguf or missing.gguf) in run `run`, and returns the environment
 * that names it. `file`: the name its file has on the disk, when that is to be another: the engine that
 * answers by rule goes by it (`NEVER_LOADS`).
 */
export async function catalogueFor(
  profile: string,
  run: string,
  name: string,
  file?: string,
): Promise<Record<string, string>> {
  return writeCatalogue(profile, [smallModel(await modelInfo(), run, name, file)]);
}

/**
 * The id under which the main process lets a model check translations (`CHECK_MODEL_IDS` in
 * `electron/main/ai/catalogue.ts`): only a model of the catalogue in use, by this id and its own pin, may.
 */
export const CHECK_MODEL_ID = 'gemma-4-e4b';

/**
 * Writes a catalogue of one small model that may check translations: the fixture's made model, fetched from
 * model.gguf in run `run`, offered under the id of Gemma 4 E4B and pinned to its own bytes. Returns the
 * environment that names it.
 */
export async function checkCatalogueFor(
  profile: string,
  run: string,
): Promise<Record<string, string>> {
  return writeCatalogue(profile, [
    {
      ...smallModel(await modelInfo(), run, 'model.gguf', 'gemma-4-e4b.gguf'),
      id: CHECK_MODEL_ID,
      name: 'Fixture Gemma',
    },
  ]);
}

/**
 * Writes a catalogue of two small models and returns the environment that names it. Both are pinned to the
 * fixture's made model, each under a file name of its own. The second one is listed first, is the person's
 * alone to pick, and has a note: so the one Oriel picks is the other, `MODEL_ID`. `names` says which of the
 * fixture's files each is fetched from in run `run`. The two differ in how their conversations are written and
 * in how long one may be, which is how a test tells which of them the engine was given (`/model`, to the
 * engine that answers by rule): `gemma4 2048` for the first and `plain 4096` for the second.
 */
export async function catalogueOfTwo(
  profile: string,
  run: string,
  names: { readonly first: string; readonly second: string },
): Promise<Record<string, string>> {
  const info = await modelInfo();
  return writeCatalogue(profile, [
    {
      ...smallModel(info, run, names.second),
      id: SECOND_ID,
      file: SECOND_FILE,
      name: 'Fixture Second',
      publisher: 'Somebody',
      format: 'plain',
      contextTokens: 4096,
      pick: 'chosen',
      note: SECOND_NOTE,
    },
    smallModel(info, run, names.first),
  ]);
}

/**
 * The real model of the tests, pinned as a catalogue pins any model: by its size and its SHA-256
 * (`e2e/fixtures/models/NOTICE.txt`). It was taught no turns of its own, so its conversations are written out
 * plainly, and it never ends an answer by itself.
 */
export const TINY_MODEL: ModelInfo = {
  sizeBytes: 1_185_376,
  sha256: '270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d',
};

/**
 * Writes a catalogue of the real small model, fetched from tiny.gguf in run `run`. `format` is what the
 * catalogue says of how the model's turns are written: left to itself what is true of it, `plain`.
 */
export function tinyCatalogueFor(
  profile: string,
  run: string,
  format: 'plain' | 'chatml' | 'gemma4' = 'plain',
): Record<string, string> {
  return writeCatalogue(profile, [
    {
      id: MODEL_ID,
      file: MODEL_FILE,
      name: 'Stories 260K',
      publisher: 'Andrej Karpathy',
      licence: 'MIT License',
      ...TINY_MODEL,
      url: `${SITE}/models/${run}/pinned/tiny.gguf`,
      format,
      contextTokens: 2048,
    },
  ]);
}

/** The model in use and where it stands, as the main process says it now. `undefined`: no model is in use. */
export async function modelInUse(ui: Page): Promise<AiModelState | undefined> {
  const state = await slice(ui, 'ai');
  return state.models.find(({ model }) => model.id === state.active);
}

/** Where the model in use stands. In a catalogue of one model, that is the model. */
export const modelStatus = async (ui: Page): Promise<AiStatus | undefined> =>
  (await modelInUse(ui))?.status;

/** Where the model with this id stands. `undefined`: this computer is not offered it. */
export async function statusOf(ui: Page, id: string): Promise<AiStatus | undefined> {
  return (await slice(ui, 'ai')).models.find(({ model }) => model.id === id)?.status;
}

/** Starts the browser on `profile`, hands its window UI to `work`, and quits it as a person does. */
export async function runApp<T>(
  profile: string,
  env: Readonly<Record<string, string>>,
  work: (app: ElectronApplication, ui: Page) => Promise<T>,
): Promise<T> {
  const app = await launchApp(profile, env);
  try {
    return await work(app, await uiOf(app));
  } finally {
    await app.close();
  }
}
