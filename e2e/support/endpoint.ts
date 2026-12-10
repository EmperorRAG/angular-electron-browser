import type { ElectronApplication, Page } from '@playwright/test';
import type { ExtensionItem } from '@oriel/contract';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import path from 'node:path';
import {
  PROOF,
  type FromOriel,
  type Rendezvous,
} from '../../electron/main/endpoint/endpoint-protocol';
import { expect, invoke, launchApp, slice } from './app';

/**
 * A seeded Oriel: the built-in Claude extension is on with every permission and every site, in memory, and the
 * endpoint asks nobody. Its windows open behind the others (`ORIEL_START_BEHIND`), so a run takes no keyboard.
 */
export function launchSeeded(
  profile: string,
  env: Readonly<Record<string, string>> = {},
): Promise<ElectronApplication> {
  return launchApp(profile, { ORIEL_AUTOMATION_SEED: '1', ORIEL_START_BEHIND: '1', ...env });
}

/** An Oriel as a person has it: nothing seeded, every extension off until the person turns it on. */
export function launchPerson(
  profile: string,
  env: Readonly<Record<string, string>> = {},
): Promise<ElectronApplication> {
  return launchApp(profile, { ORIEL_START_BEHIND: '1', ...env });
}

/** How the stand-in for the system's box answers: by a button's label, with the checkbox on or off, or not yet. */
export type Answer = { readonly press: string; readonly checked?: boolean } | 'later';

/** One box of the system's that main put, as the stand-in saw it. */
export interface Questioned {
  readonly type: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: readonly string[];
  readonly defaultId: number;
  readonly cancelId: number;
  readonly checkboxLabel: string | null;
  /** Whether it was asked on a window (`showMessageBox(window, options)`). */
  readonly parent: boolean;
  /** Whether main took it away (its `signal` aborted): the box was dismissed. */
  readonly aborted: boolean;
}

interface BoxOptions {
  readonly type?: string;
  readonly message: string;
  readonly detail?: string;
  readonly buttons: readonly string[];
  readonly defaultId?: number;
  readonly cancelId?: number;
  readonly checkboxLabel?: string;
  readonly signal?: AbortSignal;
}

interface BoxResult {
  readonly response: number;
  readonly checkboxChecked: boolean;
}

/** What the main process keeps of the boxes it was to show. */
interface QuestionScope {
  t4Questions?: {
    asked: { options: BoxOptions; parent: boolean }[];
    held: { options: BoxOptions; resolve: (result: BoxResult) => void }[];
    rules: Answer[];
  };
}

/**
 * A box of the system's cannot be pressed by a test, and behind a locked screen it would never close. This stands
 * in for `dialog.showMessageBox` in the main process, as `downloads.spec.ts` does: it notes every question, and
 * answers with the first of `answers` whose label is one of the box's buttons (`'later'` matches any box, and holds
 * it until `answerHeld`). A box that no answer matches is answered with its cancel button. A held box whose
 * `signal` aborts is answered with its cancel button, as the system's box is dismissed. Called again, it replaces
 * the answers and keeps what was asked.
 */
