/**
 * The bridge's parts put together: the profile, the link to Oriel, the launcher, and the MCP server that
 * registers every tool of `tools.ts`. `createBridge` serves the MCP server and the command line alike; `nodeBridge`
 * gives it Node's own parts. A tool's handler never throws: every failure is an `isError` result.
 */
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { connect, createServer as createNetServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { SAY, done, failure, outcomeOf, type Outcome } from './answers';
import { createLauncher, type Child, type LaunchDeps } from './launch';
import { createLink, type Link, type LinkAnswer, type LinkDeps } from './link';
import {
  chooseProfile,
  createRendezvous,
  type ProfileChoice,
  type RendezvousDeps,
  type Rendezvousing,
} from './rendezvous';
import { BRIDGE_VERSION, TOOLS, type LaunchArgs, type ToolContext } from './tools';

export interface BridgeOptions {
  readonly choice: ProfileChoice;
  readonly session: string;
  readonly personWaitMs: number;
  /** The client's own name and version, as it gave them; read at each hello. */
  readonly client: () => { readonly name: string; readonly version: string };
}

export interface BridgeParts {
  readonly rendezvous: Rendezvousing;
  readonly link: (endpoint: LinkDeps['endpoint']) => Link;
  readonly launcher: ReturnType<typeof createLauncher>;
}

export interface Bridge {
  /** What a tool's run is given, for one call. */
  context(signal: AbortSignal): ToolContext;
  close(): void;
}

/** The first tab line of `tabs_context_mcp`'s text: `tab {n} (window {w}…`. */
const TAB_LINE = /^tab (\d+) \(window (\d+)/m;
const OPENED = /^Opened tab (\d+)\./;

const textOf = (answer: LinkAnswer): string =>
  answer.op === 'failed'
    ? answer.text
    : answer.op === 'error'
      ? `${answer.message} (${answer.code})`
      : answer.content
          .filter((part) => part.type === 'text')
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n');

export function createBridge(options: BridgeOptions, parts: BridgeParts): Bridge {
  const { rendezvous } = parts;
  const endpoint = (): ReturnType<Rendezvousing['endpointOf']> =>
    rendezvous.endpointOf(options.choice);
  const link = parts.link(endpoint);

  const describe = (choice: ProfileChoice): string =>
    choice.kind === 'folder' ? `the folder ${choice.folder}` : choice.kind;

  const relay = async (
    signal: AbortSignal,
    tool: string,
    args: unknown,
    ms?: number,
  ): Promise<Outcome> => {
    const answer = await link.call(tool, args, signal, ms);
    if (answer.op === 'failed') {
      return failure(answer.text, answer.reason === 'connect' ? 'connect' : 'tool');
    }
    return outcomeOf(answer);
  };

  const status = (): Outcome => {
    const read = endpoint();
    if (!read.ok) {
      return failure(read.text, 'connect');
    }
    const { doc } = read;
    return done(
      [
        `Profile: ${describe(options.choice)} (${read.userData}).`,
        `Oriel: pid ${doc.pid}, version ${doc.version}, ${doc.packaged ? 'packaged' : 'unpackaged'}, running since ${doc.since}.`,
        `Connected: ${link.up ? 'yes' : 'no (the next call connects)'}.`,
        `Session: ${options.session}.`,
      ].join('\n'),
    );
  };

  /** After a launch: the address, the size, and the numbers of the window and its tabs. */
  const afterLaunch = async (
    args: LaunchArgs,
    signal: AbortSignal,
    userData: string,
  ): Promise<string> => {
    // The bridge's own link goes to the profile it was told; a launch from another profile is reached apart.
    const launchedLink =
      options.choice.kind === 'launched'
        ? link
        : parts.link(() => rendezvous.readEndpoint(userData));
    const lines: string[] = [];
    try {
      let tabId: number | null = null;
      if (args.url !== undefined) {
        const opened = await launchedLink.call('tabs_create_mcp', { url: args.url }, signal);
        if (opened.op === 'failed') {
          return `Oriel started, but the bridge could not connect to it yet: ${opened.text}`;
        }
        const text = textOf(opened);
        lines.push(text);
        const found = OPENED.exec(text);
        tabId = found === null ? null : Number(found[1]);
      }
      const tabs = await launchedLink.call('tabs_context_mcp', { createIfEmpty: false }, signal);
      if (tabs.op === 'failed') {
        lines.push(`Oriel started, but the bridge could not connect to it yet: ${tabs.text}`);
        return lines.join('\n');
      }
      const listed = textOf(tabs);
      lines.push(listed);
      if (args.width !== undefined && args.height !== undefined) {
        const first = TAB_LINE.exec(listed);
        const target = tabId ?? (first === null ? null : Number(first[1]));
        const resized =
          target === null
            ? null
            : await launchedLink.call(
                'resize_window',
                { tabId: target, width: args.width, height: args.height },
                signal,
              );
        lines.push(
          resized === null
            ? 'The bridge has no tab to size the window by; call tabs_create_mcp, then resize_window.'
            : textOf(resized),
        );
      }
      if (options.choice.kind !== 'launched') {
        lines.push(
          `The bridge's other calls go to ${describe(options.choice)} (ORIEL_PROFILE or --profile); set it to launched to use this Oriel.`,
        );
      }
      return lines.join('\n');
    } finally {
      if (launchedLink !== link) {
        launchedLink.close();
      }
    }
  };

  return {
    context(signal) {
      return {
        signal,
        relay: (tool, args, ms) => relay(signal, tool, args, ms),
        status,
        launch: (args) => {
          if (options.choice.kind === 'launched') {
            // Whatever the link held belonged to an Oriel launched before.
            link.close();
          }
          return parts.launcher.launch(args, (record) =>
            afterLaunch(args, signal, record.userData),
          );
        },
        quit: async () => {
          const outcome = await parts.launcher.quit();
          if (options.choice.kind === 'launched') {
            link.close();
          }
          return outcome;
        },
      };
    },
    close() {
      link.close();
    },
  };
}

/** The MCP server: every tool of `tools.ts`, each handler turning any failure into an `isError` result. */
export function createServer(
  bridge: Bridge,
  seen: (client: { name: string; version: string }) => void,
): McpServer {
  const server = new McpServer(
    { name: 'oriel', version: BRIDGE_VERSION },
    { capabilities: { tools: {} } },
  );
  for (const spec of TOOLS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.input,
        annotations: { ...spec.annotations },
      },
      async (args, ctx) => {
        // The SDK reads the client's name in its `initialize`; a 2026-era request carries none here.
        const client = server.server.getClientVersion();
        if (client !== undefined) {
          seen({ name: client.name, version: client.version });
        }
        try {
          const outcome = await spec.run(args, bridge.context(ctx.mcpReq.signal));
          return outcome.result;
        } catch {
          return failure(SAY.unexpected).result;
        }
      },
    );
  }
  return server;
}

