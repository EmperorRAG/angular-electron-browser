import { Component, input, output } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { type MatMenu, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import type { OriBookmark } from '@oriel/contract';
import { OriDisplayUrl, OriFavicon } from 'oriel-ui';
import { PageLink } from '../../shared/page-link';
import { counted } from './page-text';

let lists = 0;

/**
 * One level of the bookmark tree, as a list: a bookmark is a link, a folder is a disclosure button with the
 * list of what it holds under it, drawn by this component again. Every row ends in a button for its menu.
 *
 * The page uses nested lists with disclosure buttons, and not the WAI-ARIA tree: a `treeitem` cannot hold a
 * link and a menu button that a keyboard reaches, and here every row has both.
 *
 * Each row is marked as an entry with the bookmark's id (`data-ori-entry`), and its controls by kind
 * (`data-ori-part`): `primary` for the link or the disclosure button, `more` for the menu button. The page
 * sends focus to a row by them after a change, and `ListFocus` keeps focus by them when a row leaves.
 */
@Component({
  selector: 'ul[oriBookmarkList]',
  imports: [
    MatIconButton,
    MatIcon,
    MatMenuTrigger,
    MatTooltip,
    OriFavicon,
    OriDisplayUrl,
    PageLink,
  ],
  templateUrl: './bookmark-list.html',
  styleUrl: './bookmark-list.scss',
  host: { class: 'bookmark-list' },
})
export class BookmarkList {
  /** The bookmarks and folders of this level, in order. */
  readonly nodes = input.required<readonly OriBookmark[]>({ alias: 'oriBookmarkList' });
  /** The tab the page is shown in: where a bookmark opens. */
  readonly tabId = input.required<string>();
  /** The ids of the folders that are open, at any depth. */
  readonly open = input.required<ReadonlySet<string>>();
  /** The menu of a row. It is opened with `{ node }` as its data. */
  readonly menu = input.required<MatMenu>();
  /**
   * For search results, which are one flat level: the name of the folder each bookmark is in, by bookmark id.
   * Each row then says where it is, and leaves out the space a folder's arrow would take.
   */
  readonly where = input<ReadonlyMap<string, string> | null>(null);

  /** A folder's disclosure button was pressed: its id. */
  readonly toggled = output<string>();

  /** Names the lists of this level's folders, so each button can point at the list it opens. */
  protected readonly uid = `ori-bookmark-list-${++lists}`;

  protected holds(count: number): string {
    return count ? counted(count, 'item') : 'Empty';
  }
}
