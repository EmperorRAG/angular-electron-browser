import { DestroyRef, Directive, effect, inject, input, Service, signal } from '@angular/core';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * Decides whether the window UI is drawn above the page or below it.
 *
 * The page is a native view that normally sits on top of the UI, so anything the UI draws inside the page area
 * is hidden behind it. While something must show there (a menu, a popup, a dialog, a prompt), its owner holds
 * a raise; the UI stays above the page for as long as anyone holds one.
 */
@Service()
export class Raise {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly holders = signal(0);
  /** The main process has put the UI above the page: what was waiting may now show. */
  readonly raised = signal(false);
  private asked = false;

  private readonly syncing = effect(() => {
    const open = this.holders() > 0;
    if (open === this.asked) {
      return;
    }
    this.asked = open;
    if (!open) {
      this.raised.set(false);
    }
    void this.bridge.invoke('layout:overlay', { open }).then(() => {
      if (this.asked === open) {
        this.raised.set(open);
      }
    });
  });

  /** Keeps the UI above the page until the returned function is called. */
  hold(): () => void {
    let held = true;
    this.holders.update((count) => count + 1);
    return () => {
      if (held) {
        held = false;
        this.holders.update((count) => count - 1);
      }
    };
  }
}

/**
 * Keeps the window UI above the page while its element exists, or while its value is true:
 * `<div class="popup" oriRaise>` or `<div [oriRaise]="open()">`. Material and CDK overlays do not need it;
 * they are tracked on their own. Use it for anything else that is drawn over the page area.
 */
@Directive({ selector: '[oriRaise]' })
export class RaiseWhile {
  private readonly raise = inject(Raise);
  readonly active = input(true, {
    alias: 'oriRaise',
    transform: (value: boolean | '') => value !== false,
  });
  private release: (() => void) | null = null;

  private readonly holding = effect(() => {
    if (this.active() && !this.release) {
      this.release = this.raise.hold();
    } else if (!this.active() && this.release) {
      this.release();
      this.release = null;
    }
  });

  private readonly cleanup = inject(DestroyRef).onDestroy(() => this.release?.());
}
