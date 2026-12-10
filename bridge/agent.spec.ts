import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, nodeAgentDeps, parseArguments, runAgent, type AgentDeps } from './agent';
import { done, failure, type Outcome } from './answers';
import { PERSON_WAIT_MS } from './link';
import { agentFolderOf, createRendezvous } from './rendezvous';
import { nodeRendezvous } from './server';
import type { BridgeOptions } from './server';
import type { LaunchArgs } from './tools';

const POSIX = process.platform !== 'win32';
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
const temporary = (): string => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-bridge-agent-'));
  made.push(folder);
  return folder;
};

const PICTURE: Outcome = {
  result: {
    content: [
      { type: 'text', text: 'A screenshot of tab 1, 2 x 1.' },
      { type: 'image', data: Buffer.from('jpeg-bytes').toString('base64'), mimeType: 'image/jpeg' },
      { type: 'image', data: Buffer.from('png-bytes').toString('base64'), mimeType: 'image/png' },
    ],
  },
  failed: null,
};

interface Seen {
  options?: BridgeOptions;
  relayed?: { tool: string; args: unknown };
  launched?: LaunchArgs;
  quit?: boolean;
  closed?: boolean;
}

function harness(answer: Outcome = done('fine'), over: Partial<AgentDeps> = {}) {
  const tmp = temporary();
  const out: string[] = [];
  const err: string[] = [];
  const seen: Seen = {};
  const real = nodeAgentDeps();
  const deps: AgentDeps = {
    env: {},
    cwd: '/work',
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    now: () => 1_765_000_000_000,
    makeBridge: (options) => {
      seen.options = options;
      return {
        context: (signal) => ({
          signal,
          relay: (tool, args) => {
            seen.relayed = { tool, args };
            return Promise.resolve(answer);
          },
          status: () => done('status'),
          launch: (args) => {
            seen.launched = args;
            return Promise.resolve(done('launched'));
          },
          quit: () => {
            seen.quit = true;
            return Promise.resolve(done('quit'));
          },
        }),
        close: () => {
          seen.closed = true;
        },
      };
    },
    serverPath: '/nowhere/oriel-mcp.mjs',
    selfCheck: () => Promise.resolve([]),
    mkdir: real.mkdir,
    shotsFolder: () => createRendezvous({ ...nodeRendezvous(), tmp }).shotsFolder(),
    writeFile: real.writeFile,
    ...over,
  };
  return { deps, out, err, seen, tmp, run: (...argv: string[]) => runAgent(argv, deps) };
}

