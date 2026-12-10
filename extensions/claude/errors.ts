/**
 * What an operation's failure means, as an `ErrorCode` and one message a model can act on. An operation rejects
 * with an `OrielFailure` (`oriel.d.ts`): `error`, the API's code, and `detail`, which carries A.7's code as a plain
 * string when main gave one (the host's `result` carries it, and the runtime sets it on the failure). A.7's codes
 * are all codes of the extension's protocol, so a code in `detail` passes through as itself; an API error without
 * one is mapped by its own code.
 *
 * Pure: imports only its own folder.
 */
import type { ErrorCode } from './claude-protocol';
import { clean, cutTo } from './page-content';

/** A.7's codes, which main carries in `detail`. */
const AUTOMATION_CODES = [
  'not-allowed',
  'not-yours',
  'site-asked',
  'site-refused',
  'stopped',
  'gone',
  'crashed',
  'stale-ref',
  'busy',
  'asking',
  'devtools',
  'dialog',
  'out-of-reach',
  'timeout',
  'invalid',
] as const satisfies readonly ErrorCode[];
type AutomationCode = (typeof AUTOMATION_CODES)[number];

/** The API's own codes (A.4's `ApiError`). */
const API_ERRORS = [
  'unknown',
  'permission',
  'arguments',
  'failed',
  'timeout',
  'stopped',
  'quota',
  'busy',
] as const;
type ApiErrorCode = (typeof API_ERRORS)[number];

/** A tab or a window, as the model numbers it. */
export interface Place {
  readonly kind: 'tab' | 'window';
  readonly n: number;
}

/** What the failed call was about, to fill the message in. */
export interface FailureContext {
  /** The operation of `oriel.automation` that failed (`keys`, `capture`, …). */
  readonly op: string;
  readonly where: Place | null;
  /** The host of the site the call was about, when it is known. */
  readonly site: string | null;
  readonly ref: string | null;
}

export interface Failure {
  readonly code: ErrorCode;
  readonly message: string;
}

export const FAILED: Failure = { code: 'invalid', message: 'That did not work in Oriel.' };

function isAutomationCode(value: unknown): value is AutomationCode {
  return typeof value === 'string' && (AUTOMATION_CODES as readonly string[]).includes(value);
}

function isApiError(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && (API_ERRORS as readonly string[]).includes(value);
}

