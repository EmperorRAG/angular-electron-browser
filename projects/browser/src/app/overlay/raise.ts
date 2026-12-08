import {
  computed,
  DestroyRef,
  Directive,
  DOCUMENT,
  effect,
  inject,
  input,
  Service,
  signal,
  untracked,
} from '@angular/core';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * On `<html>` from the moment the UI asks to be raised until the main process has raised it. `styles.scss` hides
 * everything marked `ori-raises` for that instant, so nothing is ever seen half drawn, cut off by the page.
 */
export const RAISING_CLASS = 'ori-raising';
/** Marks an element that is drawn over the page area. */
export const RAISES_CLASS = 'ori-raises';
/** What is waiting shows anyway after this long: a slow main process must not leave a menu invisible. */
const REVEAL_ANYWAY_MS = 150;

export interface HoldOptions {
  /**
   * What is held open has the keyboard, as a menu or a dialog does: the main process leaves shortcuts alone
   * until it closes. Leave it out for what shows while the person goes on working (suggestions, a prompt).
   */
  readonly modal?: boolean;
}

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
  private readonly root = inject(DOCUMENT).documentElement;
  private readonly holders = signal(0);
  /** Something is drawn over the page area, or is about to be. */
  readonly held = computed(() => this.holders() > 0);
  /** The main process has put the UI above the page: what was waiting may now show. */
  readonly raised = signal(false);
  /** How many of the holders have the keyboard. */
  private modals = 0;
  /** What the main process was last asked for. */
  private wanted = false;
  private wantedModal = false;
  private asks = 0;
  private lowering: ReturnType<typeof setTimeout> | null = null;

  /** Keeps the UI above the page until the returned function is called. */
  hold(options: HoldOptions = {}): () => void {
    const modal = options.modal === true;
    let held = true;
    this.count(1, modal);
    return () => {
      if (held) {
        held = false;
        this.count(-1, modal);
      }
    };
  }

  private count(by: 1 | -1, modal: boolean): void {
    if (modal) {
      this.modals += by;
    }
    // Untracked: overlays are attached from templates and effects too, where a signal may not be written.
    const holders = untracked(() => {
      this.holders.update((count) => count + by);
      return this.holders();
    });
    this.sync(holders > 0);
  }

  private sync(held: boolean): void {
    if (held) {
      if (this.lowering !== null) {
        clearTimeout(this.lowering);
        this.lowering = null;
      }
      if (!this.wanted || this.wantedModal !== this.modals > 0) {
        this.ask(true);
      }
    } else if (this.wanted && this.lowering === null) {
      // One turn later: what closes often opens something else (a menu item that opens a dialog).
      this.lowering = setTimeout(() => {
        this.lowering = null;
        this.ask(false);
      });
    }
  }

  private ask(open: boolean): void {
    const modal = open && this.modals > 0;
    const moved = open !== this.wanted;
    this.wanted = open;
    this.wantedModal = modal;
    const request = modal ? { open, modal } : { open };
    if (!moved) {
      // Only who has the keyboard changed. The UI stays where it is, so nothing waits for the answer.
      this.bridge.invoke('layout:overlay', request).catch(() => undefined);
      return;
    }
    const ask = ++this.asks;
    const settle = (): void => {
      if (ask === this.asks) {
        this.root.classList.remove(RAISING_CLASS);
        this.raised.set(open);
      }
    };
    if (open) {
      // Before anything paints: the caller has just put its popup in the document.
      this.root.classList.add(RAISING_CLASS);
      setTimeout(settle, REVEAL_ANYWAY_MS);
    } else {
      this.root.classList.remove(RAISING_CLASS);
      this.raised.set(false);
    }
    this.bridge.invoke('layout:overlay', request).then(settle, settle);
  }
}

/**
 * Keeps the window UI above the page while its element exists, or while its value is true:
 * `<div class="popup" oriRaise>` or `<div [oriRaise]="open()">`. The element stays unseen for the instant the
 * raise takes. Material and CDK overlays do not need it; they are tracked on their own. Use it for anything
 * else that is drawn over the page area.
 */
@Directive({
  selector: '[oriRaise]',
  host: { '[class.ori-raises]': 'active()' },
})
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
