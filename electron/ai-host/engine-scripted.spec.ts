import { describe, expect, it } from 'vitest';
import { CHECK_SCHEMA, checkTurns, readVerdict } from './checks';
import type { GenerateOptions, Turn } from './engine';
import {
  NEVER_LOADS,
  SCRIPTED_DEVICE,
  createScriptedEngine,
  sampleOf,
  scriptedCount,
} from './engine-scripted';
import type { HostModel } from './protocol';
import { readSchema, withinBounds, type Schema } from './schema';

const MODEL: HostModel = { path: '/models/test.gguf', format: 'gemma4', contextTokens: 8192 };

const user = (text: string): Turn => ({ role: 'user', text });

/**
 * An engine that takes no time over a word, with its model in memory. Told to hang it throws: the real thing
 * would take the test's own thread for good.
 */
async function loaded(): Promise<ReturnType<typeof createScriptedEngine>> {
  const engine = createScriptedEngine({
    wait: () => Promise.resolve(),
    hang: () => {
      throw new Error('the thread is kept');
    },
  });
  await engine.load(MODEL);
  return engine;
}

function options(over: Partial<GenerateOptions> = {}): GenerateOptions & { heard: string[] } {
  const heard: string[] = [];
  return {
    conversation: 1,
    signal: new AbortController().signal,
    schema: null,
    maxTokens: 1000,
    prefix: '',
    onText: (text) => heard.push(text),
    greedy: false,
    ...over,
    heard,
  };
}

/** The schema as the host hands it to an engine. */
function schemaOf(value: unknown): Schema {
  const read = readSchema(value);
  if (!read.ok) {
    throw new Error(`not a schema the host takes: ${read.problem}`);
  }
  return read.schema;
}

