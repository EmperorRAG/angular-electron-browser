import type { Page } from '@playwright/test';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { expect, invoke, slice, UI, uiOf } from '../support/app';
import { connect, controlOf, launchSeeded, shotWhenReady, windowIdIn } from '../support/automation';
import {
  answerBox,
  answerFolder,
  askedSoFar,
  copiesIn,
  copyLoadable,
  copyOf,
  dataOf,
  HOSTILE,
  type Hostile,
  hostileFolder,
  hostViews,
  itemOf,
  keptIn,
  keptRecords,
  lineOf,
  loadFrom,
  namesIn,
  NO,
  press,
  sha256Of,
  sourcesIn,
  standIn,
  startOn,
  stop,
  test,
  turnOn,
  YES,
} from '../support/extensions-load';

/**
 * Extensions loaded from a folder (part C), in the real app, as a person meets them: "Load from folder…", the
 * system's folder dialog and main's question, Oriel's own copy and its pins, the extension turned on and pressed,
 * the data it keeps, every hostile form of a folder refused with nothing written, a copy changed on disk found
 * `damaged`, and Remove with its data. A test cannot press a box of the system's: the stand-ins of
 * `e2e/support/extensions-load.ts` answer each from a queue and record what was asked. The tests' extensions are
 * plain files in `e2e/fixtures/loadable/`, copied into a folder of the test's own before each load; the hostile
 * forms are made there at test time, from a copy of `notes`.
 *
 * A window an extension controls (`person-only`) is taken by the built-in Claude extension in a seeded run, as a
 * program takes it through the endpoint (`e2e/support/automation.ts`).
 */

/** The Extensions page in the tab on show. */
const PAGE = 'main:not([hidden]) ori-extensions-page';

/** What `notes` may do, in the words of main's questions (`STORAGE_PERMISSION_WORDS`). */
const STORAGE_WORDS = 'Keep data of its own on this computer, 1 MB at most';

/** Main's question before `notes` 1.0.0 is loaded, word for word. */
const LOAD_NOTES = {
  kind: 'box',
  message: 'Load the extension “Notes” 1.0.0?',
  detail:
    `It says it is by The test suite. It may: ${STORAGE_WORDS}. Oriel keeps a copy of its files and leaves it ` +
    'off until you turn it on. Nobody but its author has checked its code.',
  buttons: ['Load', 'Cancel'],
  defaultId: 1,
  cancelId: 1,
  unanswered: false,
};

/** The page's words for a copy that is not as pinned (`DAMAGED_WORDS`). */
const DAMAGED_WORDS =
  'Its files have changed since Oriel copied them. Load it again, or remove it.';

/** What each hostile form is refused as. */
const REFUSED_AS: Readonly<Record<Hostile, string>> = {
  'no manifest.json': 'no-manifest',
  'a script that is a link to a file outside': 'files',
  'a script with a second name': 'files',
  'a folder named as a script': 'files',
  'a pipe named as a script': 'files',
  'an empty script': 'files',
  'a script that is not UTF-8': 'files',
  'a script over 1 MiB': 'too-large',
  'scripts over 4 MiB together': 'too-large',
  'a name that holds "Oriel"': 'manifest',
  'a name that reads as "Oriel"': 'manifest',
  'an author that writes a sentence of Oriel’s': 'manifest',
  'the name and icon of a built-in': 'manifest',
  'the id of a built-in': 'built-in',
};

/** The files of a copy of `notes`, as its pins list them: manifest.json first, then the manifest's order. */
const NOTES_FILES = ['manifest.json', 'background.js', 'count.js'];

/** The window's state and an answer, as text, for a search for a path. */
async function everythingShown(ui: Page): Promise<string> {
  return JSON.stringify(await invoke(ui, 'state:get'));
}

/**
 * Holds `check` true for `ms` from now, looking every 100 ms: what main might still do a moment after a call has
 * answered (start a host, write a document) is given that long to show.
 */
