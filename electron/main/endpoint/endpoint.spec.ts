import { createHmac, timingSafeEqual } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Timers } from '../ipc/throttle';
import type { Question } from '../extensions/types';
import {
  createEndpoint,
  type Endpoint,
  ENDING_MS,
  type Link,
  PENDING_LINKS,
  RETRY_MS,
} from './endpoint';
import { proofText } from './endpoint-lines';
import { ENDPOINT_LIMITS, PROOF, type Rendezvous } from './endpoint-protocol';

// The real `measureJson` is P3's; on this branch it is a stand-in that answers null. This one measures plain
// JSON as A.4 says: UTF-16 units of every string and key, 8 for any other value, depth and entries counted.
const { measure } = vi.hoisted(() => {
  const measure = (
    value: unknown,
    limits: { units: number; depth: number; entries: number },
  ): number | null => {
    let units = 0;
    let entries = 0;
    const walk = (one: unknown, depth: number): boolean => {
      if (depth > limits.depth) {
        return false;
      }
      if (typeof one === 'string') {
        units += one.length;
      } else if (one === null || typeof one === 'boolean') {
        units += 8;
      } else if (typeof one === 'number') {
        if (!Number.isFinite(one)) {
          return false;
        }
        units += 8;
      } else if (Array.isArray(one)) {
        entries += one.length;
        units += 8;
        if (!one.every((item) => walk(item, depth + 1))) {
          return false;
        }
      } else if (typeof one === 'object' && Object.getPrototypeOf(one) === Object.prototype) {
        const keys = Object.keys(one);
        entries += keys.length;
        units += 8;
        for (const key of keys) {
          units += key.length;
          if (!walk((one as Record<string, unknown>)[key], depth + 1)) {
            return false;
          }
        }
      } else {
        return false;
      }
      return units <= limits.units && entries <= limits.entries;
    };
    return walk(value, 1) ? units : null;
  };
  return { measure };
});
// The stand-in replaces only the lead commit's, which answers null even for `null` itself: once P3's real
// `measureJson` is on the branch, this spec runs against it unchanged.
vi.mock('../../extension-host/json-value', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../extension-host/json-value')>();
  const standIn = real.measureJson(null, { units: 8, depth: 1, entries: 1 }) === null;
  return { ...real, measureJson: standIn ? measure : real.measureJson };
});

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const hmac = (token: string, text: string): string =>
  createHmac('sha256', token).update(text).digest('base64url');
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A clock and timers the test moves. */
function fakeTimers() {
  let now = 0;
  let next = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => now,
    setTimeout: (run, ms) => {
      next += 1;
      pending.set(next, { at: now + ms, run });
      return next;
    },
    clearTimeout: (handle) => {
      pending.delete(handle as number);
    },
  };
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const due = [...pending.entries()]
        .filter(([, timer]) => timer.at <= until)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) {
        break;
      }
      pending.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  };
  return { timers, advance };
}

interface FakeLink extends Link {
  readonly written: string[];
  readonly state: { ended: boolean; destroyed: boolean; closed: boolean };
  /** Bytes waiting, as the test sets them. */
  queuedBytes: number;
  /** A client that keeps its side open after Oriel's end. */
  halfOpen: boolean;
  send(text: string | Uint8Array): void;
  close(): void;
  lines(): Record<string, unknown>[];
}

