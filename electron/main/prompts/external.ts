import type { ExternalRequest, PromptQueue } from '../services';

export interface ExternalOpenerDeps {
  readonly prompts: PromptQueue;
}

/**
 * Opens addresses that belong to other apps, after asking the person each time. Not built yet: such an address
 * is ignored.
 */
export function createExternalOpener(
  _deps: ExternalOpenerDeps,
): (request: ExternalRequest) => void {
  return () => undefined;
}
