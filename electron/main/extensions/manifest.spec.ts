import { EXTENSION_PERMISSIONS } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { isPlainText, MANIFEST_LIMITS, ownFields, ownList, readManifest } from './manifest';

/** A manifest that passes, as a fresh object each time. */
function valid(): Record<string, unknown> {
  return {
    oriel: 1,
    id: 'claude',
    name: 'Claude',
    version: '1.0.0',
    // A folder's author may not name Oriel (F2); the built-in's own manifest may.
    author: 'Ann Example',
    description: 'Lets programs see and use Oriel.',
    permissions: ['automation', 'endpoint'],
    background: 'background.js',
    files: ['background.js', 'tools.js'],
    action: { title: 'Claude', icon: 'neurology' },
    commands: [{ id: 'stop', title: 'Stop' }],
  };
}

const withField = (key: string, value: unknown): Record<string, unknown> => ({
  ...valid(),
  [key]: value,
});

const without = (key: string): Record<string, unknown> => {
  const manifest = valid();
  delete manifest[key];
  return manifest;
};

const files = (count: number): string[] => Array.from({ length: count }, (_, at) => `f${at}.js`);
const commands = (count: number) =>
  Array.from({ length: count }, (_, at) => ({ id: `c${at}`, title: `Command ${at}` }));

