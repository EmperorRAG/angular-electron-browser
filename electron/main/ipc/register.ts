import type { IpcMainInvokeEvent, WebContents } from 'electron';
import {
  type ControlHolder,
  INVOKE_CHANNELS,
  INVOKE_GUARDS,
  type InvokeArg,
  type InvokeChannel,
  type InvokeResult,
  type Reach,
  reachOf,
  reachOfCommand,
  SHELL_URL,
  type TabRef,
} from '@oriel/contract';
import { vouchedQuestion } from '../extensions/questions';
import type { Ask } from '../extensions/types';
import { commandWords, type VouchWords, vouchWords } from './vouch-words';

export type InvokeHandlers = {
  readonly [K in InvokeChannel]: (arg: InvokeArg<K>) => InvokeResult<K> | Promise<InvokeResult<K>>;
};

/**
 * What the classes of `contract/person-only.ts` are enforced with, for one window: who controls it now, whether
 * the run is seeded, and the window's own question in a box of the system's. The window gives the same object to
 * the command runner (`OrielWindow.gate`).
 */
export interface InvokeGate {
  /** The extension that controls the window's own interface now (`ControlState.window`), or `null`. */
  controlled(): ControlHolder | null;
  /** A seeded run (`ORIEL_AUTOMATION_SEED`) asks nothing: it refuses what leaves Oriel, and lets the rest by. */
  readonly seeded: boolean;
  /**
   * A box of the system's is open on the window now. While it is, a request or command that would ask is refused
   * without asking: one question at a time, so that an extension cannot keep the person answering, and a yes meant
   * for one box never lands on the next.
   */
  asking(): boolean;
  readonly ask: Ask;
  /**
   * The window's tab while it holds that one alone, else `null`. Closing it closes the window (the tab controller's
   * `onEmpty`), so a request or a command that would close it is classed as `window.close` is (`closesWindow`).
   */
  lastTab(): string | null;
}

/** What the gate makes of a request, or a command, of one class. */
export type Verdict =
  | { readonly kind: 'go' }
  | { readonly kind: 'refused'; readonly why: 'person-only' | 'seeded' | 'asking' }
  | { readonly kind: 'ask'; readonly holder: ControlHolder };

/**
 * The class against who controls the window. Pure: `free` and a window nobody controls go through; `person-only`
 * is refused; `leaves` is refused in a seeded run; `vouched` goes through in a seeded run; else the person is
 * asked, unless a box of the system's is open on the window already (`asking`), when it is refused.
 */
export function verdictOf(
  reach: Reach,
  holder: ControlHolder | null,
  seeded: boolean,
  asking = false,
): Verdict {
  if (reach === 'free' || holder === null) {
    return { kind: 'go' };
  }
  if (reach === 'person-only') {
    return { kind: 'refused', why: 'person-only' };
  }
  if (seeded) {
    return reach === 'vouched' ? { kind: 'go' } : { kind: 'refused', why: 'seeded' };
  }
  return asking ? { kind: 'refused', why: 'asking' } : { kind: 'ask', holder };
}

/**
 * Asks the person, in the window's box, whether what an extension may have pressed is to happen. Only a yes is a
 * yes: a no, a box that was dismissed or whose window closed (`null`), and a failure are each a no. Nothing of the
 * answer is kept. The box is asked for in this very turn, so that it counts among the window's questions
 * (`asking`) before anything else can ask.
 */
export function askPerson(
  gate: Pick<InvokeGate, 'ask'>,
  holder: ControlHolder,
  words: VouchWords,
): Promise<boolean> {
  let answer: ReturnType<Ask>;
  try {
    answer = gate.ask(vouchedQuestion(holder.name, words.what, words.action));
  } catch {
    return Promise.resolve(false);
  }
  return Promise.resolve(answer).then(
    (given) => given?.yes === true,
    () => false,
  );
}

/**
 * For the one request whose class only its handler knows (`pictures:translate`, `vouched` when the press would
 * fetch files): `true` when nothing controls the window or the run is seeded, else the person's yes. That
 * handler in `window-ipc.ts` calls it.
 */
