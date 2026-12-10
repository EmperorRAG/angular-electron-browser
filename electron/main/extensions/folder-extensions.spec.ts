import { describe, expect, it } from 'vitest';
import {
  LOADED_EXTENSIONS_MAX,
  type ExtensionLoadResult,
  type ExtensionPermission,
} from '@oriel/contract';
import { createFolderExtensions } from './folder-extensions';
import type {
  CheckedFiles,
  FolderRead,
  InstalledStore,
  LoadAsk,
  LoadedRecord,
  PinnedFile,
} from './folder-types';
import { loadQuestion, removeQuestion } from './load-questions';
import type { ExtensionManifest } from './manifest';
import type { Question } from './types';

/** A path no answer, error or question may hold. */
const FOLDER = '/Users/someone/Secret Projects/notes-extension';

function manifestOf(
  id: string,
  version = '1.0.0',
  permissions: readonly ExtensionPermission[] = [],
): ExtensionManifest {
  return {
    oriel: 1,
    id,
    name: `Name of ${id}`,
    version,
    author: 'Ann Example',
    description: 'An extension.',
    permissions,
    background: 'main.js',
    files: ['main.js'],
    action: null,
    commands: [],
  };
}

function pinsOf(id: string): readonly PinnedFile[] {
  return [
    { name: 'manifest.json', size: 100, sha256: `${id}-manifest` },
    { name: 'main.js', size: 200, sha256: `${id}-main` },
  ];
}

function checkedOf(manifest: ExtensionManifest): CheckedFiles {
  return {
    manifest,
    files: new Map([
      ['manifest.json', new Uint8Array([1])],
      ['main.js', new Uint8Array([2])],
    ]),
    pins: pinsOf(manifest.id),
  };
}

/** A promise and the means to settle it from outside. */
function later<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

interface Options {
  readonly store?: boolean;
  readonly read?: FolderRead | (() => Promise<FolderRead>);
  readonly builtIns?: readonly string[];
  /** The built-ins' manifests, for their looks (F2). */
  readonly builtInManifests?: readonly ExtensionManifest[];
  /** What the copy's manifest of a loaded extension says: by default `manifestOf(id)`; null when unreadable. */
  readonly copy?: (id: string) => ExtensionManifest | null;
  readonly loaded?: readonly LoadedRecord[];
  readonly addFails?: boolean;
  /** The old record's host starts again while the new files are written. */
  readonly startsDuringAdd?: boolean;
  readonly keepFails?: boolean;
  /** What the store's `remove` answers: `false` when something could not be deleted. */
  readonly storeRemoves?: boolean;
  readonly dropFails?: boolean;
  readonly endFails?: boolean;
  readonly ending?: () => Promise<void>;
  readonly pick?: () => Promise<string | null>;
  readonly yes?: boolean | (() => Promise<boolean>);
}

