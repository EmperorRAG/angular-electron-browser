import { createHmac } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Question } from '../extensions/types';
import type { Endpoint } from './endpoint';
import { proofText, readRendezvous } from './endpoint-lines';
import {
  createNodeEndpoint,
  makeSocketPlace,
  sweepRendezvous,
  writeRendezvous,
} from './endpoint-node';
import { PROOF, type Rendezvous } from './endpoint-protocol';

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

// Real Unix sockets: not on Windows, where CI proves the pipe.
const unix = process.platform !== 'win32';
const LIMIT = process.platform === 'darwin' ? 103 : 107;
const uid = process.getuid?.() ?? -1;

const hmac = (token: string, text: string): string =>
  createHmac('sha256', token).update(text).digest('base64url');

let scratch = '';
const cleanups: (() => Promise<void> | void)[] = [];

beforeEach(() => {
  // Short: a socket's path has a hard limit in bytes.
  scratch = mkdtempSync(path.join(os.tmpdir(), 'e1-'));
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true });
});

function fakeExtensions(listening: string[]) {
  const delivered: { id: string; name: string; data: unknown }[] = [];
  const holds = { taken: 0, released: 0 };
  return {
    delivered,
    holds,
    listening,
    extensions: {
      listening: () => listening,
      deliver: (id: string, name: string, data: unknown) => {
        delivered.push({ id, name, data });
        return Promise.resolve('sent' as const);
      },
      hold: () => {
        holds.taken += 1;
        return () => {
          holds.released += 1;
        };
      },
      name: (id: string) => `Name of ${id}`,
    },
  };
}

function endpointIn(folder: string, listening: string[]) {
  const fake = fakeExtensions(listening);
  const asked: Question[] = [];
  const endpoint: Endpoint = createNodeEndpoint({
    folder,
    identity: { pid: process.pid, packaged: false, version: '0.1.0' },
    seeded: false,
    extensions: fake.extensions,
    ask: (question) => {
      asked.push(question);
      return Promise.resolve({ yes: true, checked: false });
    },
    question: (name, client) => ({ message: name, detail: client, yes: 'Allow', no: 'No' }),
  });
  cleanups.push(() => endpoint.close());
  return { endpoint, ...fake, asked };
}

const docAt = (folder: string): Rendezvous => {
  const doc = readRendezvous(JSON.parse(readFileSync(path.join(folder, 'endpoint.json'), 'utf8')));
  if (!doc) {
    throw new Error('No rendezvous.');
  }
  return doc;
};

/** A client of the endpoint's protocol, reading lines of JSON. */
function client(at: string) {
  const socket: Socket = connect(at);
  const lines: Record<string, unknown>[] = [];
  const waiting: (() => void)[] = [];
  let buffer = '';
  let closed = false;
  socket.setEncoding('utf8');
  socket.on('data', (text: string) => {
    buffer += text;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      lines.push(JSON.parse(buffer.slice(0, end)) as Record<string, unknown>);
      buffer = buffer.slice(end + 1);
    }
    waiting.splice(0).forEach((wake) => wake());
  });
  socket.on('error', () => undefined);
  socket.on('close', () => {
    closed = true;
    waiting.splice(0).forEach((wake) => wake());
  });
  cleanups.push(() => {
    socket.destroy();
  });
  let read = 0;
  const next = async (): Promise<Record<string, unknown> | null> => {
    while (read >= lines.length && !closed) {
      await new Promise<void>((wake) => waiting.push(wake));
    }
    const line = lines[read];
    if (line === undefined) {
      return null;
    }
    read += 1;
    return line;
  };
  const send = (value: unknown): void => {
    socket.write(`${JSON.stringify(value)}\n`);
  };
  const ended = async (): Promise<void> => {
    while (!closed) {
      await new Promise<void>((wake) => waiting.push(wake));
    }
  };
  return { socket, next, send, ended };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

