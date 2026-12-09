import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Component, computed, ElementRef, inject, model, signal, viewChild } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { OriDownloadItem, OriToolbarAction } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { UiCommands } from '../../../commands/ui-commands';
import { DOWNLOAD_ITEM_ACTION, DownloadActions } from '../../../shared/download-actions';
import { ListFocus } from '../../../shared/list-focus';
import { BrowserState } from '../../../state/browser-state';
import { DownloadsOnShow } from '../../../state/downloads-on-show';
import { TOOLBAR_POPUP, ToolbarPopup } from '../popup/popup';
import { tooltipSide } from '../tooltip-side';

let nextId = 0;

/** How many downloads the popup lists. The Downloads page has them all. */
const LISTED = 5;
const COUNT = new Intl.NumberFormat('en');

type DownloadChannel =
  | 'downloads:pause'
  | 'downloads:resume'
  | 'downloads:cancel'
  | 'downloads:retry'
  | 'downloads:show';

/**
 * The Downloads button and its popup with the newest downloads. While anything is arriving, a ring around the
 * button shows how far it is (or turns, when a size is not known) and the button's name says how many are in
 * progress, so the state never depends on the ring's colour.
 */
@Component({
  selector: 'ori-downloads-action',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    MatButton,
    MatIconButton,
    MatIcon,
    MatProgressSpinner,
    OriDownloadItem,
    OriToolbarAction,
    ToolbarPopup,
    ListFocus,
  ],
  templateUrl: './downloads.html',
  styleUrl: './downloads.scss',
})
export class DownloadsAction {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly actions = inject(DownloadActions);
  private readonly onShow = inject(DownloadsOnShow);
  protected readonly side = tooltipSide();
  protected readonly popup = TOOLBAR_POPUP;
  protected readonly titleId = `ori-downloads-popup-title-${nextId++}`;

  /**
   * The popup is open, or has closed and not yet given focus back to the button. The toolbar keeps the button
   * for that long, also when the list empties: the popup hangs from it and focus returns to it.
   */
  readonly showing = model(false);

  protected readonly open = signal(false);
  protected readonly newest = computed(() => this.state.downloads().slice(0, LISTED));
  /** Their ids, in the order they are listed: where focus goes from one that leaves the list. */
  protected readonly listed = computed(() => this.newest().map((download) => download.id));
  protected readonly itemAction = DOWNLOAD_ITEM_ACTION;
  /** The rows say a download's news, except over the Downloads page, whose own rows say it. */
  protected readonly announce = computed(() => !this.onShow.page());
  /** "Show all downloads": where focus goes when the list has emptied under it. */
  protected readonly allButton = viewChild('all', { read: ElementRef<HTMLElement> });
  private readonly running = computed(() =>
    this.state.downloads().filter((download) => download.state === 'in-progress'),
  );
  protected readonly busy = computed(() => this.running().length > 0);

  /** How far the running downloads are together, 0 to 100, or `null` when one of them has no known size. */
  protected readonly progress = computed(() => {
    const running = this.running();
    if (running.some((download) => download.totalBytes <= 0)) {
      return null;
    }
    const total = running.reduce((sum, download) => sum + download.totalBytes, 0);
    const received = running.reduce((sum, download) => sum + download.receivedBytes, 0);
    return total > 0 ? Math.min(100, (received / total) * 100) : 0;
  });

  protected readonly label = computed(() => {
    const count = this.running().length;
    return count ? `Downloads, ${COUNT.format(count)} in progress` : 'Downloads';
  });

  protected show(): void {
    this.showing.set(true);
    this.open.set(true);
  }

  /** The overlay has closed, whatever closed it, and focus is back on the button. */
  protected closed(): void {
    this.open.set(false);
    this.showing.set(false);
  }

  protected send(channel: DownloadChannel, id: string): void {
    void this.bridge.invoke(channel, { id });
  }

  protected openFile(id: string): void {
    const download = this.state.downloads().find((each) => each.id === id);
    if (download) {
      this.actions.open(download);
    }
  }

  protected showAll(): void {
    this.commands.run('open.downloads');
    this.open.set(false);
  }
}
