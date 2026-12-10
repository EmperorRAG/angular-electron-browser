import type { ElectronApplication, Page } from '@playwright/test';
import type { ControlState } from '@oriel/contract';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect as connectSocket, type Socket } from 'node:net';
import path from 'node:path';
import {
  type FromOriel,
  PROOF,
  type Rendezvous,
} from '../../electron/main/endpoint/endpoint-protocol';
import type { Part } from '../../extensions/claude/claude-protocol';
import { expect, invoke, launchApp, slice, stackTop } from './app';

/**
 * Automation as the tests drive it: Oriel started behind the person's other windows, the built-in Claude extension
 * reached as a program reaches it (a client of the endpoint), main's questions answered in place of the person, and
 * what the main process holds read back. Every act of the agent goes through `connect(…).call`; a test acts as the
 * person only through the window UI, `pressKey`, `chooseMenuItem` and `invoke` from a window no extension controls.
 */

// -------------------------------------------------------------------------------------------------------------
// Starting Oriel.

/**
 * A seeded run (`ORIEL_AUTOMATION_SEED`, which only an unpackaged Oriel takes, and only with a profile folder of
 * its own, which `launchApp` gives): the built-in Claude extension is on with `automation`, `endpoint`,
 * `interface` and every site, in memory alone; its endpoint asks nothing; what asks the person in a real profile
 * goes through; what leaves the browser is refused; what only the person may do is refused as everywhere. No window
 * of the run takes the keyboard as it opens (`ORIEL_START_BEHIND`).
 */
export function launchSeeded(
  profile: string,
  env: Readonly<Record<string, string>> = {},
): Promise<ElectronApplication> {
  return launchApp(profile, { ORIEL_AUTOMATION_SEED: '1', ORIEL_START_BEHIND: '1', ...env });
}

/** A run as a real profile meets it: Claude is off until the person turns it on, and every grant is asked. */
export function launchPerson(
  profile: string,
  env: Readonly<Record<string, string>> = {},
): Promise<ElectronApplication> {
  return launchApp(profile, { ORIEL_START_BEHIND: '1', ...env });
}

// -------------------------------------------------------------------------------------------------------------
// Main's questions, in boxes of the system's.

/** A box of the system's that main put, as it was put. */
export interface Asked {
  readonly type: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: readonly string[];
  readonly defaultId: number;
  readonly cancelId: number;
  readonly checkboxLabel: string | null;
  /** It was put on a window (the box's parent): a box of the system's without one cannot be taken away. */
  readonly parent: boolean;
  /** Its `signal` was aborted: main took the box away. */
  readonly aborted: boolean;
  /** The label of the button it was answered with, `null` while it waits or when it was taken away. */
  readonly answer: string | null;
  readonly checked: boolean;
}

/** How a question is answered: by a button's label, with the checkbox on or off, or held until `answerHeld`. */
export interface QuestionAnswer {
  /** A button's label, or `'later'`. */
  readonly button: string;
  readonly checkbox?: boolean;
}

/**
 * A rule for the questions to come: the first whose `message` is part of the question's message (or that names
 * none) answers it. A question no rule answers is answered with its cancel button, as Escape would.
 */
export interface QuestionRule {
  readonly message?: string;
  readonly answer: QuestionAnswer;
}

interface QuestionScope {
  t3Asked?: Asked[];
  t3Rules?: QuestionRule[];
  t3Held?: {
    readonly index: number;
    readonly answer: (button: string, checked: boolean) => void;
  }[];
  t3OpenDialogs?: number;
  t3SyncBoxes?: string[];
}

/**
 * Puts a stand-in for `dialog.showMessageBox` in the main process, once, and sets the rules it answers by from now
 * on. It notes every question; a box of the system's cannot be pressed by a test, and Electron calls this one.
 */
