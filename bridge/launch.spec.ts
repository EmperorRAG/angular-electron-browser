import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SAY } from './answers';
import {
  LAUNCH_LIMITS,
  createLauncher,
  languageCatalogue,
  orielEnvironment,
  passedOn,
  readerCatalogue,
  type Child,
  type LaunchDeps,
  type SpawnOptions,
} from './launch';
import {
  agentFolderOf,
  createRendezvous,
  type EndpointRead,
  type Rendezvousing,
} from './rendezvous';

const POSIX = process.platform !== 'win32';
const UID = typeof process.getuid === 'function' ? process.getuid() : null;

const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
const temporary = (): string => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-bridge-launch-'));
  made.push(folder);
  return folder;
};

/** What `/packs/info` and `/readers/info` of the fixture site answer, in their shapes. */
const SHA = (n: number): string => n.toString(16).padStart(64, '0');
const PACKS = Object.fromEntries(
  ['de', 'ja'].flatMap((from, i) =>
    ['model', 'lex', 'vocab'].map((kind, j) => [
      `${from}-en.${kind}`,
      {
        sizeBytes: 100 + i * 10 + j,
        sha256: SHA(i * 10 + j),
        rawBytes: 200 + i * 10 + j,
        rawSha256: SHA(100 + i * 10 + j),
      },
    ]),
  ),
);
const READERS = Object.fromEntries(
  ['detector', 'encoder', 'decoder', 'vocab'].map((kind, i) => [
    `ja.${kind}`,
    {
      file: `ja.${kind}.${kind === 'vocab' ? 'txt' : 'onnx'}`,
      sizeBytes: 300 + i,
      sha256: SHA(300 + i),
    },
  ]),
);

/**
 * The documents `languageCatalogueFor` and `readerCatalogueFor` of `e2e/support/` write for those answers, at
 * http://127.0.0.1:61234 and run `agent-0a1b2c3d`: copied here, one expected document each.
 */
const SITE = 'http://127.0.0.1:61234';
const RUN = 'agent-0a1b2c3d';
const LANGUAGES_EXPECTED = [
  {
    from: 'de',
    to: 'en',
    parts: [
      {
        kind: 'model',
        id: 'de-en.model',
        url: `${SITE}/packs/${RUN}/de-en.model.zst`,
        sizeBytes: 100,
        sha256: SHA(0),
        rawBytes: 200,
        rawSha256: SHA(100),
      },
      {
        kind: 'lex',
        id: 'de-en.lex',
        url: `${SITE}/packs/${RUN}/de-en.lex.zst`,
        sizeBytes: 101,
        sha256: SHA(1),
        rawBytes: 201,
        rawSha256: SHA(101),
      },
      {
        kind: 'vocab',
        id: 'de-en.vocab',
        url: `${SITE}/packs/${RUN}/de-en.vocab.zst`,
        sizeBytes: 102,
        sha256: SHA(2),
        rawBytes: 202,
        rawSha256: SHA(102),
      },
    ],
  },
  {
    from: 'ja',
    to: 'en',
    parts: [
      {
        kind: 'model',
        id: 'ja-en.model',
        url: `${SITE}/packs/${RUN}/ja-en.model.zst`,
        sizeBytes: 110,
        sha256: SHA(10),
        rawBytes: 210,
        rawSha256: SHA(110),
      },
      {
        kind: 'lex',
        id: 'ja-en.lex',
        url: `${SITE}/packs/${RUN}/ja-en.lex.zst`,
        sizeBytes: 111,
        sha256: SHA(11),
        rawBytes: 211,
        rawSha256: SHA(111),
      },
      {
        kind: 'vocab',
        id: 'ja-en.vocab',
        url: `${SITE}/packs/${RUN}/ja-en.vocab.zst`,
        sizeBytes: 112,
        sha256: SHA(12),
        rawBytes: 212,
        rawSha256: SHA(112),
      },
    ],
  },
];
const READERS_EXPECTED = [
  {
    from: 'ja',
    parts: [
      {
        kind: 'detector',
        id: 'ja.detector',
        file: 'ja.detector.onnx',
        url: `${SITE}/readers/${RUN}/ja.detector.onnx`,
        sizeBytes: 300,
        sha256: SHA(300),
      },
      {
        kind: 'encoder',
        id: 'ja.encoder',
        file: 'ja.encoder.onnx',
        url: `${SITE}/readers/${RUN}/ja.encoder.onnx`,
        sizeBytes: 301,
        sha256: SHA(301),
      },
      {
        kind: 'decoder',
        id: 'ja.decoder',
        file: 'ja.decoder.onnx',
        url: `${SITE}/readers/${RUN}/ja.decoder.onnx`,
        sizeBytes: 302,
        sha256: SHA(302),
      },
      {
        kind: 'vocab',
        id: 'ja.vocab',
        file: 'ja.vocab.txt',
        url: `${SITE}/readers/${RUN}/ja.vocab.txt`,
        sizeBytes: 303,
        sha256: SHA(303),
      },
    ],
  },
];