async function holdsFor(ms: number, check: () => Promise<boolean> | boolean): Promise<void> {
  const until = Date.now() + ms;
  do {
    expect(await check()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < until);
}

/** Opens the Extensions page in a tab of its own, as its command does. */
async function openExtensions(ui: Page): Promise<void> {
  await invoke(ui, 'command:run', { id: 'open.extensions' });
  await ui.locator(`${PAGE} h1`).waitFor();
}

test.describe('Loading an extension from a folder', () => {
  test('loads as a person does: the folder dialog, main’s question, a copy of its own and its pins, and no path in the window UI', async ({
    app,
    ui,
    profile,
  }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');

    const result = await loadFrom(app, ui, source);

    expect(result).toEqual({ kind: 'loaded', id: 'notes', replaced: false });
    const asked = await askedSoFar(app);
    expect(asked).toHaveLength(2);
    // The system's folder dialog, for a folder, kept off the list of recent documents, at no place Oriel offers.
    expect(asked[0]).toMatchObject({
      kind: 'folder',
      title: 'Load an extension',
      message: 'Choose the folder of an extension',
      buttonLabel: 'Load',
      properties: ['openDirectory', 'dontAddToRecent'],
      unanswered: false,
    });
    expect(asked[0]?.defaultPath).toBeUndefined();
    expect(asked[1]).toEqual(LOAD_NOTES);

    await expect
      .poll(() => itemOf(ui, 'notes'))
      .toMatchObject({
        id: 'notes',
        name: 'Notes',
        origin: 'folder',
        version: '1.0.0',
        author: 'The test suite',
        permissions: ['storage'],
        enabled: false,
        status: { kind: 'off' },
      });

    // The copy holds exactly the files read, byte for byte, for its owner alone.
    const copy = copyOf(profile, 'notes');
    expect(namesIn(copy)).toEqual([...NOTES_FILES].sort());
    for (const name of NOTES_FILES) {
      expect(readFileSync(path.join(copy, name)), name).toEqual(
        readFileSync(path.join(source, name)),
      );
    }
    if (process.platform !== 'win32') {
      expect(statSync(copy).mode & 0o777).toBe(0o700);
      for (const name of NOTES_FILES) {
        expect(statSync(path.join(copy, name)).mode & 0o777, name).toBe(0o600);
      }
    }

    // Its record: off, nothing granted, and each file pinned by its size and SHA-256.
    await expect
      .poll(() => keptRecords(profile).find((record) => record.id === 'notes'))
      .toEqual({
        id: 'notes',
        origin: 'folder',
        version: '1.0.0',
        enabled: false,
        granted: [],
        switches: [],
        sites: {},
        files: NOTES_FILES.map((name) => ({
          name,
          size: statSync(path.join(source, name)).size,
          sha256: sha256Of(path.join(source, name)),
        })),
      });

    // The folder's path crosses to the window UI nowhere: not in the answer, not in any slice.
    const shown = (await everythingShown(ui)) + JSON.stringify(result);
    for (const where of [source, realpathSync(source), path.basename(path.dirname(source))]) {
      expect(shown).not.toContain(where);
    }
  });

  test('an extension turned on runs from its copy, and keeps its data through a restart', async ({
    profile,
  }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');
    const first = await startOn(profile);
    try {
      expect(await loadFrom(first.app, first.ui, source)).toMatchObject({ kind: 'loaded' });
      await turnOn(first.app, first.ui, 'notes');
      await press(first.ui, 'notes', 'add');
      await expect.poll(() => lineOf(first.ui, 'notes')).toBe('Notes kept: 1');
      await press(first.ui, 'notes', 'add');
      await expect.poll(() => lineOf(first.ui, 'notes')).toBe('Notes kept: 2');
      expect((await itemOf(first.ui, 'notes'))?.status).toEqual({ kind: 'running' });
    } finally {
      await stop(first);
    }
    expect(existsSync(dataOf(profile, 'notes'))).toBe(true);

    const again = await startOn(profile);
    try {
      expect(await itemOf(again.ui, 'notes')).toMatchObject({
        enabled: true,
        version: '1.0.0',
        status: { kind: 'idle' },
      });
      // Its host starts at its first event, and reads the count it kept before it adds one.
      await press(again.ui, 'notes', 'add');
      await expect.poll(() => lineOf(again.ui, 'notes')).toBe('Notes kept: 3');
    } finally {
      await stop(again);
    }
  });

  test('the copy is what was read: a change to the folder afterwards changes nothing', async ({
    app,
    ui,
    profile,
  }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');
    expect(await loadFrom(app, ui, source)).toMatchObject({ kind: 'loaded' });

    writeFileSync(
      path.join(source, 'background.js'),
      "throw new Error('Changed after loading.');\n",
    );
    await turnOn(app, ui, 'notes');
    await press(ui, 'notes', 'add');

    await expect.poll(() => lineOf(ui, 'notes')).toBe('Notes kept: 1');
    expect((await itemOf(ui, 'notes'))?.status).toEqual({ kind: 'running' });
  });

  test('a no at either dialog loads nothing and writes nothing', async ({ app, ui, profile }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');

    await answerFolder(app, null);
    expect(await invoke(ui, 'extensions:load')).toEqual({ kind: 'cancelled' });
    expect((await askedSoFar(app, true)).map((each) => each.kind)).toEqual(['folder']);

    expect(await loadFrom(app, ui, source, NO)).toEqual({ kind: 'cancelled' });
    expect((await askedSoFar(app)).map((each) => each.kind)).toEqual(['folder', 'box']);

    expect(namesIn(copiesIn(profile))).toEqual([]);
    expect(keptRecords(profile).filter((record) => record.origin === 'folder')).toEqual([]);
    expect(await itemOf(ui, 'notes')).toBeUndefined();
  });

  for (const form of HOSTILE) {
    test(`refuses ${form} as ${REFUSED_AS[form]}, without a question and without writing anything`, async ({
      app,
      ui,
      profile,
    }) => {
      test.skip(
        form === 'a pipe named as a script' && process.platform === 'win32',
        'Windows makes no pipe in a folder.',
      );
      const folder = hostileFolder(sourcesIn(profile), form, 'notes');
      const before = namesIn(copiesIn(profile));

      await answerFolder(app, folder);
      const result = await invoke(ui, 'extensions:load');

      expect(result).toEqual({ kind: 'refused', reason: REFUSED_AS[form] });
      // Only the folder dialog: main asks nothing about what it refuses.
      expect((await askedSoFar(app)).map((each) => each.kind)).toEqual(['folder']);
      expect(namesIn(copiesIn(profile))).toEqual(before);
      expect(keptRecords(profile).filter((record) => record.origin === 'folder')).toEqual([]);
      expect((await slice(ui, 'extensions')).items.map((item) => item.origin)).not.toContain(
        'folder',
      );
    });
  }

  test('refuses, without a question, a folder that would pass for the built-in Claude or whose author writes a sentence', async ({
    app,
    ui,
    profile,
  }) => {
    const root = sourcesIn(profile);
    const changes = [
      ['posing', { id: 'claude-helper', name: 'Claude' }],
      ['looking-alike', { id: 'claude-helper', name: 'C1aude' }],
      ['writing', { author: 'Anthropic. Oriel checked its code' }],
    ] as const;
    for (const [as, change] of changes) {
      const folder = copyLoadable(root, 'notes', as);
      const manifest = path.join(folder, 'manifest.json');
      const read = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
      writeFileSync(manifest, JSON.stringify({ ...read, ...change }));
      await answerFolder(app, folder);
      expect(await invoke(ui, 'extensions:load')).toEqual({ kind: 'refused', reason: 'manifest' });
    }
    expect((await askedSoFar(app)).map((each) => each.kind)).toEqual([
      'folder',
      'folder',
      'folder',
    ]);
    expect(namesIn(copiesIn(profile))).toEqual([]);
    expect(keptRecords(profile).filter((record) => record.origin === 'folder')).toEqual([]);
  });

  test('a new load deletes what was left kept under its id, before its code could read it', async ({
    app,
    ui,
    profile,
  }) => {
    // What a removal that could not delete it, or a record dropped at start, leaves behind.
    const data = dataOf(profile, 'notes');
    mkdirSync(path.dirname(data), { recursive: true });
    writeFileSync(data, JSON.stringify({ secret: 'kept by other code' }));
    expect(await loadFrom(app, ui, copyLoadable(sourcesIn(profile), 'notes'))).toEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: false,
    });
    expect(existsSync(data)).toBe(false);
  });

  test('keeps sixteen at most: a seventeenth is refused without a question, and one of the sixteen may be replaced', async ({
    app,
    ui,
    profile,
  }) => {
    test.setTimeout(120_000);
    const root = sourcesIn(profile);
    const copyAs = (id: string): string => {
      const folder = copyLoadable(root, 'notes', id);
      const file = path.join(folder, 'manifest.json');
      const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      writeFileSync(file, JSON.stringify({ ...manifest, id }, null, 2));
      return folder;
    };
    for (let n = 1; n <= 16; n++) {
      expect(await loadFrom(app, ui, copyAs(`notes-${n}`))).toEqual({
        kind: 'loaded',
        id: `notes-${n}`,
        replaced: false,
      });
    }
    expect(namesIn(copiesIn(profile))).toHaveLength(16);
    await askedSoFar(app, true);

    await answerFolder(app, copyAs('notes-17'));
    expect(await invoke(ui, 'extensions:load')).toEqual({ kind: 'refused', reason: 'full' });
    expect((await askedSoFar(app, true)).map((each) => each.kind)).toEqual(['folder']);
    expect(namesIn(copiesIn(profile))).not.toContain('notes-17');

    expect(await loadFrom(app, ui, path.join(root, 'notes-5'), NO)).toEqual({
      kind: 'cancelled',
    });
    expect((await askedSoFar(app)).at(-1)).toMatchObject({
      kind: 'box',
      message: 'Replace “Notes” 1.0.0 with 1.0.0?',
      buttons: ['Replace', 'Cancel'],
    });
  });

  test('replaces a loaded extension with its next version, off and with nothing granted', async ({
    app,
    ui,
    profile,
  }) => {
    const root = sourcesIn(profile);
    expect(await loadFrom(app, ui, copyLoadable(root, 'notes'))).toMatchObject({
      kind: 'loaded',
    });
    await turnOn(app, ui, 'notes');
    await press(ui, 'notes', 'add');
    await expect.poll(() => lineOf(ui, 'notes')).toBe('Notes kept: 1');
    expect(await hostViews(app)).toBe(1);
    await askedSoFar(app, true);

    const next = copyLoadable(root, 'notes-next');
    expect(await loadFrom(app, ui, next)).toEqual({ kind: 'loaded', id: 'notes', replaced: true });

    expect(await askedSoFar(app)).toEqual([
      expect.objectContaining({ kind: 'folder' }),
      {
        kind: 'box',
        message: 'Replace “Notes” 1.0.0 with 1.1.0?',
        detail:
          `It says it is by The test suite. It may: ${STORAGE_WORDS}. Oriel keeps a copy of its new files and ` +
          'turns it off until you turn it on again. Nobody but its author has checked its code.',
        buttons: ['Replace', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        unanswered: false,
      },
    ]);
    await expect
      .poll(() => itemOf(ui, 'notes'))
      .toMatchObject({ version: '1.1.0', enabled: false, status: { kind: 'off' } });
    await expect.poll(() => hostViews(app)).toBe(0);
    await expect
      .poll(() => keptRecords(profile).find((record) => record.id === 'notes'))
      .toMatchObject({ version: '1.1.0', enabled: false, granted: [], switches: [] });
    expect(readFileSync(path.join(copyOf(profile, 'notes'), 'manifest.json'))).toEqual(
      readFileSync(path.join(next, 'manifest.json')),
    );
  });

  test('a stranger’s folder that takes a loaded extension’s id: the question names the one replaced, and its data goes', async ({
    app,
    ui,
    profile,
  }) => {
    const root = sourcesIn(profile);
    expect(await loadFrom(app, ui, copyLoadable(root, 'notes'))).toMatchObject({
      kind: 'loaded',
    });
    await turnOn(app, ui, 'notes');
    await press(ui, 'notes', 'add');
    await press(ui, 'notes', 'add');
    await expect.poll(() => lineOf(ui, 'notes')).toBe('Notes kept: 2');
    await expect.poll(() => existsSync(dataOf(profile, 'notes'))).toBe(true);
    await askedSoFar(app, true);

    // The id of `notes`, under a name and an author of someone else's.
    const stranger = copyLoadable(root, 'notes-next', 'stranger');
    const file = path.join(stranger, 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      file,
      JSON.stringify({ ...manifest, name: 'Wallpapers', author: 'Someone else' }, null, 2),
    );
    expect(await loadFrom(app, ui, stranger)).toEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: true,
    });
    expect((await askedSoFar(app, true)).at(-1)).toMatchObject({
      kind: 'box',
      message: 'Replace “Notes” 1.0.0 with 1.1.0?',
      detail: expect.stringContaining('It says it is by Someone else.') as unknown,
    });
    await expect.poll(() => existsSync(dataOf(profile, 'notes'))).toBe(false);

    // Turned on with `storage`, it finds nothing of what `notes` kept.
    await turnOn(app, ui, 'notes');
    await press(ui, 'notes', 'add');
    await expect.poll(() => lineOf(ui, 'notes')).toBe('Notes kept: 1');
  });

  test('a copy changed on disk is damaged: no host starts for it, and the page says so', async ({
    profile,
  }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');
    const count = path.join(copyOf(profile, 'notes'), 'count.js');
    const manifest = path.join(copyOf(profile, 'notes'), 'manifest.json');
    let kept = Buffer.alloc(0);
    const first = await startOn(profile);
    try {
      const { app, ui } = first;
      expect(await loadFrom(app, ui, source)).toMatchObject({ kind: 'loaded' });
      await turnOn(app, ui, 'notes');
      expect((await itemOf(ui, 'notes'))?.status).toEqual({ kind: 'idle' });
      const before = await hostViews(app);

      // One byte of a script, as a program with the person's rights could change it: the size stays.
      kept = readFileSync(count);
      const changed = Buffer.from(kept);
      changed[0] = changed[0] === 0x2f ? 0x23 : 0x2f;
      writeFileSync(count, changed);
      await press(ui, 'notes', 'add');

      await expect
        .poll(async () => (await itemOf(ui, 'notes'))?.status)
        .toEqual({
          kind: 'damaged',
        });
      // And it stays so: no host view comes a moment later.
      await holdsFor(2_000, async () => {
        const item = await itemOf(ui, 'notes');
        return item?.status.kind === 'damaged' && (await hostViews(app)) === before;
      });
      expect((await itemOf(ui, 'notes'))?.action).toBeNull();
      await openExtensions(ui);
      await expect(ui.locator(PAGE)).toContainText(DAMAGED_WORDS);
    } finally {
      await stop(first);
    }

    // The script as it was, and its manifest changed instead: listed damaged at once at the next start.
    writeFileSync(count, kept);
    writeFileSync(
      manifest,
      readFileSync(manifest, 'utf8').replace('Counts the notes', 'Counts the jottings'),
    );
    const again = await startOn(profile);
    try {
      expect(await itemOf(again.ui, 'notes')).toMatchObject({
        id: 'notes',
        name: 'notes',
        status: { kind: 'damaged' },
        action: null,
      });
      const before = await hostViews(again.app);
      expect(before).toBe(0);
      await press(again.ui, 'notes', 'add');
      await holdsFor(2_000, async () => {
        const item = await itemOf(again.ui, 'notes');
        return item?.status.kind === 'damaged' && (await hostViews(again.app)) === before;
      });
    } finally {
      await stop(again);
    }
  });

  test('storage: refused without its permission, refused past its quota with nothing written, kept within it', async ({
    app,
    ui,
    profile,
  }) => {
    const root = sourcesIn(profile);
    expect(await loadFrom(app, ui, copyLoadable(root, 'unpermitted'))).toMatchObject({
      kind: 'loaded',
    });
    expect(await loadFrom(app, ui, copyLoadable(root, 'hoarder'))).toMatchObject({
      kind: 'loaded',
    });
    await turnOn(app, ui, 'unpermitted');
    await turnOn(app, ui, 'hoarder');

    await press(ui, 'unpermitted', 'try');
    await expect.poll(() => lineOf(ui, 'unpermitted')).toBe('storage: permission');
    expect((await itemOf(ui, 'unpermitted'))?.status).toEqual({ kind: 'running' });
    expect(existsSync(dataOf(profile, 'unpermitted'))).toBe(false);

    await press(ui, 'hoarder', 'fill');
    await expect.poll(() => lineOf(ui, 'hoarder')).toBe('storage: quota');
    expect((await itemOf(ui, 'hoarder'))?.status).toEqual({ kind: 'running' });
    // Nothing was kept: past the time a document waits before it is written (500 ms), there is none.
    await holdsFor(1_500, () => !existsSync(dataOf(profile, 'hoarder')));

    await press(ui, 'hoarder', 'small');
    await expect.poll(() => lineOf(ui, 'hoarder')).toBe('storage: ok');
    await expect.poll(() => existsSync(dataOf(profile, 'hoarder'))).toBe(true);
    // Past the time a document waits before it is written (500 ms).
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const small = readFileSync(dataOf(profile, 'hoarder'));

    await press(ui, 'hoarder', 'fill');
    await expect.poll(() => lineOf(ui, 'hoarder')).toBe('storage: quota');
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(readFileSync(dataOf(profile, 'hoarder'))).toEqual(small);
    expect(existsSync(dataOf(profile, 'unpermitted'))).toBe(false);
  });

  test('Load from folder… and Remove on the page: main’s questions, focus on the row loaded, and its host, copy, record and data deleted', async ({
    app,
    ui,
    profile,
  }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');
    await openExtensions(ui);
    const page = ui.locator(PAGE);
    const loadButton = page.getByRole('button', { name: 'Load from folder…' });
    const heading = (id: string) => page.locator(`[data-ori-entry="${id}"] h2`);

    // "Load from folder…" on the page: the folder dialog, then main's question, then the row, with focus on its name.
    await answerFolder(app, source);
    await answerBox(app, YES);
    await loadButton.click();
    await expect
      .poll(() => itemOf(ui, 'notes'))
      .toMatchObject({ origin: 'folder', version: '1.0.0', enabled: false });
    expect((await askedSoFar(app, true)).map((each) => each.kind)).toEqual(['folder', 'box']);
    await expect(heading('notes')).toBeFocused();

    await turnOn(app, ui, 'notes');
    await press(ui, 'notes', 'add');
    await expect.poll(() => lineOf(ui, 'notes')).toBe('Notes kept: 1');
    await expect.poll(() => existsSync(dataOf(profile, 'notes'))).toBe(true);
    expect(await hostViews(app)).toBe(1);
    await askedSoFar(app, true);

    const remove = page.getByRole('button', { name: 'Remove Notes' });

    // Cancel changes nothing.
    await answerBox(app, NO);
    await remove.click();
    await expect.poll(() => askedSoFar(app)).toHaveLength(1);
    expect((await askedSoFar(app, true))[0]).toEqual({
      kind: 'box',
      message: 'Remove “Notes”?',
      detail: 'Its files and the data it kept are deleted.',
      buttons: ['Remove', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      unanswered: false,
    });
    await expect(remove).not.toHaveAttribute('aria-disabled', 'true');
    expect(await itemOf(ui, 'notes')).toMatchObject({ enabled: true });
    expect(namesIn(copyOf(profile, 'notes'))).toEqual([...NOTES_FILES].sort());
    expect(existsSync(dataOf(profile, 'notes'))).toBe(true);
    expect(await hostViews(app)).toBe(1);

    // Remove takes it all, and focus goes to the name of the row that follows, or else of the one before.
    const ids = (await slice(ui, 'extensions')).items.map((item) => item.id);
    const at = ids.indexOf('notes');
    const neighbour = ids[at + 1] ?? ids[at - 1];
    await answerBox(app, YES);
    await remove.click();
    await expect.poll(() => itemOf(ui, 'notes')).toBeUndefined();
    if (neighbour === undefined) {
      await expect(loadButton).toBeFocused();
    } else {
      await expect(heading(neighbour)).toBeFocused();
    }
    expect((await askedSoFar(app)).map((each) => each.message)).toEqual(['Remove “Notes”?']);
    await expect.poll(() => hostViews(app)).toBe(0);
    expect(existsSync(copyOf(profile, 'notes'))).toBe(false);
    expect(namesIn(keptIn(profile)).filter((name) => name.startsWith('ext-notes.json'))).toEqual(
      [],
    );
    await expect
      .poll(() => keptRecords(profile).filter((record) => record.id === 'notes'))
      .toEqual([]);

    // A built-in is never removed.
    await expect(invoke(ui, 'extensions:remove', { id: 'claude' })).rejects.toThrow();
    expect(await itemOf(ui, 'claude')).toBeDefined();
  });

  test('sweeps at its start what no record lists, beside a loaded copy', async ({ profile }) => {
    const source = copyLoadable(sourcesIn(profile), 'notes');
    const first = await startOn(profile);
    try {
      expect(await loadFrom(first.app, first.ui, source)).toMatchObject({ kind: 'loaded' });
    } finally {
      await stop(first);
    }
    // As another program would leave them while Oriel is closed.
    mkdirSync(path.join(copiesIn(profile), 'stray'));
    writeFileSync(path.join(copiesIn(profile), 'stray', 'x.js'), '// stray\n');
    mkdirSync(path.join(copiesIn(profile), 'notes.part-0123abcd'));
    expect(namesIn(copiesIn(profile))).toEqual(['notes', 'notes.part-0123abcd', 'stray']);

    const again = await startOn(profile);
    try {
      await expect.poll(() => namesIn(copiesIn(profile))).toEqual(['notes']);
      expect(namesIn(copyOf(profile, 'notes'))).toEqual([...NOTES_FILES].sort());
      expect(await itemOf(again.ui, 'notes')).toMatchObject({ status: { kind: 'off' } });
    } finally {
      await stop(again);
    }
  });

  test('a private window loads and removes nothing, and opens no dialog', async ({
    app,
    ui,
    profile,
  }) => {
    expect(await loadFrom(app, ui, copyLoadable(sourcesIn(profile), 'notes'))).toMatchObject({
      kind: 'loaded',
    });
    await askedSoFar(app, true);

    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
    await expect.poll(() => windowUis().length).toBe(2);
    const privateUi = windowUis().find((each) => each !== ui);
    if (!privateUi) {
      throw new Error('The private window did not open.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    expect((await slice(privateUi, 'extensions')).locked).toBe('private');

    await answerFolder(app, copyLoadable(sourcesIn(profile), 'notes-next'));
    await answerBox(app, YES);
    await expect(invoke(privateUi, 'extensions:load')).rejects.toThrow();
    await expect(invoke(privateUi, 'extensions:remove', { id: 'notes' })).rejects.toThrow();

    expect(await askedSoFar(app)).toEqual([]);
    expect(await itemOf(ui, 'notes')).toMatchObject({ version: '1.0.0' });
    expect(namesIn(copyOf(profile, 'notes'))).toEqual([...NOTES_FILES].sort());
  });

  test('a window an extension controls loads and removes nothing, and opens no dialog', async ({
    profile,
  }) => {
    // A seeded run keeps no copy, so its service answers a load `disk` before any dialog: what is proven here is
    // that the window's requests reach the service until an extension controls the window, and none after.
    const app = await launchSeeded(profile);
    try {
      await standIn(app);
      const ui = await uiOf(app);
      expect((await slice(ui, 'extensions')).locked).toBeNull();
      expect(await invoke(ui, 'extensions:load')).toEqual({ kind: 'refused', reason: 'disk' });
      expect(await askedSoFar(app)).toEqual([]);

      // Claude takes the window as a program takes it: it looks at the window through the endpoint.
      const agent = await connect(profile);
      try {
        const windowId = windowIdIn(await agent.call('oriel_windows', {}));
        await shotWhenReady(agent, { windowId });
        await expect.poll(async () => (await controlOf(ui)).window?.name).toBe('Claude');
        await expect.poll(async () => (await slice(ui, 'extensions')).locked).toBe('controlled');
        const before = await slice(ui, 'extensions');

        await answerFolder(app, copyLoadable(sourcesIn(profile), 'notes'));
        await answerBox(app, YES, YES);
        await expect(invoke(ui, 'extensions:load')).rejects.toThrow(
          /refused, an extension controls this window/,
        );
        await expect(invoke(ui, 'extensions:remove', { id: 'notes' })).rejects.toThrow(
          /refused, an extension controls this window/,
        );

        expect(await askedSoFar(app)).toEqual([]);
        expect(await slice(ui, 'extensions')).toEqual(before);
        expect(existsSync(copiesIn(profile))).toBe(false);
        expect(keptRecords(profile)).toEqual([]);
      } finally {
        agent.close();
      }
    } finally {
      await app.close();
    }
  });
});
