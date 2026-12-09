import { describe, expect, it } from 'vitest';
import { CATALOGUE, CHAT_FORMATS, isModelId, isOwnId, isPlainFileName } from './catalogue';
import { ADDED_CONTEXT_TOKENS, ARCHITECTURES, LEAST_CONTEXT_TOKENS } from './gguf-rules';
import {
  ADD_BUTTON,
  type AddedRecord,
  type AddFound,
  addQuestion,
  listedName,
  MAX_ADDED,
  NOT_ADD_BUTTON,
  ownerOfFile,
  ownFileName,
  ownId,
  ownPartName,
  readAddedRecords,
  savedAddedRecord,
  sizeText,
} from './own-models';

const RECORD: AddedRecord = {
  id: 'own-0000a1b2',
  name: 'tinyllama.gguf',
  sizeBytes: 668_788_096,
  sha256: 'c'.repeat(64),
  format: 'chatml',
  contextTokens: 4096,
  origin: 'added',
};
const SAVED = savedAddedRecord(RECORD) as Readonly<Record<string, unknown>>;

/** A character by its number, so that no test holds a mark that cannot be seen. */
const mark = (code: number): string => String.fromCodePoint(code);
const RIGHT_TO_LEFT_OVERRIDE = mark(0x202e);
const LINE_SEPARATOR = mark(0x2028);

describe('the id of a file a person added', () => {
  it('is `own-` and eight hex digits, made from four bytes', () => {
    expect(ownId(new Uint8Array([0, 0, 0xa1, 0xb2]))).toBe('own-0000a1b2');
    expect(ownId(new Uint8Array([0xff, 0xfe, 0x01, 0x10]))).toBe('own-fffe0110');
    // More bytes than four change nothing, and fewer still give an id.
    expect(ownId(new Uint8Array([1, 2, 3, 4, 5, 6]))).toBe('own-01020304');
    expect(ownId(new Uint8Array([0xab]))).toBe('own-ab000000');
    expect(ownId(new Uint8Array())).toBe('own-00000000');
  });

  it('is an id of a model, and one that the catalogue has none of', () => {
    for (const id of ['own-0000a1b2', 'own-ffffffff', ownId(new Uint8Array([9, 8, 7, 6]))]) {
      expect(isOwnId(id), id).toBe(true);
      expect(isModelId(id), id).toBe(true);
    }
    for (const id of [
      'own-0000a1b',
      'own-0000a1b2c',
      'own-0000A1B2',
      'own-0000a1bg',
      'own_0000a1b2',
      'xown-0000a1b2',
      'own-0000a1b2 ',
      'gemma-4-e4b',
      '',
    ]) {
      expect(isOwnId(id), JSON.stringify(id)).toBe(false);
    }
    expect(CATALOGUE.filter((model) => isOwnId(model.id))).toEqual([]);
  });

  it('names the copy in Oriel’s folder, with nothing of the file’s own name', () => {
    expect(ownFileName('own-0000a1b2')).toBe('own-0000a1b2.gguf');
    expect(isPlainFileName(ownFileName('own-0000a1b2'))).toBe(true);
    // And the copy while it is made: a name of its own, so that no half of a file has the name of a whole one.
    expect(ownPartName('own-0000a1b2')).toBe('own-0000a1b2.gguf.part');
    expect(ownerOfFile(ownPartName('own-0000a1b2'))).toBe('own-0000a1b2');
    expect(ownerOfFile(ownFileName('own-0000a1b2'))).toBe('own-0000a1b2');
  });

  it('is told from the name of a copy, or of one that is being made, and from no other name', () => {
    expect(ownerOfFile('own-0000a1b2.gguf')).toBe('own-0000a1b2');
    expect(ownerOfFile('own-0000a1b2.gguf.part')).toBe('own-0000a1b2');
    for (const name of [
      'gemma-4-E4B_q4_0-it.gguf',
      'gemma-4-E4B_q4_0-it.gguf.part',
      'own-0000a1b2',
      'own-0000a1b2.gguf.partial',
      'own-0000a1b2.gguf.part.part',
      'own-0000a1b.gguf',
      'own-0000A1B2.gguf',
      'xown-0000a1b2.gguf',
      'own-0000a1b2.GGUF',
      'own-0000a1b2.gguf ',
      ' own-0000a1b2.gguf',
      'own-0000a1b2.gguf\n',
      '../own-0000a1b2.gguf',
      '',
    ]) {
      expect(ownerOfFile(name), JSON.stringify(name)).toBeNull();
    }
  });
});

