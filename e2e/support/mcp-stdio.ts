import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

/**
 * The variables of the test's own environment that a bridge it starts is given: what a program needs to run on
 * each system, and nothing of Oriel's (`ORIEL_*`), so that what the test names is all the bridge is told. On Windows
 * that is every variable the bridge hands on there (`PASSED_ON_WINDOWS` in `bridge/launch.ts`), so that the Oriel a
 * test launches through the bridge is given what a client's would be; on Linux also where the display is, which the
 * bridge hands on to the Oriel it launches (`PASSED_ON_LINUX_DISPLAY`).
 */
const BASE = [
  'PATH',
  'HOME',
  'LANG',
  'SystemRoot',
  'USERPROFILE',
  'TEMP',
  'TMP',
  'APPDATA',
  'LOCALAPPDATA',
  ...(process.platform === 'linux'
    ? ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']
    : []),
];

function baseEnv(env: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BASE) {
    const value = process.env[name];
    if (value !== undefined) {
      out[name] = value;
    }
  }
  return { ...out, ...env };
}

/** A JSON-RPC 2.0 answer, as the MCP server writes one. */
export interface RpcAnswer {
  readonly jsonrpc: '2.0';
  readonly id: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

/** A client of the bridge's MCP server over stdio: newline-delimited JSON-RPC 2.0, as MCP's stdio transport is. */
export interface McpClient {
  readonly pid: number;
  /** Sends a request with an id of its own, and waits for the answer with that id. */
  request(method: string, params?: unknown, ms?: number): Promise<RpcAnswer>;
  notify(method: string, params?: unknown): void;
  /** Every line the server wrote to stdout, as written. */
  stdoutLines(): readonly string[];
  /** What the server wrote to stdout after its last line's end: nothing, unless it wrote what is not a message. */
  stdoutRest(): string;
  /** What the server wrote to stderr. */
  stderr(): string;
  /** Whether the child has exited. */
  exited(): boolean;
  /**
   * Closes the server's stdin, as a client that leaves does, and waits up to five seconds for it to exit by itself
   * (AM-9). It ends the child by its pid if it did not, and never anything else. Says whether it exited by itself.
   */
  close(): Promise<boolean>;
}

/** Starts `node dist/bridge/oriel-mcp.mjs` from the repository's root with `env` (and what any program needs). */
export function startMcp(env: Readonly<Record<string, string>>): McpClient {
  const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'bridge', 'oriel-mcp.mjs')], {
    cwd: ROOT,
    env: baseEnv(env),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines: string[] = [];
  let stdout = '';
  let stderr = '';
  let gone = false;
  let ids = 0;
  const waiting = new Map<number, (answer: RpcAnswer) => void>();
  const exit = new Promise<void>((resolve) => {
    child.once('exit', () => {
      gone = true;
      resolve();
    });
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    let end = stdout.indexOf('\n');
    while (end >= 0) {
      const line = stdout.slice(0, end);
      stdout = stdout.slice(end + 1);
      lines.push(line);
      try {
        const value = JSON.parse(line) as Partial<RpcAnswer>;
        if (typeof value.id === 'number') {
          waiting.get(value.id)?.(value as RpcAnswer);
          waiting.delete(value.id);
        }
      } catch {
        // Kept among the lines: the test says that nothing but the protocol went to stdout.
      }
      end = stdout.indexOf('\n');
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const write = (message: unknown): void => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  return {
    pid: child.pid ?? 0,
    request(method, params, ms = 60_000) {
      ids += 1;
      const id = ids;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`No answer to ${method} (id ${id}) within ${ms} ms. stderr: ${stderr}`));
        }, ms);
        waiting.set(id, (answer) => {
          clearTimeout(timer);
          resolve(answer);
        });
        write({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
      });
    },
    notify(method, params) {
      write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
    },
    stdoutLines: () => lines,
    stdoutRest: () => stdout,
    stderr: () => stderr,
    exited: () => gone,
    async close() {
      if (gone) {
        return true;
      }
      child.stdin.end();
      const byItself = await Promise.race([
        exit.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000)),
      ]);
      if (!byItself && child.pid !== undefined) {
        try {
          process.kill(child.pid, 'SIGKILL');
        } catch {
          // Gone meanwhile.
        }
        await exit;
      }
      return byItself;
    },
  };
}

/** `initialize` with the protocol's version, no capabilities and this client's name, then `initialized`. */
export async function initialize(client: McpClient): Promise<RpcAnswer> {
  const answer = await client.request('initialize', {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'oriel-e2e', version: '1' },
  });
  client.notify('notifications/initialized');
  return answer;
}

/** A tool's result as MCP gives it. */
export interface ToolResult {
  readonly content: readonly (
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'image'; readonly data: string; readonly mimeType: string }
  )[];
  readonly isError?: boolean;
}

/** `tools/call`, and its result. */
export async function callTool(
  client: McpClient,
  name: string,
  args: Readonly<Record<string, unknown>>,
  ms?: number,
): Promise<ToolResult> {
  const answer = await client.request('tools/call', { name, arguments: args }, ms);
  if (answer.result === undefined) {
    throw new Error(`tools/call ${name} answered an error: ${JSON.stringify(answer.error)}`);
  }
  return answer.result as unknown as ToolResult;
}

/** The text parts of a result, joined by line breaks. */
export const textOf = (result: ToolResult): string =>
  result.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .filter((text) => text !== '')
    .join('\n');

/** What a run of the command line came to. */
export interface AgentRun {
  /** Its exit code; `null` when the test's bound ended it. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs `node dist/bridge/oriel-agent.mjs …args` from the repository's root with `env` (and what any program
 * needs), within `ms`; the child is ended by its pid when it takes longer.
 */
export function agent(
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  ms = 120_000,
): Promise<AgentRun> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [path.join(ROOT, 'dist', 'bridge', 'oriel-agent.mjs'), ...args],
      { cwd: ROOT, env: baseEnv(env), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      if (child.pid !== undefined) {
        try {
          process.kill(child.pid, 'SIGKILL');
        } catch {
          // Gone meanwhile.
        }
      }
    }, ms);
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code: late ? null : code, stdout, stderr });
    });
  });
}
