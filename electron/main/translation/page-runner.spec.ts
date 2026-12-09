import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

import { PAGE_LIMITS } from '../../page-script/page-shapes';
import type { Timers } from '../ipc/throttle';
import { callCode, createPageScript, DOCUMENTS_KEPT, probeCode } from './page-runner';
import type { PageDoor, Unit, Write } from './types';

/** Timers that run when they are told to. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, { readonly ms: number; readonly run: () => void }>();
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run, ms) => {
      handles += 1;
      waiting.set(handles, { ms, run });
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    delays: () => [...waiting.values()].map((timer) => timer.ms),
    fire(): void {
      for (const [handle, timer] of [...waiting]) {
        waiting.delete(handle);
        timer.run();
      }
    },
  };
}

/** A door that writes down each code and answers what `answer` says, after a turn of the event loop. */
function fakeDoor(answer: (code: string) => unknown = () => null) {
  const codes: string[] = [];
  const door: PageDoor = {
    run: async (code) => {
      codes.push(code);
      await Promise.resolve();
      return answer(code);
    },
  };
  return { door, codes };
}

const SOURCE = '(function () { /* the built script */ })()';

function setup(source: string | null = SOURCE) {
  const clock = fakeTimers();
  let reads = 0;
  const script = createPageScript({
    source: () => {
      reads += 1;
      return Promise.resolve(source);
    },
    timers: clock.timers,
  });
  return { script, clock, reads: () => reads };
}

/** Lets every waiting promise settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

const unit = (id: number, ...parts: (string | number)[]): Unit => ({ id, parts });
const collected = (units: readonly Unit[], done = false, partial = false) => ({
  units,
  done,
  partial,
});

/** Runs `code` as world 1999 would, in a context of its own, with `globals` in it. */
function runInWorld(code: string, globals: Record<string, unknown> = {}): unknown {
  return runInNewContext(code, globals);
}

describe('the code main sends', () => {
  it('writes every call as the call alone, with its arguments as JSON text', () => {
    expect(callCode('collect', ['tok', 'de'])).toBe(
      'globalThis.__oriel ? globalThis.__oriel.collect("tok", "de") : null',
    );
    expect(callCode('restore', ['tok'])).toBe(
      'globalThis.__oriel ? globalThis.__oriel.restore("tok") : null',
    );
    expect(callCode('apply', ['tok', [{ id: 1, texts: ['a"b'] }]])).toBe(
      'globalThis.__oriel ? globalThis.__oriel.apply("tok", [{"id":1,"texts":["a\\"b"]}]) : null',
    );
  });

  it('writes probe as the file, a line break and the call', () => {
    expect(probeCode(SOURCE, 'tok')).toBe(
      `${SOURCE}\nglobalThis.__oriel ? globalThis.__oriel.probe("tok") : null`,
    );
  });

  it('answers null where the document has no script', () => {
    for (const code of [
      callCode('collect', ['tok', 'de']),
      callCode('apply', ['tok', []]),
      callCode('restore', ['tok']),
      callCode('probe', ['tok']),
    ]) {
      expect(runInWorld(code)).toBeNull();
    }
  });

  it('runs the file and then the call, also after a file that ends without a semicolon', () => {
    const file =
      "(function () { if (!globalThis.__oriel) globalThis.__oriel = { probe: (t) => 'probed ' + t }; })()";
    expect(runInWorld(probeCode(file, 'tok'))).toBe('probed tok');
    expect(runInWorld(probeCode(`${file};\n`, 'tok'))).toBe('probed tok');
  });

  it('hands every text to the script exactly as it was, whatever it holds', () => {
    const texts = [
      'quote " and \' and ` and ${x}',
      'back\\slash',
      `line${String.fromCharCode(0x2028)}and${String.fromCharCode(0x2029)}paragraph`,
      `lone ${String.fromCharCode(0xd800)} surrogate`,
      '</script><script>alert(1)</script>',
      `nul ${String.fromCharCode(0)} and new\nline`,
      '); globalThis.hacked = true; (',
    ];
    let received: unknown = null;
    const context = {
      __oriel: {
        apply: (token: unknown, writes: unknown) => {
          received = { token, writes };
          return 'ok';
        },
      },
    };
    const code = callCode('apply', ['t"ok', [{ id: 1, texts }]]);
    expect(runInWorld(code, context)).toBe('ok');
    expect(received).toEqual({ token: 't"ok', writes: [{ id: 1, texts }] });
    expect('hacked' in context).toBe(false);
  });
});

