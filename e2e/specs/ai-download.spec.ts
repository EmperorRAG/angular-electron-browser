import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, invoke, SITE, slice, test } from '../support/app';
import {
  catalogueFor,
  catalogueOfTwo,
  DOWNLOAD,
  MODEL_FILE as FILE,
  MODEL_ID,
  modelInfo,
  modelStatus as status,
  newRun,
  runApp as run,
  SECOND_FILE,
  SECOND_ID,
  statusOf,
} from '../support/model';

/**
 * The model's file, fetched by the main process when the person asks (`ai:download`), from the fixture site's
 * `/models/` routes: a catalogue of one small model is written for each test (`support/model.ts`). No test
 * fetches a real model.
 */

const PART = `${FILE}.part`;

/** A request the fixture site's model routes got: the path after the run, and its `Range`. */
interface Seen {
  readonly path: string;
  readonly range: string | null;
}

/** What the site's model routes were asked in run `run`, oldest first. */
async function requestsOf(run: string): Promise<Seen[]> {
  return (await (await fetch(`${SITE}/models/${run}/requests`)).json()) as Seen[];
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

/** Waits until some of a model's file has arrived and more is on its way. */
async function underWay(ui: Page, id = MODEL_ID): Promise<void> {
  await expect
    .poll(async () => {
      const now = await statusOf(ui, id);
      return now?.kind === 'downloading' && now.receivedBytes > 0;
    }, DOWNLOAD)
    .toBe(true);
}

/** The paths the site's model routes were asked for in run `run`, oldest first. */
const pathsOf = async (run: string): Promise<string[]> =>
  (await requestsOf(run)).map((each) => each.path);

test.describe("the model's file", () => {
  test('a download through the redirect ends ready, with the file checked and kept', async ({
    profile,
  }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'model.gguf');
    await run(profile, env, async (_app, ui) => {
      expect(await slice(ui, 'ai')).toEqual({
        models: [
          {
            model: {
              id: MODEL_ID,
              name: 'Fixture Small',
              publisher: 'Fieldwork',
              licence: 'Apache License 2.0',
              sizeBytes: info.sizeBytes,
              origin: 'fetched',
              source: new URL(SITE).host,
              note: null,
            },
            status: { kind: 'absent' },
          },
        ],
        chosen: null,
        picked: MODEL_ID,
        active: MODEL_ID,
        // A file of the person’s own can be added wherever the engine runs.
        canAdd: true,
      });
      // Nothing is fetched until the person asks.
      expect(await requestsOf(id)).toEqual([]);

      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
      const file = path.join(modelsOf(profile), FILE);
      expect(filesIn(modelsOf(profile))).toEqual([FILE]);
      expect(sha256Of(file)).toBe(info.sha256);
      expect(await requestsOf(id)).toEqual([
        { path: 'pinned/model.gguf', range: null },
        { path: 'signed/model.gguf', range: null },
      ]);
      // What is kept of the check is the hash, and how the file stood in its place when it was hashed.
      const placed = statSync(file);
      await expect
        .poll(() => recorded(profile))
        .toEqual({
          size: info.sizeBytes,
          mtimeMs: placed.mtimeMs,
          ctimeMs: placed.ctimeMs,
          ino: placed.ino,
          sha256: info.sha256,
        });
    });
  });

  test('cancel keeps what arrived, and going on asks for the rest', async ({ profile }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueFor(profile, id, 'slow.gguf');
    const part = path.join(modelsOf(profile), PART);
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await underWay(ui);
      await invoke(ui, 'ai:cancel', { id: MODEL_ID });
      // What the slice says was kept is what is on the disk.
      await expect
        .poll(async () => {
          const now = await status(ui);
          return now?.kind === 'partial' && now.receivedBytes === statSync(part).size;
        })
        .toBe(true);
      const kept = statSync(part).size;
      expect(kept).toBeGreaterThan(0);
      expect(kept).toBeLessThan(info.sizeBytes);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(statSync(part).size).toBe(kept);
      expect(await status(ui)).toEqual({ kind: 'partial', receivedBytes: kept });

      await invoke(ui, 'ai:download', { id: MODEL_ID });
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
      await invoke(ui, 'ai:download', { id: MODEL_ID });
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
      await invoke(ui, 'ai:download', { id: MODEL_ID });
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
      await invoke(ui, 'ai:download', { id: MODEL_ID });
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
      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await underWay(ui);
    });
    const kept = statSync(part).size;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(info.sizeBytes);

    await run(profile, env, async (_app, ui) => {
      expect(await status(ui)).toEqual({ kind: 'partial', receivedBytes: kept });
      await invoke(ui, 'ai:download', { id: MODEL_ID });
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
      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await expect.poll(() => status(ui), DOWNLOAD).toEqual({ kind: 'ready' });
    });
    const asked = (await requestsOf(id)).length;
    const file = path.join(modelsOf(profile), FILE);
    expect(recorded(profile)).not.toBeNull();

    await run(profile, env, async (_app, ui) => {
      expect(await status(ui)).toEqual({ kind: 'ready' });
      // Found as it was checked: nothing fetched, nothing hashed.
      expect(await requestsOf(id)).toHaveLength(asked);

      await invoke(ui, 'ai:remove', { id: MODEL_ID });
      expect(await status(ui)).toEqual({ kind: 'absent' });
      await expect.poll(() => existsSync(file)).toBe(false);
      expect(filesIn(modelsOf(profile))).toEqual([]);
      await expect.poll(() => recorded(profile)).toBeNull();
    });
  });
});

