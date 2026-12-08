import { computed, DestroyRef, inject, Service, signal } from '@angular/core';
import { type HistoryIndexEntry, suggest, type SuggestTab } from '@oriel/contract';
import type { OriSuggestion } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { BrowserState } from '../state/browser-state';

/**
 * What the address bar offers while someone types.
 *
 * The list is worked out here, in the window UI, from this window's tabs, the bookmarks and an index of the
 * history that the main process hands over when the address bar gains focus. Nothing is asked of the main process per key press,
 * and nothing is fetched from the network: what is typed stays on this computer until Enter.
 */
@Service()
export class AddressSuggestions {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly history = signal<readonly HistoryIndexEntry[]>([]);
  /** How often the history has changed, and the count at which the index in hand was asked for. */
  private changes = 0;
  private loaded = -1;
  private loading = false;

  private readonly listening = inject(DestroyRef).onDestroy(
    this.bridge.on('invalidate', ({ topic }) => {
      if (topic === 'history') {
        this.changes++;
      }
    }),
  );

  /** Fetches the history index, unless the one in hand is current. Call when the address bar gains focus. */
  refresh(): void {
    if (this.loading || this.loaded === this.changes) {
      return;
    }
    const asked = this.changes;
    this.loading = true;
    this.bridge.invoke('history:index').then(
      (entries) => {
        this.history.set(entries);
        this.loaded = asked;
        this.loading = false;
      },
      () => {
        this.loading = false; // the next focus asks again
      },
    );
  }

  /**
   * The window's tabs that show a web page, as the address bar offers them. A tab's state changes often while it
   * loads: the list changes only when one of these does.
   */
  private readonly tabs = computed<readonly SuggestTab[]>(
    () =>
      this.state
        .tabs()
        .filter((tab) => tab.content.kind === 'web')
        .map(({ id, title, url }) => ({ id, title, url })),
    { equal: sameTabs },
  );

  /** The suggestions for what has been typed. It reads signals: call it from a `computed`. */
  matching(text: string): readonly OriSuggestion[] {
    return suggest(text, {
      history: this.history(),
      bookmarks: this.state.bookmarks(),
      searchTemplate: this.state.searchTemplate(),
      tabs: this.tabs(),
      activeTabId: this.state.activeId(),
    });
  }
}

function sameTabs(a: readonly SuggestTab[], b: readonly SuggestTab[]): boolean {
  return (
    a.length === b.length &&
    a.every((tab, index) => {
      const other = b[index];
      return other?.id === tab.id && other.title === tab.title && other.url === tab.url;
    })
  );
}
