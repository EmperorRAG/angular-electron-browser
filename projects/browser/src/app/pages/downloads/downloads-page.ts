import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { debounce, form, FormField, FormRoot } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatFormField, MatLabel, MatPrefix, MatSuffix } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatTooltip } from '@angular/material/tooltip';
import { type DownloadState, isWebAddress, quotableFileName, type TabState } from '@oriel/contract';
import { OriDisplayUrl, OriDownloadItem } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { Confirm } from '../../shared/confirm';
import { DownloadActions } from '../../shared/download-actions';
import { PageHeading } from '../../shared/page-heading';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { PageLink } from '../../shared/page-link';
import { counted, holdsEvery, searchTerms } from '../bookmarks/page-text';
import { groupByDay, startOfDay, startOfNextDay } from './download-days';
import { DOWNLOADS_CLOCK } from './downloads-clock';

/** How long typing must pause before the number of results is announced, so each key is not. */
const ANNOUNCE_AFTER_MS = 700;

const MINUTE = 60_000;

/** What a person can ask of a download through the item's own buttons: the channel, and the words of a refusal. */
const STEPS = {
  pause: { channel: 'downloads:pause', refused: 'was not paused' },
  resume: { channel: 'downloads:resume', refused: 'was not resumed' },
  cancel: { channel: 'downloads:cancel', refused: 'was not cancelled' },
  retry: { channel: 'downloads:retry', refused: 'was not started again' },
} as const;

type Step = keyof typeof STEPS;

/**
 * Where focus goes once the list shows a change the page asked for. The item swaps its buttons when its state
 * changes, and an entry that leaves the list takes its button with it: either way the button that was pressed
 * is gone, and focus with it.
 */
interface FocusWish {
  readonly ready: (downloads: readonly DownloadState[]) => boolean;
  /** Entries to try, in order: the first one on the page takes focus. */
  readonly entries: readonly string[];
  /** The first of the item's own buttons, or the entry's "Remove from list". */
  readonly part: 'action' | 'remove';
}

let pages = 0;

/**
 * The Downloads page: every download the main process lists, newest first under the day it started, with a
 * search over file names and addresses. The list belongs to the main process; the page keeps only what is typed.
 *
 * Each entry is the library's download item with a line of the page's own under it: where the file came from,
 * and "Remove from list". The entry's `li` is the list item, so the item inside gives up that role.
 *
 * A download finishing or failing is announced by the item itself, through its own status region. The page
 * keeps one item per download for as long as it is listed, so the region is there to change, and it says
 * nothing while the page is hidden behind another tab.
 */
@Component({
  selector: 'ori-downloads-page',
  imports: [
    PageHeading,
    FormField,
    FormRoot,
    MatButton,
    MatIconButton,
    MatFormField,
    MatLabel,
    MatPrefix,
    MatSuffix,
    MatInput,
    MatIcon,
    MatTooltip,
    OriDownloadItem,
    OriDisplayUrl,
    PageLink,
  ],
  templateUrl: './downloads-page.html',
  styleUrl: './downloads-page.scss',
})
export class DownloadsPage {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly actions = inject(DownloadActions);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly clock = inject(DOWNLOADS_CLOCK);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');

  private readonly searchField = viewChild<ElementRef<HTMLElement>>('searchField');

  /** Names each day's heading, so its list can point at it. */
  protected readonly uid = `ori-downloads-${++pages}`;

  protected readonly downloads = this.state.downloads;
  /** How many have ended one way or another: what "Clear finished" takes off the list. */
  protected readonly finished = computed(
    () => this.downloads().filter((download) => !isRunning(download)).length,
  );

  private readonly search = signal({ text: '' });
  /**
   * The list follows the field key by key (`controlValue`); the model behind it is held back until typing
   * pauses, and that is what the announcement of the result reads.
   */
  protected readonly searchForm = form(this.search, (path) => {
    debounce(path.text, ANNOUNCE_AFTER_MS);
  });
  /** What is being searched for, as typed. Empty when every download shows. */
  protected readonly query = computed(() => this.searchForm.text().controlValue().trim());
  protected readonly searching = computed(() => this.query() !== '');
  private readonly shown = computed(() => this.matching(this.query()));

  /** The first millisecond of the day it is. It moves on at midnight, while the page is open. */
  private readonly today = signal(startOfDay(this.clock.now()));
  protected readonly days = computed(() => groupByDay(this.shown(), this.today()));

  protected readonly summary = computed(() => this.resultOf(this.query(), this.shown().length));
  /** Said by a screen reader once typing has paused. */
  protected readonly announcement = computed(() => {
    const said = this.searchForm.text().value().trim();
    return said ? this.resultOf(said, this.matching(said).length) : '';
  });

  private readonly wish = signal<FocusWish | null>(null);

  /** Carries out the wish once the list shows the change and the page has been drawn from it. */
  private readonly focusKeeper = afterRenderEffect(() => {
    const wish = this.wish();
    if (!wish || !wish.ready(this.downloads())) {
      return;
    }
    untracked(() => {
      this.wish.set(null);
      // Only when focus went away with the button. A person who has moved on is left where they are.
      const active = this.document.activeElement;
      if (active && active !== this.document.body) {
        return;
      }
      const control = wish.entries
        .map((id) => this.control(id, wish.part))
        .find((each) => each !== null);
      (control ?? this.searchField()?.nativeElement)?.focus();
    });
  });

  /** "Today" and "Yesterday" are true until midnight: the headings are worked out again then. */
  private readonly midnight = afterNextRender(() => {
    let callOff = (): void => undefined;
    const wait = (): void => {
      const now = this.clock.now();
      // Never at once, whatever the clock says: a clock that stands still must not spin this.
      callOff = this.clock.after(Math.max(MINUTE, startOfNextDay(now) - now), () => {
        this.today.set(startOfDay(this.clock.now()));
        wait();
      });
    };
    wait();
    this.destroyRef.onDestroy(() => callOff());
  });

