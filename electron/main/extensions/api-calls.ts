/**
 * From a checked call to main's handler for it (plan A.5): looked up by own keys alone, run with the caller and a
 * signal, and its answer held to plain JSON within the message's limits. It never throws. Pure.
 *
 * Lead commit: the signature, and a dispatcher that knows no operation. P3 writes it.
 */
import type { Answer, ApiHandlers, CheckedCall } from './types';

export interface ApiCallsDeps {
  /** Late: the automation and endpoint handlers need the extensions service, which needs this. */
  handlers(): ApiHandlers;
}

export type ApiCalls = (
  caller: { readonly id: string },
  call: CheckedCall,
  signal: AbortSignal,
) => Promise<Answer>;

export function createApiCalls(deps: ApiCallsDeps): ApiCalls {
  void deps;
  return () => Promise.resolve({ ok: false, error: 'unknown' });
}