describe.skipIf(!unix)('the endpoint on a real socket', () => {
  it('makes the folder 0700, the socket 0600 and endpoint.json 0600 with exactly its seven keys', async () => {
    const { endpoint } = endpointIn(scratch, ['claude']);
    await endpoint.sync();
    const file = path.join(scratch, 'endpoint.json');
    expect(lstatSync(file).mode & 0o777).toBe(0o600);
    expect(lstatSync(file).isFile()).toBe(true);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(
      ['packaged', 'path', 'pid', 'since', 'token', 'v', 'version'].sort(),
    );
    const doc = docAt(scratch);
    expect(doc).toMatchObject({ v: 1, pid: process.pid, packaged: false, version: '0.1.0' });
    const folder = path.dirname(doc.path);
    expect(path.basename(folder)).toMatch(/^oriel-endpoint-[A-Za-z0-9]{6}$/);
    expect(path.basename(doc.path)).toBe('e.sock');
    const folderStat = lstatSync(folder);
    expect(folderStat.isDirectory()).toBe(true);
    expect(folderStat.mode & 0o7777).toBe(0o700);
    expect(folderStat.uid).toBe(uid);
    const socketStat = lstatSync(doc.path);
    expect(socketStat.isSocket()).toBe(true);
    expect(socketStat.mode & 0o777).toBe(0o600);
    expect(Buffer.byteLength(doc.path)).toBeLessThanOrEqual(LIMIT);
    // No temporary file is left beside it.
    expect(readdirSync(scratch).filter((name) => name !== '.DS_Store')).toEqual(['endpoint.json']);
  });

  it('falls back to /tmp/oriel-endpoint-<uid>-… for a long TMPDIR', async () => {
    const long = path.join(scratch, 'x'.repeat(120));
    vi.stubEnv('TMPDIR', long);
    // On Linux a good $XDG_RUNTIME_DIR comes before the temporary folder (A.8), and a desktop session or CI's
    // runner sets one: this case is the temporary folder's alone.
    vi.stubEnv('XDG_RUNTIME_DIR', undefined);
    expect(os.tmpdir()).toBe(long);
    const place = await makeSocketPlace();
    expect(place).not.toBeNull();
    if (!place) {
      return;
    }
    cleanups.push(() => place.remove());
    expect(place.path).toMatch(new RegExp(`^/tmp/oriel-endpoint-${uid}-[A-Za-z0-9]{6}/e\\.sock$`));
    expect(Buffer.byteLength(place.path)).toBeLessThanOrEqual(LIMIT);
    const folder = path.dirname(place.path);
    expect(lstatSync(folder).mode & 0o7777).toBe(0o700);
    await place.remove();
    expect(existsSync(folder)).toBe(false);
  });

  it('carries a full round trip, proven both ways', async () => {
    const { endpoint, delivered, holds } = endpointIn(scratch, ['claude']);
    await endpoint.sync();
    const doc = docAt(scratch);
    const one = client(doc.path);
    const welcome = await one.next();
    expect(welcome).toMatchObject({ t: 'welcome', v: 1 });
    const serverNonce = String(welcome?.['nonce']);
    const nonce = 'Q'.repeat(43);
    one.send({
      t: 'hello',
      v: 1,
      extension: 'claude',
      client: { name: 'Test Client', version: '1.0' },
      session: 'spec',
      nonce,
      proof: hmac(doc.token, proofText(PROOF.client, serverNonce, nonce)),
    });
    const ok = await one.next();
    expect(ok).toEqual({
      t: 'ok',
      client: 'c1',
      proof: hmac(doc.token, proofText(PROOF.server, serverNonce, nonce)),
    });
    expect(delivered[0]).toEqual({
      id: 'claude',
      name: 'endpoint.connected',
      data: { client: 'c1', name: 'Test Client', version: '1.0', session: 'spec' },
    });

    one.send({ t: 'msg', data: { question: 'tabs' } });
    await vi.waitFor(() => expect(delivered.length).toBe(2));
    expect(delivered[1]).toEqual({
      id: 'claude',
      name: 'endpoint.message',
      data: { client: 'c1', data: { question: 'tabs' } },
    });
    expect(endpoint.send('claude', 'c1', { answer: [1, 2] })).toBe('sent');
    expect(await one.next()).toEqual({ t: 'msg', data: { answer: [1, 2] } });

    one.send({ t: 'bye' });
    await one.ended();
    await vi.waitFor(() => expect(delivered.at(-1)?.name).toBe('endpoint.gone'));
    expect(holds).toEqual({ taken: 1, released: 1 });
  });

  it('refuses a wrong proof on a real socket', async () => {
    const { endpoint, delivered } = endpointIn(scratch, ['claude']);
    await endpoint.sync();
    const doc = docAt(scratch);
    const one = client(doc.path);
    await one.next();
    one.send({
      t: 'hello',
      v: 1,
      extension: 'claude',
      client: { name: 'Impostor', version: '' },
      session: 'spec',
      nonce: 'Q'.repeat(43),
      proof: 'A'.repeat(43),
    });
    expect(await one.next()).toEqual({ t: 'refused', reason: 'token' });
    await one.ended();
    expect(delivered).toEqual([]);
  });

  it('writes endpoint.json anew each time it listens, and takes it away at stop and at close', async () => {
    const listening = ['claude'];
    const { endpoint } = endpointIn(scratch, listening);
    await endpoint.sync();
    const first = docAt(scratch);
    listening.length = 0;
    await endpoint.sync();
    expect(existsSync(path.join(scratch, 'endpoint.json'))).toBe(false);
    expect(existsSync(first.path)).toBe(false);
    expect(existsSync(path.dirname(first.path))).toBe(false);

    listening.push('claude');
    await endpoint.sync();
    const second = docAt(scratch);
    expect(second.token).not.toBe(first.token);
    expect(second.path).not.toBe(first.path);

    const one = client(second.path);
    await one.next();
    await endpoint.close();
    expect(await one.next()).toBeNull();
    expect(existsSync(path.join(scratch, 'endpoint.json'))).toBe(false);
    expect(existsSync(path.dirname(second.path))).toBe(false);
  });

  it('ends a client with quitting at close', async () => {
    const { endpoint } = endpointIn(scratch, ['claude']);
    await endpoint.sync();
    const doc = docAt(scratch);
    const one = client(doc.path);
    const welcome = await one.next();
    const nonce = 'Z'.repeat(43);
    one.send({
      t: 'hello',
      v: 1,
      extension: 'claude',
      client: { name: 'Quitter', version: '' },
      session: 'spec',
      nonce,
      proof: hmac(doc.token, proofText(PROOF.client, String(welcome?.['nonce']), nonce)),
    });
    expect((await one.next())?.['t']).toBe('ok');
    await endpoint.close();
    expect(await one.next()).toEqual({ t: 'end', reason: 'quitting' });
  });
});

