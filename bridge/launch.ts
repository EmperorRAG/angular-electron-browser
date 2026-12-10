/**
 * A development Oriel on a throwaway profile (plan A.10): `oriel_launch` and `oriel_quit`.
 *
 * `launch` starts the repository's own Electron on the built app, never a packaged Oriel, in a new folder of the
 * bridge's own (`<tmp>/oriel-agent-<uid>/profile-XXXXXX`), so that a launch can never hand over to the person's
 * running Oriel through the single-instance lock, which is per profile folder. Its environment is an allow-list and
 * nothing else of the bridge's: `ORIEL_AUTOMATION_SEED=1` has the Claude extension on, asking nothing, and
 * `ORIEL_START_BEHIND=1` keeps its windows from taking the keyboard as they open; on Linux it is also told where its
 * display is (`PASSED_ON_LINUX_DISPLAY`), and on Windows what a program there needs (`PASSED_ON_WINDOWS`). With `fixtures`, the tests'
 * fixture site runs on a free port of 127.0.0.1, with the tests' catalogues and the engine that answers by rule.
 *
 * `quit` ends only what the bridge launched: the pid that `current.json` records, while the profile's endpoint.json
 * names that same pid; the fixture server's only while its port still answers as the fixture site. Never a process
 * by name.
 */
import path from 'node:path';
import { SAY, TAIL_LINES, done, failure, type Outcome } from './answers';
import type { LaunchArgs } from './tools';
import type { EndpointRead, FixtureRecord, LaunchRecord, Rendezvousing } from './rendezvous';

/**
 * How long a launch may take: the whole of `oriel_launch` (the fixture site, Oriel's endpoint.json, then the calls
 * that open the address and size the window), and within it Oriel's endpoint.json and the fixture site each.
 */
export const LAUNCH_LIMITS = {
  wholeMs: 90_000,
  startMs: 60_000,
  fixturesMs: 20_000,
  pollMs: 200,
  quitMs: 10_000,
  /** The most bytes of a fixture site's answer the bridge reads. */
  infoBytes: 65_536,
  /** The most bytes of a log's end the bridge reads for its last lines. */
  tailBytes: 65_536,
} as const;

/** The child process, as far as the bridge needs it. */
export interface Child {
  readonly pid?: number | undefined;
  once(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
  unref(): void;
}

export interface SpawnOptions {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly detached: true;
  /**
   * Node's `windowsHide`. True for the fixture site, a console program, false for Electron: on Windows it hands the
   * child `SW_HIDE` in its `STARTUPINFO`, which a program with windows takes for its first `ShowWindow`, so the
   * launched Oriel's first window would stay unseen (and unpainted). A detached child gets no console either way.
   */
  readonly windowsHide: boolean;
  /** The log's open descriptor, for the child's stdout and stderr. */
  readonly log: number;
}

/** The part of `node:fs` a launch needs. */
export interface LaunchFs {
  existsSync(file: string): boolean;
  readFileSync(file: string, encoding: 'utf8'): string;
  writeFileSync(file: string, data: string, options: { readonly mode: number }): void;
  mkdtempSync(prefix: string): string;
  mkdirSync(folder: string, options: { readonly mode: number }): unknown;
  chmodSync(file: string, mode: number): void;
  openSync(file: string, flags: string, mode: number): number;
  fstatSync(fd: number): { readonly size: number };
  readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): number;
  closeSync(fd: number): void;
}

export interface LaunchDeps {
  /** The repository's root: two folders above `dist/bridge/`. */
  readonly repo: string;
  readonly platform: NodeJS.Platform;
  readonly fs: LaunchFs;
  readonly rendezvous: Rendezvousing;
  /** The bridge's own environment: only the allow-listed variables are read from it. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Node's own binary, for the fixture site. */
  readonly execPath: string;
  /** The path of Electron's binary, as the repository's `electron` package gives it. */
  readonly electron: (repo: string) => string;
  readonly spawn: (command: string, args: readonly string[], options: SpawnOptions) => Child;
  readonly alive: (pid: number) => boolean;
  readonly kill: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void;
  readonly wait: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly randomHex: (characters: number) => string;
  /** A port of 127.0.0.1 that nobody listens on now. */
  readonly freePort: () => Promise<number>;
  /** A GET of `url`: its status and at most `limit` characters of its body, or null when nothing answered. */
  readonly get: (
    url: string,
    limit: number,
  ) => Promise<{ readonly status: number; readonly body: string } | null>;
}