interface Spawned {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
  readonly child: EventEmitter & Child;
}

/** A repository, a clock, processes and an Oriel that writes its endpoint.json, all fake but the files. */
function world(
  options: {
    readonly build?: boolean;
    readonly name?: string;
    /** What a spawned Oriel does: write its document (the default), exit, or nothing. */
    readonly oriel?: 'up' | 'exit' | 'silent';
    readonly fixturesUp?: boolean;
    /** How long after the fixture site's start it first answers, on the fake clock. */
    readonly fixturesAfterMs?: number;
    /** Lines Oriel writes to its log before the last two. */
    readonly logLines?: number;
    /** Aborts the launch's signal at the first wait, as a client's cancel would. */
    readonly abortAtWait?: AbortController;
    /** The system the launcher believes it runs on; Linux unless a test says otherwise. */
    readonly platform?: NodeJS.Platform;
  } = {},
) {
  const repo = temporary();
  fs.writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ name: options.name ?? 'oriel' }),
  );
  if (options.build !== false) {
    fs.mkdirSync(path.join(repo, 'dist', 'electron'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'dist', 'electron', 'main.js'), '');
  }
  const tmp = temporary();
  const live = new Set<number>();
  const killed: [number, string][] = [];
  const spawned: Spawned[] = [];
  /** The pid each profile's endpoint.json names, as Oriel would write it. */
  const endpoints = new Map<string, number>();
  let clock = 1_000_000;
  let nextPid = 5_000;
  let fixtureStarted = 0;
  /** Bytes read from oriel.log by the launcher. */
  const logRead = { bytes: 0 };
  const logFds = new Set<number>();
  const real = createRendezvous({
    platform: process.platform,
    uid: UID,
    env: {},
    home: '/home/p',
    tmp,
    cwd: '/',
    fs,
    readFlags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    alive: (pid) => live.has(pid),
    randomHex: () => 'deadbeef',
  });
  const rendezvous: Rendezvousing = {
    ...real,
    readEndpoint: (userData): EndpointRead => {
      const pid = endpoints.get(userData);
      return pid === undefined || !live.has(pid)
        ? { ok: false, missing: true, text: SAY.notListening(userData) }
        : {
            ok: true,
            userData,
            doc: {
              v: 1,
              pid,
              path: '/s/e.sock',
              token: 'T'.repeat(43),
              since: 'x',
              packaged: false,
              version: '0.0.0',
            },
          };
    },
  };
  const deps: LaunchDeps = {
    repo,
    platform: options.platform ?? 'linux',
    fs: {
      ...fs,
      openSync: (file: string, flags: string, mode: number) => {
        const fd = fs.openSync(file, flags, mode);
        if (path.basename(file) === 'oriel.log' && flags === 'r') {
          logFds.add(fd);
        }
        return fd;
      },
      readSync: (fd, buffer, offset, length, position) => {
        const read = fs.readSync(fd, buffer, offset, length, position);
        if (logFds.has(fd)) {
          logRead.bytes += read;
        }
        return read;
      },
      closeSync: (fd) => {
        logFds.delete(fd);
        fs.closeSync(fd);
      },
    },
    rendezvous,
    env: {
      PATH: '/usr/bin',
      HOME: '/home/p',
      TMPDIR: '/tmp/x',
      LANG: 'en_ZA.UTF-8',
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_FORCE_IS_PACKAGED: '1',
      NODE_OPTIONS: '--inspect',
      ORIEL_PROFILE: 'default',
      ORIEL_E2E: '1',
      SECRET_TOKEN: 'never',
    },
    execPath: '/usr/bin/node',
    electron: (root) => path.join(root, 'node_modules', 'electron', 'dist', 'Electron'),
    spawn: (command, args, spawnOptions) => {
      const child = Object.assign(new EventEmitter(), {
        pid: nextPid,
        unref: () => undefined,
      }) as EventEmitter & Child;
      nextPid += 1;
      live.add(child.pid ?? 0);
      spawned.push({ command, args, options: spawnOptions, child });
      const userData = spawnOptions.env['ORIEL_USER_DATA_DIR'];
      if (userData === undefined) {
        fixtureStarted = clock;
      }
      if (userData !== undefined) {
        for (let line = 0; line < (options.logLines ?? 0); line += 1) {
          fs.writeSync(spawnOptions.log, `${'x'.repeat(1_000)} ${line}\n`);
        }
        fs.writeSync(spawnOptions.log, 'Oriel says hello\nand cannot go on\n');
        if ((options.oriel ?? 'up') === 'up') {
          endpoints.set(userData, child.pid ?? 0);
        } else if (options.oriel === 'exit') {
          live.delete(child.pid ?? 0);
          setTimeout(() => child.emit('exit', 1, null), 0);
        }
      }
      return child;
    },
    alive: (pid) => live.has(pid),
    kill: (pid, signal) => {
      killed.push([pid, signal]);
      live.delete(pid);
    },
    wait: (ms) => {
      options.abortAtWait?.abort();
      clock += ms;
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
    now: () => clock,
    randomHex: () => '0a1b2c3d',
    freePort: () => Promise.resolve(61_234),
    get: (url) => {
      const fixture = spawned.find((entry) =>
        entry.args.some((arg) => arg.endsWith('fixture-server.mjs')),
      );
      if (
        options.fixturesUp === false ||
        fixture === undefined ||
        !live.has(fixture.child.pid ?? 0) ||
        clock < fixtureStarted + (options.fixturesAfterMs ?? 0)
      ) {
        return Promise.resolve(null);
      }
      if (url === `${SITE}/packs/info`) {
        return Promise.resolve({ status: 200, body: JSON.stringify(PACKS) });
      }
      if (url === `${SITE}/readers/info`) {
        return Promise.resolve({ status: 200, body: JSON.stringify(READERS) });
      }
      return Promise.resolve({ status: 404, body: '' });
    },
  };
  return {
    deps,
    repo,
    tmp,
    live,
    killed,
    spawned,
    endpoints,
    rendezvous,
    logRead,
    launcher: createLauncher(deps),
  };
}

