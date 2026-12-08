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
   * The engine is about to work on text of this site. Should the host die before it says `idle`, this is the
   * site it died for.
   */
  | { readonly type: 'busy'; readonly origin: string }
  | { readonly type: 'idle' }
  /** The answer to `selftest`: the engine's native code loaded, or it did not. */
  | { readonly type: 'selftest'; readonly ok: boolean };

export type FromMain =
  /** The model to answer with, or `null`: answer nobody, and let go of what is in memory. */
  | { readonly type: 'config'; readonly model: HostModel | null }
  /** The answer to an `ask`. */
  | { readonly type: 'answer'; readonly id: number; readonly allowed: boolean }
  /** These tabs' conversations for this site are over: the person took the site's permission away. */
  | {
      readonly type: 'revoke';
      readonly origin: string;
      readonly webContentsIds: readonly number[];
    }
  /** Let go of the model in memory. Conversations stay: they are plain data. */
  | { readonly type: 'unload' }
  /** Load the engine's native code and say whether that worked. The packaging check asks this. */
  | { readonly type: 'selftest' };

const FRAME_TOKEN = /^[0-9A-Fa-f]{32}$/;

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
      return hasOnly(value, ['type', 'id']) && isCount(value['id']);
    case 'busy':
      return hasOnly(value, ['type', 'origin']) && isText(value['origin'], MAX_ORIGIN_LENGTH);
    case 'selftest':
      return hasOnly(value, ['type', 'ok']) && typeof value['ok'] === 'boolean';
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
    case 'selftest':
      return hasOnly(value, ['type']);
    default:
      return false;
  }
}
