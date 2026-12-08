import { describe, expect, it } from 'vitest';
import {
  CATALOGUE,
  type CatalogueModel,
  describeModel,
  isFetched,
  isModelId,
  isPlainFileName,
  isShipped,
  pickModel,
  readCatalogue,
  readShipped,
  type ShippedModel,
} from './catalogue';

const GIB = 1024 ** 3;

function model(id: string, minMemoryBytes: number): CatalogueModel {
  return {
    id,
    name: id,
    publisher: 'Fieldwork',
    licence: 'Apache License 2.0',
    file: `${id}.gguf`,
    sizeBytes: 1024,
    sha256: 'a'.repeat(64),
    url: `https://models.example/${id}.gguf`,
    minMemoryBytes,
    format: 'gemma4',
    contextTokens: 2048,
  };
}

/** The same model as one that came with Oriel: everything but an address. */
function shipped(id: string, minMemoryBytes: number): ShippedModel {
  const { url: _fetched, ...rest } = model(id, minMemoryBytes);
  return rest;
}

describe('the catalogue', () => {
  it('pins every model to one file that cannot change under its address', () => {
    for (const entry of CATALOGUE) {
      expect(entry.sha256, entry.id).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes > 0, entry.id).toBe(true);
      // One commit of one repository, over https, and the address ends in the file's own name.
      const url = new URL(entry.url);
      expect(url.protocol, entry.id).toBe('https:');
      expect(url.host, entry.id).toBe('huggingface.co');
      expect(url.pathname, entry.id).toMatch(
        /^\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w.-]+$/,
      );
      expect(url.pathname.endsWith(`/${entry.file}`), entry.id).toBe(true);
      expect(url.search + url.hash + url.username + url.password, entry.id).toBe('');
      // The name on the disk is a plain file name: it can name nothing outside the folder it is put in.
      expect(entry.file, entry.id).toMatch(/^[\w-][\w.-]*\.gguf$/);
      expect(entry.contextTokens, entry.id).toBeGreaterThan(0);
    }
  });

  it('gives every model its own id and its own file', () => {
    expect(new Set(CATALOGUE.map((entry) => entry.id)).size).toBe(CATALOGUE.length);
    expect(new Set(CATALOGUE.map((entry) => entry.file)).size).toBe(CATALOGUE.length);
    expect(new Set(CATALOGUE.map((entry) => entry.sha256)).size).toBe(CATALOGUE.length);
  });

  it('lists the models largest first, each needing more memory than its file is long', () => {
    const needs = CATALOGUE.map((entry) => entry.minMemoryBytes);
    expect(needs).toEqual([...needs].sort((a, b) => b - a));
    for (const entry of CATALOGUE) {
      expect(entry.minMemoryBytes, entry.id).toBeGreaterThan(entry.sizeBytes);
    }
  });
});

describe('pickModel', () => {
  const large = model('large', 13 * GIB);
  const small = model('small', 7 * GIB);
  const list = [large, small];

  it('offers the largest model the computer has room for', () => {
    expect(pickModel(48 * GIB, list)).toBe(large);
    expect(pickModel(13 * GIB, list)).toBe(large);
    expect(pickModel(13 * GIB - 1, list)).toBe(small);
    expect(pickModel(7 * GIB, list)).toBe(small);
  });

  it('offers nothing to a computer with too little memory, or with none that can be counted', () => {
    expect(pickModel(7 * GIB - 1, list)).toBeNull();
    expect(pickModel(0, list)).toBeNull();
    expect(pickModel(Number.NaN, list)).toBeNull();
    expect(pickModel(Number.POSITIVE_INFINITY, list)).toBeNull();
    expect(pickModel(48 * GIB, [])).toBeNull();
  });

  it('offers what came with Oriel before anything that would have to be fetched', () => {
    const heavy = shipped('shipped-heavy', 13 * GIB);
    const light = shipped('shipped-light', 7 * GIB);
    expect(pickModel(48 * GIB, list, [heavy, light])).toBe(heavy);
    // In the order the package listed them, whichever is the larger.
    expect(pickModel(48 * GIB, list, [light, heavy])).toBe(light);
    expect(pickModel(8 * GIB, list, [heavy, light])).toBe(light);
    // A computer too small for what came with Oriel is still offered a model it can fetch.
    expect(pickModel(8 * GIB, list, [heavy])).toBe(small);
    expect(pickModel(4 * GIB, list, [heavy, light])).toBeNull();
    expect(pickModel(Number.NaN, list, [light])).toBeNull();
    expect(pickModel(8 * GIB, [], [light])).toBe(light);
  });

  it('offers the models Oriel is built with to the computers they are meant for', () => {
    // What the system reports for a computer sold with 16 GB, with 8 GB, and with 4 GB.
    expect(pickModel(16 * GIB)?.id).toBe('gemma-4-e4b');
    expect(pickModel(13.9 * GIB)?.id).toBe('gemma-4-e4b');
    expect(pickModel(8 * GIB)?.id).toBe('gemma-4-e2b');
    expect(pickModel(7.2 * GIB)?.id).toBe('gemma-4-e2b');
    expect(pickModel(4 * GIB)).toBeNull();
  });
});