function fakeLink(): FakeLink {
  const chunkListeners: ((chunk: Uint8Array) => void)[] = [];
  const closeListeners: (() => void)[] = [];
  const link: FakeLink = {
    written: [],
    state: { ended: false, destroyed: false, closed: false },
    queuedBytes: 0,
    halfOpen: false,
    write(line) {
      if (link.state.destroyed) {
        return 'written';
      }
      if (link.queuedBytes + Buffer.byteLength(line) + 1 > ENDPOINT_LIMITS.outQueue) {
        return 'full';
      }
      link.written.push(line);
      return 'written';
    },
    queued: () => link.queuedBytes,
    onChunk(listener) {
      chunkListeners.push(listener);
    },
    onClose(listener) {
      closeListeners.push(listener);
    },
    end() {
      link.state.ended = true;
      if (!link.halfOpen) {
        link.close();
      }
    },
    destroy() {
      link.state.destroyed = true;
      link.close();
    },
    send(text) {
      if (link.state.closed) {
        return;
      }
      const chunk = typeof text === 'string' ? bytes(text) : text;
      for (const listener of chunkListeners) {
        listener(chunk);
      }
    },
    close() {
      if (link.state.closed) {
        return;
      }
      link.state.closed = true;
      for (const listener of closeListeners) {
        listener();
      }
    },
    lines: () => link.written.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
  return link;
}

type DeliverAnswer = 'sent' | 'busy' | 'off';
type AskAnswer = { readonly yes: boolean; readonly checked: boolean } | null;

/** Every harness of a case: its documents and links, which the check after each case reads. */
const harnesses: { readonly docs: readonly Rendezvous[]; readonly links: readonly FakeLink[] }[] =
  [];

function harness(options: { seeded?: boolean; manualAsk?: boolean } = {}) {
  const clock = fakeTimers();
  const events: string[] = [];
  const docs: Rendezvous[] = [];
  const links: FakeLink[] = [];
  const delivered: { id: string; name: string; data: unknown }[] = [];
  const asked: {
    question: Question;
    signal: AbortSignal | undefined;
    answer: Deferred<AskAnswer>;
  }[] = [];
  const questions: Question[] = [];
  const holds = { taken: 0, released: 0 };
  const state = {
    listening: [] as string[],
    deliverAnswer: (name: string): DeliverAnswer | Promise<DeliverAnswer> => {
      void name;
      return 'sent';
    },
    serveGate: null as Deferred<void> | null,
    placeGate: null as Deferred<void> | null,
    placeNull: false,
    writeFails: false,
  };
  let onLink: ((link: Link) => void) | null = null;
  let randoms = 0;
  const logged: string[] = [];

  const endpoint: Endpoint = createEndpoint({
    place: async () => {
      events.push('place');
      if (state.placeGate) {
        await state.placeGate.promise;
      }
      if (state.placeNull) {
        return null;
      }
      return {
        path: '/fake/oriel-endpoint-AbC123/e.sock',
        remove: () => {
          events.push('remove-place');
          return Promise.resolve();
        },
      };
    },
    serve: async (path, heard) => {
      events.push(`serve ${path}`);
      onLink = heard;
      if (state.serveGate) {
        await state.serveGate.promise;
      }
      events.push('listening');
      return {
        close: () => {
          events.push('close-server');
          onLink = null;
          return Promise.resolve();
        },
      };
    },
    rendezvous: {
      write: (doc) => {
        events.push('write-doc');
        if (state.writeFails) {
          return Promise.reject(new Error('disk'));
        }
        docs.push(doc);
        return Promise.resolve();
      },
      remove: () => {
        events.push('remove-doc');
        return Promise.resolve();
      },
      sweep: () => {
        events.push('sweep');
        return Promise.resolve();
      },
    },
    random: () => {
      randoms += 1;
      return `r${randoms}`.padEnd(43, 'x');
    },
    prove: hmac,
    same: (a, b) => {
      const left = Buffer.from(a);
      const right = Buffer.from(b);
      return left.length === right.length && timingSafeEqual(left, right);
    },
    ask: (question, signal) => {
      const answer = deferred<AskAnswer>();
      asked.push({ question, signal, answer });
      if (!options.manualAsk) {
        answer.resolve({ yes: true, checked: false });
      }
      return answer.promise;
    },
    question: (name, client) => {
      const question: Question = {
        message: `Let ${name} in?`,
        detail: `It calls itself ${client}.`,
        yes: 'Allow',
        no: 'Don’t allow',
        checkbox: 'Don’t ask again',
      };
      questions.push(question);
      return question;
    },
    extensions: {
      listening: () => state.listening,
      deliver: (id, name, data) => {
        delivered.push({ id, name, data });
        return Promise.resolve(state.deliverAnswer(name));
      },
      hold: () => {
        holds.taken += 1;
        let released = false;
        return () => {
          if (!released) {
            released = true;
            holds.released += 1;
          }
        };
      },
      name: (id) => `Name of ${id}`,
    },
    seeded: options.seeded ?? false,
    timers: clock.timers,
    identity: {
      pid: 4242,
      packaged: false,
      version: '0.1.0',
      now: () => '2026-12-10T12:00:00.000Z',
    },
    log: (line) => logged.push(line),
  });

  const token = (): string => {
    const doc = docs.at(-1);
    if (!doc) {
      throw new Error('Nothing listens.');
    }
    return doc.token;
  };

  /** A new connection: Oriel's welcome is its first line. */
  const connect = (): FakeLink => {
    const link = fakeLink();
    links.push(link);
    if (!onLink) {
      throw new Error('Nothing listens.');
    }
    onLink(link);
    return link;
  };

  /** A client that says hello, with the right proof unless told otherwise. */
  const hello = async (
    extension = 'claude',
    more: {
      name?: string;
      version?: string;
      proof?: string;
      nonce?: string;
      halfOpen?: boolean;
    } = {},
  ) => {
    const link = connect();
    link.halfOpen = more.halfOpen ?? false;
    const welcome = link.lines()[0] as { nonce: string };
    const nonce = more.nonce ?? 'C'.repeat(43);
    const line = JSON.stringify({
      t: 'hello',
      v: 1,
      extension,
      client: { name: more.name ?? 'Claude Code', version: more.version ?? '2.1.0' },
      session: 'session-1',
      nonce,
      proof: more.proof ?? hmac(token(), proofText(PROOF.client, welcome.nonce, nonce)),
    });
    link.send(`${line}\n`);
    await flush();
    return { link, welcome, nonce };
  };

  const one = {
    endpoint,
    state,
    clock,
    events,
    docs,
    links,
    delivered,
    asked,
    questions,
    holds,
    logged,
    token,
    connect,
    hello,
    listen: async (...ids: string[]) => {
      state.listening = ids;
      await endpoint.sync();
    },
  };
  harnesses.push(one);
  return one;
}

const last = (link: FakeLink): Record<string, unknown> | undefined => link.lines().at(-1);
const reasonOf = (link: FakeLink): unknown => last(link)?.['reason'];

afterEach(() => {
  // The token never crosses the socket, in either direction, in any line of any case here.
  for (const one of harnesses.splice(0)) {
    for (const doc of one.docs) {
      for (const link of one.links) {
        for (const line of link.written) {
          expect(line.includes(doc.token)).toBe(false);
        }
      }
    }
  }
});

describe('the happy path', () => {
  it('welcomes, proves both ways, relays both ways, and says goodbye once', async () => {
    const h = harness();
    await h.listen('claude');
    const { link, welcome, nonce } = await h.hello();

    expect(welcome).toEqual({ t: 'welcome', v: 1, nonce: expect.any(String) });
    const ok = link.lines()[1];
    expect(ok).toEqual({
      t: 'ok',
      client: 'c1',
      proof: hmac(h.token(), proofText(PROOF.server, welcome.nonce, nonce)),
    });
    expect(h.delivered).toEqual([
      {
        id: 'claude',
        name: 'endpoint.connected',
        data: { client: 'c1', name: 'Claude Code', version: '2.1.0', session: 'session-1' },
      },
    ]);

    link.send('{"t":"msg","data":{"ask":[1,"two",null]}}\n');
    await flush();
    expect(h.delivered.at(-1)).toEqual({
      id: 'claude',
      name: 'endpoint.message',
      data: { client: 'c1', data: { ask: [1, 'two', null] } },
    });

    expect(h.endpoint.send('claude', 'c1', { answer: 'yes' })).toBe('sent');
    expect(link.written.at(-1)).toBe('{"t":"msg","data":{"answer":"yes"}}');

    link.send('{"t":"bye"}\n');
    await flush();
    expect(link.state.ended).toBe(true);
    expect(link.state.closed).toBe(true);
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone')).toEqual([
      { id: 'claude', name: 'endpoint.gone', data: { client: 'c1' } },
    ]);
    expect(h.holds).toEqual({ taken: 1, released: 1 });
    expect(h.endpoint.send('claude', 'c1', 1)).toBe('gone');
  });

  it('relays the messages of a client in the order they came', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    link.send('{"t":"msg","data":1}\n{"t":"msg","data":2}\n{"t":"msg","da');
    link.send('ta":3}\n');
    await flush();
    expect(
      h.delivered.filter((one) => one.name === 'endpoint.message').map((one) => one.data),
    ).toEqual([
      { client: 'c1', data: 1 },
      { client: 'c1', data: 2 },
      { client: 'c1', data: 3 },
    ]);
  });

  it('gives each client an id of its own, unique in the run', async () => {
    const h = harness();
    await h.listen('claude');
    const first = await h.hello();
    first.link.close();
    const second = await h.hello();
    expect(first.link.lines()[1]?.['client']).toBe('c1');
    expect(second.link.lines()[1]?.['client']).toBe('c2');
    expect(String(second.link.lines()[1]?.['client'])).toMatch(/^[A-Za-z0-9_-]{1,16}$/);
  });

  it('ends a client whose host is off, or full, as it relays', async () => {
    const h = harness();
    await h.listen('claude');
    const off = await h.hello();
    h.state.deliverAnswer = () => 'off';
    off.link.send('{"t":"msg","data":1}\n');
    await flush();
    expect(last(off.link)).toEqual({ t: 'end', reason: 'extension-off' });

    h.state.deliverAnswer = () => 'sent';
    const busy = await h.hello();
    h.state.deliverAnswer = (name) => (name === 'endpoint.message' ? 'busy' : 'sent');
    busy.link.send('{"t":"msg","data":1}\n');
    await flush();
    expect(last(busy.link)).toEqual({ t: 'end', reason: 'broken' });
  });

  it('refuses a client the extension cannot hear of, and lets go of the hold', async () => {
    const h = harness();
    await h.listen('claude');
    h.state.deliverAnswer = () => 'off';
    const off = await h.hello();
    expect(last(off.link)).toEqual({ t: 'refused', reason: 'extension' });
    h.state.deliverAnswer = () => 'busy';
    const busy = await h.hello();
    expect(last(busy.link)).toEqual({ t: 'refused', reason: 'busy' });
    expect(h.holds).toEqual({ taken: 2, released: 2 });
    // The extension never heard of either, so it hears of neither going.
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone')).toEqual([]);
  });

  it('lets go of the hold as soon as the extension refuses, before the link has closed', async () => {
    const h = harness();
    await h.listen('claude');
    h.state.deliverAnswer = () => 'off';
    const off = await h.hello('claude', { halfOpen: true });
    expect(last(off.link)).toEqual({ t: 'refused', reason: 'extension' });
    expect(off.link.state.closed).toBe(false);
    expect(h.holds).toEqual({ taken: 1, released: 1 });
    h.state.deliverAnswer = () => 'busy';
    const busy = await h.hello('claude', { halfOpen: true });
    expect(last(busy.link)).toEqual({ t: 'refused', reason: 'busy' });
    expect(busy.link.state.closed).toBe(false);
    expect(h.holds).toEqual({ taken: 2, released: 2 });
    // The link Oriel refused is still destroyed in time, and nothing is let go twice.
    h.clock.advance(ENDING_MS);
    expect(off.link.state.destroyed).toBe(true);
    expect(h.holds).toEqual({ taken: 2, released: 2 });
  });

  it('tells the extension of a client that left while it heard of it, once', async () => {
    const h = harness();
    await h.listen('claude');
    const joined = deferred<DeliverAnswer>();
    h.state.deliverAnswer = () => joined.promise;
    const { link } = await h.hello();
    link.close();
    joined.resolve('sent');
    await flush();
    expect(h.delivered.map((one) => one.name)).toEqual(['endpoint.connected', 'endpoint.gone']);
    expect(link.lines().map((one) => one['t'])).toEqual(['welcome']);
    expect(h.holds).toEqual({ taken: 1, released: 1 });
  });
});

