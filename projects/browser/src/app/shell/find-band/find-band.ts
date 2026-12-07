import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { OriFindBar } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { BrowserState } from '../../state/browser-state';

/** How long the count has to hold still before it is said: typing a word says one result, not one per letter. */
const SETTLE_MS = 700;

/**
 * Find in page, in a band of its own between the toolbar and the page. The band takes room in the layout, so
 * the page's native view shrinks and nothing has to be drawn over it; closed, it takes no room at all.
 *
 * Each tab's find state belongs to the main process. The band shows the active tab's, sends what the person
 * types and steps through, and carries out the find commands.
 */
@Component({
  selector: 'ori-find-band',
  imports: [OriFindBar],
  template: `
    @if (find(); as found) {
      <ori-find-bar
        [autoFocus]="false"
        [query]="text()"
        [activeMatch]="found.activeMatch"
        [totalMatches]="found.totalMatches"
        (queryChange)="search($event)"
        (next)="step(true)"
        (previous)="step(false)"
        (closed)="close()"
      />
    }
  `,
  styleUrl: './find-band.scss',
  host: {
    // A click on Next match or Previous match leaves focus in the bar, so the person can go on stepping: the
    // window UI otherwise gives focus back to the page after a click in the chrome (focus/hand-off.ts).
    'data-ori-keeps-focus': '',
    '[class.find-band--open]': 'find() !== null',
    '[attr.data-ori-pane]': 'find() ? "find" : null',
  },
})
export class FindBand {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly bar = viewChild(OriFindBar);
  private readonly barElement = viewChild(OriFindBar, { read: ElementRef<HTMLElement> });

  /** The active tab's find state while its bar is open. Find works on web pages only. */
  protected readonly find = computed(() => {
    const tab = this.state.activeTab();
    return tab?.content.kind === 'web' ? tab.find : null;
  });

  /** Whose bar is on show: the tab's id, or null while the band is closed. */
  private readonly shown = computed(() => (this.find() ? this.state.activeId() : null));

  /**
   * The field's text. It is the person's: it takes the main process's query only when another bar comes on
   * show (the tab changed, the bar opened), so the answer to an earlier keystroke never puts older text back
   * or moves the caret.
   */
  protected readonly text = linkedSignal({
    source: this.shown,
    computation: () => untracked(() => this.find()?.query ?? ''),
  });

  /**
   * How many searches and steps the person has asked of the bar on show. Each is worth saying once its count
   * has settled; a bar that only came back with its tab has nothing new to say.
   */
  private readonly asked = linkedSignal({ source: this.shown, computation: () => 0 });

  /** A find command wants the caret in the field as soon as the bar is there. Another tab drops the wish. */
  private readonly focusWanted = linkedSignal({
    source: this.state.activeId,
    computation: () => false,
  });

  /** The person has closed the bar on show. It is still there until the main process says so. */
  private readonly closing = linkedSignal({ source: this.shown, computation: () => false });

  /**
   * The tab to send searches and steps to: the one whose bar is on show, until the person closes it. Escape
   * also empties a search field, and a query sent after the close would open the bar again.
   */
  private readonly target = computed(() => (this.closing() ? null : this.shown()));

  /** The count as the bar shows it, or null while the field is empty or its answer is still on the way. */
  private readonly count = computed(() => {
    const found = this.find();
    if (!found?.query || found.query !== this.text()) {
      return null;
    }
    return found.totalMatches > 0 ? `${found.activeMatch} of ${found.totalMatches}` : 'No matches';
  });

  private readonly onOpen = this.commands.handle('find.open', () => this.open());
  private readonly onNext = this.commands.handle('find.next', (from) =>
    this.stepOrOpen(true, from),
  );
  private readonly onPrevious = this.commands.handle('find.previous', (from) =>
    this.stepOrOpen(false, from),
  );

  private readonly focusing = afterRenderEffect({
    write: () => {
      const bar = this.bar();
      if (bar && this.focusWanted()) {
        bar.focus();
        this.focusWanted.set(false);
      }
    },
  });

  /**
   * The bar's own count is a live region, and it speaks on every change: each letter of a word, and the
   * moment before each answer. It stays for the eye; what is said comes from `announcing`.
   */
  private readonly quieting = afterRenderEffect({
    write: () => {
      this.barElement()
        ?.nativeElement.querySelector('[role="status"]')
        ?.setAttribute('aria-live', 'off');
    },
  });

  /** Says the count politely once it has held still, so only the result of the whole word is heard. */
  private readonly announcing = effect((onCleanup) => {
    const count = this.count();
    if (this.asked() === 0 || count === null) {
      return;
    }
    const timer = setTimeout(() => void this.announcer.announce(count, 'polite'), SETTLE_MS);
    onCleanup(() => clearTimeout(timer));
  });

  /** The person changed the field: it shows at once, and the page is searched. Empty clears the highlights. */
  protected search(query: string): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    this.text.set(query);
    this.asked.update((count) => count + 1);
    void this.bridge.invoke('find:query', { id, query });
  }

  protected step(forward: boolean): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    this.asked.update((count) => count + 1);
    void this.bridge.invoke('find:step', { id, forward });
  }

  /** Closes the bar and puts the person back in the page, where the match is. */
  protected close(): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    this.closing.set(true);
    void this.bridge.invoke('find:close', { id });
    void this.bridge.invoke('focus:page');
  }

  /** Opens the bar if it is closed, then puts the caret in its field with the text selected. */
  private open(): void {
    const tab = this.state.activeTab();
    if (tab?.content.kind !== 'web') {
      return;
    }
    // A bar the person has just closed is still on show until the main process says so. Opening it again asks
    // anew; the main process handles requests in order, so it closes the bar and opens it again.
    if (!tab.find || this.closing()) {
      this.closing.set(false);
      void this.bridge.invoke('find:open', { id: tab.id });
    }
    this.focusWanted.set(true);
  }

  /** Find next and Find previous step through the matches; with nothing to step through, they open the bar. */
  private stepOrOpen(forward: boolean, from: 'page' | 'ui'): void {
    if (this.shown() === null || !this.text()) {
      this.open();
      return;
    }
    this.step(forward);
    if (from === 'page') {
      // The window UI was given keyboard focus to receive the command. The person was in the page: back there.
      void this.bridge.invoke('focus:page');
    }
  }
}
