import { describe, expect, it, vi } from 'vitest';
import type { ExtensionItem } from '@oriel/contract';
import type { BuiltIn } from './built-ins';
import { createExtensions, type ExtensionsDeps } from './extensions';
import type { ExtensionsDocument, InstalledRecord } from './extensions-document';
import type { CheckedFiles, InstalledStore, LoadAsk } from './folder-types';
import type { ExtensionManifest } from './manifest';
import { enableQuestion } from './questions';
import type { Ask, HostClient, HostClientDeps, HostLink, PinnedFile, ServedFiles } from './types';

/**
 * Part C joined to the service: extensions loaded from a folder are listed from their copies, started from the
 * checked bytes of their copies, `damaged` when a copy is not as pinned, and loaded and removed through
 * `folder-extensions.ts` over the service's own records. The store, the folder's reader and the host are fakes.
 */

const CLAUDE: ExtensionManifest = {
  oriel: 1,
  id: 'claude',
  name: 'Claude',
  version: '1.2.3',
  author: 'Anthropic',
  description: 'Lets Claude use Oriel.',
  permissions: ['automation', 'interface', 'endpoint'],
  background: 'background.js',
  files: ['background.js'],
  action: { title: 'Claude', icon: 'neurology' },
  commands: [{ id: 'open-panel', title: 'Open the panel' }],
};

const NOTES: ExtensionManifest = {
  oriel: 1,
  id: 'notes',
  name: 'Notes',
  version: '1.0.0',
  author: 'The test suite',
  description: 'Keeps notes.',
  permissions: ['storage'],
  background: 'background.js',
  files: ['background.js', 'count.js'],
  action: { title: 'Notes', icon: 'description' },
  commands: [{ id: 'add', title: 'Add a note' }],
};

const NOTES_NEXT: ExtensionManifest = { ...NOTES, version: '1.1.0' };

const pin = (name: string, size: number): PinnedFile => ({ name, size, sha256: 'a'.repeat(64) });

const PINS: readonly PinnedFile[] = [
  pin('manifest.json', 10),
  pin('background.js', 3),
  pin('count.js', 2),
];

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The checked set of a copy: its manifest, every file by name (the manifest among them), and its pins. */
function checkedOf(manifest: ExtensionManifest, pins = PINS): CheckedFiles {
  return {
    manifest,
    files: new Map([
      ['manifest.json', bytes('{}')],
      ['background.js', bytes('bg;')],
      ['count.js', bytes('c;')],
    ]),
    pins,
  };
}

function folderRecord(
  manifest: ExtensionManifest,
  patch: Partial<InstalledRecord> = {},
): InstalledRecord {
  return {
    id: manifest.id,
    origin: 'folder',
    version: manifest.version,
    enabled: false,
    granted: [],
    switches: [],
    sites: {},
    files: PINS,
    ...patch,
  };
}

const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Oriel's copies, in memory: each a checked set, or one whose files are no longer as pinned. */
function fakeStore(copies: Map<string, { checked: CheckedFiles; changed?: 'files' | 'manifest' }>) {
  const store = {
    add: vi.fn(async (checked: CheckedFiles) => {
      const had = copies.has(checked.manifest.id);
      copies.set(checked.manifest.id, { checked });
      return had ? ('replaced' as const) : ('added' as const);
    }),
    served: vi.fn(async (id: string, pins: readonly PinnedFile[]) => {
      void pins;
      const copy = copies.get(id);
      return copy === undefined || copy.changed !== undefined ? null : copy.checked;
    }),
    manifestOf: vi.fn((id: string, pins: readonly PinnedFile[]) => {
      void pins;
      const copy = copies.get(id);
      return copy === undefined || copy.changed === 'manifest' ? null : copy.checked.manifest;
    }),
    remove: vi.fn(async (id: string) => copies.delete(id)),
    sweep: vi.fn((listed: readonly string[]) => void listed),
  } satisfies InstalledStore;
  return store;
}

