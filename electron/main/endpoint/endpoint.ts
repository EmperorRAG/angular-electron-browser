/**
 * The endpoint (plan A.8): Oriel's one way in from another program. A Unix socket in a folder of mode 0700 (a
 * named pipe on Windows), never TCP, that listens only while an extension holding `endpoint` is on. A program
 * proves by HMAC that it holds the token of `endpoint.json`, Oriel proves the same back, and the person lets the
 * program in through a box of the system's. After that, main relays lines of JSON between the program and the
 * extension's host, and reads them only for their size and for being JSON.
 *
 * Pure: no `electron`, no `node:net`. The socket, the files and the cryptography come in as `deps`
 * (`endpoint-node.ts` gives the real ones). Every line of a client's is a stranger's: it is read through
 * `readFromClient`, with a limit in bytes before it is decoded. Nothing is logged but one fixed line of main's
 * own when the endpoint cannot listen: never a token, a path, a line or a name a client gave.
 */
import { HOST_LIMITS } from '../../extension-host/ext-protocol';
import { type JsonValue, measureJson } from '../../extension-host/json-value';
import type { Timers } from '../ipc/throttle';
import type { Ask, ExtensionsService, Question } from '../extensions/types';
import {
  cleanClientName,
  cleanClientVersion,
  isOtherVersion,
  proofText,
  readFromClient,
} from './endpoint-lines';
import {
  ENDPOINT_LIMITS,
  type FromClient,
  type FromOriel,
  PROOF,
  type Rendezvous,
} from './endpoint-protocol';
import { createLineReader, type LineReader } from './line-reader';

/** Why Oriel ends a client's connection. */
export type EndReason = Extract<FromOriel, { t: 'end' }>['reason'];
/** Why Oriel refuses a hello. */
export type RefusedReason = Extract<FromOriel, { t: 'refused' }>['reason'];
type Hello = Extract<FromClient, { t: 'hello' }>;

/** How long a link that Oriel ended may take to close before it is destroyed: a client may keep its side open. */
export const ENDING_MS = 2_000;
/** The most links that have not yet sent their hello: more are destroyed as they come. */
export const PENDING_LINKS = 16;
/** The one line the endpoint logs. */
export const CANNOT_LISTEN = 'Oriel: the endpoint cannot listen.';
/**
 * After a start that failed, the next is tried only once who listens has changed or this long has passed: the
 * extensions' store changes often, and a start that cannot succeed should not make a folder and log each time.
 */
export const RETRY_MS = 60_000;

/** One connection, as `endpoint-node.ts` hands it over. */
export interface Link {
  /** Writes one line, without its end: the link adds `\n`. `'full'`: the queue would pass `ENDPOINT_LIMITS.outQueue`, and nothing was written. */
  write(line: string): 'written' | 'full';
  /** Bytes waiting to be written. */
  queued(): number;
  onChunk(listener: (chunk: Uint8Array) => void): void;
  /** Once, however the link ended; an error ends it too. */
  onClose(listener: () => void): void;
  /** Ends it after what is queued. */
  end(): void;
  /** Ends it at once. */
  destroy(): void;
}

/** Where the socket is, made for one time of listening, and how to take it away again. */
export interface SocketPlace {
  readonly path: string;
  remove(): Promise<void>;
}

export interface EndpointDeps {
  /** A new place for the socket, or `null` when there is none that is safe. */
  readonly place: () => Promise<SocketPlace | null>;
  /** Listens at `path`; resolves once it listens, with the way to stop. */
  readonly serve: (
    path: string,
    onLink: (link: Link) => void,
  ) => Promise<{ close(): Promise<void> }>;
  readonly rendezvous: {
    write(doc: Rendezvous): Promise<void>;
    remove(): Promise<void>;
    /** Takes away what a run that did not quit left: its document, its socket and their folder. */
    sweep(): Promise<void>;
  };
  /** 32 random bytes, base64url. */
  readonly random: () => string;
  /** base64url(HMAC-SHA256(token, text)). */
  readonly prove: (token: string, text: string) => string;
  /** `timingSafeEqual`; false on unequal lengths. */
  readonly same: (a: string, b: string) => boolean;
  /** A box of the system's on a normal window; `null` when there is none, or nobody answered. */
  readonly ask: Ask;
  /** The question's words (P1's `programQuestion`). */
  readonly question: (name: string, client: string) => Question;
  readonly extensions: Pick<ExtensionsService, 'listening' | 'deliver' | 'hold' | 'name'>;
  /** A seeded run asks nobody. */
  readonly seeded: boolean;
  readonly timers: Timers;
  readonly identity: {
    readonly pid: number;
    readonly packaged: boolean;
    readonly version: string;
    readonly now: () => string;
  };
  /** Where the one fixed line goes; `console.error` when not given. */
  readonly log?: (line: string) => void;
}

