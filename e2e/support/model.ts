import type { ElectronApplication, Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AiStatus } from '@oriel/contract';
import { launchApp, SITE, slice, uiOf } from './app';

/**
 * A small model for the tests, offered through a catalogue that an unpackaged Oriel reads from the file named in
 * ORIEL_AI_CATALOGUE and fetched from the fixture site's `/models/` routes. No test fetches a real model.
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

/**
 * Writes a catalogue of one small model, pinned to the fixture's model and fetched from `name` (model.gguf,
 * drop.gguf, slow.gguf, other.gguf or missing.gguf) in run `run`, and returns the environment that names it.
 */
export async function catalogueFor(
  profile: string,
  run: string,
  name: string,
): Promise<Record<string, string>> {
  const info = await modelInfo();
  const file = path.join(profile, 'catalogue.json');
  writeFileSync(
    file,
    JSON.stringify([
      {
        id: MODEL_ID,
        name: 'Fixture Small',
        publisher: 'Fieldwork',
        licence: 'Apache License 2.0',
        file: MODEL_FILE,
        sizeBytes: info.sizeBytes,
        sha256: info.sha256,
        url: `${SITE}/models/${run}/pinned/${name}`,
        minMemoryBytes: 1,
        format: 'gemma4',
        contextTokens: 2048,
      },
    ]),
  );
  return { ORIEL_AI_CATALOGUE: file };
}

/** Where the model stands, as the main process says it now. */
export const modelStatus = async (ui: Page): Promise<AiStatus> => (await slice(ui, 'ai')).status;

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
