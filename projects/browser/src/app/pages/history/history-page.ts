import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  InjectionToken,
  Injector,
  input,
  linkedSignal,
  resource,
  type ResourceStatus,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { debounce, form, FormField, FormRoot, maxLength } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatFormField, MatLabel, MatPrefix, MatSuffix } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatTooltip } from '@angular/material/tooltip';
import {
  type HistoryEntry,
  MAX_HISTORY_PAGE,
  MAX_HISTORY_QUERY_LENGTH,
  MAX_IDS,
  quotable,
  type TabState,
} from '@oriel/contract';
import { OriDisplayUrl, OriFavicon } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { Confirm } from '../../shared/confirm';
import { ListFocus } from '../../shared/list-focus';
import { PageLink } from '../../shared/page-link';
import { PageHeading } from '../../shared/page-heading';
import { today } from '../../shared/today';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { historyVersion } from './history-changes';
import { groupByDay, type VisitRow } from './history-days';

/** How long typing rests before the search runs, in milliseconds. A token, so that a spec need not wait. */
export const SEARCH_DELAY = new InjectionToken<number>('SEARCH_DELAY', { factory: () => 300 });

/** How many visits one page of history holds. */
const PAGE_SIZE = 100;
/** Space kept between what has focus and the selection bar, in CSS pixels. */
const CLEARANCE = 8;
/** How much of a page's title a question quotes. */
const QUOTED_TITLE_LENGTH = 48;
const NO_ENTRIES: readonly HistoryEntry[] = [];
const NOTHING_SELECTED: ReadonlySet<string> = new Set<string>();
const COUNT = new Intl.NumberFormat();

/** What the page asks the history for. */
interface Request {
  readonly text: string;
  /** How many visits to show. */
  readonly count: number;
  /** Which state of the history: see `historyVersion`. */
  readonly version: number;
}

/** One answer: the visits on show, and the request they answer. */
interface Listing {
  readonly text: string;
  readonly version: number;
  /** Newest first. */
  readonly entries: readonly HistoryEntry[];
  /** There are older visits that match. */
  readonly more: boolean;
}

/** The parts of a row that can take focus. */
type RowControl = 'select' | 'link' | 'remove';

function visits(count: number): string {
  return `${COUNT.format(count)} ${count === 1 ? 'visit' : 'visits'}`;
}

/** The element that scrolls the page: the nearest ancestor whose content is taller than it is. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if (
      (overflow === 'auto' || overflow === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    ) {
      return parent;
    }
  }
  return null;
}

/**
 * The History page: every visit, newest first, under a heading for each day. It can be searched, a page of a
 * hundred visits is added at a time, and visits can be removed one by one or several together.
 */
@Component({
  selector: 'ori-history-page',
  imports: [
    PageHeading,
    FormField,
    FormRoot,
    MatButton,
    MatCheckbox,
    MatFormField,
    MatIcon,
    MatIconButton,
    MatInput,
    MatLabel,
    MatPrefix,
    MatSuffix,
    MatTooltip,
    OriDisplayUrl,
    OriFavicon,
    PageLink,
    ListFocus,
  ],
  templateUrl: './history-page.html',
  styleUrl: './history-page.scss',
  host: {
    '(focusin)': 'reveal($event)',
  },
})
export class HistoryPage {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly notifier = inject(Notifier);
  private readonly confirm = inject(Confirm);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly delay = inject(SEARCH_DELAY);

  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');

  private readonly checkboxes = viewChildren(MatCheckbox);
  private readonly links = viewChildren(PageLink, { read: ElementRef<HTMLElement> });
  private readonly removeButtons = viewChildren('remove', { read: ElementRef<HTMLElement> });
  private readonly selectionBar = viewChild.required<ElementRef<HTMLElement>>('selectionBar');

  private readonly inPrivate = computed(() => this.state.window().private);
  private readonly active = computed(() => this.state.activeId() === this.tab().id);
  private readonly version = historyVersion(this.active);

  private readonly search = signal({ text: '' });
  protected readonly searchForm = form(
    this.search,
    (path) => {
      debounce(path.text, this.delay);
      maxLength(path.text, MAX_HISTORY_QUERY_LENGTH);
    },
    // Enter searches at once: submitting hands over what was typed without waiting for the pause.
    { submission: { action: async () => undefined } },
  );
  /** There is text in the field right now, whether or not the search has caught up with it. */
  protected readonly typed = computed(() => this.searchForm.text().controlValue() !== '');

  /** The words being searched for: what was typed, once typing has paused. */
  private readonly query = computed(() =>
    this.search().text.trim().slice(0, MAX_HISTORY_QUERY_LENGTH),
  );
  /** How many visits to show. "Load more" adds a page; a new search starts again with one. */
  private readonly count = linkedSignal({ source: this.query, computation: () => PAGE_SIZE });

  private readonly request = resource({
    params: (): Request | undefined => {
      const version = this.version();
      return version === undefined
        ? undefined
        : { text: this.query(), count: this.count(), version };
    },
    loader: ({ params, abortSignal }) => this.load(params, abortSignal),
  });

