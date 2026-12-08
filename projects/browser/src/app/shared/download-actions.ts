import { inject, Service } from '@angular/core';
import { type DownloadState, quotableFileName } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { Confirm } from './confirm';

/**
 * The first of the buttons the library's download item draws for the state its download is in: "Pause",
 * "Resume", "Show in folder" or "Retry". The item draws other buttons when the state changes, and this is the
 * one that takes focus when the one that had it has gone. It is never the file's name, which opens the file.
 */
export const DOWNLOAD_ITEM_ACTION = '.ori-download-item__actions button';

/**
 * What a person can do with a download, wherever it is listed (the toolbar's popup, the Downloads page).
 * Opening a file that can run code asks first.
 */
@Service()
export class DownloadActions {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly confirm = inject(Confirm);

  /**
   * Opens the file with the system's app for it. A file of a kind that can run programs, or change how the
   * computer is set up, is asked about first.
   */
  open(download: DownloadState): void {
    if (!download.risky) {
      this.send(download.id);
      return;
    }
    void this.confirm
      .ask({
        // A server chose the name. Between quotation marks it is a name and nothing else, and its end, which
        // says what opening the file does, is always in sight.
        title: `Open “${quotableFileName(download.fileName)}”?`,
        message:
          'Files of this kind can run programs on your computer or change how it is set up, so open it only if you trust where it came from.',
        confirm: 'Open',
        // Not something to undo: once the file runs, it has run.
        destructive: true,
      })
      .then((goAhead) => {
        if (goAhead) {
          this.send(download.id);
        }
      });
  }

  private send(id: string): void {
    void this.bridge.invoke('downloads:open', { id });
  }
}
