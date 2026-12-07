import { InteractivityChecker } from '@angular/cdk/a11y';
import { DOCUMENT, inject, Service } from '@angular/core';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { UiCommands } from '../commands/ui-commands';
import { OverlayWatch } from '../overlay/overlay-watch';
import { BrowserState } from '../state/browser-state';

/** A pane is an element with `data-ori-pane="<name>"`: the tab strip, the toolbar, a band, the page. */
const PANE = '[data-ori-pane]';
/** The pane that holds the page. For a web page the page itself is a native view, outside this document. */
const PAGE_PANE = 'page';
const CANDIDATES =
  'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';

/**
 * The panes to try, in order, when moving one step from `current` among `count` panes: every other pane once,
 * nearest first in the direction of travel, wrapping round. `current` is -1 when focus is in no pane: the first
 * pane comes first going forward, the last one going back.
 */
export function paneOrder(count: number, current: number, step: 1 | -1): number[] {
  if (count <= 0) {
    return [];
  }
  const inPane = current >= 0 && current < count;
  const start = inPane ? current : step === 1 ? -1 : count;
  const tries = inPane ? count - 1 : count;
  return Array.from(
    { length: tries },
    (_, index) => (((start + step * (index + 1)) % count) + count) % count,
  );
}

/**
 * F6 and Shift+F6: moves keyboard focus from pane to pane, in the order the panes appear in the window, so the
 * tab strip, the toolbar, the bands and the page are each one key press apart. The main process hears the key
 * wherever focus is, in a page too, and sends the command here.
 */
@Service()
export class Panes {
  private readonly document = inject(DOCUMENT);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly overlays = inject(OverlayWatch);
  private readonly checker = inject(InteractivityChecker);
  private readonly commands = inject(UiCommands);

  private readonly onNext = this.commands.handle('pane.next', (from) => this.move(1, from));
  private readonly onPrevious = this.commands.handle('pane.previous', (from) =>
    this.move(-1, from),
  );

  /** Moves focus to the nearest pane, in the direction of `step`, that has something to focus. */
  move(step: 1 | -1, from: 'page' | 'ui'): void {
    if (this.overlays.open()) {
      return; // a menu or a dialog keeps the keyboard until it closes
    }
    const panes = [...this.document.querySelectorAll<HTMLElement>(PANE)];
    const active = this.document.activeElement;
    // The innermost pane that holds focus: a pane inside another comes later in the document.
    const current =
      from === 'page'
        ? panes.findIndex((pane) => pane.dataset['oriPane'] === PAGE_PANE)
        : panes.map((pane) => pane.contains(active)).lastIndexOf(true);
    for (const index of paneOrder(panes.length, current, step)) {
      const pane = panes[index];
      if (pane && this.enter(pane)) {
        return;
      }
    }
  }

  private enter(pane: HTMLElement): boolean {
    if (pane.dataset['oriPane'] === PAGE_PANE && this.state.activeTab()?.content.kind === 'web') {
      void this.bridge.invoke('focus:page');
      return true;
    }
    const target = [pane, ...pane.querySelectorAll<HTMLElement>(CANDIDATES)].find(
      (element) => this.checker.isFocusable(element) && this.checker.isTabbable(element),
    );
    // The key was pressed outside this document, so the browser would not show where focus went on its own.
    target?.focus({ focusVisible: true });
    return !!target;
  }
}
