import { Component, computed, inject } from '@angular/core';
import { BrowserState } from '../../state/browser-state';
import { CertificateError } from '../../states/certificate-error/certificate-error';
import { Crashed } from '../../states/crashed/crashed';
import { LoadError } from '../../states/load-error/load-error';
import { BookmarksPage } from '../bookmarks/bookmarks-page';
import { DownloadsPage } from '../downloads/downloads-page';
import { HistoryPage } from '../history/history-page';
import { NewTabPage } from '../new-tab/new-tab-page';
import { SettingsPage } from '../settings/settings-page';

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
 */
@Component({
  selector: 'ori-page-host',
  imports: [
    NewTabPage,
    HistoryPage,
    BookmarksPage,
    DownloadsPage,
    SettingsPage,
    LoadError,
    CertificateError,
    Crashed,
  ],
  templateUrl: './page-host.html',
  styleUrl: './page-host.scss',
})
export class PageHost {
  private readonly state = inject(BrowserState);

  protected readonly activeId = this.state.activeId;
  /** The tabs whose content the window UI draws, in strip order. */
  protected readonly drawn = computed(() =>
    this.state.tabs().filter((tab) => tab.content.kind !== 'web'),
  );
}