const connected = (): Promise<string> => Promise.resolve('connected');
const NO_SIGNAL = new AbortController().signal;

describe.skipIf(!POSIX)('launch', () => {
  it('spawns the repository’s Electron with the allow-list alone', async () => {
    const w = world();
    const outcome = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    expect(outcome.failed).toBeNull();
    expect(w.spawned).toHaveLength(1);
    const [oriel] = w.spawned;
    const profile = path.dirname(oriel?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    expect(oriel?.command).toBe(path.join(w.repo, 'node_modules', 'electron', 'dist', 'Electron'));
    expect(oriel?.args).toEqual([w.repo, '--disable-audio-output']);
    expect(oriel?.options.cwd).toBe(w.repo);
    expect(oriel?.options.detached).toBe(true);
    expect(oriel?.options.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/p',
      TMPDIR: '/tmp/x',
      LANG: 'en_ZA.UTF-8',
      ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
      ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      ORIEL_AUTOMATION_SEED: '1',
      ORIEL_START_BEHIND: '1',
    });
    const text = outcome.result.content[0];
    expect(text).toMatchObject({ type: 'text' });
    expect(text?.type === 'text' && text.text).toContain(
      `Oriel started (pid 5000) on the throwaway profile ${profile}.`,
    );
    expect(text?.type === 'text' && text.text).toContain('connected');
    expect(w.rendezvous.readCurrent()).toMatchObject({
      ok: true,
      value: { v: 1, pid: 5000, profile, fixtures: null },
    });
  });

  it('passes no variable it does not list, whatever the bridge’s own environment holds', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    for (const entry of w.spawned) {
      for (const name of [
        'ELECTRON_RUN_AS_NODE',
        'ELECTRON_FORCE_IS_PACKAGED',
        'NODE_OPTIONS',
        'ORIEL_PROFILE',
        'ORIEL_E2E',
        'SECRET_TOKEN',
      ]) {
        expect(entry.options.env, `${entry.command} ${name}`).not.toHaveProperty(name);
      }
    }
  });

  it('starts the fixture site and writes the tests’ catalogues, with fixtures', async () => {
    const w = world();
    const outcome = await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    expect(outcome.failed).toBeNull();
    const [fixture, oriel] = w.spawned;
    expect(fixture?.command).toBe('/usr/bin/node');
    expect(fixture?.args).toEqual([path.join(w.repo, 'tools', 'fixture-server.mjs')]);
    expect(fixture?.options.cwd).toBe(w.repo);
    expect(fixture?.options.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/p',
      TMPDIR: '/tmp/x',
      LANG: 'en_ZA.UTF-8',
      ORIEL_FIXTURE_PORT: '61234',
    });
    const profile = path.dirname(oriel?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    expect(oriel?.options.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/p',
      TMPDIR: '/tmp/x',
      LANG: 'en_ZA.UTF-8',
      ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
      ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      ORIEL_AUTOMATION_SEED: '1',
      ORIEL_START_BEHIND: '1',
      ORIEL_TRANSLATION_CATALOGUE: path.join(profile, 'languages.json'),
      ORIEL_PICTURE_CATALOGUE: path.join(profile, 'readers.json'),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
    });
    expect(JSON.parse(fs.readFileSync(path.join(profile, 'languages.json'), 'utf8'))).toEqual(
      LANGUAGES_EXPECTED,
    );
    expect(JSON.parse(fs.readFileSync(path.join(profile, 'readers.json'), 'utf8'))).toEqual(
      READERS_EXPECTED,
    );
    expect(fs.readFileSync(path.join(profile, 'languages.json'), 'utf8')).toBe(
      JSON.stringify(LANGUAGES_EXPECTED),
    );
    expect(w.rendezvous.readCurrent()).toMatchObject({
      ok: true,
      value: { fixtures: { pid: 5000, port: 61_234 } },
    });
  });

  it('hides no window of the launched Oriel on Windows, only the fixture site’s console', async () => {
    // Node's `windowsHide` gives a child `SW_HIDE` for its first `ShowWindow`: Oriel's first window would stay unseen.
    for (const platform of ['win32', 'linux', 'darwin'] as const) {
      const w = world({ platform });
      const outcome = await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
      expect(outcome.failed, platform).toBeNull();
      const [fixture, oriel] = w.spawned;
      expect(fixture?.command, platform).toBe('/usr/bin/node');
      expect(fixture?.options.windowsHide, platform).toBe(true);
      expect(oriel?.command, platform).toBe(
        path.join(w.repo, 'node_modules', 'electron', 'dist', 'Electron'),
      );
      expect(oriel?.options.windowsHide, platform).toBe(false);
      expect(oriel?.options.detached, platform).toBe(true);
    }
  });

  it('writes the catalogues as the end-to-end helpers do, and refuses an answer it does not read', () => {
    expect(languageCatalogue(PACKS, SITE, RUN)).toEqual(LANGUAGES_EXPECTED);
    expect(readerCatalogue(READERS, SITE, RUN)).toEqual(READERS_EXPECTED);
    expect(
      languageCatalogue(
        {
          ...PACKS,
          'de-en.lex': { sizeBytes: -1, sha256: SHA(1), rawBytes: 1, rawSha256: SHA(1) },
        },
        SITE,
        RUN,
      ),
    ).toBeNull();
    const { 'ja-en.vocab': _gone, ...missing } = PACKS;
    expect(languageCatalogue(missing, SITE, RUN)).toBeNull();
    expect(
      readerCatalogue(
        { ...READERS, 'ja.vocab': { file: '../x', sizeBytes: 1, sha256: SHA(1) } },
        SITE,
        RUN,
      ),
    ).toBeNull();
    expect(readerCatalogue([], SITE, RUN)).toBeNull();
  });

  it('starts nothing when the fixture site does not answer', async () => {
    const w = world({ fixturesUp: false });
    const outcome = await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    expect(outcome.failed).toBe('tool');
    expect(w.spawned).toHaveLength(1);
    expect(w.killed).toEqual([[5000, 'SIGTERM']]);
    const text = outcome.result.content[0];
    expect(text?.type === 'text' && text.text).toMatch(
      /^The fixture site did not start, so Oriel was not started/,
    );
  });

  it('makes a fresh profile each time, in the bridge’s own folder', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    w.live.clear();
    await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const profiles = w.spawned.map((entry) =>
      path.dirname(entry.options.env['ORIEL_USER_DATA_DIR'] ?? ''),
    );
    expect(new Set(profiles).size).toBe(2);
    for (const profile of profiles) {
      expect(path.dirname(profile)).toBe(agentFolderOf(w.tmp, UID));
      expect(path.basename(profile)).toMatch(/^profile-/);
      expect(fs.lstatSync(profile).mode & 0o777).toBe(0o700);
      expect(fs.lstatSync(path.join(profile, 'data')).isDirectory()).toBe(true);
      expect(fs.lstatSync(path.join(profile, 'downloads')).isDirectory()).toBe(true);
    }
  });

  it('refuses while the Oriel it recorded is alive', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const again = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    expect(again.result.content).toEqual([{ type: 'text', text: SAY.running(5000) }]);
    expect(w.spawned).toHaveLength(1);
  });

  it('refuses without a build, or outside Oriel’s repository', async () => {
    const unbuilt = world({ build: false });
    expect(
      (await unbuilt.launcher.launch({ fixtures: false }, connected, NO_SIGNAL)).result.content,
    ).toEqual([{ type: 'text', text: SAY.noBuild }]);
    const elsewhere = world({ name: 'someone-else' });
    expect(
      (await elsewhere.launcher.launch({ fixtures: false }, connected, NO_SIGNAL)).result.content,
    ).toEqual([{ type: 'text', text: SAY.notRepository }]);
    expect(unbuilt.spawned).toHaveLength(0);
    expect(elsewhere.spawned).toHaveLength(0);
  });

  it('says why when the child exits before its document', async () => {
    const w = world({ oriel: 'exit' });
    const outcome = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    expect(outcome.failed).toBe('tool');
    const profile = path.dirname(w.spawned[0]?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    expect(outcome.result.content).toEqual([
      { type: 'text', text: SAY.didNotStart(profile, 'Oriel says hello\nand cannot go on') },
    ]);
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: false, missing: true });
  });

  it('ends its child when no document comes within 60 seconds', async () => {
    const w = world({ oriel: 'silent' });
    const outcome = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const profile = path.dirname(w.spawned[0]?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    expect(outcome.result.content).toEqual([
      { type: 'text', text: SAY.startTimedOut(profile, 'Oriel says hello\nand cannot go on') },
    ]);
    expect(w.killed).toEqual([[5000, 'SIGTERM']]);
  });
});

