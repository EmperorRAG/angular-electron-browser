/**
 * What the main process and the AI host say to each other: plain data, sent with `postMessage`.
 *
 * Each side checks a message with the guards below before it reads a field. The host runs native code over
 * text that pages send, so main believes nothing the host says until it has looked: a message is the right
 * shape or it is dropped. The host checks main's messages the same way, so that a mistake of main's ends as a
 * dropped message and not as a path or a number of the wrong kind inside the engine.
 *
 * Pure: this file imports nothing, and both sides import it.
 */

/**
 * The argument main starts the host with to get the engine that answers by rule, for the end-to-end tests. Main
 * gives it only in an unpackaged Oriel, and a host that runs from a packaged one takes no notice of it.
 */
export const SCRIPTED_ENGINE_ARGUMENT = '--oriel-ai-engine=scripted';

/** The longest origin either side takes: the same bound the window UI's requests have. */
export const MAX_ORIGIN_LENGTH = 2048;
/** The longest path main may name. No real path of a model is anywhere near it. */
export const MAX_PATH_LENGTH = 4096;
/** How many tabs one `revoke` may name. */
export const MAX_REVOKED = 4096;
/**
 * How many questions of pages may be with main at a time. The host tells a page no by itself once that many
 * wait, and main tells the host no, so that neither is filled up by the other.
 */
export const MAX_ASKS = 1024;
/** The longest sentence of a check, in the page's language or in the translation, and the longest correction. */
export const MAX_CHECK_LENGTH = 600;
/** How many checks main may have given the host at a time. The host answers `busy` to one more. */
export const MAX_CHECKS = 32;

/**
 * Why a check has no verdict. Never a text: what went wrong is told by a code alone.
 * - `screened`: the sentences read as something other than plain text to the model's tokenizer.
 * - `unavailable`: no model is in use, or not one that checks.
 * - `busy`: main has given the host more checks than it takes at a time.
 * - `stopped`: main took the check back, the model was let go, or the host is ending.
 * - `failed`: main refused the work, or the engine failed in it.
 * - `answer`: the model answered something other than a verdict.
 */
export type CheckFailure = 'screened' | 'unavailable' | 'busy' | 'stopped' | 'failed' | 'answer';

/**
 * Which page is calling, as Electron described it to the host when the page first reached for the model. Main
 * looks every part of it up again in what it knows itself before it answers.
 */
export interface Caller {
  readonly webContentsId: number;
  readonly renderProcessId: number;
  /** Chromium's token for the calling frame: 32 hexadecimal digits. */
  readonly frameToken: string;
  /** The calling document's origin, as Chromium writes it. */
  readonly origin: string;
}

/** The model the host may load. Main names the file; the host never names a path to main. */
export interface HostModel {
  readonly path: string;
  /** How the model's conversation is written out. The host knows the formats it can write, and refuses others. */
  readonly format: string;
  /** How many tokens one conversation may hold. */
  readonly contextTokens: number;
}

/**
 * What the host asks main before it answers a page:
 * - `availability`: may this page be told that the model is there?
 * - `create`: may this page start a conversation? Main may ask the person, so the answer can take a while.
 */
export type AskOp = 'availability' | 'create';

/**
 * Why the engine cannot be used:
 * - `native`: the part of it that is native code is not what Oriel was built with, or did not load here.
 * - `model`: the model's file could not be read as a model.
 */
export type EngineProblem = 'native' | 'model';

