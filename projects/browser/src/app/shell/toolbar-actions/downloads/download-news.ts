import { LiveAnnouncer } from '@angular/cdk/a11y';
import { effect, type EffectRef, inject, type Signal } from '@angular/core';
import type { OriDownloadState } from '@oriel/contract';
import { BrowserState } from '../../../state/browser-state';

/**
 * Says when a download finishes or fails (WCAG 4.1.3), once, whatever the person is doing. Where downloads are
 * listed, each row says it itself, so nothing is said while `listed` is true or the Downloads page is showing.
 * Call it in a field initialiser.
 */
export function announceDownloads(listed: Signal<boolean>): EffectRef {
  const state = inject(BrowserState);
  const announcer = inject(LiveAnnouncer);
  /** Each download's state when this last looked: a change is news, a state it already had is not. */
  let seen = new Map<string, OriDownloadState>();

  return effect(() => {
    const downloads = state.downloads();
    const tab = state.activeTab();
    const before = seen;
    seen = new Map(downloads.map((download) => [download.id, download.state]));
    const page = tab?.content.kind === 'internal' && tab.content.page === 'downloads';
    if (listed() || page) {
      return;
    }
    const news = downloads.flatMap((download) => {
      const was = before.get(download.id);
      if (was === undefined || was === download.state) {
        return [];
      }
      if (download.state === 'complete') {
        return [`Download complete: ${download.fileName}.`];
      }
      if (download.state === 'failed') {
        return [`Download failed: ${download.fileName}. ${download.error ?? ''}`.trim()];
      }
      return [];
    });
    // One message: a second announcement would cut the first one off.
    if (news.length) {
      void announcer.announce(news.join(' '));
    }
  });
}