describe('a client that does not prove itself', () => {
  it('hears token for a wrong proof, and nothing about extensions first', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello('claude', { proof: hmac('A'.repeat(43), 'nope') });
    expect(link.lines()).toEqual([
      { t: 'welcome', v: 1, nonce: expect.any(String) },
      { t: 'refused', reason: 'token' },
    ]);
    expect(link.state.closed).toBe(true);
    expect(h.asked).toEqual([]);
    expect(h.delivered).toEqual([]);
    expect(h.holds.taken).toBe(0);
  });

  it('hears token for a proof made over another nonce, or with the server label', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    const welcome = link.lines()[0] as { nonce: string };
    const nonce = 'D'.repeat(43);
    link.send(
      `${JSON.stringify({
        t: 'hello',
        v: 1,
        extension: 'claude',
        client: { name: 'x', version: '' },
        session: 's',
        nonce,
        proof: hmac(h.token(), proofText(PROOF.server, welcome.nonce, nonce)),
      })}\n`,
    );
    await flush();
    expect(reasonOf(link)).toBe('token');
  });

  it('a hello for an extension that does not listen hears extension', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello('other');
    expect(link.lines().slice(1)).toEqual([{ t: 'refused', reason: 'extension' }]);
  });

  it('a hello of version 2 hears version', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    link.send('{"t":"hello","v":2,"anything":"else"}\n');
    expect(link.lines().slice(1)).toEqual([{ t: 'refused', reason: 'version' }]);
    expect(link.state.closed).toBe(true);
  });

  it('a malformed hello, or a msg first, is destroyed without a word', async () => {
    const h = harness();
    await h.listen('claude');
    for (const text of [
      'nope\n',
      '{"t":"msg","data":1}\n',
      '{"t":"hello","v":1}\n',
      '\n',
      Uint8Array.of(0xff, 0x0a),
    ]) {
      const link = h.connect();
      link.send(text);
      await flush();
      expect(link.written.length).toBe(1);
      expect(link.state.destroyed).toBe(true);
    }
  });

  it('a hello line over 4,096 bytes is destroyed without a word', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    link.send('x'.repeat(ENDPOINT_LIMITS.helloLine));
    expect(link.state.destroyed).toBe(false);
    link.send('x');
    expect(link.written.length).toBe(1);
    expect(link.state.destroyed).toBe(true);
  });

  it('a line after the hello and before the answer destroys the link', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    const { link } = await h.hello();
    expect(h.asked.length).toBe(1);
    link.send('{"t":"msg","data":1}\n');
    expect(link.state.destroyed).toBe(true);
    expect(h.asked[0]?.signal?.aborted).toBe(true);
  });
});