describe('probe', () => {
  it('sends the script with the call, and answers what passes the guard', async () => {
    const { script } = setup();
    const { door, codes } = fakeDoor(() => ({ fresh: true, lang: 'de', sample: 'Hallo' }));
    expect(await script.probe(door, 'tok')).toEqual({ fresh: true, lang: 'de', sample: 'Hallo' });
    expect(codes).toEqual([probeCode(SOURCE, 'tok')]);
  });

  it('sends nothing when there is no script to send', async () => {
    const { script } = setup(null);
    const { door, codes } = fakeDoor(() => ({ fresh: true, lang: 'de', sample: '' }));
    expect(await script.probe(door, 'tok')).toBeNull();
    expect(codes).toEqual([]);
  });

  it('answers null for another document, and for what fails the guard', async () => {
    const { script } = setup();
    expect(await script.probe(fakeDoor(() => null).door, 'tok')).toBeNull();
    expect(
      await script.probe(
        fakeDoor(() => ({ fresh: true, lang: 'de', sample: '', x: 1 })).door,
        'tok',
      ),
    ).toBeNull();
    expect(
      await script.probe(
        fakeDoor(() => ({ fresh: true, lang: 'x'.repeat(36), sample: '' })).door,
        'tok',
      ),
    ).toBeNull();
  });
});

describe('find', () => {
  it('sends the call alone, without the script, and answers what passes the guard', async () => {
    const { script, reads } = setup();
    const { door, codes } = fakeDoor(() => ({ fresh: false, lang: 'de', sample: 'Hallo' }));
    expect(await script.find(door, 'tok')).toEqual({ fresh: false, lang: 'de', sample: 'Hallo' });
    expect(codes).toEqual([callCode('probe', ['tok'])]);
    expect(codes[0]).not.toContain(SOURCE);
    // It does not even read the script's text.
    expect(reads()).toBe(0);
  });

  it('puts no script into a document that has none, and answers null there', async () => {
    const { script } = setup();
    const globals: Record<string, unknown> = {};
    const door: PageDoor = { run: (code) => Promise.resolve(runInWorld(code, globals)) };
    expect(await script.find(door, 'tok')).toBeNull();
    expect(globals['__oriel']).toBeUndefined();
  });

  it('reads an answer that says fresh as null: no document took a token from it', async () => {
    const { script } = setup();
    expect(
      await script.find(fakeDoor(() => ({ fresh: true, lang: 'de', sample: '' })).door, 'tok'),
    ).toBeNull();
  });

  it('answers null for another document, for what fails the guard, and for a door that rejects', async () => {
    const { script } = setup();
    expect(await script.find(fakeDoor(() => null).door, 'tok')).toBeNull();
    expect(
      await script.find(
        fakeDoor(() => ({ fresh: false, lang: 'de', sample: '', x: 1 })).door,
        'tok',
      ),
    ).toBeNull();
    expect(await script.find({ run: () => Promise.reject(new Error('gone')) }, 'tok')).toBeNull();
  });

  it('answers null after the call time', async () => {
    const { script, clock } = setup();
    const find = script.find({ run: () => new Promise(() => undefined) }, 'tok');
    await settle();
    expect(clock.delays()).toEqual([PAGE_LIMITS.callMs]);
    clock.fire();
    expect(await find).toBeNull();
  });
});

