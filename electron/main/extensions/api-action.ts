/**
 * Main's handlers for `action.*` (plan A.5): an extension's toolbar view, its buttons labelled with the
 * manifest's titles and never with words of the view's, set at most ten times a second. Pure.
 *
 * `setView` answers `failed` for an extension without a manifest or without an action, `arguments` for a view
 * that fails its guard or names a command the manifest does not declare. Each extension's views pass a throttle of
 * `VIEW_INTERVAL_MS` (leading and trailing): the last one is never lost.
 */
import type { ActionButton, ActionView } from '@oriel/contract';
import { isViewRequest } from '../../extension-host/api-core';
import { createThrottle, type Throttled, type Timers } from '../ipc/throttle';
import type { ExtensionManifest } from './manifest';
import type { Answer, NamespaceHandlers } from './types';

export interface ActionApiDeps {
  manifestOf(id: string): ExtensionManifest | null;
  setView(id: string, view: ActionView): void;
  readonly timers: Timers;
}

/** At most one view of an extension's in this long. */
export const VIEW_INTERVAL_MS = 100;

const DONE: Answer = { ok: true, value: null };

export function createActionApi(deps: ActionApiDeps): NamespaceHandlers<'action'> {
  const throttles = new Map<string, Throttled<[ActionView]>>();

  function throttleOf(id: string): Throttled<[ActionView]> {
    let throttle = throttles.get(id);
    if (throttle === undefined) {
      throttle = createThrottle(
        (view: ActionView) => {
          // A trailing view runs from a timer, outside any call's `try`: nothing of main's may escape from it.
          try {
            deps.setView(id, view);
          } catch {
            // Main's own fault, not the extension's; the next view is tried anew.
          }
        },
        VIEW_INTERVAL_MS,
        deps.timers,
      );
      throttles.set(id, throttle);
    }
    return throttle;
  }

  return {
    setView(args, caller) {
      const manifest = deps.manifestOf(caller.id);
      if (manifest === null || manifest.action === null) {
        return { ok: false, error: 'failed' };
      }
      if (!isViewRequest(args)) {
        return { ok: false, error: 'arguments' };
      }
      const titles = new Map(manifest.commands.map((command) => [command.id, command.title]));
      const buttons: ActionButton[] = [];
      for (const button of args.buttons) {
        const label = titles.get(button.command);
        if (label === undefined) {
          return { ok: false, error: 'arguments' };
        }
        buttons.push({ command: button.command, label });
      }
      const view: ActionView = {
        lines: args.lines.map((line) => ({ text: line.text, tone: line.tone })),
        buttons,
        badge: args.badge,
      };
      throttleOf(caller.id)(view);
      return DONE;
    },
  };
}