const errorCode = (error: unknown): string | null =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;

/** `process.kill(pid, 0)`: alive unless it throws `ESRCH` (another user's process answers `EPERM`). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== 'ESRCH';
  }
}

export const randomHex = (characters: number): string =>
  randomBytes(Math.ceil(characters / 2))
    .toString('hex')
    .slice(0, characters);

/** Node's own parts for the rendezvous. */
export function nodeRendezvous(): RendezvousDeps {
  return {
    platform: process.platform,
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    env: process.env,
    home: os.homedir(),
    tmp: os.tmpdir(),
    cwd: process.cwd(),
    fs,
    readFlags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    alive: isAlive,
    randomHex,
  };
}

/** Node's own parts for a link. */
export function nodeLinkDeps(options: BridgeOptions, endpoint: LinkDeps['endpoint']): LinkDeps {
  return {
    endpoint,
    connect: (socketPath) => connect(socketPath),
    crypto: {
      randomBytes,
      hmac: (key, text) => createHmac('sha256', key).update(text).digest('base64url'),
      timingSafeEqual,
    },
    timers: {
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (timer) => clearTimeout(timer),
    },
    client: options.client,
    session: options.session,
    personWaitMs: options.personWaitMs,
  };
}

/** A port of 127.0.0.1 that nobody listens on now: listen on port 0, read it, close. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('no port'))));
    });
  });
}

/** A GET of the fixture site on this computer, at most `limit` characters read, 2 seconds at most. */
function get(
  url: string,
  limit: number,
): Promise<{ readonly status: number; readonly body: string } | null> {
  return new Promise((resolve) => {
    const req = request(url, { method: 'GET', timeout: 2_000, agent: false }, (res) => {
      res.setEncoding('utf8');
      let body = '';
      res.on('data', (chunk: string) => {
        body += chunk;
        if (body.length > limit) {
          req.destroy();
          resolve({ status: res.statusCode ?? 0, body: body.slice(0, limit) });
        }
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end();
  });
}

/** Node's own parts for the launcher; `repo` is two folders above `dist/bridge/`. */
export function nodeLauncher(repo: string, rendezvous: Rendezvousing): LaunchDeps {
  return {
    repo,
    fs,
    rendezvous,
    env: process.env,
    execPath: process.execPath,
    electron: (root) => {
      const found: unknown = createRequire(path.join(root, 'package.json'))('electron');
      if (typeof found !== 'string') {
        throw new Error("the repository's electron package gave no binary");
      }
      return found;
    },
    spawn: (command, args, options): Child =>
      spawn(command, [...args], {
        cwd: options.cwd,
        env: options.env,
        detached: true,
        stdio: ['ignore', options.log, options.log],
        windowsHide: true,
      }),
    alive: isAlive,
    kill: (pid, signal) => {
      process.kill(pid, signal);
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    randomHex,
    freePort,
    get,
  };
}

/** The bridge with Node's own parts. `repo` is the repository's root. */
export function nodeBridge(options: BridgeOptions, repo: string): Bridge {
  const rendezvous = createRendezvous(nodeRendezvous());
  return createBridge(options, {
    rendezvous,
    link: (endpoint) => createLink(nodeLinkDeps(options, endpoint)),
    launcher: createLauncher(nodeLauncher(repo, rendezvous)),
  });
}

/** The profile from `--profile` (on the command line) or `ORIEL_PROFILE`. */
export const profileFrom = (flag: string | undefined): ProfileChoice =>
  chooseProfile(flag, process.env['ORIEL_PROFILE'], process.cwd());