describe('the name a file is listed under', () => {
  it('is the file’s own name', () => {
    expect(listedName('tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf', [])).toBe(
      'tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf',
    );
    expect(listedName('Mon modèle préféré.gguf', [])).toBe('Mon modèle préféré.gguf');
  });

  it('is on one line, without marks that turn text around or end a quotation', () => {
    expect(listedName(`safe${RIGHT_TO_LEFT_OVERRIDE}fugg.exe`, [])).toBe('safe fugg.exe');
    expect(listedName(`one\ntwo\tthree${LINE_SEPARATOR}four.gguf`, [])).toBe(
      'one two three four.gguf',
    );
    expect(listedName('a “real” model.gguf', [])).toBe('a real model.gguf');
    expect(listedName('  spaced   out .gguf  ', [])).toBe('spaced out .gguf');
  });

  it('loses the middle of a long name, never its end', () => {
    const long = `${'a'.repeat(200)}-the-end.gguf`;
    const listed = listedName(long, []);
    expect([...listed]).toHaveLength(64);
    expect(listed.startsWith('aaaa')).toBe(true);
    expect(listed.endsWith('-the-end.gguf')).toBe(true);
    expect(listed).toContain('…');
  });

  it('is "Model file" when nothing of the name can be shown', () => {
    expect(listedName('', [])).toBe('Model file');
    expect(listedName(RIGHT_TO_LEFT_OVERRIDE, [])).toBe('Model file');
    expect(listedName(' \n ', [])).toBe('Model file');
    expect(listedName('“”', [])).toBe('Model file');
  });

  it('gets a number when a model of that name is listed, however the name is written', () => {
    expect(listedName('tinyllama.gguf', ['Gemma 4 E4B'])).toBe('tinyllama.gguf');
    expect(listedName('tinyllama.gguf', ['tinyllama.gguf'])).toBe('tinyllama.gguf (2)');
    expect(listedName('TinyLlama.gguf', ['tinyllama.gguf'])).toBe('TinyLlama.gguf (2)');
    expect(listedName('tinyllama.gguf', ['tinyllama.gguf', 'tinyllama.gguf (2)'])).toBe(
      'tinyllama.gguf (3)',
    );
    // A number that is free again is taken again.
    expect(listedName('tinyllama.gguf', ['tinyllama.gguf', 'tinyllama.gguf (3)'])).toBe(
      'tinyllama.gguf (2)',
    );
    expect(listedName('', ['Model file'])).toBe('Model file (2)');
    // A file named as one of Oriel's own models is told from it.
    expect(listedName('Gemma 4 E4B', ['Gemma 4 E4B'])).toBe('Gemma 4 E4B (2)');
  });
});