export async function answerQuestions(
  app: ElectronApplication,
  ...answers: readonly Answer[]
): Promise<void> {
  await app.evaluate(({ dialog }, rules) => {
    const scope = globalThis as unknown as QuestionScope;
    const installed = scope.t4Questions !== undefined;
    const state = (scope.t4Questions ??= { asked: [], held: [], rules: [] });
    state.rules = [...rules];
    if (installed) {
      return;
    }
    (
      dialog as unknown as { showMessageBox: (...args: unknown[]) => Promise<BoxResult> }
    ).showMessageBox = (...args) => {
      const options = args.at(-1) as BoxOptions;
      // A parent is a window that was given: `showMessageBox(undefined, options)` has none.
      const owner = args.length === 2 ? (args[0] as { isDestroyed?: unknown } | null) : null;
      state.asked.push({ options, parent: typeof owner?.isDestroyed === 'function' });
      const cancel = options.cancelId ?? 0;
      const rule = state.rules.find(
        (each) => each === 'later' || options.buttons.includes(each.press),
      );
      if (rule === undefined) {
        return Promise.resolve({ response: cancel, checkboxChecked: false });
      }
      if (rule === 'later') {
        return new Promise<BoxResult>((resolve) => {
          const entry = { options, resolve };
          state.held.push(entry);
          options.signal?.addEventListener(
            'abort',
            () => {
              state.held = state.held.filter((each) => each !== entry);
              resolve({ response: cancel, checkboxChecked: false });
            },
            { once: true },
          );
        });
      }
      return Promise.resolve({
        response: options.buttons.indexOf(rule.press),
        checkboxChecked: rule.checked ?? false,
      });
    };
  }, answers);
}

/** Answers every held box by the button of that label, the checkbox on or off. */
export function answerHeld(
  app: ElectronApplication,
  press: string,
  checked = false,
): Promise<void> {
  return app.evaluate(
    (_electron, [label, check]) => {
      const state = (globalThis as unknown as QuestionScope).t4Questions;
      for (const entry of state?.held.splice(0) ?? []) {
        entry.resolve({
          response: entry.options.buttons.indexOf(label),
          checkboxChecked: check,
        });
      }
    },
    [press, checked] as const,
  );
}

/** Every box main put since `answerQuestions`, in order, with whether its signal has aborted by now. */
export function questionsAsked(app: ElectronApplication): Promise<Questioned[]> {
  return app.evaluate(() =>
    ((globalThis as unknown as QuestionScope).t4Questions?.asked ?? []).map(
      ({ options, parent }) => ({
        type: options.type ?? '',
        message: options.message,
        detail: options.detail ?? '',
        buttons: [...options.buttons],
        defaultId: options.defaultId ?? 0,
        cancelId: options.cancelId ?? 0,
        checkboxLabel: options.checkboxLabel ?? null,
        parent,
        aborted: options.signal?.aborted ?? false,
      }),
    ),
  );
}

/** The built-in Claude extension as the window's extensions slice has it. */
export async function claudeItem(ui: Page): Promise<ExtensionItem> {
  const item = (await slice(ui, 'extensions')).items.find((each) => each.id === 'claude');
  if (item === undefined) {
    throw new Error('The built-in Claude extension is not listed.');
  }
  return item;
}

/** Turns the Claude extension on as a person does: main's question is answered "Turn on". */
export async function turnOnClaude(app: ElectronApplication, ui: Page): Promise<void> {
  const before = await app.evaluate(
    () => (globalThis as unknown as QuestionScope).t4Questions?.rules ?? null,
  );
  await answerQuestions(app, { press: 'Turn on' }, ...(before ?? []));
  try {
    expect(await invoke(ui, 'extensions:enable', { id: 'claude', on: true })).toBe('done');
  } finally {
    await answerQuestions(app, ...(before ?? []));
  }
  await expect.poll(async () => (await claudeItem(ui)).enabled).toBe(true);
}

/** `<profile>/data/oriel/endpoint.json`. */
export const rendezvousFile = (profile: string): string =>
  path.join(profile, 'data', 'oriel', 'endpoint.json');

export interface RendezvousRead {
  readonly doc: Rendezvous;
  /** The file's mode, permission bits only. */
  readonly mode: number;
  readonly uid: number;
}

