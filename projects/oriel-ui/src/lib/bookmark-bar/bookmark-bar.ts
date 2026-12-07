import { Component, input, output } from '@angular/core';
import { Toolbar, ToolbarWidget } from '@angular/aria/toolbar';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuContent, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { OriFavicon } from '../favicon/favicon';
import { OriBookmark } from '../models';
import { OriDisplayUrl } from '../pipes/display-url';

/**
 * Bookmarks under the toolbar: one Angular Aria `ngToolbar` (single Tab stop, arrow keys between items).
 * Folders are Material menu triggers (`aria-haspopup="menu"`); a folder never navigates.
 */
@Component({
  selector: 'ori-bookmark-bar',
  imports: [
    Toolbar,
    ToolbarWidget,
    MatButton,
    MatIcon,
    MatMenu,
    MatMenuContent,
    MatMenuItem,
    MatMenuTrigger,
    MatTooltip,
    OriFavicon,
    OriDisplayUrl,
  ],
  templateUrl: './bookmark-bar.html',
  styleUrl: './bookmark-bar.scss',
  host: { class: 'ori-bookmark-bar' },
})
export class OriBookmarkBar {
  readonly bookmarks = input.required<readonly OriBookmark[]>();
  /** Accessible name of the toolbar. */
  readonly label = input('Bookmarks');
  /** A bookmark (never a folder) was chosen. */
  readonly openBookmark = output<OriBookmark>();
}