export interface Endpoint {
  /** Listens or stops, as `extensions.listening()` now says, and ends the clients of an extension that left it. */
  sync(): Promise<void>;
  /** That extension's host ended, or the extension went off. */
  ended(extensionId: string): void;
  /**
   * The code under that id changed or went (part C's replace and Remove): what the person said of programs for it
   * ("Don't ask again until Oriel quits", and the pause after a no) was said of other code, and goes; a link of
   * it that is not yet a client is refused, and a client ended, and an answer still open is kept for nothing.
   */
  forget(extensionId: string): void;
  send(extensionId: string, client: string, data: JsonValue): 'sent' | 'gone' | 'too-large';
  /** Ends one client of that extension, or every one (`client: null`). */
  end(extensionId: string, client: string | null, reason: EndReason): void;
  /** At quit: every client hears `quitting`, the server stops, the socket, its folder and the document go. */
  close(): Promise<void>;
}

/**
 * Where a link is: `hello` until its first line; `asking` while the person is asked; `joining` while the
 * extension hears of it; `admitted` once it heard `ok`; `ending` once Oriel ended or refused it; `closed`.
 */
type Stage = 'hello' | 'asking' | 'joining' | 'admitted' | 'ending' | 'closed';

interface Connection {
  readonly link: Link;
  readonly token: string;
  readonly serverNonce: string;
  readonly reader: LineReader;
  stage: Stage;
  extension: string | null;
  /** The id the extension knows it by, once it is joining. */
  client: string | null;
  /** The extension heard `endpoint.connected`: it hears `endpoint.gone` once. */
  known: boolean;
  /** Its extension's host ended while it was there: the extension knows it no more, and hears nothing of it. */
  forgotten: boolean;
  release: (() => void) | null;
  question: { abort(): void } | null;
  timer: { readonly handle: unknown } | null;
}

interface Listening {
  readonly generation: number;
  readonly token: string;
  readonly place: SocketPlace;
  server: { close(): Promise<void> } | null;
}

/** A connection's stage, read anew after an `await` (where TypeScript keeps an older narrowing). */
const stageOf = (connection: Connection): Stage => connection.stage;

/** Links that hold a place among the clients: those the person is asked about count. */
const COUNTED: ReadonlySet<Stage> = new Set<Stage>(['asking', 'joining', 'admitted']);

async function quietly(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch {
    // Taking things away goes on whatever one step says.
  }
}