describe('readManifest', () => {
  it('reads a valid manifest', () => {
    const read = readManifest(valid(), 'folder');
    expect(read).toEqual({ ok: true, manifest: valid() });
  });

  it('takes an object with a null prototype', () => {
    const manifest = Object.assign(Object.create(null) as object, valid());
    expect(readManifest(manifest, 'folder').ok).toBe(true);
  });

  it('takes an empty list of permissions, no action and no commands', () => {
    const manifest = { ...valid(), permissions: [], action: null, commands: [] };
    expect(readManifest(manifest, 'folder')).toEqual({ ok: true, manifest });
  });

  it('takes a description in other scripts', () => {
    expect(readManifest(withField('description', 'Résumé, 日本語, émoji 🙂'), 'folder').ok).toBe(
      true,
    );
  });

  it('takes a name that holds "oriel" for a built-in alone', () => {
    expect(readManifest(withField('name', 'My oriel tool'), 'built-in').ok).toBe(true);
    expect(readManifest(withField('name', 'ORIEL'), 'built-in').ok).toBe(true);
    expect(readManifest(withField('name', 'My oriel tool'), 'folder')).toEqual({
      ok: false,
      field: 'name',
    });
    expect(readManifest(withField('name', 'ORIEL'), 'folder')).toEqual({
      ok: false,
      field: 'name',
    });
  });

  /** An object of another prototype, as an instance of a class would be. */
  const instance = (): object =>
    Object.assign(Object.create({ kind: 'manifest' }) as object, valid());

  const refusals: readonly (readonly [string, unknown, string])[] = [
    // The object itself.
    ['not an object', 'manifest', 'manifest'],
    ['null', null, 'manifest'],
    ['a number', 1, 'manifest'],
    ['an array', [valid()], 'manifest'],
    ['a function', () => valid(), 'manifest'],
    ['an object of another prototype', instance(), 'manifest'],
    ['a proxy', new Proxy(valid(), {}), 'manifest'],
    ['an extra key', withField('homepage', 'https://example.com'), 'manifest'],
    ['a symbol key', { ...valid(), [Symbol('x')]: 1 }, 'manifest'],
    ['a missing key', without('author'), 'author'],
    ['a missing action', without('action'), 'action'],
    // oriel
    ['oriel 2', withField('oriel', 2), 'oriel'],
    ['oriel "1"', withField('oriel', '1'), 'oriel'],
    // id
    ['id A', withField('id', 'A'), 'id'],
    ['id a', withField('id', 'a'), 'id'],
    ['id 1ab', withField('id', '1ab'), 'id'],
    ['id of 33 characters', withField('id', 'a'.repeat(33)), 'id'],
    ['id not a string', withField('id', 7), 'id'],
    // name
    ['an empty name', withField('name', ''), 'name'],
    ['a name of 41 characters', withField('name', 'a'.repeat(41)), 'name'],
    ['a name with a Greek omicron', withField('name', 'Οriel'), 'name'],
    ['a name with a right-to-left override', withField('name', 'x‮y'), 'name'],
    ['a name with a tab', withField('name', 'x\ty'), 'name'],
    ['a name with a leading space', withField('name', ' Claude'), 'name'],
    ['a name with a trailing space', withField('name', 'Claude '), 'name'],
    ['a name not a string', withField('name', null), 'name'],
    // version
    ['version 1.0', withField('version', '1.0'), 'version'],
    ['version 01.0.0', withField('version', '01.0.0'), 'version'],
    ['version 10000.0.0', withField('version', '10000.0.0'), 'version'],
    ['version 1.2.3-beta', withField('version', '1.2.3-beta'), 'version'],
    ['version a number', withField('version', 1), 'version'],
    // author
    ['an author with é', withField('author', 'René'), 'author'],
    ['an empty author', withField('author', ''), 'author'],
    ['an author of 65 characters', withField('author', 'a'.repeat(65)), 'author'],
    ['an author with a trailing space', withField('author', 'Oriel '), 'author'],
    // description
    ['a description with U+2066', withField('description', 'a⁦b'), 'description'],
    ['a description with U+2028', withField('description', 'a b'), 'description'],
    ['a description with U+2029', withField('description', 'a b'), 'description'],
    ['a description with U+200F', withField('description', 'a‏b'), 'description'],
    ['a description with U+061C', withField('description', 'a؜b'), 'description'],
    ['a description with a line break', withField('description', 'a\nb'), 'description'],
    ['a description with half a pair', withField('description', 'a\ud800b'), 'description'],
    ['an empty description', withField('description', ''), 'description'],
    ['a description of 201 units', withField('description', 'a'.repeat(201)), 'description'],
    // permissions
    ['an unknown permission', withField('permissions', ['cookies']), 'permissions'],
    ['a permission twice', withField('permissions', ['automation', 'automation']), 'permissions'],
    [
      'cookies, which the contract does not list',
      withField('permissions', ['cookies']),
      'permissions',
    ],
    ['permissions not a list', withField('permissions', 'automation'), 'permissions'],
    ['permissions with a hole', withField('permissions', [, 'automation']), 'permissions'],
    [
      'permissions with a key of their own',
      withField('permissions', Object.assign(['automation'], { extra: 1 })),
      'permissions',
    ],
    // files
    ['no files', withField('files', []), 'files'],
    ['33 files', { ...valid(), files: files(33), background: 'f0.js' }, 'files'],
    ['a file ../x.js', withField('files', ['background.js', '../x.js']), 'files'],
    ['a file x.mjs', withField('files', ['background.js', 'x.mjs']), 'files'],
    ['a file X.js', withField('files', ['background.js', 'X.js']), 'files'],
    ['a file .x.js', withField('files', ['background.js', '.x.js']), 'files'],
    ['a file twice', withField('files', ['background.js', 'background.js']), 'files'],
    ['files not a list', withField('files', { 0: 'background.js' }), 'files'],
    // background
    ['a background not among the files', withField('background', 'other.js'), 'background'],
    ['a background not a string', withField('background', 1), 'background'],
    // action
    [
      'an action title of 41',
      withField('action', { title: 'a'.repeat(41), icon: 'star' }),
      'action',
    ],
    ['an empty action title', withField('action', { title: '', icon: 'star' }), 'action'],
    ['an action title with U+202E', withField('action', { title: 'a‮', icon: 'star' }), 'action'],
    ['an action icon rocket', withField('action', { title: 'Go', icon: 'rocket' }), 'action'],
    [
      'an action with an extra key',
      withField('action', { title: 'Go', icon: 'star', x: 1 }),
      'action',
    ],
    ['an action without its icon', withField('action', { title: 'Go' }), 'action'],
    ['an action that is a string', withField('action', 'Go'), 'action'],
    // commands
    ['9 commands', withField('commands', commands(9)), 'commands'],
    ['a command id twice', withField('commands', [...commands(1), ...commands(1)]), 'commands'],
    ['a command id -x', withField('commands', [{ id: '-x', title: 'X' }]), 'commands'],
    [
      'a command title with a control',
      withField('commands', [{ id: 'x', title: 'a\u0007' }]),
      'commands',
    ],
    ['an empty command title', withField('commands', [{ id: 'x', title: '' }]), 'commands'],
    [
      'a command title of 41',
      withField('commands', [{ id: 'x', title: 'a'.repeat(41) }]),
      'commands',
    ],
    [
      'a command with an extra key',
      withField('commands', [{ id: 'x', title: 'X', y: 1 }]),
      'commands',
    ],
    ['commands not a list', withField('commands', null), 'commands'],
  ];

  // A name that holds "oriel" is refused from a folder alone: the test above.
  it.each(refusals)('refuses %s', (_, value, field) => {
    expect(readManifest(value, 'folder')).toEqual({ ok: false, field });
    expect(readManifest(value, 'built-in')).toEqual({ ok: false, field });
  });

  it('refuses an accessor without running it', () => {
    let calls = 0;
    const manifest = without('name');
    Object.defineProperty(manifest, 'name', {
      enumerable: true,
      get() {
        calls++;
        return 'Claude';
      },
    });
    expect(readManifest(manifest, 'folder')).toEqual({ ok: false, field: 'name' });
    const nested = withField('action', { icon: 'star' });
    Object.defineProperty(nested['action'], 'title', {
      enumerable: true,
      get() {
        calls++;
        return 'Go';
      },
    });
    expect(readManifest(nested, 'folder')).toEqual({ ok: false, field: 'action' });
    expect(calls).toBe(0);
  });

  it('asks no proxy anything', () => {
    const asked: string[] = [];
    const spy = new Proxy(valid(), {
      ownKeys(target) {
        asked.push('ownKeys');
        return Reflect.ownKeys(target);
      },
      getPrototypeOf(target) {
        asked.push('getPrototypeOf');
        return Reflect.getPrototypeOf(target);
      },
    });
    expect(readManifest(spy, 'folder')).toEqual({ ok: false, field: 'manifest' });
    expect(readManifest(withField('files', new Proxy(['background.js'], {})), 'folder')).toEqual({
      ok: false,
      field: 'files',
    });
    expect(asked).toEqual([]);
  });

  it('refuses a revoked proxy, at any depth, without throwing', () => {
    const revoked = () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    };
    expect(readManifest(revoked(), 'folder')).toEqual({ ok: false, field: 'manifest' });
    for (const key of ['permissions', 'files', 'action', 'commands']) {
      expect(readManifest(withField(key, revoked()), 'folder')).toEqual({ ok: false, field: key });
    }
    const [command] = valid()['commands'] as unknown[];
    expect(readManifest(withField('commands', [command, revoked()]), 'folder')).toEqual({
      ok: false,
      field: 'commands',
    });
  });

  it('answers a new object, which no later change of the input reaches', () => {
    const input = valid();
    const read = readManifest(input, 'folder');
    if (!read.ok) {
      throw new Error('refused');
    }
    expect(read.manifest).not.toBe(input);
    (input['files'] as string[]).push('later.js');
    (input['permissions'] as string[]).length = 0;
    (input['action'] as Record<string, unknown>)['title'] = 'Changed';
    (input['commands'] as Record<string, unknown>[])[0]!['title'] = 'Changed';
    input['name'] = 'Changed';
    expect(read.manifest).toEqual(valid());
    expect(Object.isFrozen(read.manifest)).toBe(true);
    expect(Object.isFrozen(read.manifest.files)).toBe(true);
  });

  it('takes every permission the contract lists, and the limits to the unit', () => {
    const manifest = {
      ...valid(),
      name: 'a'.repeat(MANIFEST_LIMITS.name),
      author: 'a'.repeat(MANIFEST_LIMITS.author),
      description: 'a'.repeat(MANIFEST_LIMITS.description),
      permissions: [...EXTENSION_PERMISSIONS],
      files: files(MANIFEST_LIMITS.files),
      background: 'f31.js',
      commands: commands(MANIFEST_LIMITS.commands),
    };
    expect(readManifest(manifest, 'folder').ok).toBe(true);
  });
});

