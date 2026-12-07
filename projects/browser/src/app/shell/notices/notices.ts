import {
  OVERLAY_DEFAULT_CONFIG,
  OverlayContainer,
  type OverlayDefaultConfig,
} from '@angular/cdk/overlay';
import {
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  Service,
  signal,
  untracked,
  ViewEncapsulation,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { DownloadsOnShow } from '../../state/downloads-on-show';
import { type Notice, Notifier } from '../../state/notifier';

/** How long a notice stays in view: time to read it, and longer when there is something to press. */
const READING_MS = 6_000;
const ACTING_MS = 10_000;

/** Has the snack bar's overlay live in the band itself, not in the layer the CDK keeps on top of the window. */
@Service({ autoProvided: false })
class BandOverlayContainer extends OverlayContainer {
  private readonly band = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  override getContainerElement(): HTMLElement {
    return this.band;
  }
}

/**
 * The window's snack bar, docked in a band under the page. The band takes room in the layout while a notice
 * shows, so the page's native view shrinks and the snack bar is never behind it; with nothing to say it takes
 * no room at all.
 *
 * The snack bar is Angular Material's own, which announces the notice politely without taking focus. It has a
 * `MatSnackBar` of its own here whose overlay is a box in the band: not a popover and not in the layer over
 * the window, where the page would cover it.
 *
 * A notice leaves when its time is up (WCAG 2.2.1: the time stands still while the pointer is over it or
 * focus is in it), when its action is taken, or on Escape while focus is in it. Focus gets there with F6 or
 * Tab: on the action, or on the band itself when the notice has nothing to press.
 */
@Component({
  selector: 'ori-notices',
  template: '',
  styleUrl: './notices.scss',
  // The snack bar is attached inside this element at run time, where the styles of a template cannot reach.
  encapsulation: ViewEncapsulation.None,
  providers: [
    MatSnackBar,
    { provide: OverlayContainer, useClass: BandOverlayContainer },
    {
      provide: OVERLAY_DEFAULT_CONFIG,
      useValue: { usePopover: false } satisfies OverlayDefaultConfig,
    },
  ],
  host: {
    '[attr.data-ori-pane]': 'notifier.current() ? "notices" : null',
    // A landmark, as every other pane of the window is (the find bar is a search, the page area a region), and
    // named by what it says: going into the band with the keyboard says the notice again.
    '[attr.role]': 'notifier.current() ? "region" : null',
    '[attr.aria-label]': 'notifier.current()?.message',
    '[attr.tabindex]': 'takesFocus() ? 0 : null',
    '(pointerenter)': 'hovered.set(true)',
    '(pointerleave)': 'hovered.set(false)',
    '(focusin)': 'focusCameIn($event)',
    '(focusout)': 'focusWentOut($event)',
    '(keydown.escape)': 'dismissFromKeyboard()',
  },
})
export class Notices {
  protected readonly notifier = inject(Notifier);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly commands = inject(UiCommands);
  private readonly downloads = inject(DownloadsOnShow);
  private readonly snackBar = inject(MatSnackBar);
  private readonly document = inject(DOCUMENT);
  private readonly band = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * A notice with nothing to press takes focus itself. That is the keyboard's way to hold it, as the pointer
   * holds it by resting on it.
   */
  protected readonly takesFocus = computed(() => {
    const notice = this.notifier.current();
    return notice !== null && !notice.action;
  });

  /** The pointer is over the notice. */
  protected readonly hovered = signal(false);
  /** Keyboard focus is in the notice. */
  private readonly focused = signal(false);
  /** Where focus was before it came into the notice: where it goes back to. */
  private readonly cameFrom = signal<HTMLElement | null>(null);
  /** The person is with the notice, so its time stands still. */
  private readonly held = computed(() => this.hovered() || this.focused());

  /** How many notices have had their turn. The same notice shown twice in a row still gets two turns. */
  private readonly turn = signal(0);
  /** The notice on show, once its snack bar has come into view: its time counts from then. */
  private readonly inView = signal<Notice | null>(null);
  /** How much of its time the notice in view has had, pauses left out. */
  private readonly spent = linkedSignal({ source: this.inView, computation: () => 0 });

  /**
   * What the main process has to say goes the same way as what the UI says. One thing is left out: news that a
   * list on show tells in its own rows. A download that finishes while its list is in sight is seen there and
   * read there, and a notice as well would say it a second time.
   */
  private readonly listening = inject(DestroyRef).onDestroy(
    this.bridge.on('notice', ({ message, action, alsoIn }) => {
      if (alsoIn === 'downloads' && this.downloads.listed()) {
        return;
      }
      this.notifier.show({
        message,
        action: action && { label: action.label, run: () => this.commands.run(action.command) },
      });
    }),
  );

  private readonly showing = effect((onCleanup) => {
    this.turn();
    const notice = this.notifier.current();
    if (!notice) {
      return;
    }
    // This band keeps the time, so that it can stand still: Material's own timer cannot pause.
    const snackBar = untracked(() =>
      this.snackBar.open(notice.message, notice.action?.label, { duration: 0 }),
    );
    const opened = snackBar.afterOpened().subscribe(() => this.inView.set(notice));
    const acted = snackBar.onAction().subscribe(() => this.act(notice));
    onCleanup(() => {
      opened.unsubscribe();
      acted.unsubscribe();
      this.inView.set(null);
      // The notice may be taken away from elsewhere (`Notifier.dismiss`) while focus is in it: focus must not
      // fall to the document with the snack bar.
      this.releaseFocus();
      snackBar.dismiss();
    });
  });

  private readonly timing = effect((onCleanup) => {
    const notice = this.inView();
    if (!notice || this.held()) {
      return;
    }
    const since = performance.now();
    const left = (notice.action ? ACTING_MS : READING_MS) - untracked(this.spent);
    const timer = setTimeout(() => this.finish(), left);
    onCleanup(() => {
      clearTimeout(timer);
      this.spent.update((spent) => spent + performance.now() - since);
    });
  });

  protected focusCameIn(event: FocusEvent): void {
    if (event.target === this.band && !this.band.matches(':focus-visible')) {
      // A click on the notice's text. The band takes focus for the keyboard only: focus that a click left
      // behind would hold the notice long after the pointer has gone.
      this.band.blur();
      return;
    }
    if (!this.focused()) {
      const from = event.relatedTarget;
      this.cameFrom.set(from instanceof HTMLElement ? from : null);
    }
    this.focused.set(true);
  }

  protected focusWentOut(event: FocusEvent): void {
    const to = event.relatedTarget;
    this.focused.set(to instanceof Node && this.band.contains(to));
  }

  /** Escape reaches the band only while focus is in the notice. */
  protected dismissFromKeyboard(): void {
    this.releaseFocus();
    this.finish();
  }

  private act(notice: Notice): void {
    // Focus goes back first, so that whatever the action itself focuses keeps it.
    this.releaseFocus();
    notice.action?.run();
    this.finish();
  }

  /** Ends the turn of the notice on show; the next one waiting then shows. */
  private finish(): void {
    this.turn.update((turn) => turn + 1);
    this.notifier.dismiss();
  }

  /** Takes focus out of a notice that is about to leave: back to where it came from, or else to the page. */
  private releaseFocus(): void {
    const active = this.document.activeElement;
    if (!(active instanceof HTMLElement) || !this.band.contains(active)) {
      return;
    }
    const opener = this.cameFrom();
    if (opener?.isConnected) {
      opener.focus();
    } else {
      active.blur();
      void this.bridge.invoke('focus:page');
    }
  }
}
