/**
 * The endpoint's client (plan A.8): one connection to Oriel's socket, made at the first call and again at the next
 * call after one ended. Lines of UTF-8 JSON, each ended by a newline. Oriel greets (`welcome`), the bridge proves
 * that it holds the token (`hello`), Oriel proves the same back (`ok`), and only then is a call sent. The token is
 * an HMAC's key and nothing else: it is never written, logged, sent, or put in a text.
 *
 * Every line from Oriel is read through `readFromOriel`, and every answer through `readAnswer`.
 */
import type { Socket } from 'node:net';
import {
  ENDPOINT_LIMITS,
  PROOF,
  type Rendezvous,
} from '../electron/main/endpoint/endpoint-protocol';
import {
  CLAUDE_LIMITS,
  type FromClaude,
  type ToClaude,
} from '../extensions/claude/claude-protocol';
import { SAY } from './answers';
import {
  answerId,
  isOtherVersionWelcome,
  proofText,
  readAnswer,
  readFromOriel,
} from './protocol-read';
import type { EndpointRead } from './rendezvous';

/** A call's own time limit, unless its tool says otherwise. */
export const CALL_MS = 60_000;
/** How long a call of the MCP server waits for the person to answer Oriel's question; the command line's. */
export const PERSON_WAIT_MS = { server: 50_000, cli: 120_000 } as const;

/** What a client names itself in `hello`, as Oriel will keep it: the letters Oriel keeps, cut to its limits. */
export function helloClient(name: string, version: string): { name: string; version: string } {
  const cleanName = name
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, ENDPOINT_LIMITS.name)
    .trimEnd();
  return {
    name: cleanName === '' ? 'mcp-client' : cleanName,
    version: version.replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 32),
  };
}

/** The bridge's own failure: `connect` when it never got through to an Oriel that let it in. */
export interface LinkFailure {
  readonly op: 'failed';
  readonly text: string;
  readonly reason: 'connect' | 'call' | 'cancelled';
}

export type LinkAnswer = FromClaude | LinkFailure;

export interface Timers {
  setTimeout(run: () => void, ms: number): NodeJS.Timeout;
  clearTimeout(timer: NodeJS.Timeout): void;
}

