import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { type FindState, fitText } from '@oriel/contract';
import { OriFindBar } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { beforeViews } from '../../focus/before-views';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';

/** How long the count has to hold still before it is said: typing a word says one result, not one per letter. */
const SETTLE_MS = 700;

/** The counts the bar shows. */
export interface ShownCounts {
  readonly activeMatch: number;
  readonly totalMatches: number;
  /**
   * What they are: the `answer` for the text in the field; the answer `before`, left on show while the next
   * one is on its way; or `none`, when nothing is known and nothing is shown.
   */
  readonly standing: 'answer' | 'before' | 'none';
}

const NOTHING: ShownCounts = { activeMatch: 0, totalMatches: 0, standing: 'none' };

/**
 * The counts to show for the main process's find state. `sought` is the text the field has the page searched
 * for, and `kept` is what the bar showed when the person last changed the field.
 *
 * Once the answer for the field's text is in, they are that answer. While it is on its way there are two
 * cases. The person typed on (the field is ahead of what the main process has searched for, or the main process
 * is searching for the new words): what the bar showed stays, so the count does not blink at every letter. Or
 * the tab went to another page: nothing is known about that page, and nothing is shown.
 */
export function countsToShow(
  found: FindState,
  sought: string,
  kept: ShownCounts | null,
): ShownCounts {
  const ahead = found.query !== sought;
  if (!ahead && !found.searching) {
    return {
      activeMatch: found.activeMatch,
      totalMatches: found.totalMatches,
      standing: 'answer',
    };
  }
  return ((ahead || found.searching === 'query') && kept) || NOTHING;
}

/**
 * What stays on show while the answer for a new text is on its way: what the bar showed for the text before,
 * if it showed a count at all. An empty field shows no count, so nothing is kept for the first letter typed
 * into one, nor for a field that has just been emptied.
 */
export function countsToKeep(shown: ShownCounts, text: string, next: string): ShownCounts | null {
  return text === '' || next === '' || shown.standing === 'none'
    ? null
    : { ...shown, standing: 'before' };
}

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
        [activeMatch]="counts().activeMatch"
        [totalMatches]="counts().totalMatches"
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
  private readonly landing = inject(PageLanding);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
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

  /**
   * What the page is searched for: the field's text, cut to the length the main process takes. A longer text
   * (a paragraph pasted whole) is found by its beginning, which is where it is on the page.
   */
  private readonly sought = computed(() => fitText(this.text()));

  /**
   * What the bar showed when the person last changed the field (see `countsToKeep`). It is noted then, as a
   * fact, and not worked out later from what the state was: the main process may have answered, or the tab
   * may have gone elsewhere, before this component next looks. Another tab's bar has kept nothing.
   */
  private readonly kept = linkedSignal<string | null, ShownCounts | null>({
    source: this.shown,
    computation: () => null,
  });

  /** The counts the bar shows (see `countsToShow`). */
  protected readonly counts = computed(() => {
    const found = this.find();
    return found ? countsToShow(found, this.sought(), this.kept()) : NOTHING;
  });

  /**
   * The bar would read "No matches" for any text with a count of none. Where nothing is known that is not
   * true, so its count is kept out of sight until something is.
   */
  private readonly unknown = computed(
    () => this.counts().standing === 'none' && this.text() !== '',
  );

  /** The count as it is said, or null while the field is empty or its answer is still on the way. */
  private readonly count = computed(() => {
    const { standing, activeMatch, totalMatches } = this.counts();
    if (standing !== 'answer' || !this.text()) {
      return null;
    }
    return totalMatches > 0 ? `${activeMatch} of ${totalMatches}` : 'No matches';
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
   * moment before each answer. It stays for the eye; what is said comes from `announcing`. And it reads
   * "No matches" for any text with a count of none, so it is kept out of sight while that is not known.
   */
  private readonly quieting = afterRenderEffect({
    write: () => {
      const unknown = this.unknown();
      const bar: HTMLElement | undefined = this.barElement()?.nativeElement;
      const status = bar?.querySelector<HTMLElement>('[role="status"]');
      if (status) {
        status.setAttribute('aria-live', 'off');
        status.style.visibility = unknown ? 'hidden' : '';
      }
    },
  });

  /**
   * The bar is about to go, and the keyboard is in it: it goes on into the page, where the person was looking.
   * That is so when the person closes the bar, and as much when the bar leaves on its own (another tab became
   * active, the tab was closed, its page failed). Looked at before the views change: afterwards the bar is
   * gone, and nothing tells where the keyboard was.
   */
  private readonly leaving = beforeViews(() => {
    if (this.shown() !== null) {
      return;
    }
    untracked(() => {
      const focused = this.document.activeElement;
      if (focused && this.host.contains(focused) && this.document.hasFocus()) {
        this.landing.enter();
      }
    });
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
    const kept = countsToKeep(this.counts(), this.text(), query);
    this.text.set(query);
    this.kept.set(kept);
    this.asked.update((count) => count + 1);
    void this.bridge.invoke('find:query', { id, query: this.sought() });
  }

  protected step(forward: boolean): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    this.asked.update((count) => count + 1);
    void this.bridge.invoke('find:step', { id, forward });
  }

  /**
   * Closes the bar. The keyboard goes back into the page, where the match is, when the bar has gone
   * (`leaving`).
   */
  protected close(): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    this.closing.set(true);
    void this.bridge.invoke('find:close', { id });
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
