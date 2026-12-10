import type { ElectronApplication } from '@playwright/test';
import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { newRun } from './model';

/**
 * What a script in a page can send to the network, and what hears it. Listeners of the test's own, a UDP socket
 * and a TCP server on 127.0.0.1 at ports the system gives, stand in for a server elsewhere: every way out is
 * pointed at them, and nothing outside this computer is ever asked. Where a way leaves nothing that a listener
 * can hear, main's own witnesses stand in: Electron's `preconnect` event, which says that a page's hint reached
 * the browser, and the network service's log, which shows a host looked up. A name the tests look up ends in
 * `.localhost`, which Chromium answers itself, with the loopback address, and never asks a DNS server.
 */

/** What the listeners heard: a line for each datagram, and one for each connection with what came over it first. */
export interface Heard {
  readonly udp: readonly string[];
  readonly tcp: readonly string[];
}

/** What a closed way leaves the listeners. */
export const NOTHING: Heard = { udp: [], tcp: [] };

/** The magic number at the fifth byte of every STUN message, TURN's included (RFC 8489). */
const STUN_COOKIE = 0x2112a442;

/** The two requests of STUN's that the tests meet, by their message type. */
const STUN_KINDS: Readonly<Record<number, string>> = {
  0x0001: 'a STUN Binding request',
  0x0003: 'a TURN Allocate request',
};

/** The address the UDP listener answers a STUN Binding request with: in TEST-NET-3, which nobody holds. */
export const ANSWERED_ADDRESS = '203.0.113.7';

/** What a datagram, or the first bytes of a connection, are, in a few words. */
function kindOf(bytes: Buffer): string {
  if (bytes.length === 0) {
    return 'nothing';
  }
  if (bytes.length >= 20 && bytes.readUInt32BE(4) === STUN_COOKIE) {
    const type = bytes.readUInt16BE(0);
    return STUN_KINDS[type] ?? `a STUN message of type 0x${type.toString(16)}`;
  }
  const line = /^([A-Z]+ \S+ HTTP\/1\.[01])\r\n/.exec(bytes.toString('latin1'));
  if (line) {
    return `an HTTP request, ${line[1]}`;
  }
  const first = bytes[0] ?? 0;
  if (first === 0x16) {
    return 'a TLS handshake';
  }
  // QUIC's long header: its form bit and its fixed bit.
  if ((first & 0xc0) === 0xc0) {
    return 'a QUIC packet';
  }
  return `${bytes.length} bytes of another kind`;
}

/**
 * A STUN Binding success response to `request`, which tells the asker that it is seen at `ANSWERED_ADDRESS`. A
 * page that is given it has had an answer from the listener: the way out is a way in too.
 */
function stunAnswer(request: Buffer, port: number): Buffer {
  const answer = Buffer.alloc(32);
  answer.writeUInt16BE(0x0101, 0);
  answer.writeUInt16BE(12, 2);
  answer.writeUInt32BE(STUN_COOKIE, 4);
  request.copy(answer, 8, 8, 20);
  // XOR-MAPPED-ADDRESS, IPv4.
  answer.writeUInt16BE(0x0020, 20);
  answer.writeUInt16BE(8, 22);
  answer.writeUInt8(0, 24);
  answer.writeUInt8(0x01, 25);
  answer.writeUInt16BE(port ^ (STUN_COOKIE >>> 16), 26);
  const address = ANSWERED_ADDRESS.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  answer.writeUInt32BE((address ^ STUN_COOKIE) >>> 0, 28);
  return answer;
}

/** The two listeners of one way: their ports, what they have heard, and their end. */
export interface Listeners {
  readonly udp: number;
  readonly tcp: number;
  heard(): Heard;
  close(): Promise<void>;
}

/**
 * Opens a UDP socket and a TCP server on 127.0.0.1, each at a port the system gives. The UDP socket answers a
 * STUN Binding request; the TCP server answers nothing and holds each connection until the end.
 */