  /**
   * The visits on show: the last answer, which stays while the next one is on its way, so that the list does
   * not blink and keeps its place. Removing visits takes them out here at once; the answer that follows agrees.
   */
  private readonly listing = linkedSignal<Listing | undefined, Listing | undefined>({
    source: () => (this.request.hasValue() ? this.request.value() : undefined),
    computation: (fresh, previous) => fresh ?? previous?.value,
  });
  private readonly entries = computed(() => this.listing()?.entries ?? NO_ENTRIES);
  /** The ids of the visits on show, in order: where focus goes from one that another window removes. */
  protected readonly listed = computed(() => this.entries().map((entry) => entry.id));

  /** The first millisecond of the day it is. It moves on at midnight, while the page is open. */
  private readonly today = today();
  protected readonly days = computed(() => groupByDay(this.entries(), this.today()));
  protected readonly more = computed(() => this.listing()?.more ?? false);
  protected readonly loading = computed(() => this.request.isLoading());
  /** The first answer is still on its way: there is nothing to show yet. */
  protected readonly waiting = computed(() => !this.listing() && !this.failed());
  /**
   * The last request failed. It stays so while "Try again" is at work, so that the button does not vanish
   * from under the person who pressed it.
   */
  protected readonly failed = linkedSignal<ResourceStatus, boolean>({
    source: this.request.status,
    computation: (status, previous) =>
      status === 'error' || (status === 'reloading' && previous?.value === true),
  });

  /** What there is to say about the list as a whole: how a search went, or why the list is empty. */
  protected readonly message = computed(() => {
    const listing = this.listing();
    if (!listing) {
      return '';
    }
    const found = listing.entries.length;
    if (listing.text) {
      if (!found) {
        return `No history matches “${listing.text}”`;
      }
      const results = `${found === 1 ? 'result' : 'results'} for “${listing.text}”`;
      return listing.more
        ? `More than ${COUNT.format(found)} ${results}`
        : `${COUNT.format(found)} ${results}`;
    }
    if (found) {
      return '';
    }
    return this.inPrivate()
      ? 'Oriel keeps no history in a private window'
      : 'Pages you visit appear here';
  });
  /** The message stands in for the list. */
  protected readonly empty = computed(() => this.message() !== '' && this.entries().length === 0);

  /**
   * What a screen reader hears when "Load more" has added rows. It is emptied while a request runs, so that
   * the same words are heard again the next time.
   */
  protected readonly added = linkedSignal<
    { readonly listing: Listing | undefined; readonly loading: boolean },
    string
  >({
    source: () => ({ listing: this.listing(), loading: this.loading() }),
    computation: (now, previous) => {
      const before = previous?.source.listing;
      const after = now.listing;
      if (now.loading || !previous || !before || !after) {
        return '';
      }
      if (before === after) {
        return previous.value;
      }
      const grown = after.entries.length - before.entries.length;
      return after.text === before.text && after.version === before.version && grown > 0
        ? `${visits(grown)} added to the list`
        : '';
    },
  });

  /** The ids of the visits that are ticked. A visit that leaves the list leaves the selection with it. */
  protected readonly selected = linkedSignal<readonly HistoryEntry[], ReadonlySet<string>>({
    source: this.entries,
    computation: (entries, previous) => {
      const kept = previous?.value;
      return kept?.size
        ? new Set(entries.filter((entry) => kept.has(entry.id)).map((entry) => entry.id))
        : NOTHING_SELECTED;
    },
  });
  protected readonly selectedLabel = computed(() => {
    const count = this.selected().size;
    return count ? `${COUNT.format(count)} selected` : '';
  });

  /**
   * How many rows there were when "Load more" or "Try again" was pressed. If the button is gone once the
   * answer is in, focus goes to the first row that arrived instead of being lost.
   */
  private readonly arrivals = signal<number | null>(null);
  private readonly followArrivals = afterRenderEffect(() => {
    const from = this.arrivals();
    if (from === null || this.loading()) {
      return;
    }
    untracked(() => {
      this.arrivals.set(null);
      if (!this.more() && !this.failed()) {
        this.focusRow(from, 'link');
      }
    });
  });

  /** The selection bar has just appeared, perhaps over the very row that was ticked. */
  private readonly clearNewBar = afterRenderEffect(() => {
    const focused = this.document.activeElement;
    if (this.selected().size > 0 && focused instanceof HTMLElement) {
      this.clearOfBar(focused);
    }
  });

  protected clearData(): void {
    this.commands.run('data.clear');
  }

  protected clearSearch(): void {
    // A reset also drops text that is still waiting for typing to pause; setting the model would leave it
    // to arrive afterwards and search for what was just cleared.
    this.searchForm.text().reset('');
    this.searchForm.text().focusBoundControl();
  }

  protected loadMore(): void {
    if (!this.loading()) {
      this.arrivals.set(this.entries().length);
      this.count.update((count) => count + PAGE_SIZE);
    }
  }

  protected retry(): void {
    if (!this.loading()) {
      this.arrivals.set(this.entries().length);
      this.request.reload();
    }
  }

