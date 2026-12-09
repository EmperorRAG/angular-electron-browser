import { describe, expect, it } from 'vitest';
import {
  type AddedModel,
  CATALOGUE,
  type CatalogueModel,
  describeModel,
  isAdded,
  isAutoPick,
  isCheckModel,
  isFetched,
  isModelId,
  isOwnFileName,
  isOwnId,
  isPlainFileName,
  isShipped,
  offeredModels,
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

/** A model from a file a person added. */
const ADDED: AddedModel = {
  id: 'own-0123abcd',
  name: 'my-model.gguf',
  sizeBytes: 4096,
  format: 'chatml',
  contextTokens: 4096,
  origin: 'added',
};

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

  it('names no model, and no file, as the files a person adds are named', () => {
    for (const entry of CATALOGUE) {
      expect(isOwnId(entry.id), entry.id).toBe(false);
      expect(isOwnFileName(entry.file), entry.file).toBe(false);
    }
  });

  it('lists the models largest first, each needing more memory than its file is long', () => {
    const needs = CATALOGUE.map((entry) => entry.minMemoryBytes);
    expect(needs).toEqual([...needs].sort((a, b) => b - a));
    for (const entry of CATALOGUE) {
      expect(entry.minMemoryBytes, entry.id).toBeGreaterThan(entry.sizeBytes);
    }
  });

  it('leaves a copy that somebody changed to the person alone, and says of it what it is and whose', () => {
    const changed = CATALOGUE.filter((entry) => entry.publisher !== 'Google');
    expect(changed.map((entry) => entry.id)).toEqual(['gemma-4-e4b-heretic']);
    for (const entry of changed) {
      expect(isAutoPick(entry), entry.id).toBe(false);
      expect(entry.note, entry.id).toMatch(/^A changed copy of /);
      expect(entry.note, entry.id).toContain(
        `Made by ${entry.publisher}, not by Google or by Oriel.`,
      );
      // Its name is its own: nobody reads it as the model it was made from.
      expect(entry.name, entry.id).not.toMatch(/gemma/i);
    }
    // What its first maker gives is what its name says: Oriel may pick it, and there is nothing to say of it.
    const own = CATALOGUE.filter((entry) => entry.publisher === 'Google');
    expect(own.map((entry) => entry.id)).toEqual(['gemma-4-e4b', 'gemma-4-e2b']);
    for (const entry of own) {
      expect(isAutoPick(entry), entry.id).toBe(true);
      expect(entry.note, entry.id).toBeUndefined();
    }
  });

  it('puts the changed copy after the model it was made from, and asks as much memory for it', () => {
    const ids = CATALOGUE.map((entry) => entry.id);
    expect(ids.indexOf('gemma-4-e4b-heretic')).toBe(ids.indexOf('gemma-4-e4b') + 1);
    const [first, copy] = CATALOGUE.slice(ids.indexOf('gemma-4-e4b'));
    expect(copy?.minMemoryBytes).toBe(first?.minMemoryBytes);
    expect(copy?.format).toBe(first?.format);
    expect(copy?.contextTokens).toBe(first?.contextTokens);
  });
});

