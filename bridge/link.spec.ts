import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ENDPOINT_LIMITS,
  PROOF,
  type FromOriel,
} from '../electron/main/endpoint/endpoint-protocol';
import type { FromClaude } from '../extensions/claude/claude-protocol';
import { SAY } from './answers';
import { createLink, helloClient, type Link, type LinkDeps } from './link';
import { proofText } from './protocol-read';

const TOKEN = randomBytes(32).toString('base64url');
const prove = (token: string, text: string): string =>
  createHmac('sha256', token).update(text).digest('base64url');

type Refusal = Extract<FromOriel, { t: 'refused' }>['reason'];
type Ending = Extract<FromOriel, { t: 'end' }>['reason'];

interface Hello {
  readonly t: 'hello';
  readonly v: number;
  readonly extension: string;
  readonly client: { readonly name: string; readonly version: string };
  readonly session: string;
  readonly nonce: string;
  readonly proof: string;
}

interface Call {
  readonly op: 'call';
  readonly id: number;
  readonly tool: string;
  readonly args: unknown;
}

/** One client's connection to the fake Oriel. */
interface Peer {
  readonly socket: Socket;
  write(message: unknown): void;
  /** Writes raw bytes. */
  raw(bytes: Buffer | string): void;
}

interface FakeOptions {
  /** What Oriel answers a hello whose proof is right: `ok` (the default), a refusal, or nothing yet. */
  readonly hello?: (
    count: number,
    hello: Hello,
    peer: Peer,
    serverNonce: string,
  ) => 'ok' | Refusal | 'hold';
  /** A server proof that is not Oriel's. */
  readonly wrongProof?: boolean;
  /** The fake Claude extension: answers a call (or not). */
  readonly extension?: (call: Call, peer: Peer) => void;
  /** The token the fake holds (another one makes every hello's proof wrong). */
  readonly token?: string;
  /** The protocol's version in `welcome` (1 by default). */
  readonly welcomeVersion?: number;
}

