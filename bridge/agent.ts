/**
 * The bridge's command line, built to `dist/bridge/oriel-agent.mjs`:
 *
 *   node dist/bridge/oriel-agent.mjs <tool> ['<json>'] [--profile launched|default|<folder>] [--session <name>] [--out <folder>]
 *
 * The same tools as the MCP server, checked against the same schemas; `launch`, `quit`, `status` and `self-check`
 * are short names. Text goes to stdout, which is the command line's protocol; each picture is written to a file of
 * mode 0600 in `--out` (by default `<tmp>/oriel-agent-<uid>/shots/`), and its path printed. Exit codes: 0 done, 1 a
 * tool's error, 2 usage, 3 cannot connect.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Outcome } from './answers';
import { PERSON_WAIT_MS } from './link';
import {
  chooseProfile,
  createRendezvous,
  type DocumentRead,
  type ProfileChoice,
} from './rendezvous';
import { selfCheck } from './self-check';
import { nodeBridge, nodeRendezvous, type Bridge, type BridgeOptions } from './server';
import { BRIDGE_VERSION, SHORT_NAMES, issuesOf, toolNamed } from './tools';

export const EXIT = { done: 0, tool: 1, usage: 2, connect: 3 } as const;

/** What Oriel's endpoint takes as a session's name. */
const SESSION = /^[A-Za-z0-9_.-]{1,32}$/;

export const USAGE = `Usage: node dist/bridge/oriel-agent.mjs <tool> ['<json>'] [--profile launched|default|<folder>] [--session <name>] [--out <folder>]

  <tool>       one of the bridge's tools (tabs_context_mcp, computer, read_page, …), or launch, quit, status, self-check
  '<json>'     the tool's arguments as one JSON object ({} when left out)
  --profile    which Oriel: launched (the one oriel_launch started, the default), default (your own), or a folder
  --session    the session's name in Oriel (ORIEL_AGENT_SESSION, else cli): its tabs and its last screenshot
  --out        where pictures are written (<tmp>/oriel-agent-<uid>/shots/ by default)

Exit codes: 0 done, 1 the tool answered an error, 2 usage, 3 the bridge could not connect to Oriel.
`;

export interface AgentDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly now: () => number;
  readonly makeBridge: (options: BridgeOptions) => Bridge;
  /** The MCP server's bundle, beside this one. */
  readonly serverPath: string;
  readonly selfCheck: (server: string) => Promise<readonly string[]>;
  /** A folder that `--out` names, made with this mode if it is not there. */
  readonly mkdir: (folder: string, mode: number) => void;
  /** The default folder for pictures, `<tmp>/oriel-agent-<uid>/shots`, made and checked as the bridge's own. */
  readonly shotsFolder: () => DocumentRead<string>;
  readonly writeFile: (file: string, bytes: Uint8Array) => void;
}

interface Parsed {
  readonly name: string;
  readonly json: string | undefined;
  readonly profile: string | undefined;
  readonly session: string | undefined;
  readonly out: string | undefined;
}

/** The arguments, or the reason they are not usage. */
export function parseArguments(argv: readonly string[]): Parsed | string {
  const positional: string[] = [];
  const flags: Record<'profile' | 'session' | 'out', string | undefined> = {
    profile: undefined,
    session: undefined,
    out: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    const flag = /^--(profile|session|out)(?:=(.*))?$/s.exec(argument);
    if (flag !== null) {
      const key = flag[1] as 'profile' | 'session' | 'out';
      const value = flag[2] ?? argv[index + 1];
      if (flag[2] === undefined) {
        index += 1;
      }
      if (value === undefined || value === '') {
        return `--${key} needs a value.`;
      }
      if (flags[key] !== undefined) {
        return `--${key} is given twice.`;
      }
      flags[key] = value;
    } else if (argument.startsWith('--')) {
      return `Unknown option ${argument.slice(0, 40)}.`;
    } else {
      positional.push(argument);
    }
  }
  const [name, json, ...rest] = positional;
  if (name === undefined) {
    return 'Name a tool.';
  }
  if (rest.length > 0) {
    return "Give the tool's arguments as one JSON object, in quotes.";
  }
  return { name, json, ...flags };
}

const outcomeCode = (outcome: Outcome): number =>
  outcome.failed === null ? EXIT.done : outcome.failed === 'connect' ? EXIT.connect : EXIT.tool;