export type FromHost =
  /** The host has taken Electron's hook and reads messages. Sent once, first. */
  | { readonly type: 'ready' }
  /** The engine's native code is loaded. `device`: what it computes on, such as `metal` or `cpu`. */
  | { readonly type: 'engine'; readonly state: 'ready'; readonly device: string }
  | { readonly type: 'engine'; readonly state: 'failed'; readonly problem: EngineProblem }
  | { readonly type: 'ask'; readonly id: number; readonly op: AskOp; readonly caller: Caller }
  /** The page that an `ask` was for has gone, or took its request back: no answer is wanted any more. */
  | { readonly type: 'cancel'; readonly id: number }
  /**
   * The engine is about to read the model's file, which it does again whenever the model was not in memory.
   * Main looks at the file first and answers whether it is still the checked one: the engine waits for that.
   */
  | { readonly type: 'load'; readonly id: number }
  /**
   * The engine is about to work on text of this site. Should the host die before it says `idle`, this is the
   * site it died for. Main answers that it has heard, and the engine reads no word of the site's before that:
   * a host that dies of the text can then not have died before main knew whose text it was.
   */
  | { readonly type: 'busy'; readonly id: number; readonly origin: string }
  | { readonly type: 'idle' }
  /**
   * The answer to a `ping`: the host still reads its messages. `progress`: how far its engine has got, a number
   * that grows as the engine reads and writes (`Engine.progress`).
   */
  | { readonly type: 'pong'; readonly progress: number }
  /** The answer to a `warm`: whether the model main named is in memory now. */
  | { readonly type: 'warmed'; readonly ok: boolean }
  /**
   * The engine sets about putting the model in memory (`load`) or letting go of what it holds (`unload`), or
   * is done with that, well or not (`done: true`). Neither is work for a site, so nobody asks meanwhile
   * whether the host is there: main gives each a time to be done in instead (`host-supervisor.ts`). A file is
   * read by native code here, and a file of a stranger's make is where that code may never come back.
   */
  | { readonly type: 'phase'; readonly phase: EnginePhase; readonly done: boolean }
  /** The verdict on a check: the translation says what the source says, or here is the sentence better. */
  | { readonly type: 'done'; readonly id: number; readonly ok: true }
  | { readonly type: 'done'; readonly id: number; readonly ok: false; readonly better: string }
  /** A check that has no verdict, and why. Every `task` gets exactly one `done` or one `failed`. */
  | { readonly type: 'failed'; readonly id: number; readonly why: CheckFailure };

/** What the engine does to a model's file that is no site's work: it reads it into memory, or lets go of it. */
export type EnginePhase = 'load' | 'unload';

export type FromMain =
  /** The model to answer with, or `null`: answer nobody, and let go of what is in memory. */
  | { readonly type: 'config'; readonly model: HostModel | null }
  /** The answer to an `ask`, a `load` or a `busy`, by the id the host gave it. */
  | { readonly type: 'answer'; readonly id: number; readonly allowed: boolean }
  /** These tabs' conversations for this site are over: the person took the site's permission away. */
  | {
      readonly type: 'revoke';
      readonly origin: string;
      readonly webContentsIds: readonly number[];
    }
  /** Let go of the model in memory. Conversations stay: they are plain data. */
  | { readonly type: 'unload' }
  /**
   * Are you there, and how far has the engine got? A host that works for a site and says nothing to this for a
   * while is taken for hung, and so is one that says for long that its engine has got no further.
   */
  | { readonly type: 'ping' }
  /**
   * Put the model in memory now, as the first conversation of a page would have it done: the engine asks with
   * `load` first, as before every load. No page can bring this about. The packaging check asks it of a
   * packaged Oriel, to see that the host can read a model from where a package keeps it (`main.ts`).
   */
  | { readonly type: 'warm' }
  /**
   * Check one sentence of a translated page: `source` in the page's language `from`, `translation` the machine's
   * in `to`. Work of Oriel's own, on text of the site `origin`, which `busy` names before the engine reads it.
   */
  | {
      readonly type: 'task';
      readonly id: number;
      readonly origin: string;
      readonly from: string;
      readonly to: string;
      readonly source: string;
      readonly translation: string;
    }
  /** Main wants no verdict on these checks any more. Each is still answered, with `failed` and `stopped`. */
  | { readonly type: 'drop'; readonly ids: readonly number[] };

const FRAME_TOKEN = /^[0-9A-Fa-f]{32}$/;

/** A language as a check names it: `de`, `en`, `zh-Hant`. */
const CHECK_LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;

/**
 * What a check's text may not hold: the control characters, and the line and paragraph separators. A sentence
 * with a line break could write a label of the prompt's own.
 */
const NOT_IN_CHECK = /[\u{0}-\u{1F}\u{7F}-\u{9F}\u{2028}\u{2029}]/u;

/**
 * Whether `value` is a text a check may carry: a sentence, a translation or a correction. One to
 * `MAX_CHECK_LENGTH` characters, not blank, and on one line, without a control character.
 */
export function isCheckText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_CHECK_LENGTH &&
    // Not blank, which an empty text is too: this rule is also the least of "one to `MAX_CHECK_LENGTH`".
    value.trim() !== '' &&
    !NOT_IN_CHECK.test(value)
  );
}

/** Whether `value` names a language the way a check does. */
export function isCheckLanguage(value: unknown): value is string {
  return typeof value === 'string' && CHECK_LANGUAGE.test(value);
}