describe('describeModel', () => {
  it('says where a model is fetched from by its host, and nothing more of its address', () => {
    expect(describeModel(model('large', GIB))).toEqual({
      id: 'large',
      name: 'large',
      publisher: 'Fieldwork',
      licence: 'Apache License 2.0',
      sizeBytes: 1024,
      source: 'models.example',
    });
  });

  it('names no source for a model that came with Oriel', () => {
    expect(describeModel(shipped('large', GIB))).toEqual({
      id: 'large',
      name: 'large',
      publisher: 'Fieldwork',
      licence: 'Apache License 2.0',
      sizeBytes: 1024,
      source: null,
    });
  });

  it('tells a model to fetch from one that came with Oriel by its address alone', () => {
    expect(isFetched(model('large', GIB))).toBe(true);
    expect(isShipped(model('large', GIB))).toBe(false);
    expect(isFetched(shipped('large', GIB))).toBe(false);
    expect(isShipped(shipped('large', GIB))).toBe(true);
  });
});

describe('readCatalogue', () => {
  const entry = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...model('fixture-small', 1),
    ...change,
  });

  it('reads a catalogue written as JSON, in its order', () => {
    expect(readCatalogue(JSON.parse(JSON.stringify(CATALOGUE)))).toEqual(CATALOGUE);
    const list = [entry(), entry({ id: 'fixture-tiny', file: 'fixture-tiny.gguf' })];
    expect(readCatalogue(list)?.map((each) => each.id)).toEqual(['fixture-small', 'fixture-tiny']);
    expect(readCatalogue([])).toEqual([]);
    // A test catalogue fetches from the fixture site; whether it may is the download's rule to decide.
    const local = entry({ url: 'http://127.0.0.1:4310/models/a/small.gguf' });
    expect(readCatalogue([local])).toHaveLength(1);
  });

  it('reads nothing that is not a list of models', () => {
    for (const value of [null, undefined, 'models', 42, {}, { models: [entry()] }]) {
      expect(readCatalogue(value), JSON.stringify(value)).toBeNull();
    }
    const many = Array.from({ length: 17 }, (_, at) =>
      entry({ id: `m${at}`, file: `m${at}.gguf` }),
    );
    expect(readCatalogue(many.slice(0, 16))).toHaveLength(16);
    expect(readCatalogue(many)).toBeNull();
  });

  it('refuses the whole catalogue for one entry that is not as it should be', () => {
    const wrong: Record<string, unknown>[] = [
      { id: 'Fieldwork' },
      { id: '../small' },
      { id: '__proto__' },
      { id: '' },
      { id: 7 },
      { name: '' },
      { name: '   ' },
      { name: 'Small\nmodel' },
      { publisher: 'x'.repeat(201) },
      { licence: null },
      { file: '../small.gguf' },
      { file: 'models/small.gguf' },
      { file: 'small.gguf/' },
      { file: '.gguf' },
      { file: 'small.bin' },
      { file: `${'a'.repeat(124)}.gguf` },
      { sizeBytes: 0 },
      { sizeBytes: 1.5 },
      { sizeBytes: '1024' },
      { sizeBytes: 2 ** 53 },
      { sha256: 'A'.repeat(64) },
      { sha256: 'a'.repeat(63) },
      { url: 'ftp://models.example/small.gguf' },
      { url: 'https://user:pw@models.example/small.gguf' },
      { url: 'not an address' },
      { url: `https://models.example/${'a'.repeat(2048)}` },
      { minMemoryBytes: -1 },
      { format: 'chatml' },
      { contextTokens: 0 },
      { contextTokens: 2 ** 21 },
    ];
    for (const change of wrong) {
      expect(readCatalogue([entry(change)]), JSON.stringify(change)).toBeNull();
    }
    expect(readCatalogue([entry(), 'second'])).toBeNull();
    expect(readCatalogue([[entry()]])).toBeNull();
  });

  it('refuses an entry with a field too many or one missing', () => {
    expect(readCatalogue([entry({ extra: true })])).toBeNull();
    const { contextTokens: _dropped, ...missing } = entry();
    expect(readCatalogue([missing])).toBeNull();
    expect(readCatalogue([entry({ contextTokens: undefined })])).toBeNull();
  });

  it('refuses two models with one id or one file', () => {
    expect(readCatalogue([entry(), entry({ file: 'other.gguf' })])).toBeNull();
    expect(readCatalogue([entry(), entry({ id: 'other' })])).toBeNull();
  });
});