/** Waits up to 15 seconds for the profile's `endpoint.json`, and reads it with its mode and owner. */
export async function rendezvousOf(profile: string, ms = 15_000): Promise<RendezvousRead> {
  const file = rendezvousFile(profile);
  const deadline = Date.now() + ms;
  for (;;) {
    try {
      const doc = JSON.parse(await readFile(file, 'utf8')) as Rendezvous;
      const info = await stat(file);
      return { doc, mode: info.mode & 0o777, uid: info.uid };
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`No endpoint.json in ${file} within ${ms} ms: ${String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Whether `endpoint.json` is there now. */
export async function hasRendezvous(profile: string): Promise<boolean> {
  try {
    await stat(rendezvousFile(profile));
    return true;
  } catch {
    return false;
  }
}

/** One line Oriel sent: its text, and its value when it was JSON. */
export interface Line {
  readonly raw: string;
  readonly value: unknown;
}

/** A raw connection to the endpoint, which can also break the protocol on purpose. */
export interface RawConnection {
  /** Every line read so far. */
  lines(): readonly Line[];
  /**
   * The next line not yet taken, parsed; `'closed'` when the connection closed first, `'timeout'` when `ms` passed
   * with the connection still open.
   */
  next(ms?: number): Promise<unknown>;
  /** One line of JSON. */
  send(value: unknown): void;
  /** Any bytes, as they are. */
  sendRaw(text: string | Uint8Array): void;
  /** Resolves once the connection has closed, either side. */
  readonly closed: Promise<void>;
  isClosed(): boolean;
  end(): void;
}

/** Connects to the endpoint's socket (or pipe); rejects when the connection is refused. */
export function open(at: string): Promise<RawConnection> {
  return new Promise((resolve, reject) => {
    const socket = connect(at);
    const lines: Line[] = [];
    let taken = 0;
    let buffer = '';
    let ended = false;
    const waiters = new Set<() => void>();
    const wake = (): void => {
      for (const waiter of [...waiters]) {
        waiter();
      }
    };
    const closed = new Promise<void>((done) => {
      socket.once('close', () => {
        ended = true;
        wake();
        done();
      });
    });
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf('\n');
      while (end >= 0) {
        const raw = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let value: unknown;
        try {
          value = JSON.parse(raw) as unknown;
        } catch {
          value = undefined;
        }
        lines.push({ raw, value });
        end = buffer.indexOf('\n');
      }
      wake();
    });
    let connected = false;
    socket.once('error', (error) => {
      if (!connected) {
        reject(error);
      }
    });
    socket.once('connect', () => {
      connected = true;
      resolve({
        lines: () => lines,
        next: (ms = 15_000) =>
          new Promise((settle) => {
            const timer = setTimeout(() => {
              waiters.delete(check);
              settle('timeout');
            }, ms);
            const check = (): void => {
              if (taken < lines.length) {
                const line = lines[taken];
                taken += 1;
                waiters.delete(check);
                clearTimeout(timer);
                settle(line?.value);
              } else if (ended) {
                waiters.delete(check);
                clearTimeout(timer);
                settle('closed');
              }
            };
            waiters.add(check);
            check();
          }),
        send: (value) => {
          socket.write(`${JSON.stringify(value)}\n`);
        },
        sendRaw: (text) => {
          socket.write(text);
        },
        closed,
        isClosed: () => ended,
        end: () => {
          socket.destroy();
        },
      });
    });
  });
}

/** base64url(HMAC-SHA256(token, `${label}\n${serverNonce}\n${clientNonce}`)), as A.8 says. */
export function proof(
  token: string,
  label: string,
  serverNonce: string,
  clientNonce: string,
): string {
  return createHmac('sha256', token)
    .update(`${label}\n${serverNonce}\n${clientNonce}`)
    .digest('base64url');
}

/** A new token or nonce: 32 random bytes in base64url. */
export const randomToken = (): string => randomBytes(32).toString('base64url');

/** What a test may put in place of a well-formed hello's fields. */
export interface HelloOverrides {
  readonly v?: unknown;
  readonly extension?: unknown;
  readonly client?: unknown;
  readonly session?: unknown;
  readonly nonce?: string;
  /** The proof as sent; by default computed from `token` and `label`. */
  readonly proof?: string;
  /** The token the proof is made with: the rendezvous's by default. */
  readonly token?: string;
  /** The label the proof is made with: `PROOF.client` by default. */
  readonly label?: string;
  /**
   * The bytes the line is to have before its end, made up by spaces after the JSON (which JSON allows, so the hello
   * stays well formed). A line already as long is sent as it is.
   */
  readonly padTo?: number;
}

export interface SentHello {
  readonly serverNonce: string;
  readonly clientNonce: string;
}

/** Reads `welcome`, then sends a well-formed `hello` (A.8) with each field the test replaces. */
export async function sendHello(
  connection: RawConnection,
  rendezvous: Rendezvous,
  overrides: HelloOverrides = {},
): Promise<SentHello> {
  const welcome = await connection.next();
  expect(welcome, 'Oriel greets first').toMatchObject({ t: 'welcome', v: 1 });
  const serverNonce = (welcome as { nonce: string }).nonce;
  const clientNonce = overrides.nonce ?? randomToken();
  const line = JSON.stringify({
    t: 'hello',
    v: Object.hasOwn(overrides, 'v') ? overrides.v : 1,
    extension: Object.hasOwn(overrides, 'extension') ? overrides.extension : 'claude',
    client: Object.hasOwn(overrides, 'client')
      ? overrides.client
      : { name: 'Claude Code', version: '2.1.0' },
    session: Object.hasOwn(overrides, 'session') ? overrides.session : 'e2e',
    nonce: clientNonce,
    proof:
      overrides.proof ??
      proof(
        overrides.token ?? rendezvous.token,
        overrides.label ?? PROOF.client,
        serverNonce,
        clientNonce,
      ),
  });
  const fill = Math.max(0, (overrides.padTo ?? 0) - Buffer.byteLength(line));
  connection.sendRaw(`${line}${' '.repeat(fill)}\n`);
  return { serverNonce, clientNonce };
}

/** `sendHello`, then the first line Oriel sends back (or `'closed'`, or `'timeout'`). */
export async function hello(
  connection: RawConnection,
  rendezvous: Rendezvous,
  overrides: HelloOverrides = {},
  ms?: number,
): Promise<{ readonly sent: SentHello; readonly answer: unknown }> {
  const sent = await sendHello(connection, rendezvous, overrides);
  return { sent, answer: await connection.next(ms) };
}

/** Whether `ok`'s proof is Oriel's for this hello, made with `token`. */
export function checkServer(ok: unknown, token: string, sent: SentHello): boolean {
  const said = (ok as Partial<Extract<FromOriel, { t: 'ok' }>> | null)?.proof;
  return (
    typeof said === 'string' &&
    said === proof(token, PROOF.server, sent.serverNonce, sent.clientNonce)
  );
}

/** A client let in: connected, greeted, and answered `ok`. */
export async function admitted(
  rendezvous: Rendezvous,
  overrides: HelloOverrides = {},
): Promise<RawConnection> {
  const connection = await open(rendezvous.path);
  const { answer } = await hello(connection, rendezvous, overrides);
  expect(answer, 'Oriel let the client in').toMatchObject({ t: 'ok' });
  return connection;
}

/** One call of a Claude tool through the connection (A.9), and the extension's answer to it. */
export async function callTool(
  connection: RawConnection,
  id: number,
  tool: string,
  args: unknown,
  ms = 30_000,
): Promise<unknown> {
  connection.send({ t: 'msg', data: { op: 'call', id, tool, args } });
  const deadline = Date.now() + ms;
  for (;;) {
    const line = await connection.next(Math.max(1, deadline - Date.now()));
    if (line === 'closed' || line === 'timeout') {
      throw new Error(
        `No answer to call ${id} (${tool}): ${line === 'closed' ? 'the connection closed' : `${ms} ms passed`}`,
      );
    }
    const data = (line as { t?: unknown; data?: { id?: unknown } }).data;
    if ((line as { t?: unknown }).t === 'msg' && data?.id === id) {
      return data;
    }
  }
}