describe("the hello's time limit", () => {
  it('destroys a link without a hello after 10 s', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    h.clock.advance(ENDPOINT_LIMITS.helloMs - 1);
    expect(link.state.destroyed).toBe(false);
    h.clock.advance(1);
    expect(link.state.destroyed).toBe(true);
    expect(link.written.length).toBe(1);
  });

  it('reads a hello at 9.9 s', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    const welcome = link.lines()[0] as { nonce: string };
    h.clock.advance(9_900);
    const nonce = 'E'.repeat(43);
    link.send(
      `${JSON.stringify({
        t: 'hello',
        v: 1,
        extension: 'claude',
        client: { name: 'late', version: '' },
        session: 's',
        nonce,
        proof: hmac(h.token(), proofText(PROOF.client, welcome.nonce, nonce)),
      })}\n`,
    );
    await flush();
    h.clock.advance(1_000);
    expect(link.lines()[1]?.['t']).toBe('ok');
    expect(link.state.destroyed).toBe(false);
  });

  it(`destroys every link past ${PENDING_LINKS} that has not said hello`, async () => {
    const h = harness();
    await h.listen('claude');
    const waiting = Array.from({ length: PENDING_LINKS }, () => h.connect());
    expect(waiting.every((link) => !link.state.destroyed)).toBe(true);
    const more = h.connect();
    expect(more.state.destroyed).toBe(true);
    expect(more.written).toEqual([]);
  });

  it('destroys a link that keeps its side open after Oriel ended it', async () => {
    const h = harness();
    await h.listen('claude');
    const link = h.connect();
    link.halfOpen = true;
    link.send('{"t":"hello","v":3}\n');
    expect(link.state.ended).toBe(true);
    expect(link.state.closed).toBe(false);
    h.clock.advance(ENDING_MS);
    expect(link.state.destroyed).toBe(true);
  });
});