describe('a call that does not come back', () => {
  it('answers null after the call time, and drops a late answer', async () => {
    const { script, clock } = setup();
    let answer: (value: unknown) => void = () => undefined;
    const door: PageDoor = {
      run: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    const probe = script.probe(door, 'tok');
    await settle();
    expect(clock.delays()).toEqual([PAGE_LIMITS.callMs]);
    clock.fire();
    expect(await probe).toBeNull();
    answer({ fresh: true, lang: 'de', sample: '' });
    await settle();
  });

  it('answers false from restore after the call time', async () => {
    const { script, clock } = setup();
    const restore = script.restore({ run: () => new Promise(() => undefined) }, 'tok');
    await settle();
    clock.fire();
    expect(await restore).toBe(false);
  });

  it('clears its timer when the page answers in time', async () => {
    const { script, clock } = setup();
    expect(await script.restore(fakeDoor(() => true).door, 'tok')).toBe(true);
    expect(clock.delays()).toEqual([]);
  });

  it('answers null when the door rejects, and when it throws at once', async () => {
    const { script, clock } = setup();
    const rejects: PageDoor = { run: () => Promise.reject(new Error('Render frame was disposed')) };
    const throws: PageDoor = {
      run: () => {
        throw new Error('gone');
      },
    };
    for (const door of [rejects, throws]) {
      expect(await script.probe(door, 'tok')).toBeNull();
      expect(await script.collect(door, 'tok', 'de')).toBeNull();
      expect(await script.restore(door, 'tok')).toBe(false);
    }
    expect(clock.delays()).toEqual([]);
  });
});

describe('collect', () => {
  it('sends the call alone and answers what passes the guard', async () => {
    const { script } = setup();
    const answer = collected(
      [unit(0, 'Hallo Welt'), unit(1, 'Das ist ', 1, 'ein', -1, ' Haus')],
      true,
    );
    const { door, codes } = fakeDoor(() => answer);
    expect(await script.collect(door, 'tok', 'de')).toEqual(answer);
    expect(codes).toEqual([callCode('collect', ['tok', 'de'])]);
  });

  it('answers null for what fails the guard, and for another document', async () => {
    const { script } = setup();
    expect(await script.collect(fakeDoor(() => null).door, 'tok', 'de')).toBeNull();
    const twice = collected([unit(1, 'a'), unit(1, 'b')]);
    expect(await script.collect(fakeDoor(() => twice).door, 'tok', 'de')).toBeNull();
    const extra = { ...collected([]), more: true };
    expect(await script.collect(fakeDoor(() => extra).door, 'tok', 'de')).toBeNull();
  });

  it('holds a document to its units, and reads it in part past them', async () => {
    const { script } = setup();
    let next = 0;
    const door = fakeDoor(() =>
      collected(
        Array.from({ length: PAGE_LIMITS.unitsACall }, () => {
          next += 1;
          return unit(next, 'x');
        }),
      ),
    ).door;
    const calls = PAGE_LIMITS.unitsADocument / PAGE_LIMITS.unitsACall;
    for (let call = 0; call < calls; call += 1) {
      const got = await script.collect(door, 'tok', 'de');
      expect(got?.units).toHaveLength(PAGE_LIMITS.unitsACall);
      expect(got?.done).toBe(false);
    }
    expect(await script.collect(door, 'tok', 'de')).toEqual({
      units: [],
      done: true,
      partial: true,
    });
    // Another document has a budget of its own.
    expect((await script.collect(door, 'other', 'de'))?.units).toHaveLength(PAGE_LIMITS.unitsACall);
  });

  it('holds a document to its characters, cutting inside a call', async () => {
    const { script } = setup();
    let next = 0;
    const text = 'x'.repeat(PAGE_LIMITS.charsAUnit);
    const perCall = PAGE_LIMITS.charsACall / PAGE_LIMITS.charsAUnit;
    // One character first, so that the document's limit falls inside a later call.
    const first = await script.collect(fakeDoor(() => collected([unit(0, 'x')])).door, 'tok', 'de');
    expect(first?.units).toHaveLength(1);
    const door = fakeDoor(() =>
      collected(
        Array.from({ length: perCall }, () => {
          next += 1;
          return unit(next, text);
        }),
      ),
    ).door;
    const fullCalls = PAGE_LIMITS.charsADocument / PAGE_LIMITS.charsACall - 1;
    for (let call = 0; call < fullCalls; call += 1) {
      expect((await script.collect(door, 'tok', 'de'))?.units).toHaveLength(perCall);
    }
    expect(await script.collect(door, 'tok', 'de')).toEqual({
      units: Array.from({ length: perCall - 1 }, (_, index) =>
        unit(fullCalls * perCall + index + 1, text),
      ),
      done: true,
      partial: true,
    });
  });
});

describe('apply', () => {
  /** A script whose document under `tok` gave three units: one text, three texts, and two texts. */
  async function collectedThree() {
    const made = setup();
    const units = [
      unit(1, 'Hallo'),
      unit(2, 'Das ist ', 1, 'ein', -1, ' Haus'),
      unit(3, 'a', 1, 'b', -1),
    ];
    await made.script.collect(fakeDoor(() => collected(units, true)).door, 'tok', 'de');
    return made;
  }

  /** The writes in an apply's code. */
  const sentIn = (code: string): unknown => {
    let writes: unknown = null;
    runInWorld(code, {
      __oriel: {
        apply: (_token: unknown, given: unknown) => {
          writes = given;
          return null;
        },
      },
    });
    return writes;
  };

  it('sends the writes that keep to what collect gave, and answers what passes the guard', async () => {
    const { script } = await collectedThree();
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 1 }));
    const writes: Write[] = [
      { id: 1, texts: ['Hello'] },
      { id: 2, texts: ['This is ', 'a', ' house'] },
    ];
    expect(await script.apply(door, 'tok', writes)).toEqual({ written: 1, lost: 1 });
    expect(codes).toEqual([callCode('apply', ['tok', writes])]);
  });

  it('never sends more than collect gave', async () => {
    const { script } = await collectedThree();
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    const writes: Write[] = [
      { id: 9, texts: ['never collected'] },
      { id: 1, texts: ['Hello', 'one too many'] },
      { id: 2, texts: ['too few'] },
      { id: 3, texts: ['a', 'b'] },
      { id: 3, texts: ['again', 'again'] },
      { id: 1, texts: [] },
    ];
    expect(await script.apply(door, 'tok', writes)).toEqual({ written: 1, lost: 0 });
    expect(codes).toHaveLength(1);
    expect(sentIn(codes[0] ?? '')).toEqual([{ id: 3, texts: ['a', 'b'] }]);
  });

  it('sends writes as plain data, without what else they carry', async () => {
    const { script } = await collectedThree();
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    const write = { id: 1, texts: ['Hello'], html: '<b>x</b>' };
    await script.apply(door, 'tok', [write]);
    expect(sentIn(codes[0] ?? '')).toEqual([{ id: 1, texts: ['Hello'] }]);
  });

  it('sends nothing for a document it collected nothing from, and answers that nothing was written', async () => {
    const { script } = await collectedThree();
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    expect(await script.apply(door, 'other', [{ id: 1, texts: ['Hello'] }])).toEqual({
      written: 0,
      lost: 0,
    });
    expect(await script.apply(door, 'tok', [])).toEqual({ written: 0, lost: 0 });
    expect(codes).toEqual([]);
  });

  it('holds the page’s counts to what was sent', async () => {
    const { script } = await collectedThree();
    const writes: Write[] = [
      { id: 1, texts: ['Hello'] },
      { id: 3, texts: ['a', 'b'] },
    ];
    expect(
      await script.apply(fakeDoor(() => ({ written: 2, lost: 0 })).door, 'tok', writes),
    ).toEqual({
      written: 2,
      lost: 0,
    });
    expect(
      await script.apply(fakeDoor(() => ({ written: 2, lost: 1 })).door, 'tok', writes),
    ).toBeNull();
    expect(
      await script.apply(fakeDoor(() => ({ written: 3, lost: 0 })).door, 'tok', writes),
    ).toBeNull();
    expect(await script.apply(fakeDoor(() => null).door, 'tok', writes)).toBeNull();
  });

  it('lets a unit be written again, as a correction is', async () => {
    const { script } = await collectedThree();
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    await script.apply(door, 'tok', [{ id: 1, texts: ['Hello'] }]);
    await script.apply(door, 'tok', [{ id: 1, texts: ['Hi'] }]);
    expect(codes).toHaveLength(2);
  });

  it('remembers the most recently used documents, and forgets the oldest past its number', async () => {
    const { script } = setup();
    const gave = fakeDoor(() => collected([unit(1, 'x')])).door;
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    await script.collect(gave, 'first', 'de');
    await script.collect(gave, 'second', 'de');
    for (let index = 0; index < DOCUMENTS_KEPT - 2; index += 1) {
      await script.collect(gave, `doc ${index}`, 'de');
    }
    // `first` is used again, so `second` is now the oldest.
    await script.apply(door, 'first', [{ id: 1, texts: ['y'] }]);
    await script.collect(gave, 'one more', 'de');
    await script.apply(door, 'first', [{ id: 1, texts: ['y'] }]);
    await script.apply(door, 'second', [{ id: 1, texts: ['y'] }]);
    expect(codes.map((code) => code.includes('"first"'))).toEqual([true, true]);
  });
});