describe('readShipped', () => {
  const entry = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...shipped('stories-260k', 1),
    ...change,
  });

  it('reads the list a package wrote, in its order', () => {
    const list = [entry(), entry({ id: 'other', file: 'other.gguf', format: 'plain' })];
    expect(readShipped(JSON.parse(JSON.stringify(list)))).toEqual(list);
    expect(readShipped([])).toEqual([]);
  });

  it('takes no model with an address: what came with Oriel is not fetched', () => {
    expect(readShipped([model('stories-260k', 1)])).toBeNull();
    expect(readShipped([entry({ url: undefined })])).toBeNull();
    // And a catalogue takes none without one.
    expect(readCatalogue([entry()])).toBeNull();
  });

  it('holds every field to the rules of a catalogue', () => {
    const wrong: readonly Record<string, unknown>[] = [
      { id: 'Stories' },
      { id: '../stories' },
      { name: '' },
      { publisher: 'A\u0007' },
      { licence: 7 },
      { file: '../stories.gguf' },
      { file: 'stories.bin' },
      { file: 'models/stories.gguf' },
      { sizeBytes: 0 },
      { sizeBytes: 1.5 },
      { sha256: 'A'.repeat(64) },
      { sha256: 'a'.repeat(63) },
      { minMemoryBytes: -1 },
      { format: 'chatml' },
      { contextTokens: 0 },
      { extra: true },
    ];
    for (const change of wrong) {
      expect(readShipped([entry(change)]), JSON.stringify(change)).toBeNull();
    }
    const { sha256: _dropped, ...missing } = entry();
    expect(readShipped([missing])).toBeNull();
  });

  it('reads nothing that is not a list, and no list with one id or one file twice', () => {
    for (const value of [null, undefined, 'models', 42, {}, { models: [entry()] }]) {
      expect(readShipped(value), JSON.stringify(value)).toBeNull();
    }
    expect(readShipped([entry(), entry({ file: 'other.gguf' })])).toBeNull();
    expect(readShipped([entry(), entry({ id: 'other' })])).toBeNull();
    const many = Array.from({ length: 17 }, (_, at) =>
      entry({ id: `model-${at}`, file: `model-${at}.gguf` }),
    );
    expect(readShipped(many)).toBeNull();
    expect(readShipped(many.slice(0, 16))).toHaveLength(16);
  });
});

describe('isModelId and isPlainFileName', () => {
  it('take the ids and the file names of the catalogue', () => {
    for (const each of CATALOGUE) {
      expect(isModelId(each.id), each.id).toBe(true);
      expect(isPlainFileName(each.file), each.file).toBe(true);
    }
  });

  it('take no name that could reach outside the folder it is joined to', () => {
    for (const name of [
      '..',
      '.gguf',
      '../a.gguf',
      'a/b.gguf',
      'a\\b.gguf',
      'a.gguf\0',
      'a b.gguf',
      '',
    ]) {
      expect(isPlainFileName(name), name).toBe(false);
    }
    for (const id of ['', '-a', '.a', 'A', 'a/b', 'a_b', 'a'.repeat(65), '__proto__']) {
      expect(isModelId(id), id).toBe(false);
    }
  });
});