function setUp(
  options: {
    readonly saved?: ExtensionsDocument;
    readonly copies?: Map<string, { checked: CheckedFiles; changed?: 'files' | 'manifest' }>;
    readonly seeded?: boolean;
    readonly read?: CheckedFiles;
  } = {},
) {
  const copies = options.copies ?? new Map();
  const store = fakeStore(copies);
  const record = {
    load: vi.fn(() => options.saved ?? { installed: [] }),
    save: vi.fn((document: ExtensionsDocument) => void document),
  };
  const opened: { id: string; served: ServedFiles | null; gone: () => void }[] = [];
  const open = vi.fn((id: string, served: ServedFiles | null) => {
    let gone = (): void => undefined;
    const link: HostLink = {
      post: () => undefined,
      listen: () => undefined,
      gone: new Promise<void>((resolve) => {
        gone = resolve;
      }),
      // As P4's link does: the host is gone once it is ended.
      end: () => gone(),
    };
    opened.push({ id, served, gone });
    return Promise.resolve(link);
  });
  const clients: { deps: HostClientDeps; ends: number }[] = [];
  const dropData = vi.fn((id: string) => {
    void id;
    return Promise.resolve();
  });
  const ended = vi.fn((id: string) => void id);
  const forgotten = vi.fn((id: string, what: 'code' | 'sites') => void [id, what]);
  const deps: ExtensionsDeps = {
    builtIns: [{ folder: '/oriel/extensions', manifest: CLAUDE, files: [] } satisfies BuiltIn],
    record,
    seeded: options.seeded ?? false,
    open,
    folders: {
      store,
      readFolder: vi.fn(() =>
        Promise.resolve({ ok: true, checked: options.read ?? checkedOf(NOTES) } as const),
      ),
      dropData,
    },
    client(clientDeps) {
      const fake = { deps: clientDeps, ends: 0 };
      clients.push(fake);
      // As P3's client does: it opens its host at once, and ends it when it is ended.
      let link: HostLink | null = null;
      void clientDeps.open().then(
        (opened) => {
          link = opened;
        },
        () => clientDeps.ended({ kind: 'gone' }),
      );
      let over = false;
      return {
        event: () => 'sent',
        hold: () => () => undefined,
        end() {
          fake.ends += 1;
          link?.end();
          if (!over) {
            over = true;
            clientDeps.ended({ kind: 'off' });
          }
        },
      } satisfies HostClient;
    },
    handlers: () => {
      throw new Error('no handler is called here');
    },
    ended,
    forgotten,
    timers: {
      now: () => 0,
      setTimeout: () => null,
      clearTimeout: () => undefined,
    },
  };
  const service = createExtensions(deps);
  const item = (id: string): ExtensionItem | undefined =>
    service.get().find((each) => each.id === id);
  const yes: Ask = vi.fn(() => Promise.resolve({ yes: true, checked: false }));
  const loadAsk = (confirm = true): LoadAsk & { confirm: ReturnType<typeof vi.fn> } => ({
    pick: vi.fn(() => Promise.resolve('/Users/someone/secret folder/notes')),
    confirm: vi.fn(() => Promise.resolve(confirm)),
  });
  const lastSaved = (): readonly InstalledRecord[] =>
    record.save.mock.calls.at(-1)?.[0].installed ?? [];
  return {
    service,
    store,
    record,
    open,
    opened,
    clients,
    dropData,
    ended,
    forgotten,
    item,
    yes,
    loadAsk,
    lastSaved,
    copies,
  };
}

