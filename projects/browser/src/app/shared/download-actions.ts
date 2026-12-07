import { inject, Service } from '@angular/core';
import type { DownloadState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { Confirm } from './confirm';

/**
 * What a person can do with a download, wherever it is listed (the toolbar's popup, the Downloads page).
 * Opening a file that can run code asks first.
 */
@Service()
export class DownloadActions {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly confirm = inject(Confirm);

  /** Opens the file with the system's app for it. A file of a kind that can run programs is asked about first. */
  open(download: DownloadState): void {
    if (!download.risky) {
      this.send(download.id);
      return;
    }
    void this.confirm
      .ask({
        title: `Open ${download.fileName}?`,
        message:
          'Files of this kind can run programs on your computer, so open it only if you trust where it came from.',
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
