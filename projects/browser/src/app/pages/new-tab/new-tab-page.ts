import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  type ResourceStatus,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { type HistoryIndexEntry, internalUrl, type TabState } from '@oriel/contract';
import { OriDisplayUrl, OriFavicon, OriKeys } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { BrowserState } from '../../state/browser-state';
import { historyVersion } from '../history/history-changes';
import { PageLink } from '../../shared/page-link';
import { firstBookmarks, type Tile, topSites } from './tiles';

interface Section {
  readonly title: string;
  readonly tiles: readonly Tile[];
  /** The section ends in a link to everything it shows a part of. */
  readonly showAll: boolean;
}

/**
 * The New tab page: the sites visited most and the first bookmarks, as large links. With neither to show it
 * says how to start, and in a private window it says what a private window does and does not do.
 */
@Component({
  selector: 'ori-new-tab-page',
  imports: [MatButton, OriDisplayUrl, OriFavicon, OriKeys, PageLink],
  templateUrl: './new-tab-page.html',
  styleUrl: './new-tab-page.scss',
})
export class NewTabPage {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);

  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');

  protected readonly inPrivate = computed(() => this.state.window().private);
  private readonly active = computed(() => this.state.activeId() === this.tab().id);
  private readonly version = historyVersion(this.active);

  /**
   * The history index, asked for when the page is first shown and again when the history has changed.
   * A private window keeps no history, so there it is never asked for.
   */
  private readonly index = resource({
    params: () => (this.inPrivate() ? undefined : this.version()),
    loader: () => this.bridge.invoke('history:index'),
  });

  /** The last answer stays while a newer one is on its way, so the tiles do not blink. */
  private readonly sites = linkedSignal<readonly HistoryIndexEntry[] | undefined, readonly Tile[]>({
    source: () => (this.index.hasValue() ? this.index.value() : undefined),
    computation: (index, previous) => (index ? topSites(index) : (previous?.value ?? [])),
  });

  /** History has answered, or failed to, at least once: only then is it known whether the page is empty. */
  private readonly answered = linkedSignal<ResourceStatus, boolean>({
    source: this.index.status,
    computation: (status, previous) =>
      previous?.value === true || status === 'resolved' || status === 'error',
  });

  protected readonly sections = computed<readonly Section[]>(() =>
    [
      { title: 'Most visited', tiles: this.sites(), showAll: false },
      { title: 'Bookmarks', tiles: firstBookmarks(this.state.bookmarks()), showAll: true },
    ].filter((section) => section.tiles.length > 0),
  );

  protected readonly welcome = computed(() => this.answered() && this.sections().length === 0);
  protected readonly addressKeys = computed(() => this.commands.keys('address.focus'));
  protected readonly bookmarksUrl = internalUrl('bookmarks');

  /** "Show all bookmarks" is a link, and the Bookmarks page opens the way its command opens it. */
  protected showBookmarks(event: MouseEvent): void {
    // Of the extra buttons only the middle one opens a link.
    if (event.type === 'auxclick' && event.button !== 1) {
      return;
    }
    event.preventDefault();
    this.commands.run('open.bookmarks');
  }
}