export function vouch(gate: InvokeGate, words: VouchWords): Promise<boolean> {
  const verdict = verdictOf('vouched', gate.controlled(), gate.seeded, gate.asking());
  switch (verdict.kind) {
    case 'go':
      return Promise.resolve(true);
    case 'refused':
      return Promise.resolve(false);
    case 'ask':
      return askPerson(gate, verdict.holder, words);
  }
}

/** Only the window UI's own document may call: the top frame of the UI view, still at `oriel://chrome/`. */
export function isWindowUi(frame: { readonly url: string } | null, mainFrame: unknown): boolean {
  // `new URL('oriel://chrome/').origin` is "null" in Node, so compare the address itself.
  return frame !== null && frame === mainFrame && frame.url.startsWith(SHELL_URL);
}

/**
 * Whether a request closes the window: it closes the window's last tab. Such a request is classed and worded as
 * the command `window.close` (vouched), so that the window does not go, by its tabs one by one, without the yes that
 * closing it asks while an extension controls it. A tab that is not the last one stays `tab:close`'s own class.
 */
export function closesWindow(
  channel: InvokeChannel,
  arg: unknown,
  gate: Pick<InvokeGate, 'lastTab'>,
): boolean {
  return channel === 'tab:close' && (arg as TabRef).id === gate.lastTab();
}

/** Why a request was refused, after its channel's name. */
const REFUSALS = {
  'person-only': 'refused, an extension controls this window',
  seeded: 'refused, a seeded run opens nothing outside Oriel',
  asking: 'refused, a question is open in this window',
} as const satisfies Record<Extract<Verdict, { kind: 'refused' }>['why'], string>;

/** `reachOf` over a channel and an argument that its guard has taken. */
const reachOfTaken = reachOf as (channel: InvokeChannel, arg: unknown) => Reach;
const wordsOfTaken = vouchWords as (channel: InvokeChannel, arg: unknown) => VouchWords;

/**
 * Registers every channel of the contract on the UI view's own `ipc`, which no other web contents can reach.
 * Each call is checked three times more before a handler runs: who sent it, whether its argument has the right
 * shape, and what its class (`contract/person-only.ts`) allows while an extension controls the window. The gate
 * is required: a window that forgot it does not compile.
 */
export function registerInvokeHandlers(
  ui: WebContents,
  handlers: InvokeHandlers,
  gate: InvokeGate,
): void {
  for (const channel of INVOKE_CHANNELS) {
    const guard: (value: unknown) => boolean = INVOKE_GUARDS[channel];
    const handler = handlers[channel] as (arg: unknown) => unknown;
    ui.ipc.handle(channel, (event: IpcMainInvokeEvent, arg: unknown) => {
      if (!isWindowUi(event.senderFrame, ui.mainFrame)) {
        throw new Error(`${channel}: refused, the sender is not the window UI`);
      }
      if (!guard(arg)) {
        throw new Error(`${channel}: refused, the argument is not valid`);
      }
      // Asked of the window at the time of the call, before the class: the tabs can change at any moment.
      const closing = closesWindow(channel, arg, gate);
      const reach = closing ? reachOfCommand('window.close') : reachOfTaken(channel, arg);
      if (reach === 'free') {
        return handler(arg);
      }
      // Asked anew for each call: who controls the window can change at any moment.
      const verdict = verdictOf(reach, gate.controlled(), gate.seeded, gate.asking());
      switch (verdict.kind) {
        case 'go':
          return handler(arg);
        case 'refused':
          throw new Error(`${channel}: ${REFUSALS[verdict.why]}`);
        case 'ask':
          // A person who pressed it themselves only confirms; an extension's press waits for the person.
          const words = closing ? commandWords('window.close') : wordsOfTaken(channel, arg);
          return askPerson(gate, verdict.holder, words).then((yes) => {
            if (!yes) {
              throw new Error(`${channel}: cancelled, the person did not say yes`);
            }
            return handler(arg);
          });
      }
    });
  }
}