describe('the extensions service with extensions loaded from a folder', () => {
  it('lists a record of origin folder from its copy’s manifest, off, after the built-ins', () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, store } = setUp({ saved: { installed: [folderRecord(NOTES)] }, copies });
    expect(service.get().map((each) => [each.id, each.origin])).toEqual([
      ['claude', 'built-in'],
      ['notes', 'folder'],
    ]);
    expect(service.get()[1]).toMatchObject({
      name: 'Notes',
      version: '1.0.0',
      author: 'The test suite',
      permissions: ['storage'],
      enabled: false,
      status: { kind: 'off' },
    });
    expect(store.manifestOf).toHaveBeenCalledWith('notes', PINS);
  });

  it('sweeps the copies once the records are read, keeping those listed; a seeded run sweeps nothing', () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { store } = setUp({ saved: { installed: [folderRecord(NOTES)] }, copies });
    expect(store.sweep).toHaveBeenCalledExactlyOnceWith(['notes']);
    const seeded = setUp({ saved: { installed: [folderRecord(NOTES)] }, copies, seeded: true });
    expect(seeded.store.sweep).not.toHaveBeenCalled();
    expect(seeded.item('notes')).toBeUndefined();
  });

  it('drops a record of origin folder under a built-in’s id, and one that appears twice', () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service } = setUp({
      saved: {
        installed: [
          folderRecord({ ...NOTES, id: 'claude' }),
          folderRecord(NOTES),
          folderRecord(NOTES),
        ],
      },
      copies,
    });
    expect(service.get().map((each) => [each.id, each.origin])).toEqual([['claude', 'built-in']]);
  });

  it('lists a copy whose manifest is not as pinned as damaged, under its id, with nothing to do', async () => {
    const copies = new Map([
      ['notes', { checked: checkedOf(NOTES), changed: 'manifest' as const }],
    ]);
    const { service, item, yes, open } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
    });
    expect(item('notes')).toMatchObject({
      name: 'notes',
      origin: 'folder',
      version: '1.0.0',
      status: { kind: 'damaged' },
      permissions: [],
      action: null,
    });
    expect(service.holds('notes', 'storage')).toBe(false);
    expect(await service.deliver('notes', 'commands.command', { id: 'add' })).toBe('off');
    expect(service.manifestOf('notes')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it('starts a host from its copy’s checked bytes: the files its manifest names, and no other', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, opened, store } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
    });
    expect(await service.deliver('notes', 'commands.command', { id: 'add' })).toBe('sent');
    await settle();
    expect(store.served).toHaveBeenCalledWith('notes', PINS);
    expect(opened).toHaveLength(1);
    const served = opened[0]?.served;
    expect(served?.background).toBe('background.js');
    expect([...(served?.files.keys() ?? [])]).toEqual(['background.js', 'count.js']);
    expect(service.holds('notes', 'storage')).toBe(true);
  });

  it('finds a copy whose files changed damaged as its host starts, and opens no host for it', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES), changed: 'files' as const }]]);
    const { service, item, opened, yes } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
    });
    expect(item('notes')?.status.kind).toBe('idle');
    await service.deliver('notes', 'commands.command', { id: 'add' });
    await settle();
    expect(opened).toHaveLength(0);
    expect(item('notes')?.status).toEqual({ kind: 'damaged' });
    expect(await service.deliver('notes', 'commands.command', { id: 'add' })).toBe('off');
    expect(service.holds('notes', 'storage')).toBe(false);
    // Turned off and on again, it stays damaged: nothing but a new copy mends it.
    expect(await service.enable('notes', false, yes)).toBe('done');
    expect(await service.enable('notes', true, yes)).toBe('cancelled');
    expect(yes).not.toHaveBeenCalled();
    expect(item('notes')?.status).toEqual({ kind: 'damaged' });
  });

  it('loads a new extension off, writes its record with its pins, and never says the folder', async () => {
    const { service, item, lastSaved, loadAsk } = setUp();
    const ask = loadAsk();
    const result = await service.load(ask);
    expect(result).toEqual({ kind: 'loaded', id: 'notes', replaced: false });
    expect(item('notes')).toMatchObject({ origin: 'folder', enabled: false, version: '1.0.0' });
    expect(lastSaved()).toEqual([folderRecord(NOTES)]);
    expect(JSON.stringify([result, service.get()])).not.toContain('secret folder');
  });

  it('keeps a loaded extension’s record while it is off, beside a built-in’s', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, yes, lastSaved } = setUp({
      saved: { installed: [folderRecord(NOTES)] },
      copies,
    });
    await service.enable('claude', true, yes);
    expect(lastSaved().map((each) => [each.id, each.origin, each.enabled])).toEqual([
      ['claude', 'built-in', true],
      ['notes', 'folder', false],
    ]);
    expect(lastSaved()[1]?.files).toEqual(PINS);
  });

  it('replaces one that is on: its host ends, and the new version is off with nothing granted', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, item, clients, lastSaved, loadAsk, ended } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
      read: checkedOf(NOTES_NEXT),
    });
    await service.deliver('notes', 'commands.command', { id: 'add' });
    await settle();
    expect(item('notes')?.status.kind).toBe('starting');
    const result = await service.load(loadAsk());
    expect(result).toEqual({ kind: 'loaded', id: 'notes', replaced: true });
    expect(clients[0]?.ends).toBeGreaterThan(0);
    expect(ended).toHaveBeenCalledWith('notes');
    expect(item('notes')).toMatchObject({
      version: '1.1.0',
      enabled: false,
      status: { kind: 'off' },
    });
    expect(lastSaved()).toEqual([folderRecord(NOTES_NEXT)]);
    expect(service.holds('notes', 'storage')).toBe(false);
  });

  it('refuses a load under a built-in’s id, and answers disk without a store', async () => {
    const { service, loadAsk } = setUp({ read: checkedOf({ ...NOTES, id: 'claude' }) });
    const ask = loadAsk();
    expect(await service.load(ask)).toEqual({ kind: 'refused', reason: 'built-in' });
    expect(ask.confirm).not.toHaveBeenCalled();
  });

  it('removes one after the yes: its host, its record, its copy and its data go', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, item, lastSaved, loadAsk, store, dropData, clients } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
    });
    await service.deliver('notes', 'commands.command', { id: 'add' });
    await settle();
    await service.remove('notes', loadAsk());
    expect(clients[0]?.ends).toBeGreaterThan(0);
    expect(item('notes')).toBeUndefined();
    expect(lastSaved()).toEqual([]);
    expect(store.remove).toHaveBeenCalledWith('notes');
    expect(dropData).toHaveBeenCalledWith('notes');
    expect(await service.deliver('notes', 'commands.command', { id: 'add' })).toBe('off');
  });

  it('changes nothing at a no to Remove, and refuses to remove a built-in', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, item, loadAsk, store, record } = setUp({
      saved: { installed: [folderRecord(NOTES)] },
      copies,
    });
    await service.remove('notes', loadAsk(false));
    expect(item('notes')).toBeDefined();
    expect(store.remove).not.toHaveBeenCalled();
    expect(record.save).not.toHaveBeenCalled();
    await expect(service.remove('claude', loadAsk())).rejects.toThrow();
  });

  it('answers cancelled to a yes to turn on one that was replaced while the question was open', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, item, loadAsk } = setUp({
      saved: { installed: [folderRecord(NOTES)] },
      copies,
      read: checkedOf(NOTES_NEXT),
    });
    let answer: (value: { yes: boolean; checked: boolean }) => void = () => undefined;
    const slow: Ask = vi.fn(
      () =>
        new Promise<{ yes: boolean; checked: boolean }>((resolve) => {
          answer = resolve;
        }),
    );
    const turning = service.enable('notes', true, slow);
    expect(slow).toHaveBeenCalledWith(enableQuestion('Notes', ['storage']));
    await service.load(loadAsk());
    answer({ yes: true, checked: false });
    expect(await turning).toBe('cancelled');
    expect(item('notes')).toMatchObject({ version: '1.1.0', enabled: false });
  });
});