/**
 * A computer that is offered two models (`catalogueOfTwo`): each has a file of its own, and one file is fetched
 * at a time. The first is fetched slowly here, so that the second can be seen to wait for it.
 */
test.describe('the files of two models', () => {
  test('a second download waits until the first has ended', async ({ profile }) => {
    const info = await modelInfo();
    const id = newRun();
    const env = await catalogueOfTwo(profile, id, { first: 'slow.gguf', second: 'model.gguf' });
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await invoke(ui, 'ai:download', { id: SECOND_ID });
      // It says at once that it waits.
      expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'waiting', receivedBytes: 0 });
      await underWay(ui);
      // While the first arrives, nothing is asked of the site for the second.
      expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'waiting', receivedBytes: 0 });
      expect(await pathsOf(id)).toEqual(['pinned/slow.gguf', 'signed/slow.gguf']);

      await expect.poll(() => statusOf(ui, SECOND_ID), DOWNLOAD).toEqual({ kind: 'ready' });
      // The first was checked before the second: files are hashed one at a time as well, in the order they came.
      expect(await statusOf(ui, MODEL_ID)).toEqual({ kind: 'ready' });
      expect(await pathsOf(id)).toEqual([
        'pinned/slow.gguf',
        'signed/slow.gguf',
        'pinned/model.gguf',
        'signed/model.gguf',
      ]);
      expect(filesIn(modelsOf(profile))).toEqual([SECOND_FILE, FILE]);
      expect(sha256Of(path.join(modelsOf(profile), FILE))).toBe(info.sha256);
      expect(sha256Of(path.join(modelsOf(profile), SECOND_FILE))).toBe(info.sha256);
    });
  });

  test('a download that waits can be stopped, and starts when the one before it is stopped', async ({
    profile,
  }) => {
    const id = newRun();
    const env = await catalogueOfTwo(profile, id, { first: 'slow.gguf', second: 'model.gguf' });
    await run(profile, env, async (_app, ui) => {
      await invoke(ui, 'ai:download', { id: MODEL_ID });
      await invoke(ui, 'ai:download', { id: SECOND_ID });
      await underWay(ui);

      // Stopped while it waits: nothing of it was fetched, so nothing is kept, and the first goes on.
      await invoke(ui, 'ai:cancel', { id: SECOND_ID });
      expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'absent' });
      expect((await statusOf(ui, MODEL_ID))?.kind).toBe('downloading');

      // Asked for again, it waits again. Then the one before it is stopped, and its turn has come.
      await invoke(ui, 'ai:download', { id: SECOND_ID });
      expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'waiting', receivedBytes: 0 });
      await invoke(ui, 'ai:cancel', { id: MODEL_ID });
      await expect.poll(() => statusOf(ui, SECOND_ID), DOWNLOAD).toEqual({ kind: 'ready' });
      expect((await statusOf(ui, MODEL_ID))?.kind).toBe('partial');
      expect(await pathsOf(id)).toEqual([
        'pinned/slow.gguf',
        'signed/slow.gguf',
        'pinned/model.gguf',
        'signed/model.gguf',
      ]);
      expect(filesIn(modelsOf(profile))).toEqual([SECOND_FILE, PART]);
    });
  });
});