/** Runs one command line; its exit code. */
export async function runAgent(argv: readonly string[], deps: AgentDeps): Promise<number> {
  const usage = (why: string): number => {
    deps.err(`${why}\n\n${USAGE}`);
    return EXIT.usage;
  };
  const parsed = parseArguments(argv);
  if (typeof parsed === 'string') {
    return usage(parsed);
  }
  if (parsed.name === 'self-check') {
    if (parsed.json !== undefined) {
      return usage('self-check takes no arguments.');
    }
    const failures = await deps.selfCheck(deps.serverPath);
    if (failures.length > 0) {
      deps.out(`Self-check failed:\n${failures.map((line) => `- ${line}`).join('\n')}\n`);
      return EXIT.tool;
    }
    deps.out('Self-check passed.\n');
    return EXIT.done;
  }
  const spec = toolNamed(
    Object.hasOwn(SHORT_NAMES, parsed.name) ? (SHORT_NAMES[parsed.name] ?? '') : parsed.name,
  );
  if (spec === undefined) {
    return usage(`There is no tool named ${JSON.stringify(parsed.name.slice(0, 64))}.`);
  }
  let raw: unknown = {};
  if (parsed.json !== undefined) {
    try {
      raw = JSON.parse(parsed.json);
    } catch {
      return usage(`The arguments of ${spec.name} are not JSON.`);
    }
  }
  const checked = spec.input.safeParse(raw);
  if (!checked.success) {
    return usage(`Invalid arguments for ${spec.name}: ${issuesOf(checked.error)}`);
  }
  const session = parsed.session ?? deps.env['ORIEL_AGENT_SESSION'] ?? 'cli';
  if (!SESSION.test(session)) {
    return usage('A session is 1 to 32 letters, digits, dots, dashes or underscores.');
  }
  const choice: ProfileChoice = chooseProfile(parsed.profile, deps.env['ORIEL_PROFILE'], deps.cwd);
  const bridge = deps.makeBridge({
    choice,
    session,
    personWaitMs: PERSON_WAIT_MS.cli,
    client: () => ({ name: 'oriel-agent', version: BRIDGE_VERSION }),
  });
  try {
    const outcome = await spec.run(checked.data, bridge.context(new AbortController().signal));
    let shots: string | null = parsed.out !== undefined ? path.resolve(deps.cwd, parsed.out) : null;
    let n = 0;
    for (const part of outcome.result.content) {
      if (part.type === 'text') {
        deps.out(part.text.endsWith('\n') ? part.text : `${part.text}\n`);
        continue;
      }
      n += 1;
      if (shots === null) {
        const folder = deps.shotsFolder();
        if (!folder.ok) {
          deps.err(`${folder.text}\n`);
          return EXIT.tool;
        }
        shots = folder.value;
      } else if (n === 1) {
        deps.mkdir(shots, 0o700);
      }
      const file = path.join(
        shots,
        `${spec.name}-${deps.now()}-${n}.${part.mimeType === 'image/png' ? 'png' : 'jpg'}`,
      );
      deps.writeFile(file, Buffer.from(part.data, 'base64'));
      deps.out(`${file}\n`);
    }
    if (outcome.result.isError === true) {
      // The error's text went to stdout with the rest: say on stderr that it was one.
      deps.err(`${spec.name} answered an error.\n`);
    }
    return outcomeCode(outcome);
  } finally {
    bridge.close();
  }
}

/** Node's own parts. */
export function nodeAgentDeps(): AgentDeps {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return {
    env: process.env,
    cwd: process.cwd(),
    out: (text) => {
      process.stdout.write(text);
    },
    err: (text) => {
      process.stderr.write(text);
    },
    now: () => Date.now(),
    makeBridge: (options) => nodeBridge(options, path.resolve(here, '..', '..')),
    serverPath: path.join(here, 'oriel-mcp.mjs'),
    selfCheck,
    mkdir: (folder, mode) => {
      mkdirSync(folder, { recursive: true, mode });
    },
    shotsFolder: () => createRendezvous(nodeRendezvous()).shotsFolder(),
    writeFile: (file, bytes) => {
      writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
    },
  };
}

const isEntry = (): boolean => {
  const started = process.argv[1];
  if (started === undefined) {
    return false;
  }
  try {
    return realpathSync(started) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isEntry()) {
  const finish = (code: number): void => {
    process.exitCode = code;
    // Output drains first; nothing of the bridge's may keep the process on after that.
    setTimeout(() => process.exit(code), 2_000).unref();
  };
  runAgent(process.argv.slice(2), nodeAgentDeps()).then(finish, () => {
    process.stderr.write('oriel-agent: the bridge failed unexpectedly.\n');
    finish(EXIT.tool);
  });
}