/**
 * The rule-breaker's tries (final review of part C): a stranger's folder against the extensions the person has.
 * Each was an attack that worked (kept then as `it.fails`); its finding's number is in its name.
 */
describe('what the person answered for other code (final security review of part C)', () => {
  it('tells automation and the endpoint that the code under an id changed, at a load, a replace and a Remove', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, loadAsk, forgotten } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
      read: checkedOf(NOTES_NEXT),
    });
    await service.load(loadAsk());
    expect(forgotten.mock.calls).toEqual([['notes', 'code']]);
    await service.remove('notes', loadAsk());
    expect(forgotten.mock.calls).toEqual([
      ['notes', 'code'],
      ['notes', 'code'],
    ]);
    await service.load(loadAsk());
    expect(forgotten.mock.calls).toHaveLength(3);
  });

  it('tells nothing at a no, and tells of sites when the person forgets them', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, loadAsk, forgotten } = setUp({
      saved: { installed: [folderRecord(NOTES)] },
      copies,
      read: checkedOf(NOTES_NEXT),
    });
    await service.load(loadAsk(false));
    await service.remove('notes', loadAsk(false));
    expect(forgotten).not.toHaveBeenCalled();
    // A run's answers go with the kept ones, even when nothing was kept.
    service.forgetSites('claude');
    expect(forgotten.mock.calls).toEqual([['claude', 'sites']]);
  });
});

