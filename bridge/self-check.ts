/**
 * The bridge's self-check: a JSON-RPC client of its own over the MCP server's stdio (newline-delimited messages,
 * no client package). It starts the server with `ORIEL_PROFILE` set to an empty folder of its own, so that no Oriel
 * answers, and checks the handshake, the nineteen tools and their strict schemas, an `oriel_status` that says Oriel
 * is not running, a refused `computer` action, and that every line the server wrote to stdout is JSON-RPC.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { TOOLS } from './tools';

/** How long the whole check may take. */
const CHECK_MS = 30_000;

type Message = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Message =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Runs the check against the server script at `server`; the list of what failed, empty when all passed. */
export async function selfCheck(server: string): Promise<readonly string[]> {
  const failures: string[] = [];
  const profile = mkdtempSync(path.join(os.tmpdir(), 'oriel-self-check-'));
  const child = spawn(process.execPath, [server], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, ORIEL_PROFILE: profile },
  });
  const pending = new Map<number, (message: Message) => void>();
  let buffer = '';
  let next = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        message = null;
      }
      if (!isRecord(message) || message['jsonrpc'] !== '2.0') {
        failures.push(
          `the server wrote a line to stdout that is not JSON-RPC: ${JSON.stringify(line.slice(0, 80))}`,
        );
        continue;
      }
      const id = message['id'];
      if (typeof id === 'number') {
        pending.get(id)?.(message);
        pending.delete(id);
      }
    }
  });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const request = (method: string, params: unknown): Promise<Message> =>
    new Promise((resolve) => {
      next += 1;
      pending.set(next, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next, method, params })}\n`);
    });
  const check = (ok: boolean, what: string): void => {
    if (!ok) {
      failures.push(what);
    }
  };
  const resultOf = (message: Message): Message =>
    isRecord(message['result']) ? message['result'] : {};
  const firstText = (result: Message): string => {
    const content = result['content'];
    const first: unknown = Array.isArray(content) ? content[0] : undefined;
    return isRecord(first) && typeof first['text'] === 'string' ? first['text'] : '';
  };

  const run = async (): Promise<void> => {
    const init = resultOf(
      await request('initialize', {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'oriel-self-check', version: '1' },
      }),
    );
    check(
      init['protocolVersion'] === LATEST_PROTOCOL_VERSION,
      `initialize did not answer ${LATEST_PROTOCOL_VERSION}`,
    );
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );

    const tools = resultOf(await request('tools/list', {}))['tools'];
    const listed = Array.isArray(tools) ? tools.filter(isRecord) : [];
    const names = listed.map((tool) => String(tool['name'])).sort();
    const wanted = TOOLS.map((tool) => tool.name).sort();
    check(
      names.length === 19 && JSON.stringify(names) === JSON.stringify(wanted),
      `tools/list did not give the nineteen tools: ${names.join(', ')}`,
    );
    for (const tool of listed) {
      const schema = tool['inputSchema'];
      check(
        isRecord(schema) && schema['additionalProperties'] === false,
        `${String(tool['name'])}'s input schema allows keys it does not name`,
      );
    }

    const status = resultOf(await request('tools/call', { name: 'oriel_status', arguments: {} }));
    check(
      status['isError'] === true && /not running/.test(firstText(status)),
      `oriel_status without Oriel did not say that Oriel is not running: ${firstText(status).slice(0, 120)}`,
    );

    const fly = await request('tools/call', { name: 'computer', arguments: { action: 'fly' } });
    check(
      isRecord(fly['error']) || resultOf(fly)['isError'] === true,
      'computer with the action "fly" was not refused',
    );
  };

  let timer: NodeJS.Timeout | undefined;
  const how = await Promise.race([
    run().then(
      () => 'done' as const,
      () => 'failed' as const,
    ),
    new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), CHECK_MS);
    }),
    exited.then(() => 'exited' as const),
  ]);
  clearTimeout(timer);
  if (how === 'exited') {
    failures.push('the server exited before the check ended');
  } else if (how === 'timeout') {
    failures.push(`the server did not answer within ${CHECK_MS / 1000} seconds`);
  } else if (how === 'failed') {
    failures.push('the check itself failed');
  }
  // The client closes stdin: the server must end by itself.
  child.stdin.end();
  let grace: NodeJS.Timeout | undefined;
  const ended = await Promise.race([
    exited.then(() => true),
    new Promise<boolean>((resolve) => {
      grace = setTimeout(() => resolve(false), 5_000);
    }),
  ]);
  clearTimeout(grace);
  if (!ended) {
    failures.push('the server did not exit when its stdin closed');
    child.kill('SIGKILL');
  }
  if (buffer !== '') {
    failures.push('the server left an unended line on stdout');
  }
  rmSync(profile, { recursive: true, force: true });
  return failures;
}