describe('sizes', () => {
  /** A msg line of exactly `size` bytes. */
  const msgOf = (size: number): string => {
    const empty = '{"t":"msg","data":""}';
    return `{"t":"msg","data":"${'a'.repeat(size - empty.length)}"}`;
  };

  it('passes an in-line of 1 MiB, and ends one byte more with too-large', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    const exact = msgOf(ENDPOINT_LIMITS.inLine);
    expect(Buffer.byteLength(exact)).toBe(ENDPOINT_LIMITS.inLine);
    link.send(`${exact}\n`);
    await flush();
    expect(h.delivered.at(-1)?.name).toBe('endpoint.message');
    link.send(`${msgOf(ENDPOINT_LIMITS.inLine + 1)}\n`);
    await flush();
    expect(last(link)).toEqual({ t: 'end', reason: 'too-large' });
    expect(h.delivered.filter((one) => one.name === 'endpoint.message').length).toBe(1);
  });

  it('ends with broken data that fails the measure, or a line that is no msg', async () => {
    const h = harness();
    await h.listen('claude');
    let deep: unknown = 1;
    for (let i = 0; i < 20; i += 1) {
      deep = [deep];
    }
    for (const line of [
      JSON.stringify({ t: 'msg', data: deep }),
      '{"t":"msg","data":1,"more":2}',
      '{"t":"hello"}',
      'not json',
    ]) {
      const { link } = await h.hello();
      link.send(`${line}\n`);
      await flush();
      expect(last(link), line).toEqual({ t: 'end', reason: 'broken' });
    }
    expect(h.delivered.filter((one) => one.name === 'endpoint.message')).toEqual([]);
  });

  it('answers too-large for an out-line over 8 MiB, and the client stays', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    const room = ENDPOINT_LIMITS.outLine - '{"t":"msg","data":""}'.length;
    h.links[0]!.queuedBytes = 0;
    expect(h.endpoint.send('claude', 'c1', 'a'.repeat(room + 1))).toBe('too-large');
    // In UTF-8 bytes, not characters.
    expect(h.endpoint.send('claude', 'c1', '\u00e9'.repeat(room / 2 + 1))).toBe('too-large');
    expect(link.state.ended).toBe(false);
    expect(h.endpoint.send('claude', 'c1', 'small')).toBe('sent');
  });

  it('ends a client whose queue would pass 16 MiB with slow-reader', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    link.queuedBytes = ENDPOINT_LIMITS.outQueue - 30;
    expect(h.endpoint.send('claude', 'c1', 'a'.repeat(40))).toBe('gone');
    expect(link.state.ended || link.state.destroyed).toBe(true);
    expect(h.endpoint.send('claude', 'c1', 'a')).toBe('gone');
  });

  it('writes the slow reader its end when there is room for it', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    link.queuedBytes = ENDPOINT_LIMITS.outQueue - 100;
    expect(h.endpoint.send('claude', 'c1', 'a'.repeat(200))).toBe('gone');
    expect(last(link)).toEqual({ t: 'end', reason: 'slow-reader' });
  });
});