export function createEndpoint(deps: EndpointDeps): Endpoint {
  const { timers } = deps;
  const log = deps.log ?? ((line: string) => console.error(line));
  const connections = new Set<Connection>();
  /** When the person last said no, for each extension, by `timers.now()`. */
  const refusedAt = new Map<string, number>();
  /** Extensions the person let programs use with the box checked: in memory alone, until Oriel quits. */
  const trusted = new Set<string>();
  /** How many times the code under each id changed or went (`forget`): an answer given about earlier code keeps nothing. */
  const forgotten = new Map<string, number>();
  let questionOpen = false;
  let clients = 0;
  let generations = 0;
  let current: Listening | null = null;
  let swept = false;
  /** The last start that failed: for whom (the listening extensions, sorted) and when. */
  let failed: { readonly who: string; readonly at: number } | null = null;
  let shut = false;
  let closing: Promise<void> | null = null;
  let queue: Promise<void> = Promise.resolve();

  /** Runs `job` after every job before it: `sync` and `close` never run side by side. */
  const serial = (job: () => Promise<void>): Promise<void> => {
    const next = queue.then(job);
    queue = next.catch(() => undefined);
    return next;
  };

  const stopTimer = (connection: Connection): void => {
    if (connection.timer) {
      timers.clearTimeout(connection.timer.handle);
      connection.timer = null;
    }
  };

  const write = (connection: Connection, message: FromOriel): 'written' | 'full' =>
    connection.link.write(JSON.stringify(message));

  /** Leaves the link to its end: nothing it sends is read again, and its question goes. */
  const leave = (connection: Connection): void => {
    connection.stage = 'ending';
    connection.reader.stop();
    stopTimer(connection);
    connection.question?.abort();
  };

  /** Destroys the link without a word. */
  const drop = (connection: Connection): void => {
    if (connection.stage === 'ending' || connection.stage === 'closed') {
      return;
    }
    leave(connection);
    connection.link.destroy();
  };

  /**
   * Says `message` (if any), then ends the link after what is queued, and destroys it if it does not close in
   * time.
   */
  const finish = (connection: Connection, message: FromOriel | null): void => {
    if (connection.stage === 'ending' || connection.stage === 'closed') {
      return;
    }
    leave(connection);
    if (message && write(connection, message) === 'full') {
      connection.link.destroy();
      return;
    }
    connection.link.end();
    if (stageOf(connection) === 'closed') {
      return;
    }
    connection.timer = {
      handle: timers.setTimeout(() => {
        connection.timer = null;
        if (connection.stage !== 'closed') {
          connection.link.destroy();
        }
      }, ENDING_MS),
    };
  };

  const refuse = (connection: Connection, reason: RefusedReason): void => {
    finish(connection, { t: 'refused', reason });
  };

  const endConnection = (connection: Connection, reason: EndReason): void => {
    finish(connection, { t: 'end', reason });
  };

  const gone = (connection: Connection): void => {
    if (!connection.known || connection.extension === null || connection.client === null) {
      return;
    }
    connection.known = false;
    deps.extensions
      .deliver(connection.extension, 'endpoint.gone', { client: connection.client })
      .catch(() => undefined);
  };

  const closed = (connection: Connection): void => {
    if (connection.stage === 'closed') {
      return;
    }
    connection.stage = 'closed';
    connection.reader.stop();
    stopTimer(connection);
    connection.question?.abort();
    connection.question = null;
    connections.delete(connection);
    connection.release?.();
    connection.release = null;
    gone(connection);
  };

  /** The person's answer for this hello: whether to go on. Refuses the link itself when not. */
  const askPerson = async (
    connection: Connection,
    extension: string,
    name: string,
  ): Promise<boolean> => {
    if (deps.seeded || trusted.has(extension)) {
      return true;
    }
    const controller = new AbortController();
    connection.question = controller;
    questionOpen = true;
    const code = forgotten.get(extension) ?? 0;
    let answer: Awaited<ReturnType<Ask>>;
    try {
      answer = await deps.ask(
        deps.question(deps.extensions.name(extension), name),
        controller.signal,
      );
    } catch {
      answer = null;
    } finally {
      questionOpen = false;
      if (connection.question === controller) {
        connection.question = null;
      }
    }
    // What the person said holds whether or not the program is still there, but only for the code it was said of.
    if ((forgotten.get(extension) ?? 0) !== code) {
      if (connection.stage === 'asking') {
        refuse(connection, 'extension');
      }
      return false;
    }
    if (answer && !answer.yes) {
      refusedAt.set(extension, timers.now());
    } else if (answer?.yes && answer.checked) {
      trusted.add(extension);
    }
    if (connection.stage !== 'asking') {
      return false;
    }
    if (!answer?.yes) {
      refuse(connection, 'person');
      return false;
    }
    return true;
  };

  /** The checks of a hello, in their order (plan A.8), then the extension hears of the client. */
  const admit = async (connection: Connection, hello: Hello): Promise<void> => {
    const want = deps.prove(
      connection.token,
      proofText(PROOF.client, connection.serverNonce, hello.nonce),
    );
    // Nothing about extensions is said to a client that has not proved it holds the token.
    if (!deps.same(hello.proof, want)) {
      refuse(connection, 'token');
      return;
    }
    const extension = hello.extension;
    if (!deps.extensions.listening().includes(extension)) {
      refuse(connection, 'extension');
      return;
    }
    const counted = [...connections].filter((other) => COUNTED.has(other.stage));
    if (
      counted.length >= ENDPOINT_LIMITS.clients ||
      counted.filter((other) => other.extension === extension).length >=
        ENDPOINT_LIMITS.perExtension
    ) {
      refuse(connection, 'full');
      return;
    }
    const noAt = refusedAt.get(extension);
    if (noAt !== undefined && timers.now() - noAt < ENDPOINT_LIMITS.pauseAfterNoMs) {
      refuse(connection, 'paused');
      return;
    }
    if (questionOpen) {
      refuse(connection, 'busy');
      return;
    }
    connection.extension = extension;
    connection.stage = 'asking';
    const name = cleanClientName(hello.client.name);
    if (!(await askPerson(connection, extension, name))) {
      return;
    }

    connection.stage = 'joining';
    clients += 1;
    const client = `c${clients}`;
    connection.client = client;
    connection.release = deps.extensions.hold(extension);
    let answer: 'sent' | 'busy' | 'off';
    try {
      answer = await deps.extensions.deliver(extension, 'endpoint.connected', {
        client,
        name,
        version: cleanClientVersion(hello.client.version),
        session: hello.session,
      });
    } catch {
      answer = 'off';
    }
    if (answer === 'sent' && !connection.forgotten) {
      connection.known = true;
      // The link may have closed while the extension heard of it: it hears that it went, once.
      if (stageOf(connection) === 'closed') {
        gone(connection);
        return;
      }
    }
    if (answer !== 'sent') {
      // The extension refused it: the hold goes now, not when the link has closed.
      connection.release?.();
      connection.release = null;
    }
    if (stageOf(connection) !== 'joining') {
      return;
    }
    if (answer !== 'sent') {
      refuse(connection, answer === 'off' ? 'extension' : 'busy');
      return;
    }
    connection.stage = 'admitted';
    write(connection, {
      t: 'ok',
      client,
      proof: deps.prove(
        connection.token,
        proofText(PROOF.server, connection.serverNonce, hello.nonce),
      ),
    });
  };

  const heardHello = (connection: Connection, line: string): void => {
    stopTimer(connection);
    const read = readFromClient(line, false);
    if (read?.t !== 'hello') {
      if (isOtherVersion(line)) {
        refuse(connection, 'version');
      } else {
        drop(connection);
      }
      return;
    }
    // The checks run at once, up to the person's question: no later line is read before they did.
    void admit(connection, read).catch(() => drop(connection));
  };

  const relay = (connection: Connection, line: string): void => {
    const read = readFromClient(line, true);
    const extension = connection.extension;
    const client = connection.client;
    if (read === null || extension === null || client === null) {
      endConnection(connection, 'broken');
      return;
    }
    if (read.t === 'bye') {
      // The link ends quietly.
      finish(connection, null);
      return;
    }
    if (read.t !== 'msg' || measureJson(read.data, HOST_LIMITS.message) === null) {
      endConnection(connection, 'broken');
      return;
    }
    // Measured: plain JSON within the host's limits.
    const data = read.data as JsonValue;
    deps.extensions.deliver(extension, 'endpoint.message', { client, data }).then(
      (answer) => {
        if (connection.stage === 'admitted' && answer !== 'sent') {
          endConnection(connection, answer === 'off' ? 'extension-off' : 'broken');
        }
      },
      () => {
        if (connection.stage === 'admitted') {
          endConnection(connection, 'broken');
        }
      },
    );
  };

  const heard = (connection: Connection, line: string): void => {
    switch (connection.stage) {
      case 'hello':
        heardHello(connection, line);
        return;
      case 'admitted':
        relay(connection, line);
        return;
      case 'asking':
      case 'joining':
        // A line after the hello and before the answer.
        drop(connection);
        return;
      default:
        return;
    }
  };

  const tooLong = (connection: Connection): void => {
    if (connection.stage === 'admitted') {
      endConnection(connection, 'too-large');
    } else {
      drop(connection);
    }
  };

  const malformed = (connection: Connection): void => {
    if (connection.stage === 'admitted') {
      endConnection(connection, 'broken');
    } else {
      drop(connection);
    }
  };

  const linked = (generation: number, link: Link): void => {
    const listening = current;
    if (!listening || listening.generation !== generation || shut) {
      link.destroy();
      return;
    }
    let waiting = 0;
    for (const other of connections) {
      if (other.stage === 'hello') {
        waiting += 1;
      }
    }
    if (waiting >= PENDING_LINKS) {
      link.destroy();
      return;
    }
    const connection: Connection = {
      link,
      token: listening.token,
      serverNonce: deps.random(),
      reader: createLineReader(
        () =>
          connection.stage === 'admitted' ? ENDPOINT_LIMITS.inLine : ENDPOINT_LIMITS.helloLine,
        (line) => heard(connection, line),
        () => tooLong(connection),
        () => malformed(connection),
      ),
      stage: 'hello',
      extension: null,
      client: null,
      known: false,
      forgotten: false,
      release: null,
      question: null,
      timer: null,
    };
    connections.add(connection);
    link.onChunk((chunk) => connection.reader.push(chunk));
    link.onClose(() => closed(connection));
    write(connection, { t: 'welcome', v: 1, nonce: connection.serverNonce });
    connection.timer = {
      handle: timers.setTimeout(() => {
        connection.timer = null;
        if (connection.stage === 'hello') {
          drop(connection);
        }
      }, ENDPOINT_LIMITS.helloMs),
    };
  };

  /** Every link of `extension` that is not yet a client is refused, and every client of it ended. */
  const leaveExtension = (extension: string, reason: EndReason): void => {
    for (const connection of [...connections]) {
      if (connection.extension !== extension) {
        continue;
      }
      if (connection.stage === 'admitted') {
        endConnection(connection, reason);
      } else if (connection.stage === 'asking' || connection.stage === 'joining') {
        refuse(connection, 'extension');
      }
    }
  };

  /** Starts to listen; false when it could not. */
  const start = async (): Promise<boolean> => {
    let place: SocketPlace | null;
    try {
      place = await deps.place();
    } catch {
      place = null;
    }
    if (!place) {
      log(CANNOT_LISTEN);
      return false;
    }
    generations += 1;
    const generation = generations;
    const listening: Listening = { generation, token: deps.random(), place, server: null };
    current = listening;
    try {
      listening.server = await deps.serve(place.path, (link) => linked(generation, link));
      // Written only once the socket listens, and new each time it starts to.
      await deps.rendezvous.write({
        v: 1,
        pid: deps.identity.pid,
        path: place.path,
        token: listening.token,
        since: deps.identity.now(),
        packaged: deps.identity.packaged,
        version: deps.identity.version,
      });
    } catch {
      await stop('extension-off');
      log(CANNOT_LISTEN);
      return false;
    }
    return true;
  };

  const stop = async (reason: 'extension-off' | 'quitting'): Promise<void> => {
    const listening = current;
    current = null;
    for (const connection of [...connections]) {
      if (connection.stage === 'admitted') {
        endConnection(connection, reason);
      } else if (
        reason === 'extension-off' &&
        (connection.stage === 'asking' || connection.stage === 'joining')
      ) {
        refuse(connection, 'extension');
      } else {
        drop(connection);
      }
    }
    if (!listening) {
      return;
    }
    const server = listening.server;
    if (server) {
      await quietly(() => server.close());
    }
    await quietly(() => listening.place.remove());
    await quietly(() => deps.rendezvous.remove());
  };

  const syncNow = async (): Promise<void> => {
    if (shut) {
      return;
    }
    if (!swept) {
      swept = true;
      await quietly(() => deps.rendezvous.sweep());
    }
    const listening = new Set(deps.extensions.listening());
    for (const connection of [...connections]) {
      if (connection.extension !== null && !listening.has(connection.extension)) {
        leaveExtension(connection.extension, 'extension-off');
      }
    }
    if (listening.size > 0 && !current) {
      const who = [...listening].sort().join('\n');
      if (failed && failed.who === who && timers.now() - failed.at < RETRY_MS) {
        return;
      }
      failed = (await start()) ? null : { who, at: timers.now() };
    } else if (listening.size === 0) {
      // Nobody listens: whoever listens next is a change, and is tried at once.
      failed = null;
      if (current) {
        await stop('extension-off');
      }
    }
  };

  return {
    sync: () => serial(syncNow),

    ended: (extensionId) => {
      const reason = deps.extensions.listening().includes(extensionId)
        ? 'host-ended'
        : 'extension-off';
      if (reason === 'host-ended') {
        // The extension's memory of these clients died with its host: a new host is not woken to hear that
        // clients it never knew have gone.
        for (const connection of connections) {
          if (connection.extension === extensionId) {
            connection.known = false;
            connection.forgotten = true;
          }
        }
      }
      leaveExtension(extensionId, reason);
    },

    forget: (extensionId) => {
      forgotten.set(extensionId, (forgotten.get(extensionId) ?? 0) + 1);
      trusted.delete(extensionId);
      refusedAt.delete(extensionId);
      leaveExtension(extensionId, 'extension-off');
    },

    send: (extensionId, client, data) => {
      const connection = [...connections].find(
        (one) => one.stage === 'admitted' && one.extension === extensionId && one.client === client,
      );
      if (!connection) {
        return 'gone';
      }
      const line = JSON.stringify({ t: 'msg', data } satisfies FromOriel);
      const bytes = Buffer.byteLength(line, 'utf8');
      if (bytes > ENDPOINT_LIMITS.outLine) {
        return 'too-large';
      }
      if (
        connection.link.queued() + bytes + 1 > ENDPOINT_LIMITS.outQueue ||
        connection.link.write(line) === 'full'
      ) {
        endConnection(connection, 'slow-reader');
        return 'gone';
      }
      return 'sent';
    },

    end: (extensionId, client, reason) => {
      for (const connection of [...connections]) {
        if (
          connection.stage === 'admitted' &&
          connection.extension === extensionId &&
          (client === null || connection.client === client)
        ) {
          endConnection(connection, reason);
        }
      }
    },

    close: () => {
      closing ??= serial(async () => {
        shut = true;
        await stop('quitting');
      });
      return closing;
    },
  };
}