export async function answerQuestions(
  app: ElectronApplication,
  rules: readonly QuestionRule[],
): Promise<void> {
  await app.evaluate(({ dialog, BaseWindow }, given) => {
    const scope = globalThis as unknown as QuestionScope;
    scope.t3Rules = [...given];
    if (scope.t3Asked !== undefined) {
      return;
    }
    const asked: Asked[] = (scope.t3Asked = []);
    const held: NonNullable<QuestionScope['t3Held']> = (scope.t3Held = []);
    (
      dialog as unknown as { showMessageBox: (...args: unknown[]) => Promise<unknown> }
    ).showMessageBox = (...args) => {
      const options = args.at(-1) as {
        readonly type?: string;
        readonly message: string;
        readonly detail?: string;
        readonly buttons?: readonly string[];
        readonly defaultId?: number;
        readonly cancelId?: number;
        readonly checkboxLabel?: string;
        readonly signal?: AbortSignal;
      };
      const buttons = [...(options.buttons ?? [])];
      const cancelId = options.cancelId ?? buttons.length - 1;
      const index = asked.length;
      const entry = {
        type: options.type ?? 'none',
        message: options.message,
        detail: options.detail ?? '',
        buttons,
        defaultId: options.defaultId ?? 0,
        cancelId,
        checkboxLabel: options.checkboxLabel ?? null,
        // `showMessageBox(window, options)`: a parent only when the first argument is a window, not `null`.
        parent: args.length === 2 && args[0] instanceof BaseWindow,
        aborted: options.signal?.aborted === true,
        answer: null as string | null,
        checked: false,
      };
      asked.push(entry);
      return new Promise((resolve) => {
        let done = false;
        const answer = (button: string, checked: boolean): void => {
          if (done) {
            return;
          }
          done = true;
          const response = buttons.indexOf(button);
          entry.answer = response < 0 ? (buttons[cancelId] ?? null) : button;
          entry.checked = checked;
          resolve({ response: response < 0 ? cancelId : response, checkboxChecked: checked });
        };
        options.signal?.addEventListener('abort', () => {
          entry.aborted = true;
          if (!done) {
            done = true;
            resolve({ response: cancelId, checkboxChecked: false });
          }
        });
        if (entry.aborted) {
          done = true;
          resolve({ response: cancelId, checkboxChecked: false });
          return;
        }
        const rule = (scope.t3Rules ?? []).find(
          (each) => each.message === undefined || options.message.includes(each.message),
        );
        if (rule === undefined) {
          answer(buttons[cancelId] ?? '', false);
        } else if (rule.answer.button === 'later') {
          held.push({ index, answer });
        } else {
          answer(rule.answer.button, rule.answer.checkbox === true);
        }
      });
    };
  }, rules);
}

/** Every question main has put since `answerQuestions`, in order. */
export function questionsAsked(app: ElectronApplication): Promise<Asked[]> {
  return app.evaluate(() =>
    ((globalThis as unknown as QuestionScope).t3Asked ?? []).map((each) => ({ ...each })),
  );
}

/** Answers the oldest question that a `'later'` rule held, with a button and the checkbox. */
export async function answerHeld(
  app: ElectronApplication,
  button: string,
  checkbox = false,
): Promise<void> {
  const answered = await app.evaluate(
    (_electron, [label, checked]) => {
      const held = (globalThis as unknown as QuestionScope).t3Held ?? [];
      const first = held.shift();
      first?.answer(label, checked);
      return first !== undefined;
    },
    [button, checkbox] as const,
  );
  if (!answered) {
    throw new Error('No question is held to answer.');
  }
}

/**
 * Notes the system's file dialogs and the leave question (`showOpenDialog`, `showMessageBoxSync`) in place of
 * showing them: each is cancelled, as Escape would. `systemDialogs` reads what was asked.
 */
export async function noteSystemDialogs(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    const scope = globalThis as unknown as QuestionScope;
    scope.t3OpenDialogs = 0;
    scope.t3SyncBoxes = [];
    const stand = dialog as unknown as {
      showOpenDialog: (...args: unknown[]) => Promise<unknown>;
      showOpenDialogSync: (...args: unknown[]) => unknown;
      showMessageBoxSync: (...args: unknown[]) => number;
    };
    stand.showOpenDialog = () => {
      scope.t3OpenDialogs = (scope.t3OpenDialogs ?? 0) + 1;
      return Promise.resolve({ canceled: true, filePaths: [] });
    };
    stand.showOpenDialogSync = () => {
      scope.t3OpenDialogs = (scope.t3OpenDialogs ?? 0) + 1;
      return undefined;
    };
    stand.showMessageBoxSync = (...args) => {
      const options = args.at(-1) as { readonly message?: string };
      scope.t3SyncBoxes?.push(options.message ?? '');
      return 0;
    };
  });
}