describe("the person's question", () => {
  it("is put with the extension's name and the cleaned client name, and handed to ask unchanged, once", async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    await h.hello('claude', { name: '\u202eClaude\u200b   Code\u0007' });
    expect(h.questions).toEqual([
      {
        message: 'Let Name of claude in?',
        detail: 'It calls itself Claude Code.',
        yes: 'Allow',
        no: 'Don’t allow',
        checkbox: 'Don’t ask again',
      },
    ]);
    expect(h.asked.length).toBe(1);
    expect(h.asked[0]?.question).toBe(h.questions[0]);
    expect(h.asked[0]?.signal?.aborted).toBe(false);
  });

  it('answers a second hello busy while it is open, for every extension', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude', 'other');
    const first = await h.hello();
    const second = await h.hello();
    const third = await h.hello('other');
    expect(reasonOf(second.link)).toBe('busy');
    expect(reasonOf(third.link)).toBe('busy');
    expect(h.asked.length).toBe(1);
    h.asked[0]?.answer.resolve({ yes: true, checked: false });
    await flush();
    expect(first.link.lines()[1]?.['t']).toBe('ok');
  });

  it('is taken away when the client leaves', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    const { link } = await h.hello();
    link.close();
    expect(h.asked[0]?.signal?.aborted).toBe(true);
    h.asked[0]?.answer.resolve(null);
    await flush();
    expect(link.lines().length).toBe(1);
    expect(h.delivered).toEqual([]);
    // Nobody answered: no pause.
    const next = await h.hello();
    expect(h.asked.length).toBe(2);
    expect(reasonOf(next.link)).toBeUndefined();
  });

  it('a no refuses person and pauses the extension for 30 s, then asks again', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude', 'other');
    const first = await h.hello();
    h.asked[0]?.answer.resolve({ yes: false, checked: true });
    await flush();
    expect(reasonOf(first.link)).toBe('person');

    h.clock.advance(ENDPOINT_LIMITS.pauseAfterNoMs - 1);
    const paused = await h.hello();
    expect(reasonOf(paused.link)).toBe('paused');
    // Another extension is not paused.
    await h.hello('other');
    expect(h.asked.length).toBe(2);
    h.asked[1]?.answer.resolve(null);
    await flush();

    h.clock.advance(1);
    await h.hello();
    expect(h.asked.length).toBe(3);
    // A checked box with a no kept nothing.
    h.asked[2]?.answer.resolve({ yes: true, checked: false });
    await flush();
    await h.hello();
    expect(h.asked.length).toBe(4);
  });

  it('a yes with the box checked asks nothing more for that extension, and still for another', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude', 'other');
    await h.hello();
    h.asked[0]?.answer.resolve({ yes: true, checked: true });
    await flush();
    const again = await h.hello();
    expect(again.link.lines()[1]?.['t']).toBe('ok');
    expect(h.asked.length).toBe(1);
    await h.hello('other');
    expect(h.asked.length).toBe(2);
  });

  it('forgets a yes with the box checked, and a no’s pause, once the code under the id changes or goes', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude', 'other');
    await h.hello();
    h.asked[0]?.answer.resolve({ yes: true, checked: true });
    await flush();
    await h.hello('other');
    h.asked[1]?.answer.resolve({ yes: false, checked: false });
    await flush();
    expect(reasonOf((await h.hello()).link)).toBeUndefined();
    expect(reasonOf((await h.hello('other')).link)).toBe('paused');
    expect(h.asked.length).toBe(2);
    // Part C: another folder's code now holds each id (or it was removed, and loaded again).
    h.endpoint.forget('claude');
    h.endpoint.forget('other');
    await h.hello();
    expect(h.asked.length).toBe(3);
    h.asked[2]?.answer.resolve(null);
    await flush();
    const other = await h.hello('other');
    expect(reasonOf(other.link)).toBeUndefined();
    expect(h.asked.length).toBe(4);
  });

  it('refuses a hello whose question is open when the code changes, and keeps nothing of a late answer', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    const { link } = await h.hello();
    h.endpoint.forget('claude');
    expect(reasonOf(link)).toBe('extension');
    expect(h.asked[0]?.signal?.aborted).toBe(true);
    // An answer that comes after all was given about the code that went.
    h.asked[0]?.answer.resolve({ yes: true, checked: true });
    await flush();
    expect(h.delivered).toEqual([]);
    await h.hello();
    expect(h.asked.length).toBe(2);
  });

  it('a yes without the box asks again next time', async () => {
    const h = harness();
    await h.listen('claude');
    await h.hello();
    await h.hello();
    expect(h.asked.length).toBe(2);
  });

  it('nobody answering refuses person without a pause', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    const first = await h.hello();
    h.asked[0]?.answer.resolve(null);
    await flush();
    expect(reasonOf(first.link)).toBe('person');
    const next = await h.hello();
    expect(reasonOf(next.link)).toBeUndefined();
    expect(h.asked.length).toBe(2);
  });

  it('a seeded run asks nobody', async () => {
    const h = harness({ seeded: true, manualAsk: true });
    await h.listen('claude');
    const { link } = await h.hello();
    expect(h.asked).toEqual([]);
    expect(link.lines()[1]?.['t']).toBe('ok');
  });

  it('an extension that goes off while its question is open refuses the hello with extension', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude');
    const { link } = await h.hello();
    h.state.listening = [];
    h.endpoint.ended('claude');
    expect(reasonOf(link)).toBe('extension');
    expect(h.asked[0]?.signal?.aborted).toBe(true);
    h.asked[0]?.answer.resolve({ yes: true, checked: false });
    await flush();
    expect(h.delivered).toEqual([]);
  });
});

describe('several clients', () => {
  it('lets four in for one extension, and a fifth hears full', async () => {
    const h = harness();
    await h.listen('claude', 'other');
    for (let i = 0; i < ENDPOINT_LIMITS.perExtension; i += 1) {
      const { link } = await h.hello();
      expect(link.lines()[1]?.['t']).toBe('ok');
    }
    const fifth = await h.hello();
    expect(reasonOf(fifth.link)).toBe('full');
    const other = await h.hello('other');
    expect(other.link.lines()[1]?.['t']).toBe('ok');
  });

  it('counts a client the person is asked about', async () => {
    const h = harness({ manualAsk: true, seeded: false });
    await h.listen('claude');
    await h.hello();
    h.asked[0]?.answer.resolve({ yes: true, checked: true });
    await flush();
    for (let i = 1; i < ENDPOINT_LIMITS.perExtension; i += 1) {
      await h.hello();
    }
    const fifth = await h.hello();
    expect(reasonOf(fifth.link)).toBe('full');
  });

  it('lets eight in all, and a ninth hears full', async () => {
    const h = harness();
    await h.listen('a1', 'a2', 'a3');
    for (const id of ['a1', 'a1', 'a1', 'a1', 'a2', 'a2', 'a2', 'a2']) {
      const { link } = await h.hello(id);
      expect(link.lines()[1]?.['t']).toBe('ok');
    }
    const ninth = await h.hello('a3');
    expect(reasonOf(ninth.link)).toBe('full');
  });

  it("relays each client's messages to its own extension, and never to another's client", async () => {
    const h = harness();
    await h.listen('claude', 'other');
    const mine = await h.hello('claude');
    const theirs = await h.hello('other');
    mine.link.send('{"t":"msg","data":"to claude"}\n');
    theirs.link.send('{"t":"msg","data":"to other"}\n');
    await flush();
    expect(
      h.delivered.filter((one) => one.name === 'endpoint.message').map((one) => [one.id, one.data]),
    ).toEqual([
      ['claude', { client: 'c1', data: 'to claude' }],
      ['other', { client: 'c2', data: 'to other' }],
    ]);
    expect(h.endpoint.send('claude', 'c2', 'hi')).toBe('gone');
    expect(h.endpoint.send('other', 'c1', 'hi')).toBe('gone');
    expect(h.endpoint.send('other', 'c2', 'hi')).toBe('sent');
    expect(theirs.link.written.at(-1)).toBe('{"t":"msg","data":"hi"}');
    expect(mine.link.written.some((line) => line.includes('"hi"'))).toBe(false);
    // An extension cannot end another's client either.
    h.endpoint.end('claude', 'c2', 'broken');
    expect(theirs.link.state.ended).toBe(false);
  });
});