describe('the command line', () => {
  it('runs the short names', async () => {
    const h = harness();
    expect(await h.run('launch', '{"fixtures":true,"url":"http://127.0.0.1:4310/hello"}')).toBe(
      EXIT.done,
    );
    expect(h.seen.launched).toEqual({ fixtures: true, url: 'http://127.0.0.1:4310/hello' });
    expect(await h.run('status')).toBe(EXIT.done);
    expect(h.out).toContain('status\n');
    expect(await h.run('quit')).toBe(EXIT.done);
    expect(h.seen.quit).toBe(true);
    expect(h.seen.closed).toBe(true);
    expect(await h.run('oriel_status')).toBe(EXIT.done);
  });

  it('relays a tool with its parsed arguments, as the command line’s client', async () => {
    const h = harness();
    expect(await h.run('get_page_text', '{"tabId":3}')).toBe(EXIT.done);
    expect(h.seen.relayed).toEqual({
      tool: 'get_page_text',
      args: { tabId: 3, max_chars: 20_000 },
    });
    expect(h.seen.options?.client()).toEqual({ name: 'oriel-agent', version: '1.0.0' });
    expect(h.seen.options?.personWaitMs).toBe(PERSON_WAIT_MS.cli);
    expect(h.out).toEqual(['fine\n']);
  });

  it('takes --profile over ORIEL_PROFILE', async () => {
    const h = harness(done('x'), { env: { ORIEL_PROFILE: 'default' } });
    await h.run('status');
    expect(h.seen.options?.choice).toEqual({ kind: 'default' });
    await h.run('status', '--profile', 'launched');
    expect(h.seen.options?.choice).toEqual({ kind: 'launched' });
    await h.run('status', '--profile=some/folder');
    expect(h.seen.options?.choice).toEqual({
      kind: 'folder',
      folder: path.resolve('/work', 'some/folder'),
    });
  });

  it('names the session by --session, then ORIEL_AGENT_SESSION, then cli', async () => {
    const h = harness(done('x'), { env: { ORIEL_AGENT_SESSION: 'from-env' } });
    await h.run('status');
    expect(h.seen.options?.session).toBe('from-env');
    await h.run('status', '--session', 'mine.1');
    expect(h.seen.options?.session).toBe('mine.1');
    const plain = harness();
    await plain.run('status');
    expect(plain.seen.options?.session).toBe('cli');
    expect(await plain.run('status', '--session', 'no spaces')).toBe(EXIT.usage);
    expect(await plain.run('status', '--session', 'x'.repeat(33))).toBe(EXIT.usage);
  });

  it.skipIf(!POSIX)('writes each picture 0600 into --out, and prints its path', async () => {
    const h = harness(PICTURE);
    const out = path.join(temporary(), 'shots');
    expect(await h.run('computer', '{"action":"screenshot","tabId":1}', '--out', out)).toBe(
      EXIT.done,
    );
    const jpg = path.join(out, 'computer-1765000000000-1.jpg');
    const png = path.join(out, 'computer-1765000000000-2.png');
    expect(h.out).toEqual(['A screenshot of tab 1, 2 x 1.\n', `${jpg}\n`, `${png}\n`]);
    expect(fs.readFileSync(jpg, 'utf8')).toBe('jpeg-bytes');
    expect(fs.readFileSync(png, 'utf8')).toBe('png-bytes');
    expect(fs.statSync(jpg).mode & 0o777).toBe(0o600);
    expect(fs.statSync(png).mode & 0o777).toBe(0o600);
    expect(fs.statSync(out).mode & 0o777).toBe(0o700);
  });

  it.skipIf(!POSIX)('writes pictures into the bridge’s own folder by default', async () => {
    const h = harness(PICTURE);
    expect(await h.run('computer', '{"action":"screenshot","tabId":1}')).toBe(EXIT.done);
    const shots = path.join(agentFolderOf(h.tmp, UID), 'shots');
    expect(fs.statSync(agentFolderOf(h.tmp, UID)).mode & 0o777).toBe(0o700);
    expect(fs.statSync(shots).mode & 0o777).toBe(0o700);
    expect(h.out[1]).toBe(`${path.join(shots, 'computer-1765000000000-1.jpg')}\n`);
  });

  it.skipIf(!POSIX)(
    'writes no picture into a default folder that is not private, or is a link',
    async () => {
      const wide = harness(PICTURE);
      const shots = path.join(agentFolderOf(wide.tmp, UID), 'shots');
      fs.mkdirSync(shots, { recursive: true, mode: 0o700 });
      fs.chmodSync(path.dirname(shots), 0o700);
      fs.chmodSync(shots, 0o755);
      expect(await wide.run('computer', '{"action":"screenshot","tabId":1}')).toBe(EXIT.tool);
      expect(wide.err.join('')).toContain(
        `The bridge's folder for pictures ${shots} is not a private folder of yours`,
      );
      expect(fs.readdirSync(shots).filter((name) => name !== '.DS_Store')).toEqual([]);

      const linked = harness(PICTURE);
      const elsewhere = temporary();
      fs.chmodSync(elsewhere, 0o700);
      fs.mkdirSync(agentFolderOf(linked.tmp, UID), { mode: 0o700 });
      fs.symlinkSync(elsewhere, path.join(agentFolderOf(linked.tmp, UID), 'shots'));
      expect(await linked.run('computer', '{"action":"screenshot","tabId":1}')).toBe(EXIT.tool);
      expect(fs.readdirSync(elsewhere).filter((name) => name !== '.DS_Store')).toEqual([]);
    },
  );

  it('exits 1 for a tool’s error and 3 when it cannot connect', async () => {
    const tool = harness(failure('Tab 9 is not one of this session’s tabs. (not-yours)'));
    expect(await tool.run('tabs_close_mcp', '{"tabId":9}')).toBe(EXIT.tool);
    expect(tool.out).toEqual(['Tab 9 is not one of this session’s tabs. (not-yours)\n']);
    const connect = harness(failure('Oriel is not running.', 'connect'));
    expect(await connect.run('oriel_windows')).toBe(EXIT.connect);
  });

  it('exits 2 with the usage for a bad name, bad JSON, bad arguments or a bad option', async () => {
    for (const argv of [
      [],
      ['fly'],
      ['toString'],
      ['navigate', '{tabId:1}'],
      ['navigate', '{"tabId":1}'],
      ['navigate', '{"tabId":1,"url":"x","more":1}'],
      ['status', '--colour'],
      ['status', '--profile'],
      ['status', '--out', 'a', '--out', 'b'],
      ['status', '{}', 'extra'],
      ['self-check', '{}'],
    ]) {
      const h = harness();
      expect(await h.run(...argv), argv.join(' ')).toBe(EXIT.usage);
      expect(h.err.join(''), argv.join(' ')).toContain('Usage: node dist/bridge/oriel-agent.mjs');
      expect(h.out, argv.join(' ')).toEqual([]);
      expect(h.seen.options, argv.join(' ')).toBeUndefined();
    }
  });

  it('runs the self-check against the server beside it', async () => {
    let asked = '';
    const passed = harness(done('x'), {
      selfCheck: (server) => {
        asked = server;
        return Promise.resolve([]);
      },
    });
    expect(await passed.run('self-check')).toBe(EXIT.done);
    expect(asked).toBe('/nowhere/oriel-mcp.mjs');
    expect(passed.out).toEqual(['Self-check passed.\n']);
    const failed = harness(done('x'), { selfCheck: () => Promise.resolve(['a stray line']) });
    expect(await failed.run('self-check')).toBe(EXIT.tool);
    expect(failed.out.join('')).toContain('- a stray line');
  });

  it('parses its arguments', () => {
    expect(parseArguments(['computer', '{}', '--out', 'o', '--session=s'])).toEqual({
      name: 'computer',
      json: '{}',
      profile: undefined,
      session: 's',
      out: 'o',
    });
    expect(typeof parseArguments(['--out'])).toBe('string');
  });
});
