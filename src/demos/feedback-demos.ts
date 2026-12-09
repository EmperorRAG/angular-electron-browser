import { Component, DestroyRef, inject, signal } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  OriClearDataDialog,
  OriClearDataRequest,
  OriDownload,
  OriDownloadItem,
  OriKeys,
  OriNotice,
  OriNoticeData,
  OriShortcut,
} from 'oriel-ui';
import { DOWNLOADS } from './fixtures';

@Component({
  selector: 'ori-demo-download-item',
  imports: [OriDownloadItem],
  template: `
    <div role="list" aria-label="Downloads" class="list">
      @for (download of downloads(); track download.id) {
        <ori-download-item
          [download]="download"
          (pause)="set($event, 'paused')"
          (resume)="set($event, 'in-progress')"
          (cancel)="set($event, 'cancelled')"
          (retry)="set($event, 'in-progress')"
        />
      }
    </div>
  `,
  styles: `.list { max-width: 560px; padding-block: 8px; }`,
})
export class DownloadItemDemo {
  protected readonly downloads = signal<readonly OriDownload[]>(DOWNLOADS);

  // Zoneless: a timer that writes a signal is all it takes to update the view.
  private readonly timer = setInterval(() => {
    this.downloads.update((list) =>
      list.map((d) => {
        if (d.state !== 'in-progress') return d;
        const receivedBytes = Math.min(d.totalBytes, d.receivedBytes + 180_000);
        return { ...d, receivedBytes, state: receivedBytes >= d.totalBytes ? 'complete' : d.state };
      }),
    );
  }, 400);
  private readonly stopTimer = inject(DestroyRef).onDestroy(() => clearInterval(this.timer));

  protected set(id: string, state: OriDownload['state']): void {
    this.downloads.update((list) =>
      list.map((d) => (d.id === id ? { ...d, state, ...(state === 'in-progress' && d.state !== 'paused' ? { receivedBytes: 0 } : {}) } : d)),
    );
  }
}

@Component({
  selector: 'ori-demo-snackbar',
  imports: [MatButton],
  template: `
    <div class="row">
      <button matButton="tonal" type="button" (click)="closeTab()">Close a tab</button>
      <button matButton="outlined" type="button" (click)="download()">Finish a download</button>
    </div>
    <p class="caption" role="status">{{ status() }}</p>
  `,
  styles: `
    .row { display: flex; gap: 8px; padding: 16px; }
    .caption { margin: 0 16px; min-height: 20px; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class SnackbarDemo {
  private readonly snackBar = inject(MatSnackBar);
  protected readonly status = signal('');

  protected closeTab(): void {
    // Never times out (provideOriel sets duration 0) — WCAG 2.2.1 / 2.2.3. "Dismiss" or Escape sends it off.
    const notice = this.notice({ message: 'Closed “Tide times, Hout Bay”', action: 'Undo' });
    notice.onAction().subscribe(() => this.status.set('Tab restored.'));
    notice.afterDismissed().subscribe(({ dismissedByAction }) => {
      if (!dismissedByAction) this.status.set('Dismissed.');
    });
  }

  protected download(): void {
    this.notice({ message: 'Downloaded harbour-map.png', action: 'Show in folder' });
  }

  private notice(data: OriNoticeData) {
    return this.snackBar.openFromComponent<OriNotice, OriNoticeData>(OriNotice, { data });
  }
}

@Component({
  selector: 'ori-demo-clear-data-dialog',
  imports: [OriClearDataDialog, MatButton],
  template: `
    <div class="surface"><ori-clear-data-dialog /></div>
    <div class="row">
      <button matButton="tonal" type="button" (click)="open()">Open as a dialog</button>
      <span class="caption" role="status">{{ status() }}</span>
    </div>
  `,
  styles: `
    /* Inline rendering outside MatDialog: recreate the dialog container's surface, padding and action alignment. */
    .surface { max-width: 480px; margin: 16px; padding: 8px 0; border-radius: var(--mat-sys-corner-extra-large);
      background: var(--mat-sys-surface-container-high); box-shadow: var(--mat-sys-level3); }
    .surface ::ng-deep .mat-mdc-dialog-title { margin: 0; padding: 16px 24px 8px; font: var(--mat-sys-headline-small); color: var(--mat-sys-on-surface); }
    .surface ::ng-deep .mat-mdc-dialog-content { padding: 8px 24px; color: var(--mat-sys-on-surface-variant); }
    .surface ::ng-deep .mat-mdc-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 16px 24px 16px; }
    .row { display: flex; align-items: center; gap: 16px; padding: 0 16px 16px; }
    .caption { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class ClearDataDialogDemo {
  private readonly dialog = inject(MatDialog);
  protected readonly status = signal('');

  protected open(): void {
    this.dialog
      .open<OriClearDataDialog, void, OriClearDataRequest>(OriClearDataDialog, { maxHeight: 'calc(100vh - 32px)' })
      .afterClosed()
      .subscribe((request) =>
        this.status.set(request ? `Clearing: ${describe(request)}` : 'Cancelled — nothing was cleared.'),
      );
  }
}

function describe(request: OriClearDataRequest): string {
  const kinds = (['history', 'cookies', 'cache', 'downloads'] as const).filter((kind) => request[kind]);
  return `${kinds.join(', ')} (${request.range})`;
}

@Component({
  selector: 'ori-demo-app-menu',
  imports: [MatIconButton, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, MatDivider, OriShortcut, OriKeys],
  template: `
    <div class="row">
      <button matIconButton type="button" aria-label="Oriel menu" [matMenuTriggerFor]="menu">
        <mat-icon svgIcon="ori:more_vert" aria-hidden="true" />
      </button>
      <span class="caption">Open the menu — shortcuts are shown and announced (aria-keyshortcuts).</span>
    </div>
    <mat-menu #menu="matMenu" class="ori-app-menu">
      @for (item of items; track item.label) {
        @if (item.divider) {
          <mat-divider />
        }
        <button mat-menu-item type="button" [oriShortcut]="item.keys" oriShortcutScope="none">
          <mat-icon [svgIcon]="item.icon" aria-hidden="true" />
          <span>{{ item.label }}</span>
          <kbd class="ori-menu-shortcut" aria-hidden="true">{{ item.keys | oriKeys }}</kbd>
        </button>
      }
    </mat-menu>
  `,
  styles: `
    .row { display: flex; align-items: center; gap: 12px; padding: 16px; }
    .caption { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class AppMenuDemo {
  protected readonly items = [
    { label: 'New tab', icon: 'ori:tab', keys: 'Mod+T', divider: false },
    { label: 'New window', icon: 'ori:open_in_new', keys: 'Mod+N', divider: false },
    { label: 'History', icon: 'ori:history', keys: 'Mod+H', divider: true },
    { label: 'Downloads', icon: 'ori:download', keys: 'Mod+J', divider: false },
    { label: 'Bookmarks', icon: 'ori:bookmark', keys: 'Mod+Shift+O', divider: false },
    { label: 'Find in page', icon: 'ori:search', keys: 'Mod+F', divider: true },
    { label: 'Settings', icon: 'ori:settings', keys: 'Mod+,', divider: true },
  ] as const;
}