describe('restore', () => {
  it('sends the call alone and answers the page’s boolean', async () => {
    const { script } = setup();
    const { door, codes } = fakeDoor(() => true);
    expect(await script.restore(door, 'tok')).toBe(true);
    expect(codes).toEqual([callCode('restore', ['tok'])]);
    expect(await script.restore(fakeDoor(() => false).door, 'tok')).toBe(false);
  });

  it('answers false for another document and for what is not a boolean', async () => {
    const { script } = setup();
    for (const answer of [null, undefined, 1, 'true', {}, [true]]) {
      expect(await script.restore(fakeDoor(() => answer).door, 'tok'), String(answer)).toBe(false);
    }
  });

  /** A door that gives `unitsACall` new units on each `collect`, its ids only growing, as the script's do. */
  function growingPage() {
    let next = 0;
    return fakeDoor((code) =>
      code.includes('.collect(')
        ? collected(
            Array.from({ length: PAGE_LIMITS.unitsACall }, () => {
              next += 1;
              return unit(next, 'x');
            }),
          )
        : true,
    ).door;
  }

  it('lets a document be read whole again after a restore', async () => {
    const { script } = setup();
    const page = growingPage();
    const calls = PAGE_LIMITS.unitsADocument / PAGE_LIMITS.unitsACall;
    for (let call = 0; call < calls; call += 1) {
      await script.collect(page, 'tok', 'de');
    }
    expect(await script.collect(page, 'tok', 'de')).toEqual({
      units: [],
      done: true,
      partial: true,
    });
    expect(await script.restore(page, 'tok')).toBe(true);
    for (let call = 0; call < calls; call += 1) {
      const got = await script.collect(page, 'tok', 'de');
      expect(got?.units).toHaveLength(PAGE_LIMITS.unitsACall);
      expect(got?.partial).toBe(false);
    }
  });

  it('sends no write for a unit read before a restore', async () => {
    const { script } = setup();
    await script.collect(fakeDoor(() => collected([unit(1, 'Hallo')])).door, 'tok', 'de');
    expect(await script.restore(fakeDoor(() => true).door, 'tok')).toBe(true);
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    expect(await script.apply(door, 'tok', [{ id: 1, texts: ['Hello'] }])).toEqual({
      written: 0,
      lost: 0,
    });
    expect(codes).toEqual([]);
    // What the document gives after the restore is written as before.
    await script.collect(fakeDoor(() => collected([unit(2, 'Welt')])).door, 'tok', 'de');
    expect(await script.apply(door, 'tok', [{ id: 2, texts: ['World'] }])).toEqual({
      written: 1,
      lost: 0,
    });
    expect(codes).toHaveLength(1);
  });

  it('keeps what was read when the restore did not answer true', async () => {
    const { script, clock } = setup();
    await script.collect(fakeDoor(() => collected([unit(1, 'Hallo')])).door, 'tok', 'de');
    expect(await script.restore(fakeDoor(() => false).door, 'tok')).toBe(false);
    expect(await script.restore(fakeDoor(() => null).door, 'tok')).toBe(false);
    expect(await script.restore({ run: () => Promise.reject(new Error('gone')) }, 'tok')).toBe(
      false,
    );
    const late = script.restore({ run: () => new Promise(() => undefined) }, 'tok');
    await settle();
    clock.fire();
    expect(await late).toBe(false);
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    expect(await script.apply(door, 'tok', [{ id: 1, texts: ['Hello'] }])).toEqual({
      written: 1,
      lost: 0,
    });
    expect(codes).toHaveLength(1);
  });

  it('forgets only the document it restored', async () => {
    const { script } = setup();
    const gave = fakeDoor(() => collected([unit(1, 'Hallo')])).door;
    await script.collect(gave, 'one', 'de');
    await script.collect(gave, 'two', 'de');
    await script.restore(fakeDoor(() => true).door, 'one');
    const { door, codes } = fakeDoor(() => ({ written: 1, lost: 0 }));
    await script.apply(door, 'one', [{ id: 1, texts: ['Hello'] }]);
    await script.apply(door, 'two', [{ id: 1, texts: ['Hello'] }]);
    expect(codes.map((code) => code.includes('"two"'))).toEqual([true]);
  });
});