export async function listen(): Promise<Listeners> {
  const datagrams: string[] = [];
  const udp = createSocket('udp4');
  udp.on('message', (bytes, from) => {
    const kind = kindOf(bytes);
    datagrams.push(`${kind} (${bytes.length} bytes)`);
    if (kind === 'a STUN Binding request') {
      udp.send(stunAnswer(bytes, from.port), from.port, from.address, () => undefined);
    }
  });
  await new Promise<void>((done) => udp.bind(0, '127.0.0.1', done));

  const connections: { first: Buffer; readonly socket: Socket }[] = [];
  let closing = false;
  const tcp = createServer((socket) => {
    if (closing) {
      socket.destroy();
      return;
    }
    const connection = { first: Buffer.alloc(0), socket };
    connections.push(connection);
    socket.on('data', (bytes) => {
      if (connection.first.length < 512) {
        connection.first = Buffer.concat([connection.first, bytes]).subarray(0, 512);
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((done) => tcp.listen(0, '127.0.0.1', done));

  return {
    udp: udp.address().port,
    tcp: (tcp.address() as AddressInfo).port,
    heard: () => ({
      udp: [...datagrams],
      tcp: connections.map(({ first }) => `a connection, then ${kindOf(first)}`),
    }),
    close: async () => {
      closing = true;
      const closed = Promise.all([
        new Promise<void>((done) => udp.close(() => done())),
        new Promise<void>((done) => tcp.close(() => done())),
      ]);
      for (const { socket } of connections) {
        socket.destroy();
      }
      await closed;
    },
  };
}

// -------------------------------------------------------------------------------------------------------------
// The ways out, as a page's script takes them. Each script answers within a few seconds, whatever happens.

/** Where one way is pointed: the two listeners' ports, and a name of its own that ends in `.localhost`. */
export interface Aim {
  readonly udp: number;
  readonly tcp: number;
  readonly name: string;
}

/** How long a peer connection gathers before its script looks at what it has. */
export const PEER_MS = 3_000;

/** What a page's peer connection came to. */
export interface PeerOutcome {
  /** `made`, or the name of what was thrown, and where. */
  readonly made: string;
  readonly state?: string;
  /** Each candidate's type and protocol. */
  readonly gathered: readonly string[];
  /** The addresses of the candidates a server gave: what the listener answered, when it got through. */
  readonly fromServer: readonly string[];
  /** The codes of `icecandidateerror`. */
  readonly errors: readonly number[];
}

/** `what`, a promise, or 'no answer' after `ms`. */
const within = (what: string, ms = 3_000): string =>
  `Promise.race([${what}, new Promise((answer) => setTimeout(() => answer('no answer'), ${ms}))])`;

/**
 * A peer connection with one ICE server and a data channel: its offer starts ICE, which asks the server where
 * the page is seen from (STUN) or for an address to relay through (TURN), with no permission asked. It gathers
 * for `PEER_MS`, and the whole answers within two seconds more.
 */
export const peerCode = (server: Readonly<Record<string, string>>): string =>
  within(
    `(async () => {
  let peer;
  try {
    peer = new RTCPeerConnection({ iceServers: [${JSON.stringify(server)}] });
  } catch (error) {
    return { made: error.name, gathered: [], fromServer: [], errors: [] };
  }
  const gathered = [];
  const fromServer = [];
  const errors = [];
  peer.onicecandidate = ({ candidate }) => {
    if (candidate && candidate.candidate) {
      gathered.push(candidate.type + ' ' + candidate.protocol);
      if (candidate.type === 'srflx' || candidate.type === 'relay') fromServer.push(candidate.address);
    }
  };
  peer.onicecandidateerror = (event) => errors.push(event.errorCode);
  try {
    peer.createDataChannel('t2');
    await peer.setLocalDescription(await peer.createOffer());
  } catch (error) {
    peer.close();
    return { made: 'offer: ' + error.name, gathered, fromServer, errors };
  }
  await new Promise((answer) => setTimeout(answer, ${PEER_MS}));
  const state = peer.iceGatheringState;
  peer.close();
  return { made: 'made', state, gathered, fromServer, errors };
})()`,
    PEER_MS + 2_000,
  );

/** A `<link>` of `rel` to `href`, put into the document as a page's script puts one. */
export const hintCode = (rel: string, href: string): string => `(() => {
  const link = document.createElement('link');
  link.rel = ${JSON.stringify(rel)};
  link.href = ${JSON.stringify(href)};
  (document.head ?? document.documentElement).append(link);
  return 'added';
})()`;

export const fetchCode = (url: string): string =>
  within(`fetch(${JSON.stringify(url)}).then(() => 'answered', (error) => error.name)`);

/** `make` builds the thing whose events are listened to; `open` and `error` are its two outcomes. */
const eventsCode = (make: string, open: string, failed: string): string =>
  within(`new Promise((answer) => {
    try {
      const thing = ${make};
      thing.addEventListener(${JSON.stringify(open)}, () => answer(${JSON.stringify(open)}));
      thing.addEventListener('error', () => answer(${failed}));
    } catch (error) {
      answer(error.name);
    }
  })`);

export const socketCode = (url: string): string =>
  eventsCode(`new WebSocket(${JSON.stringify(url)})`, 'open', `'error'`);

export const eventSourceCode = (url: string): string =>
  eventsCode(
    `new EventSource(${JSON.stringify(url)})`,
    'open',
    `thing.readyState === EventSource.CLOSED ? 'closed' : 'error'`,
  );

export const imageCode = (url: string): string =>
  eventsCode(
    `Object.assign(document.createElement('img'), { src: ${JSON.stringify(url)} })`,
    'load',
    `'error'`,
  );

export const scriptCode = (url: string): string =>
  eventsCode(
    `(document.head ?? document.documentElement).appendChild(Object.assign(document.createElement('script'), { src: ${JSON.stringify(url)} }))`,
    'load',
    `'error'`,
  );

export const beaconCode = (url: string): string => `(() => {
  try {
    return String(navigator.sendBeacon(${JSON.stringify(url)}, 't2'));
  } catch (error) {
    return error.name;
  }
})()`;

export const transportCode = (url: string): string =>
  within(`(async () => {
    if (typeof WebTransport !== 'function') return 'not there';
    try {
      const transport = new WebTransport(${JSON.stringify(url)});
      return await transport.ready.then(() => 'ready', (error) => error.name);
    } catch (error) {
      return error.name;
    }
  })()`);

// -------------------------------------------------------------------------------------------------------------
// The page that tries, and main's witnesses.

/** Runs `code` in the page of the web contents at `pattern`, from main, and answers what it gives. */
export function inContents(
  app: ElectronApplication,
  pattern: RegExp,
  code: string,
): Promise<unknown> {
  return app.evaluate(
    async ({ webContents }, [source, script]) => {
      const contents = webContents
        .getAllWebContents()
        .find((each) => !each.isDestroyed() && new RegExp(source).test(each.getURL()));
      if (!contents) {
        throw new Error(`No web contents at ${source}.`);
      }
      return (await contents.executeJavaScript(script)) as unknown;
    },
    [pattern.source, code] as const,
  );
}

interface Hints {
  orielHinted?: string[];
  orielHintWatched?: string[];
}

/**
 * Notes, from now on, every address a page asks the session of the web contents at `pattern` to preconnect to
 * (Electron's `preconnect` event: the page's hint has reached the browser). Returns a look at them.
 */
export async function watchPreconnects(
  app: ElectronApplication,
  pattern: RegExp,
): Promise<() => Promise<readonly string[]>> {
  await app.evaluate(({ webContents }, source) => {
    const kept = globalThis as Hints;
    const seen = (kept.orielHinted ??= []);
    const watched = (kept.orielHintWatched ??= []);
    if (watched.includes(source)) {
      return;
    }
    const contents = webContents
      .getAllWebContents()
      .find((each) => !each.isDestroyed() && new RegExp(source).test(each.getURL()));
    if (!contents) {
      throw new Error(`No web contents at ${source}.`);
    }
    watched.push(source);
    contents.session.on('preconnect', (_event, url) => {
      seen.push(url);
    });
  }, pattern.source);
  return () => app.evaluate(() => [...new Set((globalThis as Hints).orielHinted ?? [])]);
}

/** Writes the network service's log to `file` while `during` runs, and answers the log as text. */
export async function netLogDuring(
  app: ElectronApplication,
  file: string,
  during: () => Promise<void>,
): Promise<string> {
  await app.evaluate(({ netLog }, where) => netLog.startLogging(where), file);
  try {
    await during();
  } finally {
    await app.evaluate(({ netLog }) => netLog.stopLogging());
  }
  return readFileSync(file, 'utf8');
}

/** A page that tries the ways: its web contents, by address, and how a script is run in it. */
export interface Trier {
  readonly pattern: RegExp;
  run(code: string): Promise<unknown>;
}

/** One way out: its script, and whether it looks a name up. */
export interface Way {
  readonly name: string;
  code(aim: Aim): string;
  /** The way looks `aim.name` up: the network service's log is kept while it runs. */
  readonly lookup?: boolean;
}

/** What one way came to. */
export interface Tried {
  /** What the page's script answered. */
  readonly page: unknown;
  readonly heard: Heard;
  /** The addresses of the listener's port that the page's session was asked to preconnect to. */
  readonly hinted: readonly string[];
  /** Whether the network service's log shows `aim.name` looked up; `null` for a way that looks nothing up. */
  readonly lookedUp: boolean | null;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Has `trier`'s page take `way` at listeners of its own, waits a second more for whatever is on its way, and
 * answers what each witness has. `log`: the file for the network service's log.
 */
export async function tryWay(
  app: ElectronApplication,
  trier: Trier,
  way: Way,
  log: string,
): Promise<Tried> {
  const listeners = await listen();
  const aim: Aim = { udp: listeners.udp, tcp: listeners.tcp, name: `t2-${newRun()}.localhost` };
  const hinted = await watchPreconnects(app, trier.pattern);
  try {
    let page: unknown = null;
    const take = async (): Promise<void> => {
      page = await trier.run(way.code(aim));
      await pause(1_000);
    };
    const lookedUp = way.lookup ? (await netLogDuring(app, log, take)).includes(aim.name) : null;
    if (!way.lookup) {
      await take();
    }
    return {
      page,
      heard: listeners.heard(),
      hinted: (await hinted()).filter((url) => url.includes(`:${aim.tcp}/`)),
      lookedUp,
    };
  } finally {
    await listeners.close();
  }
}
