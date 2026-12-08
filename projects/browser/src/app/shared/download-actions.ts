import { inject, Service } from '@angular/core';
import type { DownloadState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * The library's download item's primary button: "Pause", "Resume", "Show in folder" or "Retry", one element in
 * every state. It is what takes focus in an entry whose button with focus has gone with an entry that left the
 * list. It is never the file's name, which opens the file.
 */
export const DOWNLOAD_ITEM_ACTION = '.ori-download-item__primary';

/** What a person can do with a download, wherever it is listed (the toolbar's popup, the Downloads page). */
@Service()
export class DownloadActions {
  private readonly bridge = inject(ORIEL_BRIDGE);

  /**
   * Asks the main process to open the file with the system's app for it.
   *
   * The UI puts no question of its own before a file of a kind that can run programs. The main process asks,
   * in a dialog of the system's own on this window, so that whether such a file runs never hangs on what this
   * document draws or leaves out.
   */
  open(download: DownloadState): void {
    void this.bridge.invoke('downloads:open', { id: download.id });
  }
}