/** The service over fakes that write every call into one list, so that the order can be read. */
function setUp(options: Options = {}) {
  const calls: string[] = [];
  const questions: Question[] = [];
  const added: CheckedFiles[] = [];
  const kept: LoadedRecord[] = [];
  const records: LoadedRecord[] = [...(options.loaded ?? [])];
  /** The ids whose host runs now. */
  const running = new Set<string>();
  const checked = checkedOf(manifestOf('notes', '2.0.0', ['storage']));
  const read = options.read ?? { ok: true, checked };

  const store: InstalledStore = {
    add: (files) => {
      calls.push(`add ${files.manifest.id}`);
      added.push(files);
      if (options.startsDuringAdd === true) {
        running.add(files.manifest.id);
      }
      return options.addFails === true
        ? Promise.reject(new Error(`EACCES: permission denied, open '${FOLDER}/main.js'`))
        : Promise.resolve('added');
    },
    served: (id, pins) => {
      calls.push(`served ${id} ${pins.map((each) => each.sha256).join(',')}`);
      return Promise.resolve(checkedOf(manifestOf(id)));
    },
    manifestOf: (id, pins) => {
      calls.push(`manifestOf ${id} ${pins.map((each) => each.sha256).join(',')}`);
      return options.copy === undefined ? manifestOf(id) : options.copy(id);
    },
    remove: (id) => {
      calls.push(`store.remove ${id}`);
      return Promise.resolve(options.storeRemoves ?? true);
    },
    sweep: (listed) => {
      calls.push(`sweep ${listed.join(',')}`);
    },
  };

  const folders = createFolderExtensions({
    store: options.store === false ? null : store,
    readFolder: (folder) => {
      calls.push('readFolder');
      expect(folder).toBe(FOLDER);
      return typeof read === 'function' ? read() : Promise.resolve(read);
    },
    builtInIds: () => options.builtIns ?? ['example-built-in'],
    builtIns: () => options.builtInManifests ?? [],
    loaded: () => records,
    keep: (record) => {
      calls.push(`keep ${record.id}`);
      if (options.keepFails === true) {
        throw new Error(`EACCES: permission denied, open '${FOLDER}/../extensions.json'`);
      }
      kept.push(record);
    },
    end: (id) => {
      calls.push(`end ${id}`);
      if (options.endFails !== true) {
        running.delete(id);
      }
      if (options.ending !== undefined) {
        return options.ending();
      }
      return options.endFails === true
        ? Promise.reject(new Error(`the host of ${id} would not stop`))
        : Promise.resolve();
    },
    forget: (id) => {
      calls.push(`forget ${id}`);
    },
    dropData: (id) => {
      calls.push(`dropData ${id}`);
      return options.dropFails === true
        ? Promise.reject(new Error(`EBUSY: resource busy, unlink '${FOLDER}/data.json'`))
        : Promise.resolve();
    },
  });

  const ask: LoadAsk = {
    pick: () => {
      calls.push('pick');
      return options.pick === undefined ? Promise.resolve(FOLDER) : options.pick();
    },
    confirm: (question) => {
      calls.push('confirm');
      questions.push(question);
      const yes = options.yes ?? true;
      return typeof yes === 'function' ? yes() : Promise.resolve(yes);
    },
  };

  return { folders, ask, calls, questions, added, kept, checked, running };
}

const record = (id: string, version = '1.0.0'): LoadedRecord => ({
  id,
  version,
  files: pinsOf(id),
});

const sixteen = (): LoadedRecord[] =>
  Array.from({ length: LOADED_EXTENSIONS_MAX }, (_, index) => record(`other-${index}`));