describe.skipIf(!POSIX)('launch, within its time and its signal', () => {
  it('gives the calls after the start what is left of 90 seconds', async () => {
    const w = world({ fixturesAfterMs: 1_000 });
    let left = -1;
    await w.launcher.launch(
      { fixtures: true },
      (_record, remainingMs) => {
        left = remainingMs();
        return Promise.resolve('connected');
      },
      NO_SIGNAL,
    );
    expect(left).toBe(LAUNCH_LIMITS.wholeMs - 1_000);
  });

  it('waits for endpoint.json only as long as the launch has left', async () => {
    const w = world({ oriel: 'silent', fixturesAfterMs: 19_000 });
    const outcome = await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    const profile = path.dirname(w.spawned[1]?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    // 19 seconds went to the fixture site: 71 are left, so the 60 of the start stand.
    expect(outcome.result.content).toEqual([
      { type: 'text', text: SAY.startTimedOut(profile, 'Oriel says hello\nand cannot go on', 60) },
    ]);
    const late = world({ oriel: 'silent', fixturesAfterMs: 19_000 });
    const slow = createLauncher({
      ...late.deps,
      // 40 seconds go before the fixture site starts, 19 more before it answers: 31 are left of the 90.
      freePort: () => {
        late.deps.wait(40_000);
        return Promise.resolve(61_234);
      },
    });
    const cut = await slow.launch({ fixtures: true }, connected, NO_SIGNAL);
    const text = cut.result.content[0];
    expect(text?.type === 'text' && text.text).toMatch(/^Oriel did not start within 31 seconds/);
    // The fixture site first, then the Oriel that did not start.
    expect(late.killed).toEqual([
      [5000, 'SIGTERM'],
      [5001, 'SIGTERM'],
    ]);
  });

  it('ends what it started when the client cancels while it waits', async () => {
    const abort = new AbortController();
    const w = world({ oriel: 'silent', abortAtWait: abort });
    const outcome = await w.launcher.launch({ fixtures: false }, connected, abort.signal);
    expect(outcome.result.content).toEqual([{ type: 'text', text: SAY.launchCancelled }]);
    expect(w.killed).toEqual([[5000, 'SIGTERM']]);
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: false, missing: true });
    const withFixtures = new AbortController();
    const f = world({ fixturesAfterMs: 5_000, abortAtWait: withFixtures });
    const cancelled = await f.launcher.launch({ fixtures: true }, connected, withFixtures.signal);
    expect(cancelled.result.content).toEqual([{ type: 'text', text: SAY.launchCancelled }]);
    expect(f.killed).toEqual([[5000, 'SIGTERM']]);
    expect(f.spawned).toHaveLength(1);
  });

  it('ends the fixture site of a dead Oriel’s record before it launches anew', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    w.live.delete(5001);
    const again = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    expect(again.failed).toBeNull();
    expect(w.killed).toEqual([[5000, 'SIGTERM']]);
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: true, value: { pid: 5002 } });
  });

  it('reads only the end of a long log for its last lines', async () => {
    const w = world({ oriel: 'exit', logLines: 500 });
    const outcome = await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const text = outcome.result.content[0];
    const said = text?.type === 'text' ? text.text : '';
    expect(said).toContain('\nOriel says hello\nand cannot go on\n');
    expect(said).toContain(`${'x'.repeat(500)}\n`);
    expect(said.split('\n').filter((line) => line.startsWith('x'))).toHaveLength(18);
    expect(w.logRead.bytes).toBe(LAUNCH_LIMITS.tailBytes);
  });
});