const made: string[] = [];
const servers: Server[] = [];
const links: Link[] = [];
afterEach(async () => {
  for (const link of links.splice(0)) {
    link.close();
  }
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

/** A fake Oriel endpoint on a Unix socket in a folder of mode 0700, speaking A.8. */
async function fakeOriel(options: FakeOptions = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-endpoint-'));
  made.push(folder);
  fs.chmodSync(folder, 0o700);
  const sock = path.join(folder, 'e.sock');
  const token = options.token ?? TOKEN;
  /** Every line any client wrote, as it came. */
  const received: string[] = [];
  const peers: Peer[] = [];
  let hellos = 0;
  const server = createServer((socket) => {
    const peer: Peer = {
      socket,
      write: (message) => socket.write(`${JSON.stringify(message)}\n`),
      raw: (bytes) => socket.write(bytes),
    };
    peers.push(peer);
    const serverNonce = randomBytes(32).toString('base64url');
    let greeted = false;
    let buffer = '';
    peer.write({ t: 'welcome', v: options.welcomeVersion ?? 1, nonce: serverNonce });
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        received.push(line);
        const message = JSON.parse(line) as { t: string; data?: unknown };
        if (!greeted) {
          const hello = message as Hello;
          hellos += 1;
          const want = prove(token, proofText(PROOF.client, serverNonce, hello.nonce));
          if (hello.proof !== want) {
            peer.write({ t: 'refused', reason: 'token' });
            socket.end();
            return;
          }
          const answer = options.hello?.(hellos, hello, peer, serverNonce) ?? 'ok';
          if (answer === 'hold') {
            // The person is asked: the next line, once the test greets the client, is a call.
            greeted = true;
            return;
          }
          if (answer !== 'ok') {
            peer.write({ t: 'refused', reason: answer });
            socket.end();
            return;
          }
          greeted = true;
          peer.write({
            t: 'ok',
            client: 'c1',
            proof: options.wrongProof
              ? prove(randomBytes(32).toString('base64url'), 'x')
              : prove(token, proofText(PROOF.server, serverNonce, hello.nonce)),
          });
        } else if (message.t === 'msg') {
          const data = message.data as Call | { op: 'cancel' };
          if (data.op === 'call') {
            options.extension?.(data, peer);
          }
        }
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(sock, resolve));
  /** Lets the fake Oriel greet a held hello. */
  const greet = (peer: Peer, hello: Hello, serverNonce: string): void =>
    peer.write({
      t: 'ok',
      client: 'c1',
      proof: prove(token, proofText(PROOF.server, serverNonce, hello.nonce)),
    });
  return {
    sock,
    received,
    peers,
    greet,
    get hellos() {
      return hellos;
    },
    messages: () =>
      received
        .map(
          (line) =>
            JSON.parse(line) as { t: string; data?: { op: string; id: number; tool?: string } },
        )
        .filter((message) => message.t === 'msg'),
  };
}

const echo = (call: Call, peer: Peer): void => {
  const answer: FromClaude = {
    op: 'result',
    id: call.id,
    content: [{ type: 'text', text: `${call.tool} done` }],
  };
  peer.write({ t: 'msg', data: answer });
};

function linkTo(sock: string, over: Partial<LinkDeps> = {}): { link: Link; reads: () => number } {
  let reads = 0;
  const link = createLink({
    endpoint: () => {
      reads += 1;
      return {
        ok: true,
        userData: '/profile',
        doc: {
          v: 1,
          pid: process.pid,
          path: sock,
          token: TOKEN,
          since: '2026-12-10T11:00:00Z',
          packaged: false,
          version: '0.0.0',
        },
      };
    },
    connect: (socketPath) => connect(socketPath),
    crypto: { randomBytes, hmac: prove, timingSafeEqual },
    timers: {
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (timer) => clearTimeout(timer),
    },
    client: () => ({ name: 'Claude Code', version: '2.1.0' }),
    session: 'mcp-0a1b2c3d',
    personWaitMs: 5_000,
    ...over,
  });
  links.push(link);
  return { link, reads: () => reads };
}

const signal = (): AbortSignal => new AbortController().signal;
const until = async (ok: () => boolean, ms = 2_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) {
      throw new Error('timed out waiting');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('the handshake', () => {
  it('proves the token both ways, and the token appears in no line the bridge writes', async () => {
    let seen: Hello | null = null;
    const oriel = await fakeOriel({
      hello: (_n, hello) => {
        seen = hello;
        return 'ok';
      },
      extension: echo,
    });
    const { link } = linkTo(oriel.sock);
    const answer = await link.call('tabs_context_mcp', { createIfEmpty: false }, signal());
    expect(answer).toEqual({
      op: 'result',
      id: 1,
      content: [{ type: 'text', text: 'tabs_context_mcp done' }],
    });
    expect(link.up).toBe(true);
    expect(seen).toMatchObject({
      t: 'hello',
      v: 1,
      extension: 'claude',
      client: { name: 'Claude Code', version: '2.1.0' },
      session: 'mcp-0a1b2c3d',
    });
    const hello = seen as unknown as Hello;
    expect(hello.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(hello.nonce, 'base64url')).toHaveLength(32);
    expect(Object.keys(hello).sort()).toEqual([
      'client',
      'extension',
      'nonce',
      'proof',
      'session',
      't',
      'v',
    ]);
    expect(Buffer.byteLength(oriel.received[0] ?? '')).toBeLessThanOrEqual(
      ENDPOINT_LIMITS.helloLine,
    );
    expect(oriel.messages()[0]?.data).toEqual({
      op: 'call',
      id: 1,
      tool: 'tabs_context_mcp',
      args: { createIfEmpty: false },
    });
    link.close();
    await until(() => oriel.received.some((line) => line === '{"t":"bye"}'));
    for (const line of oriel.received) {
      expect(line).not.toContain(TOKEN);
    }
  });

  it('cleans the client’s name and version as Oriel keeps them', () => {
    expect(helloClient('Claude‮ Code — 2', '1.0 (beta)')).toEqual({
      name: 'Claude Code 2',
      version: '1.0beta',
    });
    expect(helloClient('\u0000', '')).toEqual({ name: 'mcp-client', version: '' });
    expect(helloClient('n'.repeat(300), 'v'.repeat(80))).toEqual({
      name: 'n'.repeat(64),
      version: 'v'.repeat(32),
    });
  });

  it('closes the link at a wrong server proof and sends nothing more', async () => {
    const oriel = await fakeOriel({ wrongProof: true, extension: echo });
    const { link } = linkTo(oriel.sock);
    const answer = await link.call('navigate', { tabId: 1, url: 'https://example.com' }, signal());
    expect(answer).toEqual({ op: 'failed', text: SAY.impostor('/profile'), reason: 'connect' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(oriel.received).toHaveLength(1);
    expect(link.up).toBe(false);
  });

  it('says the versions differ when Oriel greets in another one, and sends nothing', async () => {
    const oriel = await fakeOriel({ welcomeVersion: 2 });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.refused.version,
      reason: 'connect',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(oriel.received).toEqual([]);
  });

  it('sends no hello over its limit, and says so in words of its own', async () => {
    const oriel = await fakeOriel();
    const { link } = linkTo(oriel.sock, { session: 's'.repeat(5_000) });
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.helloTooLarge,
      reason: 'connect',
    });
    expect(oriel.received).toEqual([]);
  });

  it('says why at each refusal', async () => {
    for (const reason of ['extension', 'person', 'busy', 'full', 'paused', 'version'] as const) {
      const oriel = await fakeOriel({ hello: () => reason });
      const { link } = linkTo(oriel.sock);
      expect(await link.call('oriel_windows', {}, signal()), reason).toEqual({
        op: 'failed',
        text: SAY.refused[reason],
        reason: 'connect',
      });
    }
  });

  it('reads the document again after `refused token` and tries once more', async () => {
    const oriel = await fakeOriel({ hello: (n) => (n === 1 ? 'token' : 'ok'), extension: echo });
    const { link, reads } = linkTo(oriel.sock);
    expect(await link.call('oriel_windows', {}, signal())).toMatchObject({ op: 'result', id: 1 });
    expect(reads()).toBe(2);
    expect(oriel.hellos).toBe(2);
  });

  it('gives up after a second `refused token`', async () => {
    const oriel = await fakeOriel({ token: randomBytes(32).toString('base64url') });
    const { link, reads } = linkTo(oriel.sock);
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.refused.token,
      reason: 'connect',
    });
    expect(reads()).toBe(2);
    expect(oriel.hellos).toBe(2);
  });

  it('says that Oriel is asking the person after the wait, and the next call joins the same handshake', async () => {
    let held: { peer: Peer; hello: Hello; nonce: string } | null = null;
    const oriel = await fakeOriel({
      hello: (_n, hello, peer, nonce) => {
        held = { peer, hello, nonce };
        return 'hold';
      },
      extension: echo,
    });
    const { link } = linkTo(oriel.sock, { personWaitMs: 100 });
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.asking,
      reason: 'connect',
    });
    const second = link.call('oriel_windows', {}, signal());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(oriel.peers).toHaveLength(1);
    expect(oriel.hellos).toBe(1);
    // The person answers: Oriel greets the held hello.
    const pending = held as unknown as { peer: Peer; hello: Hello; nonce: string };
    oriel.greet(pending.peer, pending.hello, pending.nonce);
    expect(await second).toMatchObject({ op: 'result', id: 1 });
    expect(oriel.peers).toHaveLength(1);
  });

  it('waits 50 seconds in the MCP server and 120 on the command line', async () => {
    const { PERSON_WAIT_MS } = await import('./link');
    expect(PERSON_WAIT_MS).toEqual({ server: 50_000, cli: 120_000 });
  });

  it('gives up when Oriel does not greet within 10 seconds', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-endpoint-'));
    made.push(folder);
    const sock = path.join(folder, 'e.sock');
    const silent = createServer(() => undefined);
    servers.push(silent);
    await new Promise<void>((resolve) => silent.listen(sock, resolve));
    let asked = 0;
    // A clock a thousand times faster: helloMs is 10 ms here.
    const { link } = linkTo(sock, {
      timers: {
        setTimeout: (run, ms) => {
          if (ms === ENDPOINT_LIMITS.helloMs) {
            asked += 1;
          }
          return setTimeout(run, ms === ENDPOINT_LIMITS.helloMs ? ms / 1_000 : ms);
        },
        clearTimeout: (timer) => clearTimeout(timer),
      },
    });
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.noWelcome,
      reason: 'connect',
    });
    expect(asked).toBe(1);
  });

  it('answers that it cannot connect when nothing listens', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-endpoint-'));
    made.push(folder);
    const { link } = linkTo(path.join(folder, 'e.sock'));
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.cannotConnect('/profile'),
      reason: 'connect',
    });
  });

  it('answers with the document’s own text when there is no Oriel', async () => {
    const link = createLink({
      endpoint: () => ({ ok: false, missing: true, text: SAY.dead }),
      connect: () => {
        throw new Error('never');
      },
      crypto: { randomBytes, hmac: prove, timingSafeEqual },
      timers: {
        setTimeout: (run, ms) => setTimeout(run, ms),
        clearTimeout: (timer) => clearTimeout(timer),
      },
      client: () => ({ name: 'x', version: '1' }),
      session: 'cli',
      personWaitMs: 100,
    });
    expect(await link.call('oriel_windows', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.dead,
      reason: 'connect',
    });
  });
});

