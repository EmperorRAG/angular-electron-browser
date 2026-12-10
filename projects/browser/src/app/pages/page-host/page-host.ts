import { Component, computed, DOCUMENT, ElementRef, inject, untracked } from '@angular/core';
import type { TabContent } from '@oriel/contract';
import { beforeViews } from '../../focus/before-views';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';
import { CertificateError } from '../../states/certificate-error/certificate-error';
import { Crashed } from '../../states/crashed/crashed';
import { LoadError } from '../../states/load-error/load-error';
import { BookmarksPage } from '../bookmarks/bookmarks-page';
import { DownloadsPage } from '../downloads/downloads-page';
import { ExtensionsPage } from '../extensions/extensions-page';
import { HistoryPage } from '../history/history-page';
import { LicencesPage } from '../licences/licences-page';
import { NewTabPage } from '../new-tab/new-tab-page';
import { SettingsPage } from '../settings/settings-page';

/** What a tab shows, as far as the keyboard goes: one of Oriel's pages is another thing than the next one. */
function shownAs(content: TabContent): string {
  return content.kind === 'internal' ? `internal ${content.page}` : content.kind;
}

/**
 * Draws what a tab shows when it is not a web page: Oriel's own pages, and the states a web page can end in
 * (it could not load, its certificate is wrong, its process stopped).
 *
 * Every such tab keeps its own element for as long as it shows that content, hidden and inert while another tab
 * is active, so going back to a tab finds its scroll position and whatever was typed there. Each Oriel page is
 * loaded the first time a tab shows it (`@defer`); the three states are small and always at hand.
 *
 * The tab's address belongs to the main process, so there is no router here: one outlet could not keep several
 * tabs' pages alive, and its URL would be a second, competing source of truth.
 *
 * What is drawn here goes away under the person's hands: "Try again" on a page that failed is gone once the
 * page loads, a link on the History page takes the tab elsewhere, another tab becomes active. When the
 * keyboard was in what goes away, it goes on into what the page area shows next (`PageLanding`).
 */
@Component({
  selector: 'ori-page-host',
  imports: [
    NewTabPage,
    HistoryPage,
    BookmarksPage,
    DownloadsPage,
    SettingsPage,
    LicencesPage,
    ExtensionsPage,
    LoadError,
    CertificateError,
    Crashed,
  ],
  templateUrl: './page-host.html',
  styleUrl: './page-host.scss',
})
export class PageHost {
  private readonly state = inject(BrowserState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly landing = inject(PageLanding);

  protected readonly activeId = this.state.activeId;
  /** The tabs whose content the window UI draws, in strip order. */
  protected readonly drawn = computed(() =>
    this.state.tabs().filter((tab) => tab.content.kind !== 'web'),
  );

  /** What the page area shows: which tab, and what kind of thing. */
  private readonly showing = computed(() => {
    const tab = this.state.activeTab();
    return tab ? `${tab.id} ${shownAs(tab.content)}` : '';
  });

  /**
   * The page area is about to show something else. Looked at before the views change, while what the keyboard
   * is in can still be told: afterwards the element is gone, and focus has fallen to nothing.
   */
  private readonly following = beforeViews(() => {
    this.showing();
    untracked(() => {
      const focused = this.document.activeElement;
      if (focused && this.host.contains(focused) && this.document.hasFocus()) {
        this.landing.enter();
      }
    });
  });
}
