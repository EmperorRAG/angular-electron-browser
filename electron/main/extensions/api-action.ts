/**
 * Main's handlers for `action.*` (plan A.5): an extension's toolbar view, its buttons labelled with the
 * manifest's titles and never with words of the view's, set at most ten times a second. Pure.
 *
 * Lead commit: the signature, and a handler that answers `failed`. P3 writes it.
 */
import type { ActionView } from '@oriel/contract';
import type { Timers } from '../ipc/throttle';
import type { ExtensionManifest } from './manifest';
import type { NamespaceHandlers } from './types';

export interface ActionApiDeps {
  manifestOf(id: string): ExtensionManifest | null;
  setView(id: string, view: ActionView): void;
  readonly timers: Timers;
}

export function createActionApi(deps: ActionApiDeps): NamespaceHandlers<'action'> {
  void deps;
  return {
    setView: () => ({ ok: false, error: 'failed' }),
  };
}
