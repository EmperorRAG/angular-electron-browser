import { describe, expect, it, vi } from 'vitest';
import type { JsonFile } from '../services';
import {
  changeExtensionsDocument,
  fitRecord,
  forgetSites,
  keepSite,
  MAX_SITE_KEYS,
  MAX_SITES,
  newRecord,
  NO_EXTENSIONS_DOCUMENT,
  readExtensionsDocument,
  readPinnedFiles,
  savedExtensionsDocument,
  withEnabled,
  withGranted,
  withSwitch,
  type ExtensionsDocument,
  type InstalledRecord,
} from './extensions-document';

const HASH = 'a'.repeat(64);

/** A built-in's record as Oriel writes it. */
const builtIn = (id = 'claude'): Record<string, unknown> => ({
  id,
  origin: 'built-in',
  version: '1.0.0',
  enabled: true,
  granted: ['automation', 'interface', 'endpoint'],
  switches: ['interface', 'every-site'],
  sites: { 'https://example.com': 'allow', 'http://localhost:4310': 'block' },
  files: [],
});

/** A folder's record as Oriel writes it. */
const folder = (id = 'notes'): Record<string, unknown> => ({
  id,
  origin: 'folder',
  version: '0.2.10',
  enabled: false,
  granted: ['automation'],
  switches: [],
  sites: {},
  files: [
    { name: 'background.js', size: 120, sha256: HASH },
    { name: 'manifest.json', size: 400, sha256: 'b'.repeat(64) },
  ],
});

const without = (record: Record<string, unknown>, key: string): Record<string, unknown> => {
  const copy = { ...record };
  delete copy[key];
  return copy;
};

const read = (...installed: unknown[]) => readExtensionsDocument({ installed });
const ids = (document: ExtensionsDocument) => document.installed.map((record) => record.id);

/** A fake `JsonFile` over one value, as `translation-document.spec.ts` uses one. */
function fakeFile(value: unknown) {
  const write = vi.fn<JsonFile['write']>();
  const file: JsonFile = { read: () => value, write };
  return Object.assign(file, { write });
}

const origins = (count: number) =>
  Array.from({ length: count }, (_, at) => `https://s${at}.example`);