describe('a door into a document that has gone', () => {
  /** S2's door: an async function that throws once its document has gone, so every call rejects. */
  const gone: PageDoor = {
    run: async () => {
      await Promise.resolve();
      throw new Error('The page has gone.');
    },
  };

  it('answers null, or false, to every call, and leaves no promise unhandled', async () => {
    const unhandled: unknown[] = [];
    const note = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', note);
    try {
      const { script, clock } = setup();
      await script.collect(fakeDoor(() => collected([unit(1, 'Hallo')])).door, 'tok', 'de');
      expect(await script.probe(gone, 'tok')).toBeNull();
      expect(await script.collect(gone, 'tok', 'de')).toBeNull();
      expect(await script.apply(gone, 'tok', [{ id: 1, texts: ['Hello'] }])).toBeNull();
      expect(await script.restore(gone, 'tok')).toBe(false);
      expect(clock.delays()).toEqual([]);
      await settle();
      await settle();
    } finally {
      process.off('unhandledRejection', note);
    }
    expect(unhandled).toEqual([]);
  });

  it('answers null when the document goes after the time is up', async () => {
    const unhandled: unknown[] = [];
    const note = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', note);
    try {
      const { script, clock } = setup();
      let fail: (error: Error) => void = () => undefined;
      const door: PageDoor = {
        run: () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      };
      const probe = script.probe(door, 'tok');
      await settle();
      clock.fire();
      expect(await probe).toBeNull();
      fail(new Error('WebFrame was removed before script could run'));
      await settle();
      await settle();
    } finally {
      process.off('unhandledRejection', note);
    }
    expect(unhandled).toEqual([]);
  });
});