/** The file dialogs and the boxes that wait (the leave question) main has opened since `noteSystemDialogs`. */
export function systemDialogs(
  app: ElectronApplication,
): Promise<{ readonly open: number; readonly sync: readonly string[] }> {
  return app.evaluate(() => {
    const scope = globalThis as unknown as QuestionScope;
    return { open: scope.t3OpenDialogs ?? 0, sync: [...(scope.t3SyncBoxes ?? [])] };
  });
}

/** What the built-in Claude extension may do, as Appendix C's permission words say it, joined by `; `. */
const CLAUDE_MAY =
  'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site; ' +
  'See and control Oriel’s own window, its menus and pages included, while its own switch is on; ' +
  'Talk with programs on this computer that you let connect';

/** Appendix C's questions for turning Claude on and for its two switches, as the person is asked them. */
export const GRANT_QUESTIONS = {
  enable: {
    message: 'Turn on “Claude”?',
    detail: `It may: ${CLAUDE_MAY}. It never sees a private window.`,
    buttons: ['Turn on', 'Cancel'],
  },
  window: {
    message: 'Let “Claude” control Oriel’s own window?',
    detail:
      'It sees every window that is not private as you see it, your history and bookmarks included, and ' +
      'presses and types in it. Pages show only for sites it may use. It can never change what extensions may do.',
    buttons: ['Let it', 'Cancel'],
  },
  everySite: {
    message: 'Let “Claude” use every site without asking?',
    detail: 'It then sees and controls any page in its tabs, also where you are signed in.',
    buttons: ['Let it', 'Cancel'],
  },
} as const;

/**
 * Turns Claude on as the person does, from a window no extension controls: `extensions:enable`, then each switch
 * asked for, every question answered yes and held to Appendix C's words (the second button the default, a window
 * the box's parent). Afterwards main's questions are answered by `after` (by default, a program's connection is
 * allowed, nothing remembered).
 */
export async function grantClaude(
  app: ElectronApplication,
  ui: Page,
  options: { readonly window?: boolean; readonly everySite?: boolean } = {},
  after: readonly QuestionRule[] = [{ message: 'Let a program use', answer: { button: 'Allow' } }],
): Promise<void> {
  await answerQuestions(app, [
    { message: 'Turn on', answer: { button: 'Turn on' } },
    { message: 'Let ', answer: { button: 'Let it' } },
  ]);
  const before = (await questionsAsked(app)).length;
  const expected: (typeof GRANT_QUESTIONS)[keyof typeof GRANT_QUESTIONS][] = [
    GRANT_QUESTIONS.enable,
  ];
  expect(await invoke(ui, 'extensions:enable', { id: 'claude', on: true })).toBe('done');
  if (options.window === true) {
    expect(
      await invoke(ui, 'extensions:switch', { id: 'claude', name: 'interface', on: true }),
    ).toBe('done');
    expected.push(GRANT_QUESTIONS.window);
  }
  if (options.everySite === true) {
    expect(
      await invoke(ui, 'extensions:switch', { id: 'claude', name: 'every-site', on: true }),
    ).toBe('done');
    expected.push(GRANT_QUESTIONS.everySite);
  }
  expect((await questionsAsked(app)).slice(before)).toEqual(
    expected.map((question) => ({
      type: 'question',
      message: question.message,
      detail: question.detail,
      buttons: [...question.buttons],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: null,
      parent: true,
      aborted: false,
      answer: question.buttons[0],
      checked: false,
    })),
  );
  await answerQuestions(app, after);
}

/** Closes the toolbar's Extensions popup, as Escape does, if it is open, and waits until main has heard. */
export async function closePopup(app: ElectronApplication, ui: Page): Promise<void> {
  const popup = ui.getByRole('dialog', { name: 'Extensions' });
  if (await popup.isVisible()) {
    await ui.keyboard.press('Escape');
  }
  await expect(popup).toBeHidden();
  // Main hears that the overlay is gone a moment after it leaves the DOM, and until then a call to a tab answers
  // `asking`: where a web page is on show, the page comes back above the window UI when main has heard.
  const tabs = await slice(ui, 'tabs');
  const shown = tabs.tabs.find((each) => each.id === tabs.activeId)?.url ?? '';
  if (/^https?:/.test(shown)) {
    await expect.poll(() => stackTop(app)).toBe(shown);
  }
}