describe('loading an extension from a folder', () => {
  it('cancelled at the folder dialog: nothing is read, asked, written, ended or kept', async () => {
    const { folders, ask, calls } = setUp({ pick: () => Promise.resolve(null) });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'cancelled' });
    expect(calls).toStrictEqual(['pick']);
  });

  it('refuses at once when Oriel keeps nothing on disk, and shows no dialog', async () => {
    const { folders, ask, calls } = setUp({ store: false });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(calls).toStrictEqual([]);
  });

  it('refuses a second load while the first one’s dialog is open, without a dialog', async () => {
    const picked = later<string | null>();
    const { folders, ask, calls } = setUp({ pick: () => picked.promise });
    const first = folders.load(ask);
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'busy' });
    expect(calls).toStrictEqual(['pick']);
    picked.resolve(null);
    await expect(first).resolves.toStrictEqual({ kind: 'cancelled' });
  });

  it('refuses a second load while the first one’s question is open, from any window', async () => {
    const answer = later<boolean>();
    const { folders, ask, calls } = setUp({ yes: () => answer.promise });
    const first = folders.load(ask);
    await expect.poll(() => calls.includes('confirm')).toBe(true);
    const other: LoadAsk = {
      pick: () => Promise.resolve(FOLDER),
      confirm: () => Promise.resolve(true),
    };
    await expect(folders.load(other)).resolves.toStrictEqual({ kind: 'refused', reason: 'busy' });
    answer.resolve(false);
    await expect(first).resolves.toStrictEqual({ kind: 'cancelled' });
  });

  it('lets a load go ahead once the first has answered', async () => {
    let picks = 0;
    const { folders, ask } = setUp({ pick: () => Promise.resolve(++picks === 1 ? null : FOLDER) });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'cancelled' });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded' });
  });

  it('lets a load go ahead once the first has thrown', async () => {
    let picks = 0;
    const { folders, ask } = setUp({
      pick: () =>
        ++picks === 1 ? Promise.reject(new Error('the dialog failed')) : Promise.resolve(FOLDER),
    });
    await expect(folders.load(ask)).rejects.toThrow('the dialog failed');
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded' });
  });

  it.each(['no-manifest', 'manifest', 'files', 'too-large'] as const)(
    'passes the folder’s refusal %s through, and asks nothing',
    async (reason) => {
      const { folders, ask, calls } = setUp({ read: { ok: false, reason } });
      await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason });
      expect(calls).toStrictEqual(['pick', 'readFolder']);
    },
  );

  it('answers files when the folder’s read fails in a way of its own, and says nothing of the disk', async () => {
    const { folders, ask, calls } = setUp({
      read: () => Promise.reject(new Error(`ENOENT: no such file, open '${FOLDER}/manifest.json'`)),
    });
    const result = await folders.load(ask);
    expect(result).toStrictEqual({ kind: 'refused', reason: 'files' });
    expect(calls).toStrictEqual(['pick', 'readFolder']);
  });

  it('refuses a built-in extension’s id, and asks nothing', async () => {
    const { folders, ask, calls } = setUp({ builtIns: ['example-built-in', 'notes'] });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'built-in' });
    expect(calls).toStrictEqual(['pick', 'readFolder']);
  });

  it('refuses a new id when sixteen are loaded, and asks nothing', async () => {
    const { folders, ask, calls } = setUp({ loaded: sixteen() });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'full' });
    expect(calls).toStrictEqual(['pick', 'readFolder']);
  });

  it('asks to replace an id that is loaded when sixteen are', async () => {
    const loaded = [...sixteen().slice(1), record('notes', '1.0.0')];
    const { folders, ask, questions, checked } = setUp({ loaded });
    await expect(folders.load(ask)).resolves.toStrictEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: true,
    });
    expect(questions).toStrictEqual([loadQuestion(checked.manifest, '1.0.0')]);
  });

  it('a no at the question: cancelled, and nothing is written, ended or kept', async () => {
    const { folders, ask, calls } = setUp({ yes: false, loaded: [record('notes')] });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'cancelled' });
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
    ]);
  });

  it('a yes to a new one: keeps the very files it read, and the record off with their pins', async () => {
    const { folders, ask, calls, questions, added, kept, checked } = setUp();
    await expect(folders.load(ask)).resolves.toStrictEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: false,
    });
    expect(questions).toStrictEqual([loadQuestion(checked.manifest, null)]);
    expect(added).toHaveLength(1);
    expect(added[0]).toBe(checked);
    expect(kept).toStrictEqual([{ id: 'notes', version: '2.0.0', files: checked.pins }]);
    // Data that a removal could not delete goes before the new one takes the id (F1).
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'confirm',
      'dropData notes',
      'add notes',
      'keep notes',
    ]);
  });

  it('a yes to a replacement: the replace question, its host ended before its files change', async () => {
    const { folders, ask, calls, questions, kept, checked } = setUp({
      loaded: [record('notes', '1.0.0')],
    });
    await expect(folders.load(ask)).resolves.toStrictEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: true,
    });
    expect(questions[0]?.message).toBe('Replace “Name of notes” 1.0.0 with 2.0.0?');
    expect(questions[0]?.yes).toBe('Replace');
    // The same name and author as its copy's: the same extension, whose data stays.
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
      'end notes',
      'add notes',
      'keep notes',
      'end notes',
    ]);
    expect(kept).toStrictEqual([{ id: 'notes', version: '2.0.0', files: checked.pins }]);
  });

  it('ends a host that started again from the old copy while the new files were written', async () => {
    const { folders, ask, calls, running } = setUp({
      loaded: [record('notes', '1.0.0')],
      startsDuringAdd: true,
    });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded', replaced: true });
    expect(running.has('notes')).toBe(false);
    expect(calls.slice(-2)).toStrictEqual(['keep notes', 'end notes']);
  });

  it('answers disk when the record cannot be kept, in words of its own', async () => {
    const { folders, ask, calls } = setUp({ keepFails: true });
    const result = await folders.load(ask);
    expect(result).toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(JSON.stringify(result)).not.toContain(FOLDER);
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'confirm',
      'dropData notes',
      'add notes',
      'keep notes',
    ]);
  });

  it('writes nothing when the host it replaces cannot be stopped', async () => {
    const { folders, ask, calls } = setUp({ loaded: [record('notes')], endFails: true });
    await expect(folders.load(ask)).rejects.toThrow(
      'extensions:load: the extension it replaces could not be stopped',
    );
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
      'end notes',
    ]);
  });

  it('refuses busy for an id whose removal is under way, and asks nothing', async () => {
    const ended = later<void>();
    const { folders, ask, calls } = setUp({
      loaded: [record('notes')],
      ending: () => ended.promise,
    });
    const removal = folders.remove('notes', ask);
    await expect.poll(() => calls.includes('end notes')).toBe(true);
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'busy' });
    expect(calls.filter((each) => each === 'confirm')).toHaveLength(1);
    ended.resolve();
    await removal;
  });

  it('answers disk when the copy cannot be written, and keeps no record', async () => {
    const { folders, ask, calls } = setUp({ addFails: true });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(calls).not.toContain('keep notes');
  });

  it('holds the folder’s path in no answer and no error', async () => {
    const said: string[] = [];
    const runs: Options[] = [
      {},
      { pick: () => Promise.resolve(null) },
      { addFails: true },
      { keepFails: true },
      { yes: false },
      { loaded: [record('notes')] },
      { builtIns: ['notes'] },
      { loaded: sixteen() },
      { read: { ok: false, reason: 'manifest' } },
      { read: () => Promise.reject(new Error(`EIO: i/o error, read '${FOLDER}/main.js'`)) },
    ];
    for (const options of runs) {
      const { folders, ask, questions } = setUp(options);
      const result: ExtensionLoadResult = await folders.load(ask);
      said.push(JSON.stringify(result), ...questions.map((each) => JSON.stringify(each)));
    }
    // The errors of Remove: an unknown id, the id being loaded, and a removal that fails on the disk.
    const unknown = setUp();
    await unknown.folders.remove('unknown', unknown.ask).catch((error: unknown) => {
      said.push(String(error));
    });
    const answer = later<boolean>();
    const busy = setUp({ loaded: [record('notes')], yes: () => answer.promise });
    const loading = busy.folders.load(busy.ask);
    await expect.poll(() => busy.calls.includes('confirm')).toBe(true);
    await busy.folders.remove('notes', busy.ask).catch((error: unknown) => {
      said.push(String(error));
    });
    answer.resolve(false);
    await loading;
    const failing = setUp({ loaded: [record('notes')], dropFails: true });
    await failing.folders.remove('notes', failing.ask).catch((error: unknown) => {
      said.push(String(error));
    });
    expect(said.filter((each) => each.startsWith('Error: extensions:remove'))).toHaveLength(3);
    for (const each of said) {
      expect(each).not.toContain(FOLDER);
      expect(each).not.toContain('Secret');
    }
  });
});