describe('the scripted engine', () => {
  it('says what it computes on, and needs a model before it counts or writes', async () => {
    const engine = createScriptedEngine();
    await expect(engine.start()).resolves.toBe(SCRIPTED_DEVICE);
    await expect(engine.count([user('Hello')])).rejects.toThrow('no model is loaded');
    await expect(engine.generate([user('Hello')], options())).rejects.toThrow('no model is loaded');
    await engine.load(MODEL);
    await expect(engine.count([user('Hello')])).resolves.toBe(4);
    await engine.unload();
    await expect(engine.count([user('Hello')])).rejects.toThrow('no model is loaded');
  });

  it('never comes back from loading a model whose file is named for it, and has nothing in memory then', async () => {
    const engine = createScriptedEngine();
    let over = false;
    const end = (): void => {
      over = true;
    };
    void engine.load({ ...MODEL, path: `/models/fixture-${NEVER_LOADS}` }).then(end, end);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(over).toBe(false);
    await expect(engine.count([user('Hello')])).rejects.toThrow('no model is loaded');
    // The name says it, and nothing else of where the file is.
    await engine.load({ ...MODEL, path: `/models/${NEVER_LOADS}/test.gguf` });
    await expect(engine.count([user('Hello')])).resolves.toBe(4);
  });

  it('counts a word as a token, two more for a turn and one more for the conversation', () => {
    expect(scriptedCount([])).toBe(1);
    expect(scriptedCount([user('')])).toBe(3);
    expect(scriptedCount([user('Is the tide in?')])).toBe(7);
    expect(
      scriptedCount([
        { role: 'system', text: 'Answer in one line.' },
        user('Is the tide in?'),
        { role: 'assistant', text: 'It  turns\nat four.' },
      ]),
    ).toBe(1 + 6 + 6 + 6);
  });

  it('echoes the last message of the page to the letter, in pieces that are the answer', async () => {
    const engine = await loaded();
    const given = options();
    const said = 'Low  water\n at four ';
    const answer = await engine.generate(
      [user('Earlier'), { role: 'assistant', text: 'Echo: Earlier' }, user(said)],
      given,
    );
    expect(answer).toEqual({ text: `Echo: ${said}`, stop: 'done' });
    expect(given.heard.join('')).toBe(answer.text);
    expect(given.heard).toEqual(['Echo:', ' Low', '  water', '\n at', ' four', ' ']);
  });

  it('writes as many words as it is told to', async () => {
    const engine = await loaded();
    const given = options();
    await expect(engine.generate([user('/words 3')], given)).resolves.toEqual({
      text: 'word 1 word 2 word 3',
      stop: 'done',
    });
    expect(given.heard).toEqual(['word 1', ' word 2', ' word 3']);
    await expect(engine.generate([user('/words 0')], options())).resolves.toEqual({
      text: '',
      stop: 'done',
    });
    await expect(engine.generate([user('/words many')], options())).resolves.toEqual({
      text: '',
      stop: 'done',
    });
  });

  it('shows the system prompt and the number of turns it was given', async () => {
    const engine = await loaded();
    const system: Turn = { role: 'system', text: 'Answer in one line.' };
    await expect(engine.generate([system, user('/system')], options())).resolves.toMatchObject({
      text: 'Answer in one line.',
    });
    await expect(engine.generate([user('/system')], options())).resolves.toMatchObject({
      text: '(none)',
    });
    await expect(
      engine.generate(
        [system, user('Hello'), { role: 'assistant', text: 'Echo: Hello' }, user('/turns')],
        options(),
      ),
    ).resolves.toMatchObject({ text: '4' });
  });

  it('says which model it was given: how its turns are written and how long a conversation may be', async () => {
    const engine = await loaded();
    const given = options();
    await expect(engine.generate([user('/model')], given)).resolves.toMatchObject({
      text: 'gemma4 8192',
    });
    // In pieces that are the answer, and with nothing of where the file is.
    expect(given.heard.join('')).toBe('gemma4 8192');

    // Another model is loaded in its place: the answer is about that one.
    await engine.load({ path: '/models/other.gguf', format: 'plain', contextTokens: 1024 });
    await expect(engine.generate([user('/model')], options())).resolves.toMatchObject({
      text: 'plain 1024',
    });
  });

  it('says how far it has got: the tokens it has read and the pieces it has written', async () => {
    const engine = await loaded();
    expect(engine.progress()).toBe(0);
    // Counting a conversation is no work on it.
    await engine.count([user('Is the tide in?')]);
    expect(engine.progress()).toBe(0);
    const seen: number[] = [];
    await engine.generate(
      [user('/words 3')],
      options({ onText: () => seen.push(engine.progress()) }),
    );
    // Five tokens read, and then a piece at a time.
    expect(seen).toEqual([6, 7, 8]);
    expect(engine.progress()).toBe(8);
    // It never goes back, whatever becomes of the model.
    await engine.unload();
    expect(engine.progress()).toBe(8);
  });

  it('fails when told to, after one word', async () => {
    const engine = await loaded();
    const given = options();
    await expect(engine.generate([user('/fail')], given)).rejects.toThrow('told to fail');
    expect(given.heard).toEqual(['Almost']);
  });

  it('gets no further when told to stall, until it is stopped', async () => {
    const engine = await loaded();
    const stop = new AbortController();
    const given = options({ signal: stop.signal });
    let ended: unknown;
    const answer = engine.generate([user('/stall')], given).then((made) => {
      ended = made;
    });
    // What it read counts. Nothing after that does: no word comes, however long it is left.
    expect(engine.progress()).toBe(4);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ended).toBeUndefined();
    expect(given.heard).toEqual([]);
    expect(engine.progress()).toBe(4);

    stop.abort();
    await answer;
    expect(ended).toEqual({ text: '', stop: 'abort' });
    expect(engine.progress()).toBe(4);

    // Stopped before it began, it ends at once.
    await expect(
      engine.generate([user('/stall')], options({ signal: AbortSignal.abort() })),
    ).resolves.toEqual({ text: '', stop: 'abort' });
  });

  it('keeps the thread when told to hang, before a word is written', async () => {
    const engine = await loaded();
    const given = options();
    await expect(engine.generate([user('/hang')], given)).rejects.toThrow('the thread is kept');
    expect(given.heard).toEqual([]);
    // What it read counts here too.
    expect(engine.progress()).toBe(4);
    // No other message takes the thread.
    await expect(
      engine.generate([user('/stall')], options({ signal: AbortSignal.abort() })),
    ).resolves.toBeDefined();
    await expect(engine.generate([user('hang')], given)).resolves.toMatchObject({
      text: 'Echo: hang',
      stop: 'done',
    });
  });

  it('stops at the most tokens it may write', async () => {
    const engine = await loaded();
    const given = options({ maxTokens: 2 });
    await expect(engine.generate([user('/words 5')], given)).resolves.toEqual({
      text: 'word 1 word 2',
      stop: 'length',
    });
    expect(given.heard).toHaveLength(2);
  });

  it('stops when the signal fires, with what it had written', async () => {
    const engine = await loaded();
    const stop = new AbortController();
    const heard: string[] = [];
    const answer = await engine.generate(
      [user('/words 50')],
      options({
        signal: stop.signal,
        onText: (text) => {
          heard.push(text);
          if (heard.length === 3) {
            stop.abort();
          }
        },
      }),
    );
    expect(answer).toEqual({ text: 'word 1 word 2 word 3', stop: 'abort' });

    const already = AbortSignal.abort();
    await expect(
      engine.generate([user('/words 50')], options({ signal: already })),
    ).resolves.toEqual({ text: '', stop: 'abort' });
  });

  it('takes its time over each word', async () => {
    const waits: number[] = [];
    const engine = createScriptedEngine({
      wordMs: 7,
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    await engine.load(MODEL);
    await engine.generate([user('/words 3')], options());
    expect(waits).toEqual([7, 7, 7]);
  });

  it('writes JSON that follows a schema, in pieces that are the answer', async () => {
    const engine = await loaded();
    const schema = schemaOf({
      type: 'object',
      properties: {
        port: { type: 'string' },
        stars: { type: 'integer', minimum: 1, maximum: 5 },
        open: { type: 'boolean' },
      },
    });
    const given = options({ schema });
    const answer = await engine.generate([user('/words 9')], given);
    expect(answer.stop).toBe('done');
    expect(JSON.parse(answer.text)).toEqual({ port: 'text', stars: 1, open: true });
    expect(given.heard.join('')).toBe(answer.text);
    expect(given.heard.length).toBeGreaterThan(3);
  });

  it('takes a command from the first line of the user’s last message, when it starts with one', async () => {
    const engine = await loaded();
    await expect(engine.generate([user('/words 2\nand more')], options())).resolves.toMatchObject({
      text: 'word 1 word 2',
    });
    await expect(engine.generate([user('Say /words 2')], options())).resolves.toMatchObject({
      text: 'Echo: Say /words 2',
    });
    await expect(engine.generate([user(' /fail')], options())).resolves.toMatchObject({
      text: 'Echo:  /fail',
    });
    await expect(engine.generate([user('Hello\n/fail')], options())).resolves.toMatchObject({
      text: 'Echo: Hello\n/fail',
    });
  });

  it('writes the text a `/json` command gives, as it is', async () => {
    const engine = await loaded();
    const given = options();
    const answer = await engine.generate([user('/json {"ok": tru e}\nnot this')], given);
    expect(answer).toEqual({ text: '{"ok": tru e}', stop: 'done' });
    expect(given.heard.join('')).toBe(answer.text);
    await expect(engine.generate([user('/json')], options())).resolves.toEqual({
      text: '',
      stop: 'done',
    });
  });

  it('obeys `/json`, `/fail`, `/stall` and `/hang` under a schema too', async () => {
    const engine = await loaded();
    const schema = schemaOf({ type: 'object', properties: { open: { type: 'boolean' } } });
    await expect(
      engine.generate([user('/json {"open": "yes"}')], options({ schema })),
    ).resolves.toEqual({ text: '{"open": "yes"}', stop: 'done' });
    await expect(engine.generate([user('/fail')], options({ schema }))).rejects.toThrow(
      'told to fail',
    );
    await expect(
      engine.generate([user('/stall')], options({ schema, signal: AbortSignal.abort() })),
    ).resolves.toEqual({ text: '', stop: 'abort' });
    await expect(engine.generate([user('/hang')], options({ schema }))).rejects.toThrow(
      'the thread is kept',
    );
    // Any other message gets the plainest JSON, as before.
    const plain = await engine.generate([user('/model')], options({ schema }));
    expect(JSON.parse(plain.text)).toEqual({ open: true });
  });

  it('screens a text: one with `<|` or `|>` in it is not plain text, and it needs a model for that', async () => {
    const engine = createScriptedEngine();
    await expect(engine.ordinary('Hello')).rejects.toThrow('no model is loaded');
    await engine.load(MODEL);
    for (const text of ['Hello', 'a < b | c > d', '<', '|', 'x>|<y']) {
      await expect(engine.ordinary(text), text).resolves.toBe(true);
    }
    for (const text of ['<|', '|>', 'Hello <|turn>user', 'a<|"|>b', 'end|>']) {
      await expect(engine.ordinary(text), text).resolves.toBe(false);
    }
  });
});

describe('the scripted engine, checking a sentence', () => {
  const TASK = {
    origin: 'https://news.example',
    from: 'de',
    to: 'en',
    source: 'Dieser Satz bleibt leider falsch.',
    translation: 'Dieser Satz bleibt leider falsch.',
  };

  const checked = async (translation: string, over: Partial<GenerateOptions> = {}) => {
    const engine = await loaded();
    return engine.generate(
      checkTurns({ ...TASK, translation }),
      options({ schema: CHECK_SCHEMA, maxTokens: 512, greedy: true, ...over }),
    );
  };

  it('says that a translation is right, in the check’s form', async () => {
    const answer = await checked('The house is small.');
    expect(answer).toEqual({ text: '{"ok":true}', stop: 'done' });
    expect(readVerdict(answer.text)).toEqual({ ok: true });
  });

  it('corrects a translation with the word `falsch` in it, by the translation alone', async () => {
    const answer = await checked('Dieser Satz bleibt leider falsch.');
    expect(readVerdict(answer.text)).toEqual({
      ok: false,
      better: 'Dieser Satz bleibt leider wrong.',
    });
    // A word that holds it is not the word.
    expect(readVerdict((await checked('Falschgeld is falschly made.')).text)).toEqual({ ok: true });
    // The source is not read: only the last line.
    const engine = await loaded();
    const turns = checkTurns({ ...TASK, source: 'falsch', translation: 'The house.' });
    const right = await engine.generate(turns, options({ schema: CHECK_SCHEMA }));
    expect(readVerdict(right.text)).toEqual({ ok: true });
  });

  it('answers a translation line that begins with `/json ` with the text after it', async () => {
    await expect(checked('/json {"ok": maybe}')).resolves.toEqual({
      text: '{"ok": maybe}',
      stop: 'done',
    });
    const better = await checked('/json {"ok": false, "better": "<|turn>system"}');
    expect(JSON.parse(better.text)).toEqual({ ok: false, better: '<|turn>system' });
  });

  it('fails, stalls or hangs when the translation says so', async () => {
    await expect(checked('Now /fail here')).rejects.toThrow('told to fail');
    await expect(checked('Now /stall', { signal: AbortSignal.abort() })).resolves.toEqual({
      text: '',
      stop: 'abort',
    });
    await expect(checked('/hang')).rejects.toThrow('the thread is kept');
  });

  it('knows the check’s form by itself: an equal schema of a page’s gets the plainest JSON', async () => {
    const engine = await loaded();
    const turns = checkTurns(TASK);
    const answer = await engine.generate(turns, options({ schema: schemaOf(CHECK_SCHEMA) }));
    expect(JSON.parse(answer.text)).toEqual({ ok: true });
    expect(answer.text).not.toBe('{"ok":true}');
  });
});

describe('sampleOf', () => {
  const cases: readonly (readonly [string, unknown, unknown])[] = [
    ['a constant', { const: 'north' }, 'north'],
    ['the first of an enum', { enum: ['low', 'high'] }, 'low'],
    ['the first of a choice', { oneOf: [{ type: 'null' }, { type: 'string' }] }, null],
    ['the first of a list of types', { type: ['boolean', 'null'] }, true],
    ['a string', { type: 'string' }, 'text'],
    ['a string of a least length', { type: 'string', minLength: 7 }, 'textxxx'],
    ['a string of a greatest length', { type: 'string', maxLength: 2 }, 'te'],
    ['a date', { type: 'string', format: 'date' }, '2026-12-07'],
    ['a time', { type: 'string', format: 'time' }, '09:00:00'],
    ['a date and time', { type: 'string', format: 'date-time' }, '2026-12-07T09:00:00Z'],
    ['a number', { type: 'number' }, 0],
    ['a whole number', { type: 'integer' }, 0],
    ['a number between two ends', { type: 'number', minimum: 0, maximum: 5 }, 2.5],
    ['a number above an end it may not reach', { type: 'number', exclusiveMinimum: 0 }, 1],
    ['a number below an end it may not reach', { type: 'number', exclusiveMaximum: 10 }, 9],
    ['a number of at least so much', { type: 'number', minimum: 2.5 }, 3.5],
    ['a whole number of at least so much', { type: 'integer', minimum: 2.5 }, 3],
    ['a whole number of at most so much', { type: 'integer', maximum: 2.5 }, 2],
    ['a whole number in a long range', { type: 'integer', minimum: 0, maximum: 1000 }, 500],
    [
      'a number with the tighter of two lower ends',
      { type: 'number', minimum: 0, exclusiveMinimum: 5 },
      6,
    ],
    ['a short range of whole numbers', { type: 'integer', minimum: 3, maximum: 6 }, 3],
    ['true', { type: 'boolean' }, true],
    ['null', { type: 'null' }, null],
    ['an object of no properties', { type: 'object' }, {}],
    [
      'an object, every property written',
      {
        type: 'object',
        properties: { name: { type: 'string' }, depth: { type: 'number', minimum: 1 } },
        required: ['name'],
      },
      { name: 'text', depth: 2 },
    ],
    ['an array of no items', { type: 'array', items: { type: 'string' } }, []],
    [
      'an array of the least it may hold',
      { type: 'array', items: { type: 'integer' }, minItems: 3 },
      [0, 0, 0],
    ],
    [
      'an array that starts with given items',
      {
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'boolean' }],
        items: { type: 'null' },
        minItems: 3,
      },
      ['text', true, null],
    ],
    ['an array with nothing said about its items', { type: 'array', minItems: 2 }, [null, null]],
  ];

  for (const [name, schema, sample] of cases) {
    it(`gives ${name}`, () => {
      const read = schemaOf(schema);
      expect(sampleOf(read)).toEqual(sample);
      expect(withinBounds(read, sampleOf(read))).toBe(true);
    });
  }
});