/**
 * The person hands the tab on show to Claude from the toolbar's popup ("Let Claude use this tab"); main asks first,
 * and a rule of `answerQuestions` answers. Waits until the control slice lists the tab as handed.
 */
export async function handOver(app: ElectronApplication, ui: Page): Promise<void> {
  await ui.locator('ori-extensions-action button').first().click();
  const popup = ui.getByRole('dialog', { name: 'Extensions' });
  await popup.getByRole('button', { name: 'Let Claude use this tab' }).click();
  await expect
    .poll(async () => Object.values((await controlOf(ui)).tabs).map((each) => each.how))
    .toContain('handed');
  await closePopup(app, ui);
}

// -------------------------------------------------------------------------------------------------------------
// The endpoint, as a program reaches it.

/** `<profile>/data/oriel/endpoint.json`, once Oriel has written it (A.8's `Rendezvous`). */
export async function rendezvous(profile: string): Promise<Rendezvous> {
  const file = path.join(profile, 'data', 'oriel', 'endpoint.json');
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as Rendezvous;
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`Oriel wrote no endpoint.json in ${file}: ${String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** What a call of the Claude extension answered. */
export type CallAnswer =
  | { readonly ok: true; readonly content: readonly Part[] }
  | { readonly ok: false; readonly code: string; readonly message: string };

export interface AgentClient {
  /** One call; resolves the extension's `result` or `error`. */
  call(
    tool: string,
    args?: unknown,
    options?: { readonly timeoutMs?: number },
  ): Promise<CallAnswer>;
  /** A call whose id is known at once, to cancel it. */
  start(
    tool: string,
    args?: unknown,
    options?: { readonly timeoutMs?: number },
  ): { readonly id: number; readonly answer: Promise<CallAnswer> };
  cancel(id: number): void;
  close(): void;
}

/** How long the handshake may take, from the connection to Oriel's `ok`: as long as `rendezvous` waits. */
const HANDSHAKE_MS = 15_000;

const proofOf = (token: string, label: string, serverNonce: string, clientNonce: string): string =>
  createHmac('sha256', token)
    .update(`${label}\n${serverNonce}\n${clientNonce}`)
    .digest('base64url');

/**
 * A client of the Claude extension at the endpoint, as A.8 has it: Oriel's `welcome` and its nonce, the client's
 * `hello` with its proof, and Oriel's `ok`, whose proof is checked before anything else is sent ("not Oriel"
 * otherwise). In a run that is not seeded, Oriel asks the person first: the answer comes from `answerQuestions`.
 */
export async function connect(
  profile: string,
  options: { readonly session?: string; readonly name?: string } = {},
): Promise<AgentClient> {
  const doc = await rendezvous(profile);
  const socket: Socket = connectSocket(doc.path);
  const clientNonce = randomBytes(32).toString('base64url');
  const session = options.session ?? `t3-${randomBytes(6).toString('hex')}`;
  const answers = new Map<number, (answer: CallAnswer) => void>();
  let nextId = 1;
  let buffered = '';
  let greeted: (error: Error | null) => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    greeted = (error) => (error === null ? resolve() : reject(error));
  });
  let state: 'welcome' | 'hello' | 'open' | 'gone' = 'welcome';
  const send = (message: unknown): void => {
    socket.write(`${JSON.stringify(message)}\n`);
  };
  const lost = (why: string): void => {
    if (state !== 'open') {
      greeted(new Error(why));
    }
    state = 'gone';
    for (const [id, answer] of answers) {
      answer({ ok: false, code: 'lost', message: why });
      answers.delete(id);
    }
  };
  const onLine = (text: string): void => {
    const line = JSON.parse(text) as FromOriel;
    if (state === 'welcome') {
      if (line.t !== 'welcome') {
        lost(`Oriel did not greet: ${text}`);
        return;
      }
      state = 'hello';
      send({
        t: 'hello',
        v: 1,
        extension: 'claude',
        client: { name: options.name ?? 'Oriel end-to-end tests', version: '1.0.0' },
        session,
        nonce: clientNonce,
        proof: proofOf(doc.token, PROOF.client, line.nonce, clientNonce),
      });
      serverNonce = line.nonce;
      return;
    }
    if (state === 'hello') {
      if (line.t !== 'ok') {
        lost(`Oriel did not let the client in: ${text}`);
        socket.destroy();
        return;
      }
      const want = Buffer.from(
        proofOf(doc.token, PROOF.server, serverNonce, clientNonce),
        'base64url',
      );
      const given = Buffer.from(line.proof, 'base64url');
      if (want.length !== given.length || !timingSafeEqual(want, given)) {
        lost('not Oriel: the proof of its ok does not hold');
        socket.destroy();
        return;
      }
      state = 'open';
      greeted(null);
      return;
    }
    if (line.t === 'end') {
      lost(`Oriel ended the connection: ${line.reason}`);
      return;
    }
    if (line.t !== 'msg') {
      return;
    }
    const data = line.data as
      | { op: 'result'; id: number; content: Part[] }
      | { op: 'error'; id: number; code: string; message: string };
    const answer = answers.get(data.id);
    if (answer === undefined) {
      return;
    }
    answers.delete(data.id);
    answer(
      data.op === 'result'
        ? { ok: true, content: data.content }
        : { ok: false, code: data.code, message: data.message },
    );
  };
  let serverNonce = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffered += chunk;
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const text = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      if (state !== 'gone') {
        onLine(text);
      }
    }
  });
  socket.on('error', (error) => lost(`The socket failed: ${error.message}`));
  socket.on('close', () => lost('The socket closed.'));
  // Every other wait of these helpers has a limit, and so has this one: a test that waits here says so.
  const handshake = setTimeout(() => {
    lost(`Oriel did not finish the handshake within ${HANDSHAKE_MS / 1000} seconds (at ${state}).`);
    socket.destroy();
  }, HANDSHAKE_MS);
  try {
    await ready;
  } finally {
    clearTimeout(handshake);
  }

  const start: AgentClient['start'] = (tool, args = {}, callOptions = {}) => {
    const id = nextId++;
    const answer = new Promise<CallAnswer>((resolve) => {
      const timer = setTimeout(() => {
        answers.delete(id);
        resolve({ ok: false, code: 'test-timeout', message: `${tool} did not answer in time.` });
      }, callOptions.timeoutMs ?? 40_000);
      answers.set(id, (given) => {
        clearTimeout(timer);
        resolve(given);
      });
    });
    if (state === 'open') {
      send({ t: 'msg', data: { op: 'call', id, tool, args } });
    } else {
      answers.get(id)?.({ ok: false, code: 'lost', message: 'The connection is gone.' });
    }
    return { id, answer };
  };
  return {
    start,
    call: (tool, args, callOptions) => start(tool, args, callOptions).answer,
    cancel(id) {
      if (state === 'open') {
        send({ t: 'msg', data: { op: 'cancel', id } });
      }
    },
    close() {
      if (state === 'open') {
        send({ t: 'bye' });
      }
      state = 'gone';
      socket.end();
      socket.destroy();
    },
  };
}

// -------------------------------------------------------------------------------------------------------------
// Reading answers.

/** The text parts of an answer, joined; an error's code and message. */
export function textOf(answer: CallAnswer): string {
  return answer.ok
    ? answer.content
        .filter((part): part is Extract<Part, { type: 'text' }> => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
    : `(${answer.code}) ${answer.message}`;
}

/** Fails the test with the answer's words unless it is a result; returns its text. */
export function okText(answer: CallAnswer): string {
  if (!answer.ok) {
    throw new Error(`The call failed: ${textOf(answer)}`);
  }
  return textOf(answer);
}

/** The error code of an answer, or `null` for a result. */
export const codeOf = (answer: CallAnswer): string | null => (answer.ok ? null : answer.code);

/** The tab's number as the extension's text answer gives it ("Opened tab 3.", "tab 3 (window 1, on show): …"). */
export function tabIdIn(answer: CallAnswer): number {
  const found = /\b[Tt]ab (\d+)\b/.exec(textOf(answer));
  if (!found?.[1]) {
    throw new Error(`No tab in the answer: ${textOf(answer)}`);
  }
  return Number(found[1]);
}

/** The first window's number as `oriel_windows` gives it ("window 1: 1280×840 points."). */
export function windowIdIn(answer: CallAnswer): number {
  const found = /^window (\d+)\b/m.exec(textOf(answer));
  if (!found?.[1]) {
    throw new Error(`No window in the answer: ${textOf(answer)}`);
  }
  return Number(found[1]);
}

/** The reference of an outline's line for a node of `role` named `name` (`- textbox "Station name" [ref_4]`). */
export function refIn(outline: string, role: string, name: string): string {
  const escaped = `${role} ${JSON.stringify(name)}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = new RegExp(`^\\s*- ${escaped}[^\\n]*?\\[(ref_\\d+)\\]`, 'm').exec(outline);
  if (!found?.[1]) {
    throw new Error(`No ${role} "${name}" with a reference in the outline:\n${outline}`);
  }
  return found[1];
}