describe('isPlainText', () => {
  it('holds a text to its limit and keeps hidden characters out', () => {
    expect(isPlainText('Héllo', 5)).toBe(true);
    expect(isPlainText('Hello!', 5)).toBe(false);
    expect(isPlainText('', 5)).toBe(false);
    expect(isPlainText(5, 5)).toBe(false);
    expect(isPlainText('a​b', 5)).toBe(false);
    expect(isPlainText('a­b', 5)).toBe(false);
    expect(isPlainText('🙂', 2)).toBe(true);
  });
});

describe('ownFields and ownList', () => {
  it('copy exactly the keys and items asked for', () => {
    expect(ownFields({ a: 1, b: 2 }, ['a', 'b'])).toEqual({ a: 1, b: 2 });
    expect(ownFields({ a: 1 }, ['a', 'b'])).toBeNull();
    expect(ownFields({ a: 1, b: 2, c: 3 }, ['a', 'b'])).toBeNull();
    expect(ownFields([1], ['0'])).toBeNull();
    expect(ownList([1, 2], 2)).toEqual([1, 2]);
    expect(ownList([1, 2, 3], 2)).toBeNull();
    expect(ownList({ length: 0 }, 2)).toBeNull();
    expect(ownList(Object.setPrototypeOf([1], null), 2)).toBeNull();
  });
});