describe('sync', () => {
  it('listens to nothing while no extension listens', async () => {
    const h = harness();
    await h.endpoint.sync();
    expect(h.events).toEqual(['sweep']);
    expect(h.docs).toEqual([]);
  });

  it('sweeps once, first, and writes the document only once the socket listens', async () => {
    const h = harness();
    h.state.serveGate = deferred<void>();
    h.state.listening = ['claude'];
    const syncing = h.endpoint.sync();
    await flush();
    expect(h.events).toEqual(['sweep', 'place', 'serve /fake/oriel-endpoint-AbC123/e.sock']);
    expect(h.docs).toEqual([]);
    h.state.serveGate.resolve();
    await syncing;
    expect(h.events.slice(3)).toEqual(['listening', 'write-doc']);
    expect(h.docs).toEqual([
      {
        v: 1,
        pid: 4242,
        path: '/fake/oriel-endpoint-AbC123/e.sock',
        token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        since: '2026-12-10T12:00:00.000Z',
        packaged: false,
        version: '0.1.0',
      },
    ]);
    await h.endpoint.sync();
    expect(h.events.filter((one) => one === 'sweep').length).toBe(1);
  });

  it('ends the clients of an extension turned off, and the last one stops the server', async () => {
    const h = harness();
    await h.listen('claude', 'other');
    const mine = await h.hello('claude');
    const theirs = await h.hello('other');
    await h.listen('other');
    expect(last(mine.link)).toEqual({ t: 'end', reason: 'extension-off' });
    expect(theirs.link.state.ended).toBe(false);
    expect(h.events).not.toContain('close-server');

    await h.listen();
    expect(last(theirs.link)).toEqual({ t: 'end', reason: 'extension-off' });
    expect(h.events.slice(-3)).toEqual(['close-server', 'remove-place', 'remove-doc']);
    expect(h.holds).toEqual({ taken: 2, released: 2 });
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone').map((one) => one.id)).toEqual([
      'claude',
      'other',
    ]);
  });

  it('starts anew with a new token after it stopped', async () => {
    const h = harness();
    await h.listen('claude');
    await h.listen();
    await h.listen('claude');
    expect(h.docs.length).toBe(2);
    expect(h.docs[0]?.token).not.toBe(h.docs[1]?.token);
  });

  it('ends the clients of a host that died with host-ended, and after it went off with extension-off', async () => {
    const h = harness();
    await h.listen('claude');
    const first = await h.hello();
    h.endpoint.ended('claude');
    expect(last(first.link)).toEqual({ t: 'end', reason: 'host-ended' });

    const second = await h.hello();
    h.state.listening = [];
    h.endpoint.ended('claude');
    expect(last(second.link)).toEqual({ t: 'end', reason: 'extension-off' });
    expect(h.holds).toEqual({ taken: 2, released: 2 });
  });

  it('wakes no new host to hear that the clients of the one that died have gone', async () => {
    const h = harness();
    await h.listen('claude', 'other');
    const died = await h.hello('claude');
    const stays = await h.hello('other');
    h.endpoint.ended('claude');
    expect(last(died.link)).toEqual({ t: 'end', reason: 'host-ended' });
    expect(died.link.state.closed).toBe(true);
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone')).toEqual([]);

    // Another extension's client is not touched, and its going is still said.
    stays.link.close();
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone')).toEqual([
      { id: 'other', name: 'endpoint.gone', data: { client: 'c2' } },
    ]);

    // A client whose joining the dead host was hearing of is not said to have gone either.
    const joined = deferred<DeliverAnswer>();
    h.state.deliverAnswer = (name) => (name === 'endpoint.connected' ? joined.promise : 'sent');
    const joining = await h.hello('claude');
    h.endpoint.ended('claude');
    expect(last(joining.link)).toEqual({ t: 'refused', reason: 'extension' });
    joined.resolve('sent');
    await flush();
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone').length).toBe(1);
    expect(h.holds).toEqual({ taken: 3, released: 3 });
  });

  it('after an extension went off, still says that its clients have gone', async () => {
    const h = harness();
    await h.listen('claude');
    const { link } = await h.hello();
    h.state.listening = [];
    h.endpoint.ended('claude');
    expect(last(link)).toEqual({ t: 'end', reason: 'extension-off' });
    expect(h.delivered.filter((one) => one.name === 'endpoint.gone')).toEqual([
      { id: 'claude', name: 'endpoint.gone', data: { client: 'c1' } },
    ]);
  });

  it('runs overlapping calls one after another', async () => {
    const h = harness();
    h.state.placeGate = deferred<void>();
    h.state.listening = ['claude'];
    const first = h.endpoint.sync();
    const second = h.endpoint.sync();
    await flush();
    expect(h.events).toEqual(['sweep', 'place']);
    h.state.placeGate.resolve();
    await Promise.all([first, second]);
    expect(h.events.filter((one) => one === 'place').length).toBe(1);
    expect(h.events.filter((one) => one === 'write-doc').length).toBe(1);

    // On, off and on again, asked at once: the three run in their order.
    h.state.listening = [];
    const off = h.endpoint.sync();
    const on = (async () => {
      await Promise.resolve();
      h.state.listening = ['claude'];
      return h.endpoint.sync();
    })();
    await Promise.all([off, on]);
    expect(h.events.slice(-7)).toEqual([
      'close-server',
      'remove-place',
      'remove-doc',
      'place',
      'serve /fake/oriel-endpoint-AbC123/e.sock',
      'listening',
      'write-doc',
    ]);
  });

  it('logs one fixed line, and listens to nothing, when there is no safe place', async () => {
    const h = harness();
    h.state.placeNull = true;
    await h.listen('claude');
    expect(h.logged).toEqual(['Oriel: the endpoint cannot listen.']);
    expect(h.docs).toEqual([]);
  });

  it('after a start that failed, tries again only once who listens changed, or a minute later', async () => {
    const h = harness();
    h.state.placeNull = true;
    const places = (): number => h.events.filter((one) => one === 'place').length;
    await h.listen('claude');
    expect(places()).toBe(1);
    // The store changed, but not who listens: no new folder, no new line.
    await h.endpoint.sync();
    await h.endpoint.sync();
    expect(places()).toBe(1);
    expect(h.logged.length).toBe(1);
    // Who listens changed: tried at once.
    await h.listen('claude', 'other');
    expect(places()).toBe(2);
    expect(h.logged.length).toBe(2);
    // A minute later: tried again, and this time it listens.
    h.clock.advance(RETRY_MS - 1);
    await h.endpoint.sync();
    expect(places()).toBe(2);
    h.clock.advance(1);
    h.state.placeNull = false;
    await h.endpoint.sync();
    expect(places()).toBe(3);
    expect(h.docs.length).toBe(1);
    expect(h.logged.length).toBe(2);
  });

  it('after a start that failed and nobody listening, tries again at once for whoever listens next', async () => {
    const h = harness();
    h.state.writeFails = true;
    await h.listen('claude');
    await h.listen();
    h.state.writeFails = false;
    await h.listen('claude');
    expect(h.docs.length).toBe(1);
    expect(h.logged).toEqual(['Oriel: the endpoint cannot listen.']);
  });

  it('takes everything away when the document cannot be written', async () => {
    const h = harness();
    h.state.writeFails = true;
    await h.listen('claude');
    expect(h.events.slice(-4)).toEqual(['write-doc', 'close-server', 'remove-place', 'remove-doc']);
    expect(h.logged).toEqual(['Oriel: the endpoint cannot listen.']);
  });
});