describe('the launched Oriel’s environment on each system', () => {
  const env = {
    PATH: 'C:\\Windows',
    SystemRoot: 'C:\\Windows',
    USERPROFILE: 'C:\\Users\\p',
    TEMP: 'C:\\t',
    TMP: 'C:\\t',
    APPDATA: 'C:\\a',
    LOCALAPPDATA: 'C:\\l',
    NODE_OPTIONS: '--inspect',
    ELECTRON_RUN_AS_NODE: '1',
    DISPLAY: ':99',
    XAUTHORITY: '/tmp/xvfb-run.x/Xauthority',
    WAYLAND_DISPLAY: 'wayland-0',
    XDG_RUNTIME_DIR: '/run/user/1000',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    LD_PRELOAD: '/x.so',
    GTK_MODULES: 'x',
  };
  it('passes the Windows variables a program needs there, and only on Windows', () => {
    const windows = orielEnvironment(env, '/p', null, 'win32');
    expect(Object.keys(windows).sort()).toEqual(
      [
        'APPDATA',
        'LOCALAPPDATA',
        'ORIEL_AUTOMATION_SEED',
        'ORIEL_DOWNLOADS_DIR',
        'ORIEL_START_BEHIND',
        'ORIEL_USER_DATA_DIR',
        'PATH',
        'SystemRoot',
        'TEMP',
        'TMP',
        'USERPROFILE',
      ].sort(),
    );
    expect(Object.keys(orielEnvironment(env, '/p', null, 'darwin')).sort()).toEqual(
      [
        'ORIEL_AUTOMATION_SEED',
        'ORIEL_DOWNLOADS_DIR',
        'ORIEL_START_BEHIND',
        'ORIEL_USER_DATA_DIR',
        'PATH',
      ].sort(),
    );
  });
  it('tells a launched Oriel where its display is on Linux, and only there', () => {
    const linux = orielEnvironment(env, '/p', null, 'linux');
    expect(Object.keys(linux).sort()).toEqual(
      [
        'DISPLAY',
        'ORIEL_AUTOMATION_SEED',
        'ORIEL_DOWNLOADS_DIR',
        'ORIEL_START_BEHIND',
        'ORIEL_USER_DATA_DIR',
        'PATH',
        'WAYLAND_DISPLAY',
        'XAUTHORITY',
        'XDG_RUNTIME_DIR',
      ].sort(),
    );
    expect(linux['DISPLAY']).toBe(':99');
    expect(linux['XAUTHORITY']).toBe('/tmp/xvfb-run.x/Xauthority');
    // The fixture site is no program of the display's: it is given the allow-list alone.
    expect(Object.keys(passedOn(env, 'linux'))).toEqual(['PATH']);
  });
});