describe('readExtensionsDocument', () => {
  it('reads back what it wrote', () => {
    const saved = { installed: [builtIn(), folder()] };
    const document = readExtensionsDocument(saved);
    expect(ids(document)).toEqual(['claude', 'notes']);
    expect(savedExtensionsDocument(document)).toEqual(saved);
    expect(
      readExtensionsDocument(JSON.parse(JSON.stringify(savedExtensionsDocument(document)))),
    ).toEqual(document);
  });

  it('reads nothing out of what is not a document', () => {
    for (const saved of [
      undefined,
      null,
      1,
      'x',
      [],
      [builtIn()],
      { installed: {} },
      { installed: [builtIn()], extra: 1 },
      {},
    ]) {
      expect(readExtensionsDocument(saved)).toBe(NO_EXTENSIONS_DOCUMENT);
    }
  });

  it('drops the whole document past 48 records', () => {
    const many = Array.from({ length: 49 }, (_, at) => builtIn(`x${at}`));
    expect(readExtensionsDocument({ installed: many })).toBe(NO_EXTENSIONS_DOCUMENT);
    expect(ids(readExtensionsDocument({ installed: many.slice(0, 48) }))).toHaveLength(48);
  });

  it('drops every record of an id that is there twice', () => {
    expect(ids(read(builtIn(), folder(), builtIn()))).toEqual(['notes']);
    // Even when one of the two would be dropped on its own.
    expect(ids(read(builtIn(), { ...builtIn(), version: 'x' }, folder()))).toEqual(['notes']);
  });

  const drops: readonly (readonly [string, unknown])[] = [
    ['not an object', 'claude'],
    ['an array', [builtIn()]],
    ['an extra key', { ...builtIn(), extra: 1 }],
    ['a missing key', without(builtIn(), 'sites')],
    ['a key with no value', { ...builtIn(), sites: undefined }],
    ['an id off the pattern', builtIn('Claude')],
    ['an origin of its own', { ...builtIn(), origin: 'store' }],
    ['a version off the pattern', { ...builtIn(), version: '1.0' }],
    ['enabled not a boolean', { ...builtIn(), enabled: 'yes' }],
    ['granted not a list', { ...builtIn(), granted: 'automation' }],
    ['switches not a list', { ...builtIn(), switches: null }],
    ['sites not an object', { ...builtIn(), sites: [] }],
    ['a built-in with files', { ...builtIn(), files: folder()['files'] }],
    ['a built-in without its files', without(builtIn(), 'files')],
    [
      'a folder without manifest.json',
      {
        ...folder('other'),
        files: [
          { name: 'a.js', size: 1, sha256: HASH },
          { name: 'b.js', size: 1, sha256: HASH },
        ],
      },
    ],
    [
      'a folder with one file',
      { ...folder('other'), files: [{ name: 'manifest.json', size: 1, sha256: HASH }] },
    ],
    ['a folder with no files', { ...folder('other'), files: [] }],
  ];

  it.each(drops)('drops a record with %s, and keeps the others', (_, record) => {
    expect(ids(read(record, folder()))).toEqual(['notes']);
  });

  it('drops a record with a getter, without running it', () => {
    let calls = 0;
    const record = builtIn();
    Object.defineProperty(record, 'enabled', {
      enumerable: true,
      get() {
        calls++;
        return true;
      },
    });
    expect(ids(read(record, folder()))).toEqual(['notes']);
    expect(calls).toBe(0);
  });

  it('keeps known permissions once, in their order', () => {
    const [record] = read({
      ...builtIn(),
      granted: ['endpoint', 'cookies', 'endpoint', 'automation', 3, 'storage'],
      switches: [],
    }).installed;
    // Part C's contract lists `storage`: it is known, and kept in its place.
    expect(record?.granted).toEqual(['endpoint', 'automation', 'storage']);
  });

  it('keeps no switch without its permission', () => {
    const [record] = read({
      ...builtIn(),
      granted: ['interface'],
      switches: ['every-site', 'interface', 'interface', 'all'],
    }).installed;
    expect(record?.switches).toEqual(['interface']);
    const [other] = read({
      ...builtIn(),
      granted: ['automation'],
      switches: ['every-site', 'interface'],
    }).installed;
    expect(other?.switches).toEqual(['every-site']);
  });

  it('keeps only web origins as Oriel stores them, each allowed or blocked', () => {
    // Through `JSON.parse`, as a stranger's file comes: only there is `__proto__` an own key of the map.
    const sites: unknown = JSON.parse(
      JSON.stringify({
        'https://example.com': 'allow',
        'file://': 'allow',
        'https://Example.com': 'allow',
        'https://example.org/': 'allow',
        'https://example.net:443': 'allow',
        'oriel://settings': 'allow',
        'ftp://example.com': 'allow',
        'http://localhost:4310': 'block',
        'https://a.example': 'maybe',
        'https://b.example': true,
      }).replace(/^\{/, '{"__proto__":"allow",'),
    );
    expect(Object.keys(sites as object)).toContain('__proto__');
    const [record] = read({ ...builtIn(), sites }).installed;
    expect(Object.entries(record?.sites ?? {})).toEqual([
      ['https://example.com', 'allow'],
      ['http://localhost:4310', 'block'],
    ]);
  });

  it('keeps the first 200 sites, in the document’s order', () => {
    const all = origins(201);
    const [record] = read({
      ...builtIn(),
      sites: Object.fromEntries(all.map((site) => [site, 'allow'])),
    }).installed;
    expect(Object.keys(record?.sites ?? {})).toEqual(all.slice(0, 200));
  });

  it('drops a record whose sites hold more keys than Oriel could have written', () => {
    const many = (count: number) =>
      Object.fromEntries(origins(count).map((site) => [site, 'allow']));
    expect(read({ ...builtIn(), sites: many(MAX_SITE_KEYS) }).installed).toHaveLength(1);
    expect(read({ ...builtIn(), sites: many(MAX_SITE_KEYS + 1) }).installed).toEqual([]);
  });

  it('reads a map of a hundred thousand sites at the cost of counting them', () => {
    const huge: Record<string, string> = {};
    for (let at = 0; at < 100_000; at++) {
      huge[`https://a${at}.example`] = 'allow';
    }
    const records = Array.from({ length: 48 }, (_, at) => ({
      ...builtIn(`x${at}`),
      sites: huge,
    }));
    const started = performance.now();
    expect(read(...records)).toBe(NO_EXTENSIONS_DOCUMENT);
    // Counting 4.8 million keys takes a fraction of a second; checking each key against all the others, as the
    // first version did, took minutes for these 48 records.
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 30_000);

  it('answers a revoked proxy, at any depth, without throwing', () => {
    const revoked = () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    };
    expect(readExtensionsDocument(revoked())).toBe(NO_EXTENSIONS_DOCUMENT);
    expect(readExtensionsDocument({ installed: revoked() })).toBe(NO_EXTENSIONS_DOCUMENT);
    expect(read(revoked())).toBe(NO_EXTENSIONS_DOCUMENT);
    for (const key of ['granted', 'switches', 'sites', 'files']) {
      expect(read({ ...folder(), [key]: revoked() })).toBe(NO_EXTENSIONS_DOCUMENT);
    }
  });

  it('asks no proxy of a record anything', () => {
    const traps = vi.fn();
    const spy = new Proxy(builtIn(), {
      getOwnPropertyDescriptor: (target, key) => {
        traps();
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      ownKeys: (target) => {
        traps();
        return Reflect.ownKeys(target);
      },
    });
    expect(read(spy)).toBe(NO_EXTENSIONS_DOCUMENT);
    expect(read({ ...builtIn(), sites: new Proxy({ 'https://example.com': 'allow' }, {}) })).toBe(
      NO_EXTENSIONS_DOCUMENT,
    );
    expect(traps).not.toHaveBeenCalled();
  });

  const files = (count: number, size = 1) => [
    { name: 'manifest.json', size: 10, sha256: HASH },
    ...Array.from({ length: count - 1 }, (_, at) => ({ name: `f${at}.js`, size, sha256: HASH })),
  ];

  it('holds a folder’s files to their rules', () => {
    expect(readPinnedFiles(files(2))).toHaveLength(2);
    expect(readPinnedFiles(files(33))).toHaveLength(33);
    expect(readPinnedFiles(files(34))).toBeNull();
    const twice = files(3);
    twice[2] = { ...twice[1]! };
    expect(readPinnedFiles(twice)).toBeNull();
    expect(readPinnedFiles([...files(2), { name: '../x.js', size: 1, sha256: HASH }])).toBeNull();
    expect(readPinnedFiles([...files(2), { name: 'x.json', size: 1, sha256: HASH }])).toBeNull();
    expect(readPinnedFiles([...files(2), { name: 'x.js', size: 0, sha256: HASH }])).toBeNull();
    expect(readPinnedFiles([...files(2), { name: 'x.js', size: 1.5, sha256: HASH }])).toBeNull();
    expect(
      readPinnedFiles([...files(2), { name: 'x.js', size: 1, sha256: 'A'.repeat(64) }]),
    ).toBeNull();
    expect(
      readPinnedFiles([...files(2), { name: 'x.js', size: 1, sha256: HASH, x: 1 }]),
    ).toBeNull();
    expect(readPinnedFiles(files(2, 1024 * 1024))).toHaveLength(2);
    expect(readPinnedFiles(files(2, 1024 * 1024 + 1))).toBeNull();
    expect(
      readPinnedFiles([{ name: 'manifest.json', size: 65537, sha256: HASH }, files(2)[1]]),
    ).toBeNull();
    // Four scripts of the most a script may be, and a fifth byte over all of them.
    expect(readPinnedFiles(files(5, 1024 * 1024))).toHaveLength(5);
    expect(
      readPinnedFiles([...files(5, 1024 * 1024), { name: 'g.js', size: 65536 - 9, sha256: HASH }]),
    ).toBeNull();
  });
});

describe('savedExtensionsDocument', () => {
  it('writes no document when nothing is installed', () => {
    expect(savedExtensionsDocument(NO_EXTENSIONS_DOCUMENT)).toBeUndefined();
  });
});

describe('changeExtensionsDocument', () => {
  it('reads anew, and writes the whole document only on a change', () => {
    const file = fakeFile({ installed: [builtIn(), folder()] });
    changeExtensionsDocument(file, (now) => now);
    expect(file.write).not.toHaveBeenCalled();

    changeExtensionsDocument(file, (now) => ({
      installed: now.installed.map((record) =>
        record.id === 'notes' ? withEnabled(record, true) : record,
      ),
    }));
    expect(file.write).toHaveBeenCalledTimes(1);
    expect(file.write).toHaveBeenCalledWith({
      installed: [builtIn(), { ...folder(), enabled: true }],
    });
  });

  it('writes no document once the last record goes', () => {
    const file = fakeFile({ installed: [builtIn()] });
    changeExtensionsDocument(file, () => NO_EXTENSIONS_DOCUMENT);
    expect(file.write).toHaveBeenCalledWith(undefined);
  });
});

describe('the record helpers', () => {
  const record = (): InstalledRecord => newRecord('claude', 'built-in', '1.0.0');

  it('make a record that is off and holds nothing', () => {
    expect(record()).toEqual({
      id: 'claude',
      origin: 'built-in',
      version: '1.0.0',
      enabled: false,
      granted: [],
      switches: [],
      sites: {},
      files: [],
    });
  });

  it('turn it on and off', () => {
    const off = record();
    expect(withEnabled(off, false)).toBe(off);
    const on = withEnabled(off, true);
    expect(on.enabled).toBe(true);
    expect(off.enabled).toBe(false);
  });

  it('keep a switch only with its permission', () => {
    const plain = record();
    expect(withSwitch(plain, 'interface', true)).toBe(plain);
    const granted = withGranted(plain, ['automation', 'interface', 'automation']);
    expect(granted.granted).toEqual(['automation', 'interface']);
    const both = withSwitch(withSwitch(granted, 'every-site', true), 'interface', true);
    expect(both.switches).toEqual(['interface', 'every-site']);
    expect(withSwitch(both, 'interface', true)).toBe(both);
    expect(withSwitch(both, 'interface', false).switches).toEqual(['every-site']);
    expect(withGranted(both, ['interface']).switches).toEqual(['interface']);
    expect(withGranted(both, ['automation', 'interface'])).toBe(both);
  });

  it('cut what was granted to the manifest’s permissions, and a switch with its grant', () => {
    const full = withSwitch(
      withSwitch(withGranted(record(), ['automation', 'interface', 'endpoint']), 'interface', true),
      'every-site',
      true,
    );
    const fitted = fitRecord(full, { permissions: ['interface', 'endpoint'] });
    expect(fitted.granted).toEqual(['interface', 'endpoint']);
    expect(fitted.switches).toEqual(['interface']);
    expect(fitRecord(fitted, { permissions: ['automation', 'interface', 'endpoint'] })).toBe(
      fitted,
    );
  });

  it('keep sites, the latest last, and push out the oldest past 200', () => {
    let kept = record();
    for (const site of origins(MAX_SITES)) {
      kept = keepSite(kept, site, 'allow');
    }
    expect(Object.keys(kept.sites)).toHaveLength(200);
    expect(keepSite(kept, 'https://s5.example', 'allow')).toBe(kept);
    const full = keepSite(kept, 'https://new.example', 'block');
    expect(Object.keys(full.sites)).toEqual([
      ...origins(MAX_SITES).slice(1),
      'https://new.example',
    ]);
    expect(full.sites['https://new.example']).toBe('block');
    // An answer anew moves the site to the end.
    const again = keepSite(full, 'https://s1.example', 'block');
    expect(Object.keys(again.sites).at(-1)).toBe('https://s1.example');
    expect(Object.keys(again.sites)).toHaveLength(200);
  });

  it('keep no site a read would drop', () => {
    const plain = record();
    for (const origin of [
      'file://',
      'https://Example.com',
      'https://example.com/',
      'oriel://settings',
      '',
    ]) {
      expect(keepSite(plain, origin, 'allow')).toBe(plain);
    }
  });

  it('forget every site', () => {
    const plain = record();
    expect(forgetSites(plain)).toBe(plain);
    const some = keepSite(plain, 'https://example.com', 'allow');
    expect(forgetSites(some).sites).toEqual({});
    expect(some.sites).toEqual({ 'https://example.com': 'allow' });
  });

  it('write what they made as a reader reads it', () => {
    const made = keepSite(
      withSwitch(withGranted(withEnabled(record(), true), ['automation']), 'every-site', true),
      'https://example.com',
      'allow',
    );
    const document = { installed: [made] };
    expect(readExtensionsDocument(savedExtensionsDocument(document))).toEqual(document);
  });
});
