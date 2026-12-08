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
import { OriNotice, type OriNoticeData } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';
import { DownloadsOnShow } from '../../state/downloads-on-show';
import { type Notice, Notifier } from '../../state/notifier';

/** Has the snack bar's overlay live in the band itself, not in the layer the CDK keeps on top of the window. */
@Service({ autoProvided: false })
class BandOverlayContainer extends OverlayContainer {
  private readonly band = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  override getContainerElement(): HTMLElement {
    return this.band;
  }
}

/** An address without what follows `#`: a jump to another part of the same page is not another page. */
function withoutFragment(url: string): string {
  const at = url.indexOf('#');
  return at < 0 ? url : url.slice(0, at);
}

/**
 * The window's snack bar, docked in a band under the page. The band takes room in the layout while a notice
 * shows, so the page's native view shrinks and the snack bar is never behind it; with nothing to say it takes
 * no room at all.
 *
 * The snack bar is Angular Material's own, which announces the notice politely without taking focus, and what
 * is in it is the library's `OriNotice`. It has a `MatSnackBar` of its own here whose overlay is a box in the
 * band: not a popover and not in the layer over the window, where the page would cover it.
 *
 * No notice leaves because time has passed (WCAG 2.2.1 and 2.2.3; the design system's rule for snack bars):
 * however long the person takes to find it, read it and reach its action, it is still there. It leaves when
 * - its action is taken;
 * - the person sends it off, with its "Dismiss" button or with Escape while focus is in it (`OriNotice`);
 * - a newer notice takes its place;
 * - the moment has passed: the person has gone on to another tab, or the tab to another page.
 * Focus gets into it with F6 or Tab.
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
    '(focusin)': 'focusCameIn($event)',
  },
})
export class Notices {
  protected readonly notifier = inject(Notifier);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly downloads = inject(DownloadsOnShow);
  private readonly landing = inject(PageLanding);
  private readonly snackBar = inject(MatSnackBar);
  private readonly document = inject(DOCUMENT);
  private readonly band = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Where focus was before it came into the notice: where it goes back to. */
  private readonly cameFrom = signal<HTMLElement | null>(null);

  /** Where the person is: which tab, and which page in it. */
  private readonly place = computed(() => {
    const tab = this.state.activeTab();
    return tab ? `${tab.id} ${withoutFragment(tab.url)}` : '';
  });
  /** Where the person was when the notice on show appeared. */
  private readonly shownAt = linkedSignal({
    source: () => ({ notice: this.notifier.current(), turn: this.notifier.turn() }),
    computation: () => untracked(this.place),
  });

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
    this.notifier.turn();
    const notice = this.notifier.current();
    if (!notice) {
      return;
    }
    const data: OriNoticeData = { message: notice.message, action: notice.action?.label };
    // The design system's default says the same: no time is set, so the snack bar stays.
    const snackBar = untracked(() =>
      this.snackBar.openFromComponent<OriNotice, OriNoticeData>(OriNotice, { data, duration: 0 }),
    );
    // What the person does with it. The action is heard of at once; that they sent it off, once it has gone.
    const acted = snackBar.onAction().subscribe(() => this.act(notice));
    const sentOff = snackBar.afterDismissed().subscribe(({ dismissedByAction }) => {
      if (!dismissedByAction) {
        this.leave(notice);
      }
    });
    onCleanup(() => {
      // Before the band dismisses it for reasons of its own, which are not the person's.
      acted.unsubscribe();
      sentOff.unsubscribe();
      // The notice may be taken away from elsewhere (a newer one, `Notifier.dismiss`) while focus is in it:
      // focus must not fall to the document with the snack bar.
      this.releaseFocus();
      snackBar.dismiss();
    });
  });

  /**
   * The moment has passed: what the notice was about is behind the person once they have gone on to another
   * tab or another page. This is the design system's way for a snack bar to leave without a clock.
   */
  private readonly passing = effect(() => {
    const notice = this.notifier.current();
    if (notice && this.place() !== this.shownAt()) {
      untracked(() => this.notifier.dismiss(notice));
    }
  });

  protected focusCameIn(event: FocusEvent): void {
    const from = event.relatedTarget;
    if (!(from instanceof Node && this.band.contains(from))) {
      this.cameFrom.set(from instanceof HTMLElement ? from : null);
    }
  }

  private act(notice: Notice): void {
    // Focus is back first, so that whatever the action itself focuses keeps it.
    this.landIfLetGo();
    notice.action?.run();
    this.notifier.dismiss(notice);
  }

  /** The person has sent the notice off. */
  private leave(notice: Notice): void {
    this.landIfLetGo();
    this.notifier.dismiss(notice);
  }

  /**
   * The person has dealt with the notice. `OriNotice` has given focus back to where it came from, or, with
   * nowhere to give it, let it go: then it was the page's, and the keyboard goes back into the page.
   */
  private landIfLetGo(): void {
    const focused = this.document.activeElement;
    if (!focused || focused === this.document.body) {
      this.landing.enter();
    }
  }

  /** Takes focus out of a notice that is about to leave: back to where it came from, or else into the page. */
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
      this.landing.enter();
    }
  }
}