/** What a launch's follow-up calls are given once Oriel is up: its record, and the milliseconds left of the launch. */
export type Connected = (record: LaunchRecord, remainingMs: () => number) => Promise<string>;

export interface Launcher {
  /**
   * Starts Oriel; `connected` then opens the address and sizes the window through the link, within what is left of
   * the launch's `wholeMs`. A `signal` that aborts before Oriel is up ends what the launch started.
   */
  launch(args: LaunchArgs, connected: Connected, signal: AbortSignal): Promise<Outcome>;
  quit(): Promise<Outcome>;
}

/** The variables of the bridge's own environment that a launched Oriel or fixture site is given, when set. */
export const PASSED_ON = ['PATH', 'HOME', 'TMPDIR', 'LANG'] as const;

/**
 * On Windows only, the variables without which a program there does not start as it should (Winsock and the
 * system's crypto read `SystemRoot`; Chromium its user's folders and its temporary one). None of them loads code
 * into Electron or Node, as `NODE_OPTIONS` or `ELECTRON_RUN_AS_NODE` would.
 */
export const PASSED_ON_WINDOWS = [
  'SystemRoot',
  'USERPROFILE',
  'TEMP',
  'TMP',
  'APPDATA',
  'LOCALAPPDATA',
] as const;

/**
 * On Linux only, and to a launched Oriel only, the variables that say where its display is: an X server and the
 * cookie that lets a program use it, or a Wayland compositor and the folder of its socket (the folder where Oriel
 * puts its endpoint there, too). Without them Electron opens no window and quits ("Missing X server or $DISPLAY").
 * None of them loads code into Electron or Node.
 */
export const PASSED_ON_LINUX_DISPLAY = [
  'DISPLAY',
  'XAUTHORITY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
] as const;

/** The allow-listed variables of `env` that are set, on `platform`. */
export function passedOn(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of platform === 'win32' ? [...PASSED_ON, ...PASSED_ON_WINDOWS] : PASSED_ON) {
    const value = env[name];
    if (value !== undefined) {
      out[name] = value;
    }
  }
  return out;
}

const KINDS = ['model', 'lex', 'vocab'] as const;
const READER_PARTS = ['detector', 'encoder', 'decoder', 'vocab'] as const;
const SHA256 = /^[0-9a-f]{64}$/;
const FILE = /^[\w.-]{1,64}$/;

const isSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

type Plain = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value: Plain, key: string): unknown =>
  Object.hasOwn(value, key) ? value[key] : undefined;

/** One language file's pins as `/packs/info` gives them, or null. */
function packPin(
  info: Plain,
  id: string,
): { sizeBytes: number; sha256: string; rawBytes: number; rawSha256: string } | null {
  const pin = own(info, id);
  if (!isRecord(pin)) {
    return null;
  }
  const sizeBytes = own(pin, 'sizeBytes');
  const sha256 = own(pin, 'sha256');
  const rawBytes = own(pin, 'rawBytes');
  const rawSha256 = own(pin, 'rawSha256');
  return isSize(sizeBytes) &&
    typeof sha256 === 'string' &&
    SHA256.test(sha256) &&
    isSize(rawBytes) &&
    typeof rawSha256 === 'string' &&
    SHA256.test(rawSha256)
    ? { sizeBytes, sha256, rawBytes, rawSha256 }
    : null;
}

