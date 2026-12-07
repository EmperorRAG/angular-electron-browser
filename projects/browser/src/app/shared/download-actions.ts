import { inject, Service } from '@angular/core';
import type { DownloadState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * What a person can do with a download, wherever it is listed (the toolbar's popup, the Downloads page).
 * Opening a file that can run code asks first; that question is not built yet.
 */
@Service()
export class DownloadActions {
  private readonly bridge = inject(ORIEL_BRIDGE);

  /** Opens the file with the system's app for it. */
  open(download: DownloadState): void {
    void this.bridge.invoke('downloads:open', { id: download.id });
  }
}