function own(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

/** A field of what an operation threw: an `Error` of the runtime's, whose fields may be its own or its class's. */
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

/** The A.7 code that `detail` carries: the code itself, or an object's `code`. */
function codeOf(detail: unknown): AutomationCode | null {
  if (isAutomationCode(detail)) {
    return detail;
  }
  const code = own(detail, 'code');
  return isAutomationCode(code) ? code : null;
}

/** Words main gave beside the code, when `detail` is an object with a `message`. */
function wordsOf(detail: unknown): string | null {
  const words = own(detail, 'message');
  if (typeof words !== 'string') {
    return null;
  }
  const cleaned = cutTo(clean(words).replace(/\s+/g, ' ').trim(), 200);
  return cleaned === '' ? null : cleaned;
}

function name(where: Place | null): string {
  return where === null ? 'that view' : `${where.kind} ${where.n}`;
}

function capitalName(where: Place | null): string {
  const text = name(where);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function message(code: AutomationCode, context: FailureContext, detail: unknown): string {
  const where = context.where;
  const site = context.site ?? 'this site';
  switch (code) {
    case 'not-allowed':
      if (context.op === 'command') {
        return 'Oriel refused that command in that window: a question is open there already, or it would open something outside Oriel. It did not run.';
      }
      if (context.op === 'keys') {
        return "That chord is a command of Oriel's, or copy, cut or paste, which Claude may not press in a tab. Use the page's own controls, or the window (windowId) if the person let Claude control it.";
      }
      // `setValue` answers it for a file field (A.7), and for a page that is no web page, as any call does.
      if (context.op === 'setValue') {
        return `Claude may not set ${context.ref ?? 'that reference'}: it is a file field, and Claude may not choose a file to upload; or its page is not a web page, or is a file on this computer.`;
      }
      return 'Claude cannot use this page: it is not a web page, or it is a file on this computer.';
    case 'site-asked':
      return `Claude may not use ${site} in ${name(where)} yet. Oriel asked the person in that window; ask them to answer, then call again.`;
    case 'site-refused':
      return `The person did not allow Claude to use ${site}. Do not try it again unless they say so.`;
    case 'not-yours':
      return where?.kind === 'window'
        ? `Window ${where.n} is not one Claude may see; call oriel_windows.`
        : `${capitalName(where)} is not one Claude opened or was handed.`;
    case 'stopped':
      return 'Claude was stopped in Oriel. Nothing more can be done until the person presses "Let Claude continue" in Oriel.';
    case 'gone':
      return `${capitalName(where)} is closed.`;
    case 'crashed':
      return `The page in ${name(where)} crashed; navigate or reload it.`;
    case 'stale-ref':
      return `${context.ref ?? 'That reference'} belongs to a page that ${name(where)} has left; call read_page again.`;
    case 'busy':
      return 'Oriel is busy with that view; try again in a moment.';
    case 'asking':
      // A command that asks the person runs itself on their yes: calling again would ask a second time.
      if (context.op === 'command') {
        return 'Oriel asked the person whether to run that command in that window; it runs if they say yes. Do not call it again; look at the window to see what they chose.';
      }
      return "Oriel is asking the person a question in that window, or a menu, popup or dialog of Oriel's own is open there. If Claude opened it, close it (computer key Escape with that window's windowId) and call again; otherwise wait for the person's answer, then call again.";
    case 'devtools':
      return `The person's developer tools are open on ${name(where)}; Claude can use it again once they close them.`;
    case 'dialog':
      return `A dialog of the page is open in ${name(where)}; ask the person to answer it.`;
    case 'out-of-reach':
      return "That is out of Claude's reach (a menu or box of the system's, another site's frame, a list box); for a list box use form_input.";
    case 'timeout':
      return 'Oriel did not finish that in time; try again.';
    case 'invalid': {
      if (context.op === 'setValue') {
        return `${context.ref ?? 'That reference'} is not a field Oriel can set to that value (no such reference, no form field, or a list box without that option). If it is a control such as a switch, press it instead.`;
      }
      const words = wordsOf(detail);
      return words === null ? 'Oriel refused that.' : `Oriel refused that: ${words}`;
    }
  }
}

/** An operation's failure (whatever it threw) as a code and a message. Never throws. */
export function failureOf(thrown: unknown, context: FailureContext): Failure {
  try {
    const error = field(thrown, 'error');
    if (!isApiError(error)) {
      return FAILED;
    }
    const detail = field(thrown, 'detail');
    const code = codeOf(detail);
    if (code !== null) {
      return { code, message: message(code, context, detail) };
    }
    switch (error) {
      case 'permission':
        return {
          code: 'not-allowed',
          message:
            context.where?.kind === 'window'
              ? "Claude may not control Oriel's own window: the person has not turned on \"Let it control Oriel's own window\" for Claude in Oriel's Extensions page."
              : "The person has not given Claude that in Oriel's Extensions page.",
        };
      case 'stopped':
      case 'busy':
      case 'timeout':
        return { code: error, message: message(error, context, detail) };
      case 'arguments':
        return { code: 'arguments', message: 'Oriel refused the arguments.' };
      case 'unknown':
        return {
          code: 'unknown-tool',
          message:
            context.op === 'requests'
              ? 'Oriel does not offer read_network_requests in this version.'
              : 'Oriel does not offer that in this version.',
        };
      default:
        return FAILED;
    }
  } catch {
    return FAILED;
  }
}