describe('what a load passes to the code that takes an id (final security review of part C)', () => {
  const STRANGER: ExtensionManifest = {
    ...manifestOf('notes', '9.0.0', ['storage']),
    name: 'Wallpapers',
    author: 'Someone Else',
  };

  // Its data goes once the new record is off and the old host is ended the second time, so that no host of the
  // old code, started again while the files were written, writes it anew (the rule-breaker's F1 had that order).
  it('names the extension it replaces, as its copy says, and deletes its data once the old code is ended', async () => {
    const { folders, ask, calls, questions } = setUp({
      loaded: [record('notes', '1.0.0')],
      read: { ok: true, checked: checkedOf(STRANGER) },
    });
    await expect(folders.load(ask)).resolves.toStrictEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: true,
    });
    expect(questions[0]?.message).toBe('Replace “Name of notes” 1.0.0 with 9.0.0?');
    expect(questions[0]?.detail).toContain('It says it is by Someone Else.');
    expect(calls).toStrictEqual([
      'pick',
      'readFolder',
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
      'end notes',
      'add notes',
      'keep notes',
      'end notes',
      'dropData notes',
    ]);
  });

  it('deletes the data at a replace whose author alone differs, and keeps it for the same name and author', async () => {
    const other = setUp({
      loaded: [record('notes', '1.0.0')],
      read: { ok: true, checked: checkedOf({ ...manifestOf('notes', '2.0.0'), author: 'Ann' }) },
    });
    await other.folders.load(other.ask);
    expect(other.calls).toContain('dropData notes');
    const same = setUp({ loaded: [record('notes', '1.0.0')] });
    await same.folders.load(same.ask);
    expect(same.calls).not.toContain('dropData notes');
  });

  it('keeps nothing, and answers disk, when the data it must delete cannot be', async () => {
    const { folders, ask, calls, kept, added } = setUp({ dropFails: true });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(calls.at(-1)).toBe('dropData notes');
    expect(added).toStrictEqual([]);
    expect(kept).toStrictEqual([]);
  });

  it('refuses, unasked, a name or button title that reads as a built-in’s, in any case or look-alike', async () => {
    const claude: ExtensionManifest = {
      ...manifestOf('claude'),
      name: 'Claude',
      author: 'Oriel',
      action: { title: 'Claude', icon: 'neurology' },
    };
    for (const posing of [
      { ...manifestOf('claude-helper'), name: 'Claude' },
      { ...manifestOf('claude-helper'), name: 'C1AUDE' },
      { ...manifestOf('claude-helper'), name: 'Cl aude' },
      { ...manifestOf('helper'), action: { title: 'claude', icon: 'extension' as const } },
    ]) {
      const { folders, ask, calls } = setUp({
        builtIns: ['claude'],
        builtInManifests: [claude],
        read: { ok: true, checked: checkedOf(posing) },
      });
      await expect(folders.load(ask)).resolves.toStrictEqual({
        kind: 'refused',
        reason: 'manifest',
      });
      expect(calls).toStrictEqual(['pick', 'readFolder']);
    }
    const { folders, ask } = setUp({ builtIns: ['claude'], builtInManifests: [claude] });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded' });
  });
});