/** One reader file's pins as `/readers/info` gives them, or null. */
function readerPin(
  info: Plain,
  id: string,
): { file: string; sizeBytes: number; sha256: string } | null {
  const pin = own(info, id);
  if (!isRecord(pin)) {
    return null;
  }
  const file = own(pin, 'file');
  const sizeBytes = own(pin, 'sizeBytes');
  const sha256 = own(pin, 'sha256');
  return typeof file === 'string' &&
    FILE.test(file) &&
    isSize(sizeBytes) &&
    typeof sha256 === 'string' &&
    SHA256.test(sha256)
    ? { file, sizeBytes, sha256 }
    : null;
}

/**
 * The tests' catalogue of languages, as `languageCatalogueFor` in `e2e/support/translation.ts` writes it: German
 * and Japanese into English, every part pinned to `/packs/info` and fetched from run `run`. Null when `info` lacks
 * a file or a pin is not one the bridge reads.
 */
export function languageCatalogue(info: unknown, site: string, run: string): unknown[] | null {
  if (!isRecord(info)) {
    return null;
  }
  const pairs: unknown[] = [];
  for (const from of ['de', 'ja']) {
    const parts: unknown[] = [];
    for (const kind of KINDS) {
      const id = `${from}-en.${kind}`;
      const pin = packPin(info, id);
      if (pin === null) {
        return null;
      }
      parts.push({ kind, id, url: `${site}/packs/${run}/${id}.zst`, ...pin });
    }
    pairs.push({ from, to: 'en', parts });
  }
  return pairs;
}

/**
 * The tests' catalogue of picture readers, as `readerCatalogueFor` in `e2e/support/pictures.ts` writes it:
 * Japanese, its four files pinned to `/readers/info` and fetched from run `run`.
 */
export function readerCatalogue(info: unknown, site: string, run: string): unknown[] | null {
  if (!isRecord(info)) {
    return null;
  }
  const parts: unknown[] = [];
  for (const kind of READER_PARTS) {
    const id = `ja.${kind}`;
    const pin = readerPin(info, id);
    if (pin === null) {
      return null;
    }
    parts.push({
      kind,
      id,
      file: pin.file,
      url: `${site}/readers/${run}/${pin.file}`,
      sizeBytes: pin.sizeBytes,
      sha256: pin.sha256,
    });
  }
  return [{ from: 'ja', parts }];
}

/** The environment a launched Oriel is given: the allow-list, and nothing else of the bridge's. */
export function orielEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  profile: string,
  fixtures: { readonly languages: string; readonly readers: string } | null,
  platform: NodeJS.Platform = 'darwin',
): Record<string, string> {
  const out = passedOn(env, platform);
  if (platform === 'linux') {
    for (const name of PASSED_ON_LINUX_DISPLAY) {
      const value = env[name];
      if (value !== undefined) {
        out[name] = value;
      }
    }
  }
  out['ORIEL_USER_DATA_DIR'] = path.join(profile, 'data');
  out['ORIEL_DOWNLOADS_DIR'] = path.join(profile, 'downloads');
  out['ORIEL_AUTOMATION_SEED'] = '1';
  out['ORIEL_START_BEHIND'] = '1';
  if (fixtures !== null) {
    out['ORIEL_TRANSLATION_CATALOGUE'] = fixtures.languages;
    out['ORIEL_PICTURE_CATALOGUE'] = fixtures.readers;
    out['ORIEL_TRANSLATION_ENGINE'] = 'scripted';
  }
  return out;
}

