import { computed, inject, Service, signal } from '@angular/core';
import { BrowserState } from './browser-state';

/**
 * Whether this window has its list of downloads on show: the toolbar's popup, or the Downloads page in the tab
 * on show. Each row of that list says, in sight and to a screen reader, when its download finishes or fails.
 * While it does, nothing else in the window says the same: news told twice is read twice.
 */
@Service()
export class DownloadsOnShow {
  private readonly state = inject(BrowserState);

  /** The toolbar's popup with the newest downloads is open. The toolbar keeps this. */
  readonly popup = signal(false);

  /**
   * The Downloads page is in the tab on show. Its rows say a download's news, so the popup's rows, open over
   * it, keep quiet: two lists would say the same finish twice.
   */
  readonly page = computed(() => {
    const tab = this.state.activeTab();
    return tab?.content.kind === 'internal' && tab.content.page === 'downloads';
  });

  readonly listed = computed(() => this.popup() || this.page());
}