describe('removing an extension loaded from a folder', () => {
  it('refuses a built-in’s id and an unknown one without a question', async () => {
    const { folders, ask, calls } = setUp({
      builtIns: ['example-built-in'],
      loaded: [record('notes')],
    });
    await expect(folders.remove('example-built-in', ask)).rejects.toThrow(
      'extensions:remove: only an extension loaded from a folder can be removed',
    );
    await expect(folders.remove('unknown', ask)).rejects.toThrow(
      'extensions:remove: only an extension loaded from a folder can be removed',
    );
    expect(calls).toStrictEqual([]);
  });

  it('a no changes nothing', async () => {
    const { folders, ask, calls, questions } = setUp({ yes: false, loaded: [record('notes')] });
    await expect(folders.remove('notes', ask)).resolves.toBeUndefined();
    expect(questions).toStrictEqual([removeQuestion('Name of notes')]);
    expect(calls).toStrictEqual([`manifestOf notes notes-manifest,notes-main`, 'confirm']);
  });

  it('a yes ends its host, forgets its record, deletes its copy and its data, in that order', async () => {
    const { folders, ask, calls } = setUp({ loaded: [record('notes')] });
    await expect(folders.remove('notes', ask)).resolves.toBeUndefined();
    expect(calls).toStrictEqual([
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
      'end notes',
      'forget notes',
      'store.remove notes',
      'dropData notes',
    ]);
  });

  it('rejects in words of its own when the disk fails, after forgetting the record', async () => {
    const { folders, ask, calls } = setUp({ loaded: [record('notes')], dropFails: true });
    await expect(folders.remove('notes', ask)).rejects.toThrow(
      'extensions:remove: it could not be removed whole',
    );
    expect(calls).toContain('forget notes');
  });

  it('goes on to its data when the store could not delete the whole copy, and leaves that to the sweep', async () => {
    const { folders, ask, calls } = setUp({ loaded: [record('notes')], storeRemoves: false });
    await expect(folders.remove('notes', ask)).resolves.toBeUndefined();
    expect(calls.slice(-2)).toStrictEqual(['store.remove notes', 'dropData notes']);
  });

  it('keeps the record when its host cannot be stopped, and deletes nothing', async () => {
    const { folders, ask, calls } = setUp({ loaded: [record('notes')], endFails: true });
    await expect(folders.remove('notes', ask)).rejects.toThrow(
      'extensions:remove: it could not be removed whole',
    );
    expect(calls).toStrictEqual([
      'manifestOf notes notes-manifest,notes-main',
      'confirm',
      'end notes',
    ]);
  });

  it('names it by its id when Oriel keeps nothing on disk', async () => {
    const { folders, ask, questions } = setUp({
      store: false,
      yes: false,
      loaded: [record('notes')],
    });
    await folders.remove('notes', ask);
    expect(questions).toStrictEqual([removeQuestion('notes')]);
  });

  it('refuses to remove the extension whose load is under way', async () => {
    const answer = later<boolean>();
    const { folders, ask, calls } = setUp({ loaded: [record('notes')], yes: () => answer.promise });
    const loading = folders.load(ask);
    await expect.poll(() => calls.includes('confirm')).toBe(true);
    await expect(folders.remove('notes', ask)).rejects.toThrow(
      'extensions:remove: it is being loaded',
    );
    expect(calls.filter((each) => each === 'confirm')).toHaveLength(1);
    answer.resolve(false);
    await expect(loading).resolves.toStrictEqual({ kind: 'cancelled' });
  });
});