describe.skipIf(!unix)('the sweep of what a run that did not quit left', () => {
  const token = 'T'.repeat(43);

  /** An old run's leftovers: its document in `profile`, naming `e.sock` in `folder`, with a live socket there. */
  async function leftover(profile: string, folder: string): Promise<Server> {
    mkdirSync(profile, { recursive: true });
    const socket = path.join(folder, 'e.sock');
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    await writeRendezvous(profile, {
      v: 1,
      pid: 99_999,
      path: socket,
      token,
      since: '2026-12-09T10:00:00.000Z',
      packaged: true,
      version: '0.1.0',
    });
    return server;
  }

  it('takes away a folder named oriel-endpoint-AbC123 with its e.sock, and the document', async () => {
    const profile = path.join(scratch, 'p');
    const folder = path.join(scratch, 'oriel-endpoint-AbC123');
    mkdirSync(folder, { mode: 0o700 });
    await leftover(profile, folder);
    await sweepRendezvous(profile);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(path.join(profile, 'endpoint.json'))).toBe(false);
  });

  it('takes away the fallback folder too', async () => {
    const profile = path.join(scratch, 'p');
    const folder = path.join(scratch, `oriel-endpoint-${uid}-AbC123`);
    mkdirSync(folder, { mode: 0o700 });
    await leftover(profile, folder);
    await sweepRendezvous(profile);
    expect(existsSync(folder)).toBe(false);
  });

  for (const name of [
    'oriel-AbC123',
    'oriel-reader-source-AbC123',
    'other-AbC123',
    'oriel-endpoint-AbC12',
  ]) {
    it(`leaves a folder named ${name}, and still takes the document away`, async () => {
      const profile = path.join(scratch, 'p');
      const folder = path.join(scratch, name);
      mkdirSync(folder, { mode: 0o700 });
      await leftover(profile, folder);
      await sweepRendezvous(profile);
      expect(lstatSync(path.join(folder, 'e.sock')).isSocket()).toBe(true);
      expect(existsSync(path.join(profile, 'endpoint.json'))).toBe(false);
    });
  }

  it('leaves a folder that is a link, and what it points to', async () => {
    const profile = path.join(scratch, 'p');
    const real = path.join(scratch, 'real');
    mkdirSync(real, { mode: 0o700 });
    const folder = path.join(scratch, 'oriel-endpoint-Lnk123');
    symlinkSync(real, folder);
    await leftover(profile, folder);
    await sweepRendezvous(profile);
    expect(lstatSync(folder).isSymbolicLink()).toBe(true);
    expect(lstatSync(path.join(real, 'e.sock')).isSocket()).toBe(true);
  });

  it('leaves a folder that holds another file, though its socket goes', async () => {
    const profile = path.join(scratch, 'p');
    const folder = path.join(scratch, 'oriel-endpoint-Ful123');
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(path.join(folder, 'keep.txt'), 'not ours');
    await leftover(profile, folder);
    await sweepRendezvous(profile);
    expect(readFileSync(path.join(folder, 'keep.txt'), 'utf8')).toBe('not ours');
    expect(existsSync(path.join(folder, 'e.sock'))).toBe(false);
  });

  it('leaves a file named e.sock that is no socket', async () => {
    const profile = path.join(scratch, 'p');
    mkdirSync(profile);
    const folder = path.join(scratch, 'oriel-endpoint-Fil123');
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(path.join(folder, 'e.sock'), 'a file');
    await writeRendezvous(profile, {
      v: 1,
      pid: 99_999,
      path: path.join(folder, 'e.sock'),
      token,
      since: '2026-12-09T10:00:00.000Z',
      packaged: true,
      version: '0.1.0',
    });
    await sweepRendezvous(profile);
    expect(readFileSync(path.join(folder, 'e.sock'), 'utf8')).toBe('a file');
  });

  it('does not follow an old document that is a link', async () => {
    const profile = path.join(scratch, 'p');
    const elsewhere = path.join(scratch, 'elsewhere');
    const folder = path.join(scratch, 'oriel-endpoint-Doc123');
    mkdirSync(folder, { mode: 0o700 });
    await leftover(elsewhere, folder);
    mkdirSync(profile);
    symlinkSync(path.join(elsewhere, 'endpoint.json'), path.join(profile, 'endpoint.json'));
    await sweepRendezvous(profile);
    expect(lstatSync(path.join(folder, 'e.sock')).isSocket()).toBe(true);
    expect(lstatSync(path.join(profile, 'endpoint.json')).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(elsewhere, 'endpoint.json'))).toBe(true);
  });

  it('takes away a document it cannot read, and nothing else', async () => {
    const profile = path.join(scratch, 'p');
    mkdirSync(profile);
    writeFileSync(path.join(profile, 'endpoint.json'), '{"v":1,"path":"/tmp"}');
    const folder = path.join(scratch, 'oriel-endpoint-Bad123');
    mkdirSync(folder);
    await sweepRendezvous(profile);
    expect(existsSync(path.join(profile, 'endpoint.json'))).toBe(false);
    expect(existsSync(folder)).toBe(true);
  });

  it('takes away the temporary documents a run left between writing and renaming, and nothing else', async () => {
    const profile = path.join(scratch, 'p');
    mkdirSync(profile);
    const left = path.join(profile, 'endpoint.json.tmp-0123456789abcdef');
    writeFileSync(left, JSON.stringify({ token }), { mode: 0o600 });
    // Not of the name `writeRendezvous` gives: left as they are.
    const others = [
      'endpoint.json.tmp-ABCDEF0123456789',
      'endpoint.json.tmp-0123',
      'other.tmp-0123456789abcdef',
    ];
    for (const name of others) {
      writeFileSync(path.join(profile, name), 'not ours');
    }
    // Of the name, but a link: not followed and not removed; and a folder of the name: left.
    const target = path.join(scratch, 'target');
    writeFileSync(target, 'pointed at');
    const linked = path.join(profile, 'endpoint.json.tmp-fedcba9876543210');
    symlinkSync(target, linked);
    const folder = path.join(profile, 'endpoint.json.tmp-00000000aaaaaaaa');
    mkdirSync(folder);

    await sweepRendezvous(profile);
    expect(existsSync(left)).toBe(false);
    for (const name of others) {
      expect(readFileSync(path.join(profile, name), 'utf8')).toBe('not ours');
    }
    expect(lstatSync(linked).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('pointed at');
    expect(lstatSync(folder).isDirectory()).toBe(true);
  });

  it('looks into no profile folder that is a link', async () => {
    const real = path.join(scratch, 'real-profile');
    mkdirSync(real);
    const left = path.join(real, 'endpoint.json.tmp-0123456789abcdef');
    writeFileSync(left, 'old');
    writeFileSync(path.join(real, 'endpoint.json'), 'old');
    const profile = path.join(scratch, 'p');
    symlinkSync(real, profile);
    await sweepRendezvous(profile);
    expect(existsSync(left)).toBe(true);
    expect(existsSync(path.join(real, 'endpoint.json'))).toBe(true);
  });

  it('does nothing when there is no document', async () => {
    const profile = path.join(scratch, 'p');
    mkdirSync(profile);
    await expect(sweepRendezvous(profile)).resolves.toBeUndefined();
  });

  it('is what the first sync does, before it listens', async () => {
    const profile = path.join(scratch, 'p');
    const folder = path.join(scratch, 'oriel-endpoint-Syn123');
    mkdirSync(folder, { mode: 0o700 });
    await leftover(profile, folder);
    const { endpoint } = endpointIn(profile, ['claude']);
    await endpoint.sync();
    expect(existsSync(folder)).toBe(false);
    expect(docAt(profile).token).not.toBe(token);
    await settle();
  });
});