export interface LinkCrypto {
  randomBytes(size: number): Buffer;
  /** base64url(HMAC-SHA256(key, text)). */
  hmac(key: string, text: string): string;
  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

export interface LinkDeps {
  /** endpoint.json of the chosen profile, read and checked anew at each connection. */
  readonly endpoint: () => EndpointRead;
  readonly connect: (socketPath: string) => Socket;
  readonly crypto: LinkCrypto;
  readonly timers: Timers;
  /** The client's own name and version, read when a hello is sent. */
  readonly client: () => { readonly name: string; readonly version: string };
  readonly session: string;
  /** How long a call waits for the person before it answers that Oriel is asking them. */
  readonly personWaitMs: number;
}

export interface Link {
  /** One call to the Claude extension; its answer, or the bridge's own failure. Never rejects. */
  call(tool: string, args: unknown, signal: AbortSignal, ms?: number): Promise<LinkAnswer>;
  /** Whether a connection is open and greeted now. */
  readonly up: boolean;
  /** Says goodbye, ends the connection, and answers every open call. */
  close(): void;
}

interface Pending {
  readonly id: number;
  readonly tool: string;
  readonly args: unknown;
  readonly ms: number;
  readonly signal: AbortSignal;
  readonly answer: (answer: LinkAnswer) => void;
  timer: NodeJS.Timeout | null;
  dropAbort: () => void;
}

type Waiter = (ready: { readonly ok: true } | LinkFailure) => void;

interface Connection {
  readonly socket: Socket;
  readonly doc: Rendezvous;
  readonly userData: string;
  readonly nonce: string;
  state: 'welcome' | 'hello' | 'open' | 'gone';
  serverNonce: string;
  /** Everyone waiting for the handshake: the calls that came while it went on. */
  readonly waiters: Set<Waiter>;
  readonly open: Map<number, Pending>;
  readonly queue: Pending[];
  nextId: number;
  /** Bytes of a line not yet ended. */
  chunks: Buffer[];
  pendingBytes: number;
  welcomeTimer: NodeJS.Timeout | null;
  /** The handshake has been tried again once after `refused token`. */
  readonly retried: boolean;
  /** Answers that came for no call that the bridge knows, unread: they make a time-out say so. */
  unreadAnswers: number;
}

const NEWLINE = 0x0a;

export function createLink(deps: LinkDeps): Link {
  let connection: Connection | null = null;

  const failed = (text: string, reason: LinkFailure['reason']): LinkFailure => ({
    op: 'failed',
    text,
    reason,
  });

  const send = (c: Connection, message: unknown): boolean => {
    if (c.state === 'gone') {
      return false;
    }
    c.socket.write(`${JSON.stringify(message)}\n`);
    return true;
  };

  /** Ends a connection and answers everyone on it with `failure`. */
  const finish = (c: Connection, failure: LinkFailure, graceful = false): void => {
    if (c.state === 'gone') {
      return;
    }
    c.state = 'gone';
    if (c.welcomeTimer !== null) {
      deps.timers.clearTimeout(c.welcomeTimer);
    }
    if (graceful) {
      // What was written (a goodbye) goes out first; nothing of it keeps the process alive.
      c.socket.end(() => c.socket.destroy());
      c.socket.unref();
    } else {
      c.socket.destroy();
    }
    if (connection === c) {
      connection = null;
    }
    for (const waiter of [...c.waiters]) {
      waiter(failure);
    }
    c.waiters.clear();
    for (const pending of [...c.open.values(), ...c.queue]) {
      settle(pending, failure);
    }
    c.open.clear();
    c.queue.length = 0;
  };

  const settle = (pending: Pending, answer: LinkAnswer): void => {
    if (pending.timer !== null) {
      deps.timers.clearTimeout(pending.timer);
      pending.timer = null;
    }
    pending.dropAbort();
    pending.answer(answer);
  };

  /** Sends calls from the queue while fewer than `callsOpen` are open. */
  const pump = (c: Connection): void => {
    while (c.state === 'open' && c.open.size < CLAUDE_LIMITS.callsOpen && c.queue.length > 0) {
      const pending = c.queue.shift();
      if (pending === undefined) {
        return;
      }
      const message: ToClaude = {
        op: 'call',
        id: pending.id,
        tool: pending.tool,
        args: pending.args,
      };
      const line = `${JSON.stringify({ t: 'msg', data: message })}\n`;
      if (Buffer.byteLength(line, 'utf8') > ENDPOINT_LIMITS.inLine) {
        settle(pending, failed(SAY.argumentsTooLarge, 'call'));
        continue;
      }
      c.open.set(pending.id, pending);
      const unreadBefore = c.unreadAnswers;
      pending.timer = deps.timers.setTimeout(() => {
        pending.timer = null;
        c.open.delete(pending.id);
        const cancel: ToClaude = { op: 'cancel', id: pending.id };
        send(c, { t: 'msg', data: cancel });
        // An answer the bridge could not read and could not tie to a call came while this one was open: it may
        // have been this call's.
        const unread = c.unreadAnswers > unreadBefore;
        settle(
          pending,
          failed(unread ? SAY.unreadAnswer : SAY.timedOut(Math.round(pending.ms / 1000)), 'call'),
        );
        pump(c);
      }, pending.ms);
      c.socket.write(line);
    }
  };

  const onLine = (c: Connection, text: string): void => {
    const line = readFromOriel(text);
    if (line === null && c.state === 'welcome' && isOtherVersionWelcome(text)) {
      // Oriel greets in another version of the protocol: a mismatch of builds, not an impostor.
      finish(c, failed(SAY.refused.version, 'connect'));
      return;
    }
    if (line === null) {
      finish(
        c,
        failed(
          c.state === 'open' ? SAY.garbled : SAY.impostor(c.userData),
          c.state === 'open' ? 'call' : 'connect',
        ),
      );
      return;
    }
    if (line.t === 'end') {
      finish(c, failed(SAY.ended[line.reason], c.state === 'open' ? 'call' : 'connect'));
      return;
    }
    if (line.t === 'refused' && c.state !== 'open') {
      if (line.reason === 'token' && !c.retried) {
        // Oriel may have restarted with a new token: read the document again and try once more.
        const waiters = [...c.waiters];
        c.waiters.clear();
        finish(c, failed(SAY.refused.token, 'connect'));
        const next = open(true);
        if (next.ok) {
          for (const waiter of waiters) {
            next.connection.waiters.add(waiter);
          }
        } else {
          for (const waiter of waiters) {
            waiter(next.failure);
          }
        }
        return;
      }
      finish(c, failed(SAY.refused[line.reason], 'connect'));
      return;
    }
    switch (c.state) {
      case 'welcome': {
        if (line.t !== 'welcome') {
          finish(c, failed(SAY.impostor(c.userData), 'connect'));
          return;
        }
        if (c.welcomeTimer !== null) {
          deps.timers.clearTimeout(c.welcomeTimer);
          c.welcomeTimer = null;
        }
        c.serverNonce = line.nonce;
        const client = helloClient(deps.client().name, deps.client().version);
        const hello = {
          t: 'hello',
          v: 1,
          extension: 'claude',
          client,
          session: deps.session,
          nonce: c.nonce,
          proof: deps.crypto.hmac(c.doc.token, proofText(PROOF.client, c.serverNonce, c.nonce)),
        };
        const helloLine = `${JSON.stringify(hello)}\n`;
        if (Buffer.byteLength(helloLine, 'utf8') > ENDPOINT_LIMITS.helloLine) {
          finish(c, failed(SAY.helloTooLarge, 'connect'));
          return;
        }
        c.state = 'hello';
        c.socket.write(helloLine);
        return;
      }
      case 'hello': {
        if (line.t !== 'ok') {
          finish(c, failed(SAY.impostor(c.userData), 'connect'));
          return;
        }
        const want = Buffer.from(
          deps.crypto.hmac(c.doc.token, proofText(PROOF.server, c.serverNonce, c.nonce)),
          'base64url',
        );
        const given = Buffer.from(line.proof, 'base64url');
        if (want.length !== given.length || !deps.crypto.timingSafeEqual(want, given)) {
          // Not Oriel: nothing more is sent to it.
          finish(c, failed(SAY.impostor(c.userData), 'connect'));
          return;
        }
        c.state = 'open';
        for (const waiter of [...c.waiters]) {
          waiter({ ok: true });
        }
        c.waiters.clear();
        pump(c);
        return;
      }
      case 'open': {
        if (line.t !== 'msg') {
          finish(c, failed(SAY.garbled, 'call'));
          return;
        }
        const answer = readAnswer(line.data);
        if (answer === null) {
          const id = answerId(line.data);
          const pending = id === null ? undefined : c.open.get(id);
          if (pending !== undefined) {
            c.open.delete(pending.id);
            settle(pending, failed(SAY.unreadAnswer, 'call'));
            pump(c);
          } else {
            c.unreadAnswers += 1;
          }
          return;
        }
        const pending = c.open.get(answer.id);
        if (pending !== undefined) {
          c.open.delete(answer.id);
          settle(pending, answer);
          pump(c);
        }
        return;
      }
      case 'gone':
        return;
    }
  };

  const onData = (c: Connection, chunk: Buffer): void => {
    let start = 0;
    while (c.state !== 'gone') {
      const end = chunk.indexOf(NEWLINE, start);
      if (end < 0) {
        const rest = chunk.subarray(start);
        c.pendingBytes += rest.length;
        if (c.pendingBytes > ENDPOINT_LIMITS.outLine) {
          finish(c, failed(SAY.oversized, c.state === 'open' ? 'call' : 'connect'));
          return;
        }
        if (rest.length > 0) {
          c.chunks.push(rest);
        }
        return;
      }
      const part = chunk.subarray(start, end);
      const bytes = c.pendingBytes + part.length;
      if (bytes > ENDPOINT_LIMITS.outLine) {
        finish(c, failed(SAY.oversized, c.state === 'open' ? 'call' : 'connect'));
        return;
      }
      const line = c.chunks.length === 0 ? part : Buffer.concat([...c.chunks, part], bytes);
      c.chunks = [];
      c.pendingBytes = 0;
      start = end + 1;
      onLine(c, line.toString('utf8'));
    }
  };

  /** Reads the document and connects; the handshake goes on in the socket's events. */
  const open = (
    retried: boolean,
  ):
    | { readonly ok: true; readonly connection: Connection }
    | { readonly ok: false; readonly failure: LinkFailure } => {
    const read = deps.endpoint();
    if (!read.ok) {
      return { ok: false, failure: failed(read.text, 'connect') };
    }
    let socket: Socket;
    try {
      socket = deps.connect(read.doc.path);
    } catch {
      return { ok: false, failure: failed(SAY.cannotConnect(read.userData), 'connect') };
    }
    const c: Connection = {
      socket,
      doc: read.doc,
      userData: read.userData,
      nonce: deps.crypto.randomBytes(32).toString('base64url'),
      state: 'welcome',
      serverNonce: '',
      waiters: new Set(),
      open: new Map(),
      queue: [],
      nextId: 1,
      chunks: [],
      pendingBytes: 0,
      welcomeTimer: null,
      retried,
      unreadAnswers: 0,
    };
    c.welcomeTimer = deps.timers.setTimeout(() => {
      c.welcomeTimer = null;
      if (c.state === 'welcome') {
        finish(c, failed(SAY.noWelcome, 'connect'));
      }
    }, ENDPOINT_LIMITS.helloMs);
    socket.on('data', (chunk: Buffer | string) => {
      onData(c, typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    });
    socket.on('error', () => {
      finish(
        c,
        c.state === 'welcome'
          ? failed(SAY.cannotConnect(c.userData), 'connect')
          : failed(SAY.lost, c.state === 'open' ? 'call' : 'connect'),
      );
    });
    socket.on('close', () => {
      finish(c, failed(SAY.lost, c.state === 'open' ? 'call' : 'connect'));
    });
    connection = c;
    return { ok: true, connection: c };
  };

  /** Waits until the connection is greeted, at most `personWaitMs`; the handshake itself goes on after that. */
  const ready = (
    c: Connection,
    signal: AbortSignal,
  ): Promise<{ readonly ok: true } | LinkFailure> => {
    if (c.state === 'open') {
      return Promise.resolve({ ok: true });
    }
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | null = null;
      const done = (result: { readonly ok: true } | LinkFailure): void => {
        if (timer !== null) {
          deps.timers.clearTimeout(timer);
        }
        signal.removeEventListener('abort', aborted);
        // After `refused token` the waiter may have moved to the connection that replaced `c`.
        c.waiters.delete(waiter);
        connection?.waiters.delete(waiter);
        resolve(result);
      };
      const waiter: Waiter = done;
      const aborted = (): void => done(failed(SAY.cancelled, 'cancelled'));
      c.waiters.add(waiter);
      signal.addEventListener('abort', aborted, { once: true });
      timer = deps.timers.setTimeout(() => {
        timer = null;
        done(failed(SAY.asking, 'connect'));
      }, deps.personWaitMs);
    });
  };