describe('offeredModels', () => {
  const large = model('large', 13 * GIB);
  const small = model('small', 7 * GIB);
  const list = [large, small];

  it('offers every model the computer has room for, in the order of the list', () => {
    expect(offeredModels(48 * GIB, list)).toEqual([large, small]);
    expect(offeredModels(13 * GIB, list)).toEqual([large, small]);
    expect(offeredModels(13 * GIB - 1, list)).toEqual([small]);
    expect(offeredModels(7 * GIB, list)).toEqual([small]);
    expect(offeredModels(48 * GIB, [small, large])).toEqual([small, large]);
  });

  it('offers nothing to a computer with too little memory, or with none that can be counted', () => {
    expect(offeredModels(7 * GIB - 1, list)).toEqual([]);
    expect(offeredModels(0, list)).toEqual([]);
    expect(offeredModels(Number.NaN, list)).toEqual([]);
    expect(offeredModels(Number.POSITIVE_INFINITY, list)).toEqual([]);
    expect(offeredModels(48 * GIB, [])).toEqual([]);
    expect(offeredModels(Number.NaN, list, [shipped('shipped-light', 1)])).toEqual([]);
  });

  it('offers what came with Oriel before anything that would have to be fetched', () => {
    const heavy = shipped('shipped-heavy', 13 * GIB);
    const light = shipped('shipped-light', 7 * GIB);
    expect(offeredModels(48 * GIB, list, [heavy, light])).toEqual([heavy, light, large, small]);
    // In the order the package listed them, whichever is the larger.
    expect(offeredModels(48 * GIB, list, [light, heavy])).toEqual([light, heavy, large, small]);
    expect(offeredModels(8 * GIB, list, [heavy, light])).toEqual([light, small]);
    expect(offeredModels(4 * GIB, list, [heavy, light])).toEqual([]);
    expect(offeredModels(8 * GIB, [], [light])).toEqual([light]);
  });

  it('offers a model once that came with Oriel and is in the catalogue too: the file that is there', () => {
    const here = shipped('large', 13 * GIB);
    expect(offeredModels(48 * GIB, list, [here])).toEqual([here, small]);
    // A computer too small for it is offered neither of the two.
    expect(offeredModels(8 * GIB, list, [here])).toEqual([small]);
  });

  it('offers a model that only the person may pick like any other', () => {
    const asked: CatalogueModel = { ...model('asked', 7 * GIB), pick: 'chosen' };
    expect(offeredModels(48 * GIB, [asked, ...list])).toEqual([asked, large, small]);
  });
});