  protected select(id: string, checked: boolean): void {
    this.selected.update((ids) => {
      const next = new Set(ids);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  protected cancelSelection(): void {
    const first = this.entries().findIndex((entry) => this.selected().has(entry.id));
    this.selected.set(NOTHING_SELECTED);
    // The bar is about to go, and its buttons with it: focus goes back to the first row that was ticked.
    this.focusRow(first, 'select');
  }

  protected removeOne(visit: VisitRow): void {
    void this.remove(
      [visit.id],
      'Remove this visit from history?',
      // The page chose its title: quoted, it is cut short and cannot end the quotation itself.
      `“${quotable(visit.title, QUOTED_TITLE_LENGTH)}” will be removed. This can’t be undone.`,
      { index: visit.index, control: 'remove' },
    );
  }

  protected removeSelected(): void {
    const ids = [...this.selected()];
    const first = this.entries().findIndex((entry) => this.selected().has(entry.id));
    void this.remove(ids, `Remove ${visits(ids.length)} from history?`, 'This can’t be undone.', {
      index: first,
      control: 'select',
    });
  }

  /**
   * Keeps what takes focus clear of the selection bar, which lies over the bottom of the page (WCAG 2.4.11).
   * The browser brings a newly focused element into view once the event is over, so the check waits a render.
   */
  protected reveal(event: FocusEvent): void {
    const target = event.target;
    if (this.selected().size > 0 && target instanceof HTMLElement) {
      afterNextRender({ read: () => this.clearOfBar(target) }, { injector: this.injector });
    }
  }

  /** Asks for the visits a request names, a page at a time. */
  private async load({ text, count, version }: Request, abort: AbortSignal): Promise<Listing> {
    const shown = untracked(this.listing);
    // "Load more" needs only the page after the rows on show. Anything else starts from the newest visit.
    const kept =
      shown?.text === text &&
      shown.version === version &&
      shown.more &&
      shown.entries.length < count
        ? shown.entries
        : NO_ENTRIES;
    let entries = kept;
    let more = true;
    while (more && entries.length < count && !abort.aborted) {
      // The next page comes after the last visit on show: its time and its id, because several visits can
      // share a millisecond, and a time alone would pass over the ones that share the last one's.
      const last = entries.at(-1);
      const page = await this.bridge.invoke('history:query', {
        text,
        limit: Math.min(count - entries.length, MAX_HISTORY_PAGE),
        ...(last ? { after: { visitedAt: last.visitedAt, id: last.id } } : {}),
      });
      entries = [...entries, ...page.entries];
      // An empty page that says there is more would keep this going for ever.
      more = page.more && page.entries.length > 0;
    }
    return { text, version, entries, more };
  }

  /** Removes visits once the person has agreed, says so, and puts focus on a row next to where they were. */
  private async remove(
    ids: readonly string[],
    title: string,
    message: string,
    next: { readonly index: number; readonly control: RowControl },
  ): Promise<void> {
    const agreed = await this.confirm.ask({ title, message, confirm: 'Remove', destructive: true });
    if (!agreed) {
      return;
    }
    try {
      for (let start = 0; start < ids.length; start += MAX_IDS) {
        await this.bridge.invoke('history:remove', { ids: ids.slice(start, start + MAX_IDS) });
      }
    } catch {
      this.notifier.show({
        message: `${visits(ids.length)} could not be removed from history. Try again.`,
      });
      return;
    }
    const gone = new Set(ids);
    this.listing.update(
      (listing) =>
        listing && {
          ...listing,
          entries: listing.entries.filter((entry) => !gone.has(entry.id)),
        },
    );
    this.notifier.show({ message: `${visits(ids.length)} removed from history` });
    afterNextRender(() => this.focusRow(next.index, next.control), { injector: this.injector });
  }

  /**
   * Puts focus on a control of the row at `index`, or of the last row when the list has become shorter than
   * that, or in the search field when no row is left. Focus the person has taken elsewhere is left alone.
   */
  private focusRow(index: number, control: RowControl): void {
    const focused = this.document.activeElement;
    if (focused && focused !== this.document.body && !this.host.nativeElement.contains(focused)) {
      return;
    }
    const at = Math.min(index, this.checkboxes().length - 1);
    if (at < 0) {
      this.searchForm.text().focusBoundControl();
    } else if (control === 'select') {
      this.checkboxes()[at]?.focus();
    } else {
      const controls = control === 'link' ? this.links() : this.removeButtons();
      controls[at]?.nativeElement.focus();
    }
  }

  /** Scrolls the page just far enough for `element`, one of the page's own, to stand clear above the bar. */
  private clearOfBar(element: HTMLElement): void {
    const bar = this.selectionBar().nativeElement;
    if (!this.host.nativeElement.contains(element) || bar.contains(element)) {
      return;
    }
    const hidden =
      element.getBoundingClientRect().bottom + CLEARANCE - bar.getBoundingClientRect().top;
    if (hidden > 0 && bar.offsetHeight > 0) {
      // Rectangles are measured as drawn; the page scrolls in its own pixels, which the tab's zoom scales.
      scrollerOf(bar)?.scrollBy({ top: hidden / (this.tab().zoomPercent / 100) });
    }
  }
}