describe('calls', () => {
  it('answers every open call at each `end`', async () => {
    for (const reason of [
      'extension-off',
      'host-ended',
      'quitting',
      'too-large',
      'slow-reader',
      'broken',
    ] as const) {
      const oriel = await fakeOriel({ extension: () => undefined });
      const { link } = linkTo(oriel.sock);
      const calls = [link.call('a', {}, signal()), link.call('b', {}, signal())];
      await until(() => oriel.messages().length === 2);
      oriel.peers[0]?.write({ t: 'end', reason: reason satisfies Ending });
      for (const answer of await Promise.all(calls)) {
        expect(answer, reason).toEqual({ op: 'failed', text: SAY.ended[reason], reason: 'call' });
      }
      expect(link.up).toBe(false);
    }
  });

  it('answers every open call when the link closes without `end`, and connects again at the next call', async () => {
    let first = true;
    const oriel = await fakeOriel({
      extension: (call, peer) => {
        if (first) {
          first = false;
          peer.socket.destroy();
        } else {
          echo(call, peer);
        }
      },
    });
    const { link, reads } = linkTo(oriel.sock);
    expect(await link.call('a', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.lost,
      reason: 'call',
    });
    expect(await link.call('b', {}, signal())).toMatchObject({ op: 'result', id: 1 });
    expect(oriel.peers).toHaveLength(2);
    expect(reads()).toBe(2);
  });

  it('reads a line split across chunks, a character split across two', async () => {
    const oriel = await fakeOriel({
      extension: (call, peer) => {
        const bytes = Buffer.from(
          `${JSON.stringify({ t: 'msg', data: { op: 'result', id: call.id, content: [{ type: 'text', text: 'Grüße, 世界' }] } })}\n`,
        );
        let at = 0;
        const step = (): void => {
          if (at < bytes.length) {
            peer.raw(bytes.subarray(at, at + 3));
            at += 3;
            setTimeout(step, 1);
          }
        };
        step();
      },
    });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('get_page_text', { tabId: 1 }, signal())).toEqual({
      op: 'result',
      id: 1,
      content: [{ type: 'text', text: 'Grüße, 世界' }],
    });
  });

  it('closes the link at a line over 8 MiB', async () => {
    const oriel = await fakeOriel({
      extension: (_call, peer) => {
        peer.raw(Buffer.alloc(ENDPOINT_LIMITS.outLine + 1, 0x20));
      },
    });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('computer', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.oversized,
      reason: 'call',
    });
    expect(link.up).toBe(false);
  });

  it('takes a line of exactly 8 MiB', async () => {
    const oriel = await fakeOriel({
      extension: (call, peer) => {
        const head = JSON.stringify({
          t: 'msg',
          data: { op: 'result', id: call.id, content: [{ type: 'text', text: '' }] },
        });
        const pad = ENDPOINT_LIMITS.outLine - Buffer.byteLength(head);
        const text = 'x'.repeat(Math.min(pad, 200_000));
        const line = JSON.stringify({
          t: 'msg',
          data: { op: 'result', id: call.id, content: [{ type: 'text', text }] },
        });
        peer.raw(`${line}${' '.repeat(ENDPOINT_LIMITS.outLine - Buffer.byteLength(line))}\n`);
      },
    });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('get_page_text', {}, signal())).toMatchObject({ op: 'result', id: 1 });
  });

  it('does not send a call line over 1 MiB', async () => {
    const oriel = await fakeOriel({ extension: echo });
    const { link } = linkTo(oriel.sock);
    const big = 'x'.repeat(ENDPOINT_LIMITS.inLine);
    expect(await link.call('javascript_tool', { tabId: 1, text: big }, signal())).toEqual({
      op: 'failed',
      text: SAY.argumentsTooLarge,
      reason: 'call',
    });
    expect(await link.call('javascript_tool', { tabId: 1, text: '1' }, signal())).toMatchObject({
      op: 'result',
    });
    expect(oriel.messages().map((message) => message.data?.tool)).toEqual(['javascript_tool']);
  });

  it('keeps four calls open and queues a fifth until one ends', async () => {
    const held: { call: Call; peer: Peer }[] = [];
    const oriel = await fakeOriel({ extension: (call, peer) => held.push({ call, peer }) });
    const { link } = linkTo(oriel.sock);
    const calls = [1, 2, 3, 4, 5].map((n) => link.call(`t${n}`, {}, signal()));
    await until(() => held.length === 4);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(held).toHaveLength(4);
    const first = held[0];
    if (first !== undefined) {
      echo(first.call, first.peer);
    }
    await until(() => held.length === 5);
    expect(held.map((entry) => entry.call.id)).toEqual([1, 2, 3, 4, 5]);
    for (const entry of held.slice(1)) {
      echo(entry.call, entry.peer);
    }
    const answers = await Promise.all(calls);
    expect(answers.map((answer) => answer.op)).toEqual([
      'result',
      'result',
      'result',
      'result',
      'result',
    ]);
  });

  it('sends `cancel` when a call’s time is up', async () => {
    const oriel = await fakeOriel({ extension: () => undefined });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('computer', {}, signal(), 1_000)).toEqual({
      op: 'failed',
      text: SAY.timedOut(1),
      reason: 'call',
    });
    await until(() => oriel.messages().some((message) => message.data?.op === 'cancel'));
    expect(oriel.messages().at(-1)?.data).toEqual({ op: 'cancel', id: 1 });
  });

  it('sends `cancel` when the client cancels, without a text of its own', async () => {
    const oriel = await fakeOriel({ extension: () => undefined });
    const { link } = linkTo(oriel.sock);
    const controller = new AbortController();
    const answer = link.call('computer', {}, controller.signal);
    await until(() => oriel.messages().length === 1);
    controller.abort();
    expect(await answer).toEqual({ op: 'failed', text: SAY.cancelled, reason: 'cancelled' });
    await until(() => oriel.messages().length === 2);
    expect(oriel.messages()[1]?.data).toEqual({ op: 'cancel', id: 1 });
  });

  it('answers at once an answer it does not read, when its id is known', async () => {
    const oriel = await fakeOriel({
      extension: (call, peer) =>
        peer.write({ t: 'msg', data: { op: 'result', id: call.id, content: [] } }),
    });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('read_page', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.unreadAnswer,
      reason: 'call',
    });
    expect(link.up).toBe(true);
  });

  it('drops an answer it does not read for no known id, and says so once the time is up', async () => {
    const oriel = await fakeOriel({
      extension: (_call, peer) => peer.write({ t: 'msg', data: { op: 'result', content: 'nope' } }),
    });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('read_page', {}, signal(), 300)).toEqual({
      op: 'failed',
      text: SAY.unreadAnswer,
      reason: 'call',
    });
  });

  it('closes the link at a line it does not read', async () => {
    const oriel = await fakeOriel({ extension: (_call, peer) => peer.raw('not json\n') });
    const { link } = linkTo(oriel.sock);
    expect(await link.call('read_page', {}, signal())).toEqual({
      op: 'failed',
      text: SAY.garbled,
      reason: 'call',
    });
    expect(link.up).toBe(false);
  });
});
