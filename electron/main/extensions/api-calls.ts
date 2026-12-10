/**
 * From a checked call to main's handler for it (plan A.5): looked up by own keys alone, run with the caller and a
 * signal, and its answer held to plain JSON within the message's limits. It never throws. Pure.
 *
 * A handler that throws or rejects answers `failed`, and the error's text never reaches the extension. An answer
 * that is not `{ ok: true, value }` or `{ ok: false, error, detail? }` with a known error word and plain JSON
 * within `HOST_LIMITS.message` answers `failed` too.
 */
import { HOST_LIMITS, type ApiError } from '../../extension-host/ext-protocol';
import { measureJson } from '../../extension-host/json-value';
import type { Answer, ApiHandlers, CheckedCall, JsonValue } from './types';

export interface ApiCallsDeps {
  /** Late: the automation and endpoint handlers need the extensions service, which needs this. */
  handlers(): ApiHandlers;
}

export type ApiCalls = (
  caller: { readonly id: string },
  call: CheckedCall,
  signal: AbortSignal,
) => Promise<Answer>;

const FAILED: Answer = { ok: false, error: 'failed' };
const UNKNOWN: Answer = { ok: false, error: 'unknown' };

const API_ERRORS: Readonly<Record<ApiError, true>> = {
  unknown: true,
  permission: true,
  arguments: true,
  failed: true,
  timeout: true,
  stopped: true,
  quota: true,
  busy: true,
};

/** `owner[key]` when `key` is an own property of it; nothing it inherits. */
function own(owner: unknown, key: string): unknown {
  return typeof owner === 'object' && owner !== null && Object.hasOwn(owner, key)
    ? (owner as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

function isJson(value: unknown): value is JsonValue {
  return measureJson(value, HOST_LIMITS.message) !== null;
}

/** A fresh answer of exactly the shape a host may be sent, or `failed`. */
function held(answer: unknown): Answer {
  if (typeof answer !== 'object' || answer === null) {
    return FAILED;
  }
  const ok = own(answer, 'ok');
  if (ok === true) {
    const value = own(answer, 'value');
    return isJson(value) ? { ok: true, value } : FAILED;
  }
  const error = own(answer, 'error');
  if (ok !== false || typeof error !== 'string' || !Object.hasOwn(API_ERRORS, error)) {
    return FAILED;
  }
  const word = error as ApiError;
  if (!Object.hasOwn(answer, 'detail')) {
    return { ok: false, error: word };
  }
  const detail = own(answer, 'detail');
  if (detail === undefined) {
    return { ok: false, error: word };
  }
  return isJson(detail) ? { ok: false, error: word, detail } : FAILED;
}

export function createApiCalls(deps: ApiCallsDeps): ApiCalls {
  return async (caller, call, signal) => {
    try {
      const namespace = own(deps.handlers(), call.api);
      const handler = own(namespace, call.op);
      if (typeof handler !== 'function') {
        return UNKNOWN;
      }
      const answer: unknown = await Reflect.apply(handler, namespace, [
        call.args,
        { id: caller.id, signal },
      ]);
      return held(answer);
    } catch {
      return FAILED;
    }
  };
}