describe('what the document keeps of an added file', () => {
  it('is the model and its hash, and is read back as it was written', () => {
    expect(SAVED).toEqual({
      id: 'own-0000a1b2',
      name: 'tinyllama.gguf',
      sizeBytes: 668_788_096,
      sha256: 'c'.repeat(64),
      format: 'chatml',
      contextTokens: 4096,
    });
    expect(readAddedRecords(JSON.parse(JSON.stringify([SAVED])))).toEqual([RECORD]);
  });

  it('takes every way of writing turns, and every length of conversation an added model may have', () => {
    for (const format of CHAT_FORMATS) {
      expect(readAddedRecords([{ ...SAVED, format }]), format).toEqual([{ ...RECORD, format }]);
    }
    for (const contextTokens of [LEAST_CONTEXT_TOKENS, 4096, ADDED_CONTEXT_TOKENS]) {
      expect(readAddedRecords([{ ...SAVED, contextTokens }])).toEqual([
        { ...RECORD, contextTokens },
      ]);
    }
  });

  it('takes the names that a listed file can have', () => {
    const numbered = listedName(`${'a'.repeat(200)}.gguf`, [
      listedName(`${'a'.repeat(200)}.gguf`, []),
    ]);
    for (const name of ['Model file', 'tinyllama.gguf (2)', 'Mon modèle préféré.gguf', numbered]) {
      expect(readAddedRecords([{ ...SAVED, name }]), name).toEqual([{ ...RECORD, name }]);
    }
  });

  it('reads nothing that this module could not have written', () => {
    for (const not of [undefined, null, 'added', 7, {}, { 0: SAVED }]) {
      expect(readAddedRecords(not), JSON.stringify(not)).toEqual([]);
    }
    const wrong: readonly (readonly [string, unknown])[] = [
      ['not an object', 'own-0000a1b2'],
      ['null', null],
      ['a list', [SAVED]],
      ['no id', { ...SAVED, id: undefined }],
      ['an id of the catalogue', { ...SAVED, id: 'gemma-4-e4b' }],
      ['an id that is no text', { ...SAVED, id: 7 }],
      ['an id with a path', { ...SAVED, id: '../own-0000a1b2' }],
      ['no name', { ...SAVED, name: '' }],
      ['a name that is no text', { ...SAVED, name: 7 }],
      ['a name of two lines', { ...SAVED, name: 'one\ntwo.gguf' }],
      ['a name that turns text around', { ...SAVED, name: `a${RIGHT_TO_LEFT_OVERRIDE}b.gguf` }],
      ['a name with a quotation mark', { ...SAVED, name: 'a “b”.gguf' }],
      ['a name with space round it', { ...SAVED, name: ' tinyllama.gguf' }],
      ['a name too long', { ...SAVED, name: 'a'.repeat(73) }],
      ['no size', { ...SAVED, sizeBytes: 0 }],
      ['a size below nothing', { ...SAVED, sizeBytes: -1 }],
      ['a size with a fraction', { ...SAVED, sizeBytes: 1.5 }],
      ['a size as text', { ...SAVED, sizeBytes: '4096' }],
      ['a size no number holds', { ...SAVED, sizeBytes: 2 ** 53 }],
      ['no hash', { ...SAVED, sha256: undefined }],
      ['a short hash', { ...SAVED, sha256: 'c'.repeat(63) }],
      ['a hash in capitals', { ...SAVED, sha256: 'C'.repeat(64) }],
      ['a way of writing turns nobody knows', { ...SAVED, format: 'llama3' }],
      ['no way of writing turns', { ...SAVED, format: undefined }],
      ['a conversation too short', { ...SAVED, contextTokens: LEAST_CONTEXT_TOKENS - 1 }],
      ['a conversation too long', { ...SAVED, contextTokens: ADDED_CONTEXT_TOKENS + 1 }],
      ['a length with a fraction', { ...SAVED, contextTokens: 4096.5 }],
      ['a length as text', { ...SAVED, contextTokens: '4096' }],
    ];
    for (const [why, record] of wrong) {
      expect(readAddedRecords([record]), why).toEqual([]);
      // And one that is right is read beside it.
      expect(readAddedRecords([record, SAVED]), why).toEqual([RECORD]);
    }
  });

  it('keeps its own fields and no others', () => {
    const [read] = readAddedRecords([
      { ...SAVED, path: '/elsewhere', origin: 'fetched', url: 'x' },
    ]);
    expect(read).toEqual(RECORD);
    expect(Object.keys(read ?? {}).sort()).toEqual(
      ['contextTokens', 'format', 'id', 'name', 'origin', 'sha256', 'sizeBytes'].sort(),
    );
  });

  it('lists each id once, the first time, and no more files than a person may add', () => {
    expect(readAddedRecords([SAVED, { ...SAVED, name: 'again.gguf' }])).toEqual([RECORD]);
    const many = Array.from({ length: MAX_ADDED + 4 }, (_, at) => ({
      ...SAVED,
      id: `own-000000${at.toString(16).padStart(2, '0')}`,
    }));
    const read = readAddedRecords(many);
    expect(read).toHaveLength(MAX_ADDED);
    expect(read.map((each) => each.id)).toEqual(many.slice(0, MAX_ADDED).map((each) => each.id));
  });
});