/** A screenshot's picture and its frame, as the extension answers `computer screenshot`. */
export interface Shot {
  readonly mime: string;
  readonly data: string;
  readonly width: number;
  readonly height: number;
  readonly text: string;
}

export function shotOf(answer: CallAnswer): Shot {
  if (!answer.ok) {
    throw new Error(`The screenshot failed: ${textOf(answer)}`);
  }
  const images = answer.content.filter(
    (part): part is Extract<Part, { type: 'image' }> => part.type === 'image',
  );
  const [image] = images;
  if (images.length !== 1 || image === undefined) {
    throw new Error(`Not one picture in the answer: ${textOf(answer)}`);
  }
  const text = textOf(answer);
  const size = /(\d+)×(\d+) pixels/.exec(text);
  if (!size?.[1] || !size[2]) {
    throw new Error(`The screenshot's answer gives no size: ${text}`);
  }
  return {
    mime: image.mime,
    data: image.data,
    width: Number(size[1]),
    height: Number(size[2]),
    text,
  };
}

/**
 * A screenshot, called again while Oriel answers `busy` ("try again in a moment"), as the extension tells an
 * agent to: behind a locked screen a window's view draws late after its layout changed. Any other error fails.
 */
export async function shotWhenReady(
  agent: AgentClient,
  target: { readonly tabId: number } | { readonly windowId: number },
): Promise<Shot> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const answer = await agent.call('computer', { action: 'screenshot', ...target });
    if (codeOf(answer) !== 'busy' || Date.now() > deadline) {
      return shotOf(answer);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Claude's visual tokens of a picture: one for each 28-pixel patch, as `picture.ts` counts them. */
export const visualTokens = (width: number, height: number): number =>
  Math.ceil(width / 28) * Math.ceil(height / 28);

// -------------------------------------------------------------------------------------------------------------
// What the main process holds.

/** The window's control slice: its tabs under control, the window's holder, who was stopped. */
export async function controlOf(ui: Page): Promise<ControlState> {
  return (await slice(ui, 'window')).control;
}

/** The colours `[r, g, b]` of a picture (a screenshot's base64) at points of the picture, decoded in main. */
export function pictureAt(
  app: ElectronApplication,
  data: string,
  points: readonly { readonly x: number; readonly y: number }[],
): Promise<[number, number, number][]> {
  return app.evaluate(
    ({ nativeImage }, [base64, at]) => {
      const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
      const { width } = image.getSize();
      const bitmap = image.toBitmap();
      // BGRA, a row after the other.
      return at.map(({ x, y }): [number, number, number] => {
        const i = (Math.round(y) * width + Math.round(x)) * 4;
        return [bitmap[i + 2] ?? -1, bitmap[i + 1] ?? -1, bitmap[i] ?? -1];
      });
    },
    [data, points] as const,
  );
}

/** Whether the web contents at `url` (an address, or a pattern of one) has its debugger attached. */
export function debuggerAttached(app: ElectronApplication, url: string | RegExp): Promise<boolean> {
  return app.evaluate(
    ({ webContents }, [address, pattern]) =>
      webContents
        .getAllWebContents()
        .filter((each) =>
          pattern === null ? each.getURL() === address : new RegExp(pattern).test(each.getURL()),
        )
        .some((each) => each.debugger.isAttached()),
    [typeof url === 'string' ? url : '', typeof url === 'string' ? null : url.source] as const,
  );
}

/** The bounds of the view that shows `url` in the first window, in the window's points. */
export function viewBounds(
  app: ElectronApplication,
  url: string,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return app.evaluate(({ BaseWindow }, address) => {
    const [window] = BaseWindow.getAllWindows();
    for (const child of window?.contentView.children ?? []) {
      const contents = (child as unknown as { webContents?: { getURL(): string } }).webContents;
      if (contents?.getURL() === address) {
        return child.getBounds();
      }
    }
    return null;
  }, url);
}
