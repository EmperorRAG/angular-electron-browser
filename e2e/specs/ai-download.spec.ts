import type { ElectronApplication, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AiStatus } from '@oriel/contract';
import { expect, invoke, launchApp, SITE, slice, test, uiOf } from '../support/app';

/**
 * The model's file, fetched by the main process when the person asks (`ai:download`), from the fixture site's
 * `/models/` routes: a catalogue of one small model is written for each test and named in ORIEL_AI_CATALOGUE,
 * which an unpackaged Oriel reads. No test fetches a real model.
 */

const MODEL_ID = 'fixture-small';
const FILE = 'fixture-small.gguf';
const PART = `${FILE}.part`;
/** Long enough for 3 MiB at 640 KiB a second, and a wait between tries. */
const DOWNLOAD = { timeout: 30_000 };

interface ModelInfo {
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** A request the fixture site's model routes got: the path after the run, and its `Range`. */
interface Seen {
  readonly path: string;
  readonly range: string | null;
}

async function modelInfo(): Promise<ModelInfo> {
  return (await (await fetch(`${SITE}/models/info`)).json()) as ModelInfo;
}

/** What the site's model routes were asked in run `run`, oldest first. */
async function requestsOf(run: string): Promise<Seen[]> {
  return (await (await fetch(`${SITE}/models/${run}/requests`)).json()) as Seen[];
}

/** An id that keeps one test's requests apart from every other's, this time and the next. */
const newRun = (): string =>
  `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Writes a catalogue of one small model, pinned to the fixture's model and fetched from `name` (model.gguf,
 * drop.gguf, slow.gguf, other.gguf or missing.gguf) in run `run`, and returns the environment that names it.
 */
async function catalogueFor(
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
        file: FILE,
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

/** Where the browser keeps models in a test's profile (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
const modelsOf = (profile: string): string => path.join(profile, 'data', 'oriel', 'models');
const filesIn = (folder: string): string[] =>
  existsSync(folder) ? readdirSync(folder).sort() : [];
const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

/** What the document `ai` records of the model, or `null`. */
function recorded(profile: string): unknown {
  const file = path.join(profile, 'data', 'oriel', 'ai.json');
  if (!existsSync(file)) {
    return null;
  }
  const saved = JSON.parse(readFileSync(file, 'utf8')) as {
    readonly checked?: Readonly<Record<string, unknown>>;
  };
  return saved.checked?.[MODEL_ID] ?? null;
}

const status = async (ui: Page): Promise<AiStatus> => (await slice(ui, 'ai')).status;

/** Waits until some of the file has arrived and more is on its way. */
async function underWay(ui: Page): Promise<void> {
  await expect
    .poll(async () => {
      const now = await status(ui);
      return now.kind === 'downloading' && now.receivedBytes > 0;
    }, DOWNLOAD)
    .toBe(true);
}

/** Starts the browser on `profile`, hands its window UI to `work`, and quits it as a person does. */
async function run<T>(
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

test.describe("the model's file", () => {
  test('a download through the redirect ends ready, with the file checked and kept', async ({
    profile,
  }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'model.gguf');
    await run(profile, env, async (_app, ui) => {
      expect(await slice(ui, 'ai')).toEqual({
        model: {
          id: MODEL_ID,
          name: 'Fixture Small',
          publisher: 'Fieldwork',
          licence: 'Apache License 2.0',
          sizeBytes: info.sizeBytes,
          source: new URL(SITE).host,
        },
        status: { kind: 'absent' },
      });
      // Nothing is fetched until the person asks.
      expect(await requestsOf(id)).toEqual([]);

      await invoke(ui, 'ai:download');
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
      const file = path.join(modelsOf(profile), FILE);
      expect(filesIn(modelsOf(profile))).toEqual([FILE]);
      expect(sha256Of(file)).toBe(info.sha256);
      expect(await requestsOf(id)).toEqual([
        { path: 'pinned/model.gguf', range: null },
        { path: 'signed/model.gguf', range: null },
      ]);
      await expect
        .poll(() => recorded(profile))
        .toEqual({ size: info.sizeBytes, mtimeMs: statSync(file).mtimeMs, sha256: info.sha256 });
    });
  });

  test('cancel keeps what arrived, and going on asks for the rest', async ({ profile }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'slow.gguf');
    const part = path.join(modelsOf(profile), PART);
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await underWay(ui);
      await invoke(ui, 'ai:cancel');
      // What the slice says was kept is what is on the disk.
      await expect
        .poll(async () => {
          const now = await status(ui);
          return now.kind === 'partial' && now.receivedBytes === statSync(part).size;
        })
        .toBe(true);
      const kept = statSync(part).size;
      expect(kept).toBeGreaterThan(0);
      expect(kept).toBeLessThan(info.sizeBytes);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(statSync(part).size).toBe(kept);
      expect(await status(ui)).toEqual({ kind: 'partial', receivedBytes: kept });

      await invoke(ui, 'ai:download');
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
      expect((await requestsOf(id)).slice(-2)).toEqual([
        { path: 'pinned/slow.gguf', range: `bytes=${kept}-` },
        { path: 'signed/slow.gguf', range: `bytes=${kept}-` },
      ]);
      expect(filesIn(modelsOf(profile))).toEqual([FILE]);
      expect(sha256Of(path.join(modelsOf(profile), FILE))).toBe(info.sha256);
    });
  });

  test('a dropped connection is resumed without anybody asking', async ({ profile }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'drop.gguf');
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
      const seen = await requestsOf(id);
      expect(seen.map((each) => each.path)).toEqual([
        'pinned/drop.gguf',
        'signed/drop.gguf',
        'pinned/drop.gguf',
        'signed/drop.gguf',
      ]);
      expect(seen[1]?.range).toBeNull();
      // The second try goes on from the bytes the first one brought.
      expect(seen[3]?.range).toMatch(/^bytes=[1-9]\d*-$/);
      expect(sha256Of(path.join(modelsOf(profile), FILE))).toBe(info.sha256);
    });
  });

  test('the wrong bytes end failed with mismatch and leave nothing on the disk', async ({
    profile,
  }) => {
    const env = await catalogueFor(profile, newRun(), 'other.gguf');
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await expect
        .poll(() => status(ui), DOWNLOAD)
        .toEqual({ kind: 'failed', reason: 'mismatch', receivedBytes: 0 });
      expect(filesIn(modelsOf(profile))).toEqual([]);
    });
    expect(recorded(profile)).toBeNull();
  });

  test('a missing file ends failed with gone', async ({ profile }) => {
    const id = newRun();
    const env = await catalogueFor(profile, id, 'missing.gguf');
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await expect
        .poll(() => status(ui), DOWNLOAD)
        .toEqual({ kind: 'failed', reason: 'gone', receivedBytes: 0 });
      expect(await requestsOf(id)).toEqual([{ path: 'pinned/missing.gguf', range: null }]);
      expect(filesIn(modelsOf(profile))).toEqual([]);
    });
  });

  test('quitting in mid-download keeps what arrived, and the next start goes on from it', async ({
    profile,
  }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'slow.gguf');
    const part = path.join(modelsOf(profile), PART);
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await underWay(ui);
    });
    const kept = statSync(part).size;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(info.sizeBytes);

    await run(profile, env, async (_app, ui) => {
      expect(await status(ui)).toEqual({ kind: 'partial', receivedBytes: kept });
      await invoke(ui, 'ai:download');
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
    });
    expect((await requestsOf(id)).slice(-2)).toEqual([
      { path: 'pinned/slow.gguf', range: `bytes=${kept}-` },
      { path: 'signed/slow.gguf', range: `bytes=${kept}-` },
    ]);
    expect(filesIn(modelsOf(profile))).toEqual([FILE]);
    expect(sha256Of(path.join(modelsOf(profile), FILE))).toBe(info.sha256);
  });

  test('a second start finds the checked file ready, and remove deletes it', async ({
    profile,
  }) => {
    const id = newRun();
    const env = await catalogueFor(profile, id, 'model.gguf');
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download');
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
    });
    const asked = (await requestsOf(id)).length;
    const file = path.join(modelsOf(profile), FILE);
    expect(recorded(profile)).not.toBeNull();

    await run(profile, env, async (_app, ui) => {
      expect(await status(ui)).toEqual({ kind: 'ready' });
      // Found as it was checked: nothing fetched, nothing hashed.
      expect(await requestsOf(id)).toHaveLength(asked);

      await invoke(ui, 'ai:remove');
      expect(await status(ui)).toEqual({ kind: 'absent' });
      await expect.poll(() => existsSync(file)).toBe(false);
      expect(filesIn(modelsOf(profile))).toEqual([]);
      await expect.poll(() => recorded(profile)).toBeNull();
    });
  });
});
