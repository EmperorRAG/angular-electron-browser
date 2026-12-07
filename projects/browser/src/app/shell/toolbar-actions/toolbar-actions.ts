import { Toolbar } from '@angular/aria/toolbar';
import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { BrowserState } from '../../state/browser-state';
import { PromptView } from '../../state/prompt-view';
import { BlockedPopups } from './blocked-popups/blocked-popups';
import { BookmarkStar } from './bookmark-star/bookmark-star';
import { announceDownloads } from './downloads/download-news';
import { DownloadsAction } from './downloads/downloads';
import { type ActionsWanted, fitActions } from './fit';
import { OrielMenu } from './oriel-menu/oriel-menu';
import { PrivateLabel } from './private-label/private-label';
import { WaitingQuestion } from './waiting-question/waiting-question';
import { ZoomAction } from './zoom/zoom';

/**
 * What every overlay of the CDK is drawn in: menus, popups, dialogs. Most panes are in the overlay container, but
 * a select panel is a popover put right after its field, so the pane is what they all have in common.
 */
const OVERLAYS = '.cdk-overlay-pane';

/** The nearest action that is still there: the next one first, then the one before. */
function neighbourOf(
  gone: HTMLElement,
  before: readonly HTMLElement[],
  now: readonly HTMLElement[],
): HTMLElement | undefined {
  const at = before.indexOf(gone);
  const still = (action: HTMLElement): boolean => now.includes(action);
  return (
    before.slice(at + 1).find(still) ??
    before.slice(0, Math.max(at, 0)).reverse().find(still) ??
    now.at(-1)
  );
}

/**
 * The actions at the end of the navigation toolbar, each shown only while it applies: a waiting question,
 * blocked pop-ups, the zoom, the bookmark star, the downloads, the private window's label and, always last,
 * the Oriel menu. They form one toolbar: one Tab stop, arrow keys between the actions.
 *
 * Two things here are about actions that come and go:
 * - A narrow window cannot hold them all beside the address bar; `fitActions` says which make room.
 * - An action can disappear while it has keyboard focus (the last blocked pop-up was opened, the zoom went back
 *   to 100%). Focus then moves to a neighbour instead of falling to the document, and the toolbar keeps a Tab
 *   stop.
 */
@Component({
  selector: 'ori-toolbar-actions',
  imports: [
    BlockedPopups,
    BookmarkStar,
    DownloadsAction,
    OrielMenu,
    PrivateLabel,
    WaitingQuestion,
    ZoomAction,
  ],
  templateUrl: './toolbar-actions.html',
  styleUrl: './toolbar-actions.scss',
  hostDirectives: [Toolbar],
  host: {
    'aria-label': 'Browser actions',
    '(focusin)': 'onFocusIn($event)',
    '(focusout)': 'onFocusOut()',
  },
})
export class ToolbarActions {
  protected readonly state = inject(BrowserState);
  protected readonly prompts = inject(PromptView);
  private readonly toolbar = inject(Toolbar);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly tab = this.state.activeTab;
  /** The popup of the zoom or of the downloads is open: its button stays for as long. */
  protected readonly zoomShowing = signal(false);
  protected readonly downloadsShowing = signal(false);
  /** Here, and not in the Downloads button: that button makes room in a narrow window, and the news must not. */
  private readonly downloadNews = announceDownloads(this.downloadsShowing);

  /** The width the address bar and the actions share, or `null` while it is not known. */
  private readonly room = signal<number | null>(null);

  private readonly wanted = computed<ActionsWanted>(() => {
    const tab = this.tab();
    return {
      question: this.prompts.waiting() !== null,
      popups: (tab?.blockedPopups ?? 0) > 0,
      zoom: tab !== undefined && (tab.zoomPercent !== 100 || this.zoomShowing()),
      star: tab?.content.kind === 'web',
      downloads: this.state.downloads().length > 0 || this.downloadsShowing(),
      private: this.state.window().private,
    };
  });

  protected readonly fit = computed(() =>
    fitActions(this.wanted(), this.room(), {
      zoom: this.zoomShowing(),
      downloads: this.downloadsShowing(),
    }),
  );

  /** The action that has keyboard focus, or whose menu or popup has it. */
  private held: HTMLElement | null = null;
  /** The actions as they were last drawn, in order: where to look for the neighbour of one that has gone. */
  private drawn: readonly HTMLElement[] = [];

  // The navigation toolbar puts the address bar in one box and these actions in the next. Their widths together
  // are the room the two share, however it is divided right now.
  private readonly measuring = afterNextRender(() => {
    const end = this.host.parentElement;
    const address = end?.previousElementSibling;
    if (!end || !address) {
      return;
    }
    const measure = (): void => {
      const width = address.getBoundingClientRect().width + end.getBoundingClientRect().width;
      this.room.set(width > 0 ? Math.floor(width) : null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(address);
    observer.observe(end);
    this.destroyRef.onDestroy(() => observer.disconnect());
    measure();
  });

  private readonly settling = afterRenderEffect(() => {
    this.toolbar._itemPatterns(); // read to run again whenever an action comes or goes
    untracked(() => this.settle());
  });

  protected onFocusIn(event: FocusEvent): void {
    this.held = this.actions().find((action) => action === event.target) ?? null;
  }

  protected onFocusOut(): void {
    const left = this.held;
    if (!left) {
      return;
    }
    // Decided once the event is over. A browser sends this event also while it takes a focused element out of
    // the document, and `settle` still has to find out which action that was.
    queueMicrotask(() => {
      const active = this.document.activeElement;
      // The action keeps its claim while the window is in the background and while its own popup has focus.
      if (this.held === left && active !== left && !active?.closest(OVERLAYS)) {
        this.held = null;
      }
    });
  }

  private actions(): HTMLElement[] {
    return this.toolbar._itemPatterns().flatMap((item) => item.element() ?? []);
  }

  /**
   * Runs after every render that added or removed an action.
   *
   * Angular Aria's toolbar gives its one Tab stop to the action that was used last. When that action goes, it
   * names no other, so the toolbar can no longer be reached with Tab, and focus that was on the action falls
   * to the document. Its public API has nothing to put this right; `_pattern` and `_itemPatterns` are typed
   * members of the directive, and the spec fails if they stop doing this.
   */
  private settle(): void {
    const items = this.toolbar._itemPatterns();
    const actions = this.actions();
    const gone = this.held;
    if (gone && !actions.includes(gone)) {
      this.held = null;
      const active = this.document.activeElement;
      if (!active || active === this.document.body || active === gone) {
        neighbourOf(gone, this.drawn, actions)?.focus();
      }
    }
    const pattern = this.toolbar._pattern;
    const tabStop = pattern.activeItem();
    if (!tabStop || !items.includes(tabStop)) {
      pattern.setDefaultState();
    }
    this.drawn = actions;
  }
}
