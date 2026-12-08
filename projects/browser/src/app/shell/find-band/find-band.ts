import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { fitText } from '@oriel/contract';
import { OriFindBar } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { beforeViews } from '../../focus/before-views';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';

/**
 * Find in page, in a band of its own between the toolbar and the page. The band takes room in the layout, so
 * the page's native view shrinks and nothing has to be drawn over it; closed, it takes no room at all.
 *
 * Each tab's find state belongs to the main process. The band shows the active tab's, sends what the person
 * types and steps through, and carries out the find commands.
 */
@Component({
  selector: 'ori-find-band',
  imports: [OriFindBar, FormField],
  template: `
    @if (find(); as found) {
      <ori-find-bar
        [autoFocus]="false"
        [formField]="findForm"
        [activeMatch]="found.activeMatch"
        [totalMatches]="found.totalMatches"
        [searching]="found.query !== sought() ? 'query' : found.searching"
        (valueChange)="search($event)"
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
  private readonly landing = inject(PageLanding);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly bar = viewChild(OriFindBar);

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

  /** The field's form: the bar is a Signal Forms control bound to `text`. */
  protected readonly findForm = form(this.text);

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
   * (a paragraph pasted whole) is found by its beginning, which is where it is on the page. While the main
   * process has not searched for it yet, the bar's counts are for the text before (`searching` is `query`).
   */
  protected readonly sought = computed(() => fitText(this.text()));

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

  /**
   * The person changed the field: the form has the text, and the page is searched for it. Empty clears the
   * highlights. The form's model may not have the text yet when this runs, so it is read from the event.
   */
  protected search(query: string): void {
    const id = this.target();
    if (id === null) {
      return;
    }
    void this.bridge.invoke('find:query', { id, query: fitText(query) });
  }

  protected step(forward: boolean): void {
    const id = this.target();
    if (id === null) {
      return;
    }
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
    // Through the bar, which then says where the step has landed: a step it has not heard of is a count
    // written from outside, and such a count is never said. A bar that is not drawn yet has nothing to say.
    const bar = this.bar();
    if (bar) {
      bar.step(forward ? 'next' : 'previous');
    } else {
      this.step(forward);
    }
    if (from === 'page') {
      // The window UI was given keyboard focus to receive the command. The person was in the page: back there.
      void this.bridge.invoke('focus:page');
    }
  }
}
