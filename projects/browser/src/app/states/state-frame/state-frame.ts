import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import type { TabState } from '@oriel/contract';
import { toDisplayUrl } from 'oriel-ui';
import { BrowserState } from '../../state/browser-state';

/**
 * Whether the heading may take focus. It may from the address bar for as long as the bar still shows the tab's
 * own address: any other text there is something the person is typing. It may when nothing in the window UI
 * holds focus, and when the window UI itself does not: the person was in the page, which is a view of its own,
 * and what the window UI focused last is not where they are. Anywhere else (the tab strip, a menu, a dialog,
 * the find bar) the person is in the middle of something.
 */
function focusIsFree(document: Document, tab: TabState): boolean {
  const focused = document.activeElement;
  if (focused instanceof HTMLInputElement && focused.closest('ori-omnibox')) {
    const address = tab.pendingUrl ?? tab.url;
    return focused.value === address || focused.value === toDisplayUrl(address);
  }
  return !focused || focused === document.body || !document.hasFocus();
}

/**
 * What the three page states share: an icon, the heading, then whatever the state has to say and to offer.
 *
 * When a state takes the place of a page in the tab the person is looking at, its heading takes focus, so a
 * screen reader starts reading there, as it would on a page that had just loaded. Where the person is busy
 * elsewhere, focus stays with them and the heading is announced instead. The same happens when the tab goes on
 * to another failure while the state is still on screen; a retry that fails the same way changes nothing here.
 */
@Component({
  selector: 'ori-state-frame',
  imports: [MatIcon],
  template: `
    <mat-icon class="state-frame__icon" [svgIcon]="icon()" aria-hidden="true" />
    <h1 #title class="page-title state-frame__title" tabindex="-1">{{ heading() }}</h1>
    <ng-content />
  `,
  styleUrl: './state-frame.scss',
  host: {
    '[class.state-frame--warning]': 'tone() === "warning"',
  },
})
export class StateFrame {
  private readonly state = inject(BrowserState);
  private readonly document = inject(DOCUMENT);
  private readonly announcer = inject(LiveAnnouncer);

  /** The tab the state is shown in. */
  readonly tab = input.required<TabState>();
  /** An icon of the library's set: `ori:error`. */
  readonly icon = input.required<string>();
  readonly heading = input.required<string>();
  /** `warning` draws the icon in the error colour: the person is being warned, not just told. */
  readonly tone = input<'plain' | 'warning'>('plain');

  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  /**
   * What the state is about, in a form that compares by value: the main process sends a new object with every
   * change of the tab, a page that loads or a title, but this changes only when the failure itself does.
   */
  private readonly subject = computed(() => JSON.stringify(this.tab().content));

  private readonly landing = afterRenderEffect(() => {
    this.subject();
    untracked(() => this.land());
  });

  private land(): void {
    const tab = this.tab();
    // A state that appears in a background tab waits there: switching tabs does not move focus into a page.
    if (this.state.activeId() !== tab.id) {
      return;
    }
    if (focusIsFree(this.document, tab)) {
      this.title().nativeElement.focus();
    } else {
      void this.announcer.announce(this.heading());
    }
  }
}
