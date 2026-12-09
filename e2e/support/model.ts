import type { ElectronApplication, Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AiModelState, AiStatus } from '@oriel/contract';
import { launchApp, SITE, slice, uiOf } from './app';

/**
 * A small model for the tests, offered through a catalogue that an unpackaged Oriel reads from the file named in
 * ORIEL_AI_CATALOGUE and fetched from the fixture site's `/models/` routes. No test fetches a model from
 * anywhere else. Most tests use 3 MiB of made bytes, which no engine could run; `tinyCatalogueFor` offers the
 * real one of `e2e/fixtures/models/`.
 */

export const MODEL_ID = 'fixture-small';
export const MODEL_FILE = 'fixture-small.gguf';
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

/** Writes a catalogue of one model into the profile and returns the environment that names it. */
function writeCatalogue(
  profile: string,
  entry: Readonly<Record<string, string | number>>,
): Record<string, string> {
  const file = path.join(profile, 'catalogue.json');
  writeFileSync(
    file,
    JSON.stringify([{ id: MODEL_ID, file: MODEL_FILE, minMemoryBytes: 1, ...entry }]),
  );
  return { ORIEL_AI_CATALOGUE: file };
}

/**
 * Writes a catalogue of one small model, pinned to the fixture's made model and fetched from `name`
 * (model.gguf, drop.gguf, slow.gguf, other.gguf or missing.gguf) in run `run`, and returns the environment
 * that names it.
 */
export async function catalogueFor(
  profile: string,
  run: string,
  name: string,
): Promise<Record<string, string>> {
  const info = await modelInfo();
  return writeCatalogue(profile, {
    name: 'Fixture Small',
    publisher: 'Fieldwork',
    licence: 'Apache License 2.0',
    sizeBytes: info.sizeBytes,
    sha256: info.sha256,
    url: `${SITE}/models/${run}/pinned/${name}`,
    format: 'gemma4',
    contextTokens: 2048,
  });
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

/** Writes a catalogue of the real small model, fetched from tiny.gguf in run `run`. */
export function tinyCatalogueFor(profile: string, run: string): Record<string, string> {
  return writeCatalogue(profile, {
    name: 'Stories 260K',
    publisher: 'Andrej Karpathy',
    licence: 'MIT License',
    ...TINY_MODEL,
    url: `${SITE}/models/${run}/pinned/tiny.gguf`,
    format: 'plain',
    contextTokens: 2048,
  });
}

/** The model in use and where it stands, as the main process says it now. `undefined`: no model is in use. */
export async function modelInUse(ui: Page): Promise<AiModelState | undefined> {
  const state = await slice(ui, 'ai');
  return state.models.find(({ model }) => model.id === state.active);
}

/** Where the model in use stands. A test's catalogue lists one model, which is then the one Oriel picks. */
export const modelStatus = async (ui: Page): Promise<AiStatus | undefined> =>
  (await modelInUse(ui))?.status;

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