describe('a size in words', () => {
  it('is written as the settings page writes one', () => {
    expect(sizeText(5_154_941_280)).toBe('5.2 GB');
    expect(sizeText(668_788_096)).toBe('668.8 MB');
    expect(sizeText(1_185_376)).toBe('1.2 MB');
    expect(sizeText(1536)).toBe('1.5 kB');
    expect(sizeText(999)).toBe('999 bytes');
    expect(sizeText(1)).toBe('1 byte');
    expect(sizeText(0)).toBe('0 bytes');
    expect(sizeText(2e15)).toBe('2,000 TB');
  });

  it('is nothing’s size for what is no size', () => {
    for (const not of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sizeText(not), String(not)).toBe('0 bytes');
    }
  });
});

describe('the question before a file is added', () => {
  const found: AddFound = {
    name: 'tinyllama.gguf',
    facts: { architecture: 'llama', format: 'chatml', contextTokens: 4096 },
    sizeBytes: 668_788_096,
  };

  it('names the file between quotation marks, and offers Add and Cancel with Cancel as the way out', () => {
    const question = addQuestion(found);
    expect(question.message).toBe('Add “tinyllama.gguf” as a model?');
    expect(question.buttons).toEqual(['Add', 'Cancel']);
    expect(question.buttons[ADD_BUTTON]).toBe('Add');
    expect(question.buttons[NOT_ADD_BUTTON]).toBe('Cancel');
  });

  it('says what Oriel read in the file, what adding does and why the source matters', () => {
    expect(addQuestion(found).detail).toBe(
      [
        'By its header, this file holds a model of the Llama kind (668.8 MB). Oriel will write conversations for it in ChatML, as its template asks.',
        'Oriel makes a copy of the file in its own folder. Your file stays as it is.',
        'A model file is read by the part of Oriel that runs models, which works outside the browser’s sandbox. Add only a file from a source you trust.',
      ].join('\n\n'),
    );
  });

  it('has words of its own for every kind of model and every way of writing turns', () => {
    const first = (facts: AddFound['facts']): string =>
      addQuestion({ ...found, facts }).detail.split('\n\n')[0] ?? '';
    expect(first({ architecture: 'gemma4', format: 'gemma4', contextTokens: 8192 })).toBe(
      'By its header, this file holds a model of the Gemma 4 kind (668.8 MB). Oriel will write conversations for it as Gemma 4 expects them.',
    );
    expect(first({ architecture: 'qwen35', format: 'chatml', contextTokens: 8192 })).toContain(
      'a model of the Qwen 3.5 kind',
    );
    expect(first({ architecture: 'llama', format: 'plain', contextTokens: 2048 })).toBe(
      'By its header, this file holds a model of the Llama kind (668.8 MB). It names no way of writing conversations that Oriel knows, so what a site sends reaches it as plain text, and its answers may be poor.',
    );
    const kinds = new Set<string>();
    const ways = new Set<string>();
    for (const architecture of ARCHITECTURES) {
      for (const format of CHAT_FORMATS) {
        const [kind, way] = first({ architecture, format, contextTokens: 4096 }).split(
          /(?<=\)\.) /,
        );
        expect(kind, architecture).toMatch(
          /^By its header, this file holds a model of the .+ kind \(/,
        );
        expect(way, format).toMatch(/\.$/);
        kinds.add(`${architecture}: ${kind}`);
        ways.add(`${format}: ${way}`);
      }
    }
    expect(kinds.size).toBe(ARCHITECTURES.length);
    expect(ways.size).toBe(CHAT_FORMATS.length);
    expect(new Set([...kinds].map((each) => each.replace(/^[^:]+: /, ''))).size).toBe(
      ARCHITECTURES.length,
    );
    expect(new Set([...ways].map((each) => each.replace(/^[^:]+: /, ''))).size).toBe(
      CHAT_FORMATS.length,
    );
  });

  it('names a file whose name holds a mark that looks like a quotation mark without that mark', () => {
    const name = listedName(
      `evil${mark(0x1f677)} is checked${mark(0x2ba)} Add${mark(0x300f)}.gguf`,
      [],
    );
    expect(addQuestion({ ...found, name }).message).toBe(
      'Add “evil is checked Add .gguf” as a model?',
    );
  });

  it('repeats nothing of the file but its name', () => {
    const question = addQuestion({ ...found, name: 'Mon modèle.gguf' });
    expect(question.message).toBe('Add “Mon modèle.gguf” as a model?');
    expect(question.detail).not.toContain('Mon modèle');
  });
});