describe.skipIf(!POSIX)('quit', () => {
  it('ends the pid that the profile’s endpoint.json names, and its fixture site', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    const profile = path.dirname(w.spawned[1]?.options.env['ORIEL_USER_DATA_DIR'] ?? '');
    const outcome = await w.launcher.quit();
    expect(w.killed).toEqual([
      [5001, 'SIGTERM'],
      [5000, 'SIGTERM'],
    ]);
    const text = outcome.result.content[0];
    expect(text?.type === 'text' && text.text).toBe(
      [
        'Oriel (pid 5001) quit.',
        'The fixture site (pid 5000) stopped.',
        `The profile stays in ${profile}; the system's temporary folder clears it.`,
      ].join('\n'),
    );
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: false, missing: true });
  });

  it('ends nothing that endpoint.json does not name, and keeps its record while that pid lives', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    const userData = w.spawned[1]?.options.env['ORIEL_USER_DATA_DIR'] ?? '';
    // Another process now owns the document's name: the recorded pid is not the one Oriel's document names.
    w.endpoints.set(userData, 9_999);
    w.live.add(9_999);
    const outcome = await w.launcher.quit();
    expect(w.killed).toEqual([]);
    expect(outcome.failed).toBe('tool');
    expect(outcome.result).toEqual({
      isError: true,
      content: [{ type: 'text', text: SAY.notTied(5001, userData, w.rendezvous.currentFile) }],
    });
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: true, value: { pid: 5001 } });
  });

  it('keeps its record of a live Oriel whose endpoint.json is gone (Claude turned off in it)', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const userData = w.spawned[0]?.options.env['ORIEL_USER_DATA_DIR'] ?? '';
    w.endpoints.delete(userData);
    const outcome = await w.launcher.quit();
    expect(w.killed).toEqual([]);
    expect(outcome.result.isError).toBe(true);
    const text = outcome.result.content[0];
    expect(text?.type === 'text' && text.text).toMatch(
      /^The bridge cannot tell that pid 5000 is still the Oriel it launched/,
    );
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: true, value: { pid: 5000 } });
    // Still refused, as the record stands: the client quits it first.
    expect(
      (await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL)).result.content,
    ).toEqual([{ type: 'text', text: SAY.running(5000) }]);
  });

  it('says a dead Oriel is gone, ends its fixture site while its port answers, and forgets it', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    w.live.delete(5001);
    const outcome = await w.launcher.quit();
    expect(w.killed).toEqual([[5000, 'SIGTERM']]);
    const text = outcome.result.content[0];
    expect(text?.type === 'text' && text.text.split('\n').slice(0, 2)).toEqual([
      SAY.gone,
      'The fixture site (pid 5000) stopped.',
    ]);
    expect(w.rendezvous.readCurrent()).toMatchObject({ ok: false, missing: true });
  });

  it('leaves a fixture site whose port no longer answers as one', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: true }, connected, NO_SIGNAL);
    w.live.delete(5001);
    // The recorded pid lives, but its port answers nothing: it may be another program now.
    const silent = createLauncher({ ...w.deps, get: () => Promise.resolve(null) });
    await silent.quit();
    expect(w.killed).toEqual([]);
  });

  it('sends SIGKILL to its own Oriel when it is still there after 10 seconds', async () => {
    const w = world();
    await w.launcher.launch({ fixtures: false }, connected, NO_SIGNAL);
    const stubborn = createLauncher({
      ...w.deps,
      kill: (pid, signal) => {
        w.killed.push([pid, signal]);
        if (signal === 'SIGKILL') {
          w.live.delete(pid);
        }
      },
    });
    await stubborn.quit();
    expect(w.killed).toEqual([
      [5000, 'SIGTERM'],
      [5000, 'SIGKILL'],
    ]);
  });

  it('says there is nothing to quit when nothing was launched', async () => {
    const w = world();
    expect((await w.launcher.quit()).result.content).toEqual([
      { type: 'text', text: SAY.nothingToQuit },
    ]);
    expect(w.killed).toEqual([]);
  });
});