  protected clearSearch(): void {
    // Text that was typed a moment ago has not reached the model yet (see `searchForm`), so setting the model
    // would leave it in the field: `reset` drops it as well.
    this.searchForm.text().reset('');
    // The button that was pressed is gone with the text.
    this.searchField()?.nativeElement.focus();
  }

  /** Whether the address a download came from is one a tab can open. A page can also save what it made itself. */
  protected fromWeb(download: DownloadState): boolean {
    return isWebAddress(download.url);
  }

  /** What "Remove from list" means for this download, beyond what the button says. */
  protected removalNote(download: DownloadState): string {
    if (isRunning(download)) {
      return 'Cancels the download first';
    }
    return download.state === 'complete' ? 'The file stays on your computer' : '';
  }

  /** "Pause", "Resume", "Cancel" and "Retry": the item's own buttons. */
  protected async change(step: Step, download: DownloadState): Promise<void> {
    const { channel, refused } = STEPS[step];
    const before = download.state;
    const changed = await this.request(
      () => this.bridge.invoke(channel, { id: download.id }),
      `“${quotableFileName(download.fileName)}” ${refused}. Try again.`,
    );
    if (changed) {
      // The item draws other buttons for its new state: focus goes to the first of them.
      this.wish.set({
        ready: (list) => list.find((each) => each.id === download.id)?.state !== before,
        entries: [download.id],
        part: 'action',
      });
    }
  }

  protected open(download: DownloadState): void {
    this.actions.open(download);
  }

  protected showInFolder(download: DownloadState): void {
    void this.request(
      () => this.bridge.invoke('downloads:show', { id: download.id }),
      `“${quotableFileName(download.fileName)}” could not be shown in its folder. Try again.`,
    );
  }

  /**
   * "Remove from list". Nothing brings an entry back, so a download that is still running asks first, and is
   * cancelled before it leaves the list: the page says that it will be, whatever the main process does with a
   * running download it is asked to forget.
   */
  protected async remove(download: DownloadState): Promise<void> {
    const name = `“${quotableFileName(download.fileName)}”`;
    if (isRunning(download)) {
      const goAhead = await this.confirm.ask({
        title: 'Remove a download that has not finished?',
        message: `${name} has not finished downloading. Taking it off the list cancels the download.`,
        confirm: 'Remove',
        destructive: true,
      });
      if (!goAhead) {
        return;
      }
    }
    const entries = this.entriesAround(download.id);
    const removed = await this.request(async () => {
      // As it is now: it may have finished while the question was open.
      const current = this.downloads().find((each) => each.id === download.id);
      if (current && isRunning(current)) {
        await this.bridge.invoke('downloads:cancel', { id: download.id });
      }
      await this.bridge.invoke('downloads:remove', { id: download.id });
    }, `${name} was not removed from the list. Try again.`);
    if (removed) {
      this.wish.set({
        ready: (list) => !list.some((each) => each.id === download.id),
        entries,
        part: 'remove',
      });
      // Nothing on the page says that it went, only that it is no longer there.
      void this.announcer.announce(`${name} removed from the list`);
    }
  }

  protected async clearFinished(): Promise<void> {
    const count = this.finished();
    // The button stays focusable when there is nothing to clear, so that it can be found: a press does nothing.
    if (!count) {
      return;
    }
    const cleared = await this.request(
      () => this.bridge.invoke('downloads:clear'),
      'The finished downloads were not cleared. Try again.',
    );
    if (cleared) {
      this.notifier.show({ message: `${counted(count, 'download')} cleared from the list` });
    }
  }

  /** The downloads whose file name or address holds every word of `query`: all of them for an empty one. */
  private matching(query: string): readonly DownloadState[] {
    const terms = searchTerms(query);
    return terms.length
      ? this.downloads().filter((download) =>
          holdsEvery(`${download.fileName} ${download.url}`, terms),
        )
      : this.downloads();
  }

  private resultOf(query: string, count: number): string {
    return count
      ? `${counted(count, 'download')} ${count === 1 ? 'matches' : 'match'} “${query}”`
      : `No downloads match “${query}”`;
  }

  /** The entries after and before one of them, as the page lists them, to go to when it leaves. */
  private entriesAround(id: string): readonly string[] {
    const ids = this.days().flatMap((day) => day.downloads.map((download) => download.id));
    const at = ids.indexOf(id);
    return [ids[at + 1], ids[at - 1]].filter((each): each is string => each !== undefined);
  }

  /** Asks the main process for a change. When it refuses, says so in a notice and resolves `false`. */
  private async request(change: () => Promise<unknown>, refused: string): Promise<boolean> {
    try {
      await change();
      return true;
    } catch {
      this.notifier.show({ message: refused });
      return false;
    }
  }

  /** An entry's first button of the item (`action`) or its "Remove from list" (`remove`), if it is on the page. */
  private control(id: string, part: 'action' | 'remove'): HTMLElement | null {
    const entries = this.host.nativeElement.querySelectorAll<HTMLElement>('[data-download]');
    for (const entry of entries) {
      if (entry.dataset['download'] === id) {
        return entry.querySelector<HTMLElement>(
          part === 'remove' ? '[data-remove]' : 'ori-download-item button',
        );
      }
    }
    return null;
  }
}

/** Whether a download is still on its way: arriving, or paused. Everything else has finished, one way or another. */
function isRunning(download: DownloadState): boolean {
  return download.state === 'in-progress' || download.state === 'paused';
}
