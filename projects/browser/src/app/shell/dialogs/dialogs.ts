import { Component, inject, signal, ViewEncapsulation } from '@angular/core';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { OriClearDataDialog, type OriClearDataRequest } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { Notifier } from '../../state/notifier';

/** As tall as a dialog may be: the window, less the margin Material keeps at its sides. */
const WINDOW_HEIGHT = 'calc(100vh - 32px)';
/** The overlay pane of "Clear browsing data", for the layout rule in this component's styles. */
const CLEAR_DATA_PANEL = 'ori-dialogs__clear-data';

/** The kinds of data the dialog offers, by the names it gives them. */
const KINDS = [
  ['history', 'Browsing history'],
  ['cookies', 'Cookies and site data'],
  ['cache', 'Cached images and files'],
  ['downloads', 'Download history'],
] as const;

/**
 * What to say when clearing failed. The main process clears one kind after another and stops at the first
 * that fails, so with several kinds asked for there is no telling which of them are left.
 */
function notCleared(request: OriClearDataRequest): string {
  const asked = KINDS.filter(([kind]) => request[kind]).map(([, name]) => name);
  return asked.length === 1
    ? `${asked[0]} could not be cleared`
    : 'Some browsing data could not be cleared';
}

/**
 * Dialogs that belong to the window as a whole and open on a command, wherever focus is: Clear browsing data.
 * They are Material dialogs, so each is modal, labelled by its title, keeps focus inside while it is open and
 * gives it back when it closes.
 */
@Component({
  selector: 'ori-dialogs',
  template: '',
  // The dialog is drawn in the overlay container, outside this component, so its rule cannot be scoped to it.
  // The panel class is what scopes it.
  encapsulation: ViewEncapsulation.None,
  // Material lays a dialog out as a column whose content scrolls between a title and actions that stay put. The
  // library's dialog wraps all three in its host and a form, which takes them out of that column: in a short
  // window the whole dialog then scrolls and the buttons go out of sight. Without boxes of their own, the host
  // and the form give the three back to Material's layout; the form still submits.
  styles: `
    .${CLEAR_DATA_PANEL} ori-clear-data-dialog,
    .${CLEAR_DATA_PANEL} .ori-clear-data {
      display: contents;
    }
  `,
})
export class Dialogs {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly dialog = inject(MatDialog);
  private readonly notifier = inject(Notifier);

  /** "Clear browsing data" while it is open. Its shortcut works there too, and must not open a second one. */
  private readonly clearData = signal<MatDialogRef<OriClearDataDialog, OriClearDataRequest> | null>(
    null,
  );

  private readonly onClearData = inject(UiCommands).handle('data.clear', () =>
    this.openClearData(),
  );

  private openClearData(): void {
    if (this.clearData()) {
      return;
    }
    const dialog = this.dialog.open<OriClearDataDialog, void, OriClearDataRequest>(
      OriClearDataDialog,
      // Material sets no limit of its own, and a dialog taller than a short window would be cut off at both
      // ends. With one, its content scrolls instead.
      { maxHeight: WINDOW_HEIGHT, panelClass: CLEAR_DATA_PANEL },
    );
    this.clearData.set(dialog);
    dialog.afterClosed().subscribe((request) => {
      this.clearData.set(null);
      if (request) {
        this.clear(request);
      }
    });
  }

  private clear(request: OriClearDataRequest): void {
    this.bridge.invoke('data:clear', request).then(
      () => this.notifier.show({ message: 'Browsing data cleared' }),
      // Clearing again is safe: what is already gone stays gone.
      () =>
        this.notifier.show({
          message: notCleared(request),
          action: { label: 'Try again', run: () => this.clear(request) },
        }),
    );
  }
}