describe('close', () => {
  it('ends every client with quitting and takes everything away, once', async () => {
    const h = harness({ manualAsk: true });
    await h.listen('claude', 'other');
    const first = await h.hello('claude');
    h.asked[0]?.answer.resolve({ yes: true, checked: true });
    await flush();
    const second = await h.hello('claude');
    const waiting = h.connect();
    const closing = h.endpoint.close();
    expect(h.endpoint.close()).toBe(closing);
    await closing;
    expect(last(first.link)).toEqual({ t: 'end', reason: 'quitting' });
    expect(last(second.link)).toEqual({ t: 'end', reason: 'quitting' });
    expect(waiting.state.destroyed).toBe(true);
    expect(h.events.slice(-3)).toEqual(['close-server', 'remove-place', 'remove-doc']);
    const before = [...h.events];
    await h.endpoint.close();
    await h.endpoint.sync();
    expect(h.events).toEqual(before);
    expect(h.holds.taken).toBe(h.holds.released);
  });

  it('does nothing that was not there', async () => {
    const h = harness();
    await h.endpoint.close();
    expect(h.events).toEqual([]);
  });
});

describe('end', () => {
  it('ends one client of the extension, or all of them', async () => {
    const h = harness();
    await h.listen('claude');
    const one = await h.hello();
    const two = await h.hello();
    h.endpoint.end('claude', 'c1', 'broken');
    expect(last(one.link)).toEqual({ t: 'end', reason: 'broken' });
    expect(two.link.state.ended).toBe(false);
    const three = await h.hello();
    h.endpoint.end('claude', null, 'too-large');
    expect(last(two.link)).toEqual({ t: 'end', reason: 'too-large' });
    expect(last(three.link)).toEqual({ t: 'end', reason: 'too-large' });
  });
});