/** The rule-breaker's tries (final review of part C): each was an attack that worked, and is refused now. */
describe('a stranger’s manifest that writes the question', () => {
  const folder = (patch: Record<string, unknown>) =>
    readManifest({ ...valid(), id: 'notes', name: 'Notes', ...patch }, 'folder');
  const builtIn = (patch: Record<string, unknown>) =>
    readManifest({ ...valid(), id: 'notes', name: 'Notes', ...patch }, 'built-in');

  it('F2: refuses an author of a folder’s extension that names Oriel or writes a sentence', () => {
    for (const author of [
      'Oriel',
      'Oriel. It may only show a button',
      'Anthropic. Oriel checked its code',
      'Anthropic, checked by Oriel',
      'Someone: it may only show a button',
      'Someone” and Oriel',
      'Someone" with "Notes',
      'Is it safe?',
      'Yes!',
    ]) {
      expect(folder({ author })).toEqual({ ok: false, field: 'author' });
    }
  });

  it('F2: refuses "oriel" in a folder’s name in any case, and its ASCII look-alikes', () => {
    for (const name of [
      'ORIEL',
      'OrieI',
      '0riel',
      'Orie1',
      'Or1el',
      'Ori3l',
      'Ori el',
      'O-r-i-e-l',
      'O r i e l',
      'Ori-el',
      'My (Oriel) tools',
    ]) {
      expect(folder({ name })).toEqual({ ok: false, field: 'name' });
    }
  });

  it('F2: refuses a name of a folder’s extension that ends its sentence, writes one or closes its quotes', () => {
    for (const name of [
      'Notes. It is safe',
      'Notes: safe',
      'Notes”? Yes',
      'Notes" 1.0.0',
      'Notes, by Oriel',
    ]) {
      expect(folder({ name })).toEqual({ ok: false, field: 'name' });
    }
  });

  it('F2: holds a folder’s action title to the same words', () => {
    for (const title of ['Oriel', 'OrieI menu', 'Notes. Safe', 'Notes “now”', 'Notes 🙂']) {
      expect(folder({ action: { title, icon: 'star' } })).toEqual({ ok: false, field: 'action' });
    }
  });

  it('takes the words of an ordinary name, author and title from a folder', () => {
    const read = folder({
      name: "Mary's Notes (beta) & More - 2",
      author: "O'Brien & Sons (Ltd)",
      action: { title: 'Notes - 2', icon: 'star' },
    });
    expect(read.ok).toBe(true);
  });

  it('leaves a built-in’s own words as they were: printable ASCII, Oriel named', () => {
    expect(builtIn({ author: 'Oriel' }).ok).toBe(true);
    expect(builtIn({ name: 'Oriel tools: the menu', author: 'Oriel. Its own' }).ok).toBe(true);
    expect(builtIn({ action: { title: 'Oriel “menu” 🙂', icon: 'star' } }).ok).toBe(true);
  });
});