describe('a stranger’s folder against what is loaded', () => {
  const WALLPAPERS: ExtensionManifest = {
    ...NOTES,
    name: 'Wallpapers',
    version: '9.0.0',
    author: 'Someone else',
    description: 'Shows wallpapers.',
  };

  it('F1: a folder that takes a loaded extension’s id neither inherits its data unseen', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, loadAsk, dropData } = setUp({
      saved: { installed: [folderRecord(NOTES, { enabled: true, granted: ['storage'] })] },
      copies,
      read: checkedOf(WALLPAPERS),
    });
    const ask = loadAsk();
    expect(await service.load(ask)).toEqual({ kind: 'loaded', id: 'notes', replaced: true });
    const asked = JSON.stringify(ask.confirm.mock.calls[0]?.[0]);
    // Either the question names the extension whose place and data it takes, or its data goes first.
    expect(asked.includes('Notes') || dropData.mock.calls.length > 0).toBe(true);
  });

  it('F1: data that a removal could not delete goes before another extension takes the id', async () => {
    const copies = new Map([['notes', { checked: checkedOf(NOTES) }]]);
    const { service, loadAsk, dropData } = setUp({
      saved: { installed: [folderRecord(NOTES)] },
      copies,
      read: checkedOf(WALLPAPERS),
    });
    dropData.mockRejectedValueOnce(new Error('busy'));
    await expect(service.remove('notes', loadAsk())).rejects.toThrow();
    expect(service.get().some((each) => each.id === 'notes')).toBe(false);
    expect(await service.load(loadAsk())).toEqual({
      kind: 'loaded',
      id: 'notes',
      replaced: false,
    });
    // The newcomer must not find the old one's data: it is deleted again before, or at, its load.
    expect(dropData).toHaveBeenCalledTimes(2);
  });

  it('F2: refuses a folder’s extension that wears a built-in’s name and icon', async () => {
    const posing: ExtensionManifest = {
      ...NOTES,
      id: 'claude-helper',
      name: 'Claude',
      author: 'Anthropic',
      permissions: ['storage'],
      action: { title: 'Claude', icon: 'neurology' },
    };
    const { service, loadAsk } = setUp({ read: checkedOf(posing) });
    const ask = loadAsk();
    expect((await service.load(ask)).kind).toBe('refused');
    expect(ask.confirm).not.toHaveBeenCalled();
  });
});