  const call = async (
    tool: string,
    args: unknown,
    signal: AbortSignal,
    ms = CALL_MS,
  ): Promise<LinkAnswer> => {
    if (signal.aborted) {
      return failed(SAY.cancelled, 'cancelled');
    }
    let c = connection;
    if (c === null) {
      const opened = open(false);
      if (!opened.ok) {
        return opened.failure;
      }
      c = opened.connection;
    }
    const greeted = await ready(c, signal);
    if (!('ok' in greeted)) {
      return greeted;
    }
    // A `refused token` may have put a new connection in this one's place while the call waited.
    const current = connection;
    if (current === null || current.state !== 'open') {
      return failed(SAY.lost, 'call');
    }
    return new Promise<LinkAnswer>((resolve) => {
      const pending: Pending = {
        id: current.nextId,
        tool,
        args,
        ms,
        signal,
        answer: resolve,
        timer: null,
        dropAbort: () => signal.removeEventListener('abort', aborted),
      };
      current.nextId += 1;
      const aborted = (): void => {
        const index = current.queue.indexOf(pending);
        if (index >= 0) {
          current.queue.splice(index, 1);
        } else if (current.open.delete(pending.id)) {
          const cancel: ToClaude = { op: 'cancel', id: pending.id };
          send(current, { t: 'msg', data: cancel });
        }
        settle(pending, failed(SAY.cancelled, 'cancelled'));
        pump(current);
      };
      signal.addEventListener('abort', aborted, { once: true });
      current.queue.push(pending);
      pump(current);
    });
  };

  return {
    call,
    get up() {
      return connection !== null && connection.state === 'open';
    },
    close() {
      const c = connection;
      if (c === null) {
        return;
      }
      const greeted = c.state === 'open';
      if (greeted) {
        send(c, { t: 'bye' });
      }
      finish(c, failed(SAY.closed, 'call'), greeted);
    },
  };
}