const CHECK_FAILURES: ReadonlySet<unknown> = new Set<CheckFailure>([
  'screened',
  'unavailable',
  'busy',
  'stopped',
  'failed',
  'answer',
]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each present: a message carries nothing that is not named here. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** A count or an id: a whole number that is not negative. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

/** Whether `value` describes a calling page, every part of it of the right kind. */
export function isCaller(value: unknown): value is Caller {
  return (
    isRecord(value) &&
    hasOnly(value, ['webContentsId', 'renderProcessId', 'frameToken', 'origin']) &&
    isCount(value['webContentsId']) &&
    isCount(value['renderProcessId']) &&
    typeof value['frameToken'] === 'string' &&
    FRAME_TOKEN.test(value['frameToken']) &&
    isText(value['origin'], MAX_ORIGIN_LENGTH)
  );
}

function isHostModel(value: unknown): value is HostModel {
  return (
    isRecord(value) &&
    hasOnly(value, ['path', 'format', 'contextTokens']) &&
    isText(value['path'], MAX_PATH_LENGTH) &&
    isText(value['format'], 64) &&
    isCount(value['contextTokens']) &&
    value['contextTokens'] > 0
  );
}

/** Whether `value` is a message the host may send. Main reads nothing of a message that is not. */
export function isFromHost(value: unknown): value is FromHost {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'ready':
    case 'idle':
      return hasOnly(value, ['type']);
    case 'pong':
      return hasOnly(value, ['type', 'progress']) && isCount(value['progress']);
    case 'engine':
      if (value['state'] === 'ready') {
        return hasOnly(value, ['type', 'state', 'device']) && isText(value['device'], 64);
      }
      return (
        value['state'] === 'failed' &&
        hasOnly(value, ['type', 'state', 'problem']) &&
        (value['problem'] === 'native' || value['problem'] === 'model')
      );
    case 'ask':
      return (
        hasOnly(value, ['type', 'id', 'op', 'caller']) &&
        isCount(value['id']) &&
        (value['op'] === 'availability' || value['op'] === 'create') &&
        isCaller(value['caller'])
      );
    case 'cancel':
    case 'load':
      return hasOnly(value, ['type', 'id']) && isCount(value['id']);
    case 'busy':
      return (
        hasOnly(value, ['type', 'id', 'origin']) &&
        isCount(value['id']) &&
        isText(value['origin'], MAX_ORIGIN_LENGTH)
      );
    case 'warmed':
      return hasOnly(value, ['type', 'ok']) && typeof value['ok'] === 'boolean';
    case 'phase':
      return (
        hasOnly(value, ['type', 'phase', 'done']) &&
        (value['phase'] === 'load' || value['phase'] === 'unload') &&
        typeof value['done'] === 'boolean'
      );
    case 'done':
      if (value['ok'] === true) {
        return hasOnly(value, ['type', 'id', 'ok']) && isCount(value['id']);
      }
      return (
        value['ok'] === false &&
        hasOnly(value, ['type', 'id', 'ok', 'better']) &&
        isCount(value['id']) &&
        isCheckText(value['better'])
      );
    case 'failed':
      return (
        hasOnly(value, ['type', 'id', 'why']) &&
        isCount(value['id']) &&
        CHECK_FAILURES.has(value['why'])
      );
    default:
      return false;
  }
}

/** Whether `value` is a message main may send. The host reads nothing of a message that is not. */
export function isFromMain(value: unknown): value is FromMain {
  if (!isRecord(value)) {
    return false;
  }
  switch (value['type']) {
    case 'config':
      return (
        hasOnly(value, ['type', 'model']) &&
        (value['model'] === null || isHostModel(value['model']))
      );
    case 'answer':
      return (
        hasOnly(value, ['type', 'id', 'allowed']) &&
        isCount(value['id']) &&
        typeof value['allowed'] === 'boolean'
      );
    case 'revoke': {
      const ids = value['webContentsIds'];
      return (
        hasOnly(value, ['type', 'origin', 'webContentsIds']) &&
        isText(value['origin'], MAX_ORIGIN_LENGTH) &&
        Array.isArray(ids) &&
        ids.length <= MAX_REVOKED &&
        ids.every(isCount)
      );
    }
    case 'unload':
    case 'ping':
    case 'warm':
      return hasOnly(value, ['type']);
    case 'task':
      return (
        hasOnly(value, ['type', 'id', 'origin', 'from', 'to', 'source', 'translation']) &&
        isCount(value['id']) &&
        isText(value['origin'], MAX_ORIGIN_LENGTH) &&
        isCheckLanguage(value['from']) &&
        isCheckLanguage(value['to']) &&
        isCheckText(value['source']) &&
        isCheckText(value['translation'])
      );
    case 'drop': {
      const ids = value['ids'];
      return (
        hasOnly(value, ['type', 'ids']) &&
        Array.isArray(ids) &&
        ids.length <= MAX_CHECKS &&
        // Spread, so that a hole in the list is read as the `undefined` it is.
        [...(ids as readonly unknown[])].every(isCount)
      );
    }
    default:
      return false;
  }
}
