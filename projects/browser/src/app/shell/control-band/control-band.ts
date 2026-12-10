import { _IdGenerator } from '@angular/cdk/a11y';
import { Component, computed, DOCUMENT, ElementRef, inject, untracked } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { type BandRow, bandRows } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { beforeViews } from '../../focus/before-views';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';

/** A row as the band draws it: its sentence, its button and what the button sends. */
interface DrawnRow {
  /** Unique among the rows: the band keeps a row's elements for as long as the row is the same. */
  readonly key: string;
  readonly id: string;
  readonly sentence: string;
  readonly button: 'Stop' | 'Take back';
  readonly row: BandRow;
}

/** Appendix C's words for a row. `{name}` is the holder's name as main sent it, and is only ever text. */
function sentenceOf(row: BandRow): string {
  switch (row.kind) {
    case 'window':
      return `${row.holder.name} is controlling this window.`;
    case 'tab':
      return `${row.holder.name} is controlling this tab.`;
    case 'handed':
      return `You let ${row.holder.name} use this tab.`;
  }
}

/**
 * Which extension controls this tab or this window, in a band of its own between the toolbar and the page, with
 * Stop, or Take back for a tab the person handed over. The band takes room in the layout, so the page's native
 * view shrinks and nothing is drawn over the page; with nothing to say it takes no room and is no region.
 *
 * What it says is main's (`WindowState.control`), read through `bandRows`: nothing is kept here beside it. The
 * sentences are in a polite live region that is always in the document, so that a screen reader says them as
 * they appear; focus never moves into the band by itself. While a page has the whole screen the shell is inert
 * and the band is not seen: Shift+Escape and the application menu still stop.
 */
@Component({
  selector: 'ori-control-band',
  imports: [MatButton],
  template: `
    <div
      class="control-band__said"
      aria-live="polite"
      aria-atomic="true"
      [style.grid-row]="'1 / span ' + (rows().length || 1)"
    >
      @for (each of rows(); track each.key) {
        <p class="control-band__sentence" [id]="each.id">{{ each.sentence }}</p>
      }
    </div>
    @for (each of rows(); track each.key; let at = $index) {
      <button
        class="control-band__button"
        matButton="tonal"
        type="button"
        [style.grid-row]="at + 1"
        [attr.data-ori-row]="each.key"
        [attr.aria-describedby]="each.id"
        (click)="press(each.row)"
      >
        {{ each.button }}
      </button>
    }
  `,
  styleUrl: './control-band.scss',
  host: {
    '[class.control-band--shown]': 'rows().length > 0',
    '[attr.role]': 'rows().length > 0 ? "region" : null',
    '[attr.aria-label]': 'rows().length > 0 ? "Extension control" : null',
    '[attr.data-ori-pane]': 'rows().length > 0 ? "control" : null',
  },
})
export class ControlBand {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly landing = inject(PageLanding);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly prefix = inject(_IdGenerator).getId('ori-control-band-');

  /** The band's rows for the window and its active tab, as main has them. */
  protected readonly rows = computed((): readonly DrawnRow[] =>
    bandRows(this.state.window().control, this.state.activeId()).map((row) => {
      const key = `${row.kind}:${row.holder.extensionId}:${row.kind === 'window' ? '' : row.tabId}`;
      return {
        key,
        id: `${this.prefix}-${row.kind}`,
        sentence: sentenceOf(row),
        button: row.kind === 'handed' ? 'Take back' : 'Stop',
        row,
      };
    }),
  );

  /**
   * The row whose button has the keyboard is about to go (Stop or Take back was pressed, the tab changed): the
   * keyboard goes on into the page, where the person was looking, and not onto nothing. Looked at before the
   * views change: afterwards the button is gone, and nothing tells where the keyboard was.
   */
  private readonly leaving = beforeViews(() => {
    const keys = new Set(this.rows().map((each) => each.key));
    untracked(() => {
      const focused = this.document.activeElement;
      if (!(focused instanceof HTMLElement) || !this.host.contains(focused)) {
        return;
      }
      const row = focused.closest('[data-ori-row]')?.getAttribute('data-ori-row');
      if (row && !keys.has(row) && this.document.hasFocus()) {
        this.landing.enter();
      }
    });
  });

  protected press(row: BandRow): void {
    if (row.kind === 'handed') {
      void this.bridge.invoke('control:take-back', { tabId: row.tabId });
    } else {
      void this.bridge.invoke('control:stop', { extensionId: row.holder.extensionId });
    }
  }
}