export function createLauncher(deps: LaunchDeps): Launcher {
  const { fs } = deps;

  /** The last lines of a log of ours, read from its last `tailBytes` at most, for a text that says why. */
  const tail = (file: string): string => {
    try {
      const fd = fs.openSync(file, 'r', 0o600);
      let text: string;
      try {
        const size = fs.fstatSync(fd).size;
        const length = Math.min(size, LAUNCH_LIMITS.tailBytes);
        const buffer = new Uint8Array(length);
        let read = 0;
        while (read < length) {
          const got = fs.readSync(fd, buffer, read, length - read, size - length + read);
          if (got <= 0) {
            break;
          }
          read += got;
        }
        text = Buffer.from(buffer.subarray(0, read)).toString('utf8');
        if (length < size) {
          // The first line read may be the end of a longer one: it is left out.
          text = text.slice(text.indexOf('\n') + 1);
        }
      } finally {
        fs.closeSync(fd);
      }
      const lines = text.split(/\r?\n/);
      while (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
      }
      return lines
        .slice(-TAIL_LINES)
        .map((line) => line.slice(0, 500))
        .join('\n');
    } catch {
      return '(the log is empty)';
    }
  };

  /** Ends a child of ours by its pid, if it is still alive. */
  const end = (pid: number | undefined): void => {
    if (pid !== undefined && deps.alive(pid)) {
      try {
        deps.kill(pid, 'SIGTERM');
      } catch {
        // Already gone.
      }
    }
  };

  /** Whether the fixture site answers at `port`. */
  const fixturesAnswer = async (port: number): Promise<boolean> => {
    const answer = await deps.get(`http://127.0.0.1:${port}/packs/info`, LAUNCH_LIMITS.infoBytes);
    return answer !== null && answer.status === 200;
  };

  const readInfo = async (url: string): Promise<unknown> => {
    const answer = await deps.get(url, LAUNCH_LIMITS.infoBytes);
    if (answer === null || answer.status !== 200 || answer.body.length >= LAUNCH_LIMITS.infoBytes) {
      return null;
    }
    try {
      return JSON.parse(answer.body) as unknown;
    } catch {
      return null;
    }
  };

  /** Ends a fixture server of a record of ours, only while its port still answers as the fixture site. */
  const endFixtures = async (record: FixtureRecord | null): Promise<boolean> => {
    if (record === null || !deps.alive(record.pid) || !(await fixturesAnswer(record.port))) {
      return false;
    }
    try {
      deps.kill(record.pid, 'SIGTERM');
    } catch {
      // It went by itself.
    }
    return true;
  };

  /** Starts the fixture site and writes the catalogues; the text of what failed, or what to record. */
  const startFixtures = async (
    profile: string,
    deadline: number,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly ok: true;
        readonly record: FixtureRecord;
        readonly languages: string;
        readonly readers: string;
      }
    | { readonly ok: false; readonly text: string }
  > => {
    const port = await deps.freePort();
    const logFile = path.join(profile, 'fixture.log');
    const log = fs.openSync(logFile, 'a', 0o600);
    const env = passedOn(deps.env, deps.platform);
    env['ORIEL_FIXTURE_PORT'] = String(port);
    let child: Child;
    try {
      child = deps.spawn(deps.execPath, [path.join(deps.repo, 'tools', 'fixture-server.mjs')], {
        cwd: deps.repo,
        env,
        detached: true,
        windowsHide: true,
        log,
      });
    } catch (error) {
      return {
        ok: false,
        text: SAY.cannotLaunch(error instanceof Error ? error.message : 'spawn failed'),
      };
    } finally {
      fs.closeSync(log);
    }
    let exited = false;
    child.once('exit', () => {
      exited = true;
    });
    child.once('error', () => {
      exited = true;
    });
    child.unref();
    const pid = child.pid;
    const until = Math.min(deps.now() + LAUNCH_LIMITS.fixturesMs, deadline);
    let up = false;
    while (!exited && !signal.aborted && deps.now() < until) {
      if (await fixturesAnswer(port)) {
        up = true;
        break;
      }
      await deps.wait(LAUNCH_LIMITS.pollMs);
    }
    if (signal.aborted) {
      end(pid);
      return { ok: false, text: SAY.launchCancelled };
    }
    if (!up || pid === undefined) {
      end(pid);
      return { ok: false, text: SAY.noFixtures(profile, tail(logFile)) };
    }
    const site = `http://127.0.0.1:${port}`;
    const run = `agent-${deps.randomHex(8)}`;
    const languages = languageCatalogue(await readInfo(`${site}/packs/info`), site, run);
    const readers = readerCatalogue(await readInfo(`${site}/readers/info`), site, run);
    if (languages === null || readers === null) {
      end(pid);
      return { ok: false, text: SAY.badFixtures };
    }
    const languagesFile = path.join(profile, 'languages.json');
    const readersFile = path.join(profile, 'readers.json');
    fs.writeFileSync(languagesFile, JSON.stringify(languages), { mode: 0o600 });
    fs.writeFileSync(readersFile, JSON.stringify(readers), { mode: 0o600 });
    return { ok: true, record: { pid, port }, languages: languagesFile, readers: readersFile };
  };

  /** Waits until `until` for `<profile>/data/oriel/endpoint.json` naming `pid`, for the child's exit, or the signal. */
  const waitForEndpoint = async (
    userData: string,
    pid: number,
    exited: () => boolean,
    until: number,
    signal: AbortSignal,
  ): Promise<'up' | 'exited' | 'late' | 'cancelled'> => {
    while (deps.now() < until) {
      if (signal.aborted) {
        return 'cancelled';
      }
      if (exited()) {
        return 'exited';
      }
      const read: EndpointRead = deps.rendezvous.readEndpoint(userData);
      if (read.ok && read.doc.pid === pid) {
        return 'up';
      }
      await deps.wait(LAUNCH_LIMITS.pollMs);
    }
    return signal.aborted ? 'cancelled' : exited() ? 'exited' : 'late';
  };

  const launch = async (
    args: LaunchArgs,
    connected: Connected,
    signal: AbortSignal,
  ): Promise<Outcome> => {
    // One deadline over the whole launch: the fixture site, Oriel's document, and the calls after it.
    const began = deps.now();
    const deadline = began + LAUNCH_LIMITS.wholeMs;
    // 1. The repository, from the bundle's own place, and its build.
    let named: unknown;
    try {
      named = (
        JSON.parse(fs.readFileSync(path.join(deps.repo, 'package.json'), 'utf8')) as {
          name?: unknown;
        }
      ).name;
    } catch {
      named = null;
    }
    if (named !== 'oriel') {
      return failure(SAY.notRepository);
    }
    if (!fs.existsSync(path.join(deps.repo, 'dist', 'electron', 'main.js'))) {
      return failure(SAY.noBuild);
    }
    // 2. One launched Oriel at a time.
    const current = deps.rendezvous.readCurrent();
    if (current.ok && deps.alive(current.value.pid)) {
      return failure(SAY.running(current.value.pid));
    }
    if (!current.ok && !current.missing) {
      return failure(current.text);
    }
    if (current.ok) {
      // The Oriel of the last record is gone; its fixture site may still run, and the new record replaces it.
      await endFixtures(current.value.fixtures);
    }
    if (signal.aborted) {
      return failure(SAY.launchCancelled);
    }
    // 3. A fresh profile in the bridge's own folder.
    const folder = deps.rendezvous.agentFolder();
    if (!folder.ok) {
      return failure(folder.text);
    }
    const profile = fs.mkdtempSync(path.join(folder.value, 'profile-'));
    fs.chmodSync(profile, 0o700);
    const userData = path.join(profile, 'data');
    fs.mkdirSync(userData, { mode: 0o700 });
    fs.mkdirSync(path.join(profile, 'downloads'), { mode: 0o700 });
    // 4. The fixture site, when asked.
    let fixtures: FixtureRecord | null = null;
    let catalogues: { readonly languages: string; readonly readers: string } | null = null;
    if (args.fixtures) {
      const started = await startFixtures(profile, deadline, signal);
      if (!started.ok) {
        return failure(started.text);
      }
      fixtures = started.record;
      catalogues = { languages: started.languages, readers: started.readers };
    }
    // 5. The repository's Electron, with the allow-list alone.
    const logFile = path.join(profile, 'oriel.log');
    const log = fs.openSync(logFile, 'a', 0o600);
    let child: Child;
    try {
      child = deps.spawn(deps.electron(deps.repo), [deps.repo, '--disable-audio-output'], {
        cwd: deps.repo,
        env: orielEnvironment(deps.env, profile, catalogues, deps.platform),
        detached: true,
        windowsHide: false,
        log,
      });
    } catch (error) {
      end(fixtures?.pid);
      return failure(SAY.cannotLaunch(error instanceof Error ? error.message : 'spawn failed'));
    } finally {
      fs.closeSync(log);
    }
    let exited = false;
    child.once('exit', () => {
      exited = true;
    });
    child.once('error', () => {
      exited = true;
    });
    child.unref();
    const pid = child.pid;
    // 6. Its endpoint.json, within 60 seconds and within the launch's own deadline.
    const startedAt = deps.now();
    const until = Math.min(startedAt + LAUNCH_LIMITS.startMs, deadline);
    const state =
      pid === undefined
        ? 'exited'
        : await waitForEndpoint(userData, pid, () => exited, until, signal);
    if (state !== 'up' || pid === undefined) {
      end(fixtures?.pid);
      if (state === 'cancelled') {
        end(pid);
        return failure(SAY.launchCancelled);
      }
      if (state === 'late') {
        end(pid);
        return failure(
          SAY.startTimedOut(profile, tail(logFile), Math.round((until - startedAt) / 1000)),
        );
      }
      return failure(SAY.didNotStart(profile, tail(logFile)));
    }
    // 7. The record, then the link: an address, a size, within what is left of the deadline.
    const record: LaunchRecord = {
      v: 1,
      pid,
      profile,
      userData,
      since: new Date(deps.now()).toISOString(),
      fixtures,
    };
    const written = deps.rendezvous.writeCurrent(record);
    if (!written.ok) {
      end(pid);
      end(fixtures?.pid);
      return failure(written.text);
    }
    const lines = [
      `Oriel started (pid ${pid}) on the throwaway profile ${profile}.`,
      ...(fixtures === null ? [] : [`The fixture site is at http://127.0.0.1:${fixtures.port}.`]),
    ];
    lines.push(await connected(record, () => deadline - deps.now()));
    return done(lines.join('\n'));
  };

  const quit = async (): Promise<Outcome> => {
    const current = deps.rendezvous.readCurrent();
    if (!current.ok) {
      return current.missing ? done(SAY.nothingToQuit) : failure(current.text);
    }
    const record = current.value;
    const lines: string[] = [];
    if (deps.alive(record.pid)) {
      const read = deps.rendezvous.readEndpoint(record.userData);
      if (!read.ok || read.doc.pid !== record.pid) {
        // Alive, but nothing ties it to the launch any more: the extension may be off in it (its endpoint.json is
        // then gone), or the pid may be another program's now. Ending it could end a stranger; forgetting it
        // could orphan Oriel. The record stays, and the text says what the person or the client can do.
        return failure(SAY.notTied(record.pid, record.userData, deps.rendezvous.currentFile));
      }
      try {
        deps.kill(record.pid, 'SIGTERM');
      } catch {
        // It went by itself.
      }
      const until = deps.now() + LAUNCH_LIMITS.quitMs;
      while (deps.alive(record.pid) && deps.now() < until) {
        await deps.wait(LAUNCH_LIMITS.pollMs);
      }
      if (deps.alive(record.pid)) {
        try {
          deps.kill(record.pid, 'SIGKILL');
        } catch {
          // It went by itself.
        }
      }
      lines.push(`Oriel (pid ${record.pid}) quit.`);
    } else {
      lines.push(SAY.gone);
    }
    if (record.fixtures !== null && (await endFixtures(record.fixtures))) {
      lines.push(`The fixture site (pid ${record.fixtures.pid}) stopped.`);
    }
    deps.rendezvous.removeCurrent();
    lines.push(`The profile stays in ${record.profile}; the system's temporary folder clears it.`);
    return done(lines.join('\n'));
  };

  return { launch, quit };
}