describe('pickModel', () => {
  const large = model('large', 13 * GIB);
  const small = model('small', 7 * GIB);
  const list = [large, small];
  const picked = (
    memory: number,
    catalogue?: readonly CatalogueModel[],
    packaged?: readonly ShippedModel[],
  ): string | undefined => pickModel(offeredModels(memory, catalogue, packaged))?.id;

  it('picks the first model the computer is offered', () => {
    expect(pickModel(list)).toBe(large);
    expect(pickModel([small, large])).toBe(small);
    expect(pickModel([])).toBeNull();
  });

  it('picks the largest model the computer has room for', () => {
    expect(picked(48 * GIB, list)).toBe('large');
    expect(picked(13 * GIB, list)).toBe('large');
    expect(picked(13 * GIB - 1, list)).toBe('small');
    expect(picked(7 * GIB, list)).toBe('small');
    expect(picked(7 * GIB - 1, list)).toBeUndefined();
  });

  it('picks what came with Oriel before anything that would have to be fetched', () => {
    const heavy = shipped('shipped-heavy', 13 * GIB);
    const light = shipped('shipped-light', 7 * GIB);
    expect(picked(48 * GIB, list, [heavy, light])).toBe('shipped-heavy');
    expect(picked(48 * GIB, list, [light, heavy])).toBe('shipped-light');
    expect(picked(8 * GIB, list, [heavy, light])).toBe('shipped-light');
    // A computer too small for what came with Oriel still gets a model it can fetch.
    expect(picked(8 * GIB, list, [heavy])).toBe('small');
  });

  it('never picks a model that is the person’s alone to pick', () => {
    const asked: CatalogueModel = { ...model('asked', 7 * GIB), pick: 'chosen' };
    const packaged: ShippedModel = { ...shipped('packaged', 7 * GIB), pick: 'chosen' };
    expect(isAutoPick(asked)).toBe(false);
    expect(isAutoPick(large)).toBe(true);
    expect(isAutoPick({ ...large, pick: 'auto' })).toBe(true);
    expect(pickModel([asked, large, small])).toBe(large);
    expect(pickModel([asked])).toBeNull();
    // Not when it is the largest the computer has room for, and not when its file is there already.
    expect(picked(48 * GIB, [asked, ...list], [packaged])).toBe('large');
    expect(picked(8 * GIB, [asked], [packaged])).toBeUndefined();
  });

  it('picks the models Oriel is built with for the computers they are meant for', () => {
    // What the system reports for a computer sold with 16 GB, with 8 GB, and with 4 GB.
    expect(picked(16 * GIB)).toBe('gemma-4-e4b');
    expect(picked(13.9 * GIB)).toBe('gemma-4-e4b');
    expect(picked(8 * GIB)).toBe('gemma-4-e2b');
    expect(picked(7.2 * GIB)).toBe('gemma-4-e2b');
    expect(picked(4 * GIB)).toBeUndefined();
  });

  it('offers the changed copy to a computer with room for it, and picks it for none', () => {
    const offered = (memory: number): string[] => offeredModels(memory).map((entry) => entry.id);
    expect(offered(16 * GIB)).toEqual(['gemma-4-e4b', 'gemma-4-e4b-heretic', 'gemma-4-e2b']);
    expect(offered(13 * GIB - 1)).toEqual(['gemma-4-e2b']);
    expect(offered(8 * GIB)).toEqual(['gemma-4-e2b']);
    for (const memory of [4, 7, 7.2, 8, 12.9, 13, 13.9, 16, 24, 32, 48, 64, 128, 512]) {
      expect(picked(memory * GIB), `${memory} GiB`).not.toBe('gemma-4-e4b-heretic');
    }
    // Not even where nothing else is left to pick.
    const alone = CATALOGUE.filter((entry) => entry.id === 'gemma-4-e4b-heretic');
    expect(offeredModels(48 * GIB, alone)).toEqual(alone);
    expect(picked(48 * GIB, alone)).toBeUndefined();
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
      origin: 'fetched',
      source: 'models.example',
      note: null,
    });
  });

  it('names no source for a model that came with Oriel', () => {
    expect(describeModel(shipped('large', GIB))).toEqual({
      id: 'large',
      name: 'large',
      publisher: 'Fieldwork',
      licence: 'Apache License 2.0',
      sizeBytes: 1024,
      origin: 'shipped',
      source: null,
      note: null,
    });
  });

  it('passes on what the list says a person should know of a model, of either kind', () => {
    const note = 'A changed copy of Fieldwork Large. Made by somebody else.';
    expect(describeModel({ ...model('large', GIB), note }).note).toBe(note);
    expect(describeModel({ ...shipped('large', GIB), note }).note).toBe(note);
    // Who may pick a model is not the window UI's business: the slice says which one Oriel picks.
    expect(describeModel({ ...model('large', GIB), pick: 'chosen' })).toEqual(
      describeModel(model('large', GIB)),
    );
  });

  it('tells a model to fetch from one that came with Oriel by its address alone', () => {
    expect(isFetched(model('large', GIB))).toBe(true);
    expect(isShipped(model('large', GIB))).toBe(false);
    expect(isFetched(shipped('large', GIB))).toBe(false);
    expect(isShipped(shipped('large', GIB))).toBe(true);
  });

  it('says of a file the person added its name and its size, and nothing a file could claim', () => {
    expect(describeModel(ADDED)).toEqual({
      id: 'own-0123abcd',
      name: 'my-model.gguf',
      publisher: '',
      licence: '',
      sizeBytes: 4096,
      origin: 'added',
      source: null,
      note: null,
    });
  });

  it('takes a file the person added for neither a model to fetch nor one that came with Oriel', () => {
    expect(isAdded(ADDED)).toBe(true);
    expect(isFetched(ADDED)).toBe(false);
    expect(isShipped(ADDED)).toBe(false);
    expect(isAdded(model('large', GIB))).toBe(false);
    expect(isAdded(shipped('large', GIB))).toBe(false);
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
      { format: 'llama3' },
      { contextTokens: 0 },
      { contextTokens: 2 ** 21 },
    ];
    for (const change of wrong) {
      expect(readCatalogue([entry(change)]), JSON.stringify(change)).toBeNull();
    }
    expect(readCatalogue([entry(), 'second'])).toBeNull();
    expect(readCatalogue([[entry()]])).toBeNull();
  });

  it('reads who may pick a model, and takes a model that does not say for one Oriel may pick', () => {
    const asked = readCatalogue([entry({ pick: 'chosen' })]);
    expect(asked?.[0]?.pick).toBe('chosen');
    expect(asked?.[0] && isAutoPick(asked[0])).toBe(false);
    // `auto` is what an entry without the field is, and is read as one.
    expect(readCatalogue([entry({ pick: 'auto' })])).toEqual([entry()]);
    const plain = readCatalogue([entry()])?.[0];
    expect(plain && 'pick' in plain).toBe(false);
    for (const pick of ['Chosen', 'person', '', 1, true, null, undefined, ['chosen']]) {
      expect(readCatalogue([entry({ pick })]), JSON.stringify(pick)).toBeNull();
    }
  });

  it('reads what a person should know of a model, as text of a sentence or two', () => {
    const note = 'A changed copy of Fieldwork Small. Made by somebody else.';
    expect(readCatalogue([entry({ note })])?.[0]?.note).toBe(note);
    expect(readCatalogue([entry({ note: 'n'.repeat(400) })])).toHaveLength(1);
    const plain = readCatalogue([entry()])?.[0];
    expect(plain && 'note' in plain).toBe(false);
    const refused: readonly unknown[] = [
      '',
      '   ',
      'n'.repeat(401),
      'one line\nand another',
      'a tab\there',
      'ends in a bell\u0007',
      7,
      true,
      null,
      undefined,
      ['A note.'],
      { text: 'A note.' },
    ];
    for (const claimed of refused) {
      expect(readCatalogue([entry({ note: claimed })]), JSON.stringify(claimed)).toBeNull();
    }
  });

  it('takes no entry that is named as the files a person adds are: those names are theirs', () => {
    expect(readCatalogue([entry({ id: 'own-0123abcd' })])).toBeNull();
    expect(readCatalogue([entry({ file: 'own-0123abcd.gguf' })])).toBeNull();
    // A name that only begins alike is any model's.
    for (const id of ['own-0123abc', 'own-0123abcde', 'own-0123abcg', 'owned-0123abcd', 'own']) {
      expect(readCatalogue([entry({ id })]), id).toHaveLength(1);
      expect(readCatalogue([entry({ file: `${id}.gguf` })]), id).toHaveLength(1);
    }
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

  it('reads who may pick a model that came with Oriel, as a catalogue does', () => {
    expect(readShipped([entry({ pick: 'chosen' })])).toEqual([entry({ pick: 'chosen' })]);
    expect(readShipped([entry({ pick: 'auto' })])).toEqual([entry()]);
    expect(readShipped([entry({ pick: 'anyone' })])).toBeNull();
    expect(readShipped([entry({ pick: undefined })])).toBeNull();
  });

  it('reads what a person should know of a model that came with Oriel, as a catalogue does', () => {
    const note = 'A changed copy of the stories model.';
    expect(readShipped([entry({ note })])).toEqual([entry({ note })]);
    expect(readShipped([entry({ note: '' })])).toBeNull();
    expect(readShipped([entry({ note: 'n'.repeat(401) })])).toBeNull();
    expect(readShipped([entry({ note: undefined })])).toBeNull();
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
      { format: 'llama3' },
      { contextTokens: 0 },
      { extra: true },
    ];
    for (const change of wrong) {
      expect(readShipped([entry(change)]), JSON.stringify(change)).toBeNull();
    }
    const { sha256: _dropped, ...missing } = entry();
    expect(readShipped([missing])).toBeNull();
  });

  it('takes no model that is named as the files a person adds are', () => {
    expect(readShipped([entry({ id: 'own-0123abcd' })])).toBeNull();
    expect(readShipped([entry({ file: 'own-0123abcd.gguf' })])).toBeNull();
    expect(readShipped([entry({ id: 'own-0123abc', file: 'own-0123abc.gguf' })])).toHaveLength(1);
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

describe('isOwnId and isOwnFileName', () => {
  it('know the id of a file a person added, and the name of its copy, by their whole shape', () => {
    for (const id of ['own-0123abcd', 'own-00000000', 'own-ffffffff', 'own-9a8b7c6d']) {
      expect(isOwnId(id), id).toBe(true);
      expect(isModelId(id), id).toBe(true);
      expect(isOwnFileName(`${id}.gguf`), id).toBe(true);
      expect(isPlainFileName(`${id}.gguf`), id).toBe(true);
    }
    const others = [
      '',
      'own-',
      'own-0123abc',
      'own-0123abcde',
      'own-0123abcg',
      'own-0123ABCD',
      'Own-0123abcd',
      ' own-0123abcd',
      'own-0123abcd ',
      'own-0123abcd\n',
      'x-own-0123abcd',
      'own_0123abcd',
    ];
    for (const id of others) {
      expect(isOwnId(id), JSON.stringify(id)).toBe(false);
      expect(isOwnFileName(`${id}.gguf`), JSON.stringify(id)).toBe(false);
    }
    for (const name of [
      'own-0123abcd',
      'own-0123abcd.gguf.part',
      'own-0123abcd.GGUF',
      'own-0123abcd.gguf ',
      'own-0123abcd.bin',
      'own-0123abcd..gguf',
      '.gguf',
    ]) {
      expect(isOwnFileName(name), name).toBe(false);
    }
  });
});

describe('isCheckModel', () => {
  const e4b = CATALOGUE.find((each) => each.id === 'gemma-4-e4b');
  const heretic = CATALOGUE.find((each) => each.id === 'gemma-4-e4b-heretic');
  const e2b = CATALOGUE.find((each) => each.id === 'gemma-4-e2b');
  if (!e4b || !heretic || !e2b) {
    throw new Error('the catalogue lists E4B, E4B Heretic and E2B');
  }

  it('is Google’s Gemma 4 E4B or E2B as Oriel’s catalogue pins it', () => {
    expect(isCheckModel(e4b, CATALOGUE)).toBe(true);
    // E2B's tokenizer is E4B's, byte for byte.
    expect(isCheckModel(e2b, CATALOGUE)).toBe(true);
  });

  it('is no model when none is in use', () => {
    expect(isCheckModel(null, CATALOGUE)).toBe(false);
  });

  it('is never E4B Heretic', () => {
    expect(isCheckModel(heretic, CATALOGUE)).toBe(false);
    expect(isCheckModel({ ...heretic, pick: 'auto' }, CATALOGUE)).toBe(false);
  });

  it('is never a file the person added, whatever it says of itself', () => {
    expect(isCheckModel(ADDED, CATALOGUE)).toBe(false);
    expect(isCheckModel({ ...ADDED, id: 'gemma-4-e4b', format: 'gemma4' }, CATALOGUE)).toBe(false);
    // Not even one whose record held every field of E4B's entry, its address and its pin included.
    const forged = { ...e4b, origin: 'added' as const };
    expect(isCheckModel(forged, CATALOGUE)).toBe(false);
  });

  it('is no model of another id, whatever pins it', () => {
    const other = model('fixture-small', 1);
    expect(isCheckModel(other, [other])).toBe(false);
  });

  it('is never a model that came with a package, even under E4B’s id and hash', () => {
    const { url: _fetched, ...came } = e4b;
    expect(isShipped(came)).toBe(true);
    expect(isCheckModel(came, CATALOGUE)).toBe(false);
  });

  it('is never an entry with E4B’s or E2B’s id and another hash than the catalogue pins', () => {
    expect(isCheckModel({ ...e4b, sha256: 'b'.repeat(64) }, CATALOGUE)).toBe(false);
    expect(isCheckModel({ ...e2b, sha256: e4b.sha256 }, CATALOGUE)).toBe(false);
  });

  it('is an entry of the tests’ catalogue under E4B’s id only by that catalogue’s own pin', () => {
    const fixture: CatalogueModel = { ...model('gemma-4-e4b', 1), sha256: 'c'.repeat(64) };
    expect(isCheckModel(fixture, [fixture])).toBe(true);
    // Against Oriel's own catalogue it is not E4B: the hash is not the one pinned there.
    expect(isCheckModel(fixture, CATALOGUE)).toBe(false);
    expect(isCheckModel(e4b, [fixture])).toBe(false);
    // A catalogue that does not list the id pins nothing.
    expect(isCheckModel(e4b, [model('fixture-small', 1)])).toBe(false);
  });

  it('is never a model in another format, or one only the person may pick', () => {
    expect(isCheckModel({ ...e4b, format: 'chatml' }, CATALOGUE)).toBe(false);
    const chosen: CatalogueModel = { ...e4b, pick: 'chosen' };
    expect(isCheckModel(chosen, CATALOGUE)).toBe(false);
    expect(isCheckModel(e4b, [chosen])).toBe(false);
    expect(isCheckModel(e4b, [{ ...e4b, format: 'chatml' }])).toBe(false);
  });
});