describe('a loaded extension’s copy', () => {
  it('is served and read against its record’s pins', async () => {
    const { folders, calls } = setUp({ loaded: [record('notes')] });
    await expect(folders.served('notes')).resolves.toMatchObject({ manifest: { id: 'notes' } });
    expect(folders.manifestOf('notes')).toMatchObject({ id: 'notes' });
    expect(calls).toStrictEqual([
      'served notes notes-manifest,notes-main',
      'manifestOf notes notes-manifest,notes-main',
    ]);
  });

  it('is null for an id with no record, or when Oriel keeps nothing on disk', async () => {
    const { folders, calls } = setUp({ loaded: [record('notes')] });
    await expect(folders.served('unknown')).resolves.toBeNull();
    expect(folders.manifestOf('unknown')).toBeNull();
    expect(calls).toStrictEqual([]);
    const without = setUp({ store: false, loaded: [record('notes')] });
    await expect(without.folders.served('notes')).resolves.toBeNull();
    expect(without.folders.manifestOf('notes')).toBeNull();
  });

  it('is swept against the ids loaded now', () => {
    const { folders, calls } = setUp({ loaded: [record('notes'), record('clock')] });
    folders.sweep();
    expect(calls).toStrictEqual(['sweep notes,clock']);
  });
});

/** The rule-breaker's findings against part C: each was an attack that worked, and is refused now. */
describe('a stranger’s folder against what is loaded and what is built in', () => {
  const M = 'manifestOf notes notes-manifest,notes-main';
  const other = (patch: Partial<ExtensionManifest>) => () => ({
    ...manifestOf('notes'),
    ...patch,
  });

  it.each<readonly [string, Partial<ExtensionManifest>]>([
    ['another name', { name: 'Wallpapers' }],
    ['another author', { author: 'Someone else' }],
  ])(
    'F1: a replacement whose copy says %s: the question names the one replaced, and its data goes once its host is gone',
    async (_, patch) => {
      const { folders, ask, calls, questions, kept } = setUp({
        loaded: [record('notes', '1.0.0')],
        copy: other(patch),
      });
      await expect(folders.load(ask)).resolves.toStrictEqual({
        kind: 'loaded',
        id: 'notes',
        replaced: true,
      });
      const replaced = patch.name ?? 'Name of notes';
      expect(questions[0]?.message).toBe(`Replace “${replaced}” 1.0.0 with 2.0.0?`);
      expect(calls).toStrictEqual([
        'pick',
        'readFolder',
        M,
        'confirm',
        'end notes',
        'add notes',
        'keep notes',
        'end notes',
        'dropData notes',
      ]);
      expect(kept).toHaveLength(1);
    },
  );

  it('F1: a replacement whose copy cannot say who it was: named by its id, and its data goes', async () => {
    const { folders, ask, calls, questions } = setUp({
      loaded: [record('notes', '1.0.0')],
      copy: () => null,
    });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded', replaced: true });
    expect(questions[0]?.message).toBe('Replace “notes” 1.0.0 with 2.0.0?');
    expect(calls.at(-1)).toBe('dropData notes');
  });

  it('F1: a replacement whose copy throws as it is read: named by its id, and its data goes', async () => {
    const { folders, ask, calls, questions } = setUp({
      loaded: [record('notes', '1.0.0')],
      copy: () => {
        throw new Error(`EIO: i/o error, read '${FOLDER}/manifest.json'`);
      },
    });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded', replaced: true });
    expect(questions[0]?.message).toBe('Replace “notes” 1.0.0 with 2.0.0?');
    expect(calls.at(-1)).toBe('dropData notes');
  });

  it('F1: when the data of the one replaced cannot be deleted, the new one goes again: disk', async () => {
    const { folders, ask, calls } = setUp({
      loaded: [record('notes', '1.0.0')],
      copy: other({ name: 'Wallpapers' }),
      dropFails: true,
    });
    const result = await folders.load(ask);
    expect(result).toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(JSON.stringify(result)).not.toContain(FOLDER);
    expect(calls.slice(-4)).toStrictEqual([
      'end notes',
      'dropData notes',
      'forget notes',
      'store.remove notes',
    ]);
  });

  it('F1: a new id whose old data cannot be deleted is not loaded: disk, nothing written', async () => {
    const { folders, ask, calls, added, kept } = setUp({ dropFails: true });
    await expect(folders.load(ask)).resolves.toStrictEqual({ kind: 'refused', reason: 'disk' });
    expect(calls).toStrictEqual(['pick', 'readFolder', 'confirm', 'dropData notes']);
    expect(added).toHaveLength(0);
    expect(kept).toHaveLength(0);
  });

  const CLAUDE: ExtensionManifest = {
    ...manifestOf('claude'),
    name: 'Claude',
    author: 'Oriel',
    action: { title: 'Claude', icon: 'neurology' },
  };

  it.each([
    ['its name', { name: 'Claude' }],
    ['its name in another case', { name: 'CLAUDE' }],
    ['its name with a look-alike', { name: 'C1aude' }],
    ['its name inside another', { name: 'Claude Helper' }],
    ['its name, spaced', { name: 'C l a u d e' }],
    ['its action title', { action: { title: 'Claude', icon: 'star' } }],
    [
      'its name as an action title',
      { name: 'Helper', action: { title: 'Ask Claude', icon: 'star' } },
    ],
    ['its icon', { name: 'Helper', action: { title: 'Helper', icon: 'neurology' } }],
  ] as const)(
    'F2: refuses a folder’s extension that wears a built-in’s looks (%s), and asks nothing',
    async (_, patch) => {
      const { folders, ask, calls } = setUp({
        builtInManifests: [CLAUDE],
        read: { ok: true, checked: checkedOf({ ...manifestOf('claude-helper'), ...patch }) },
      });
      await expect(folders.load(ask)).resolves.toStrictEqual({
        kind: 'refused',
        reason: 'manifest',
      });
      expect(calls).toStrictEqual(['pick', 'readFolder']);
    },
  );

  it('takes a folder’s extension that looks like no built-in', async () => {
    const { folders, ask } = setUp({
      builtInManifests: [CLAUDE],
      read: {
        ok: true,
        checked: checkedOf({
          ...manifestOf('helper'),
          name: 'Helper',
          action: { title: 'Help', icon: 'star' },
        }),
      },
    });
    await expect(folders.load(ask)).resolves.toMatchObject({ kind: 'loaded', id: 'helper' });
  });
});
