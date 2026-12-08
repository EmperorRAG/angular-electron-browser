import {
  afterRenderEffect,
  booleanAttribute,
  Component,
  computed,
  ElementRef,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Tab, TabList, Tabs } from '@angular/aria/tabs';
import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatContextMenuTrigger, MatMenu, MatMenuContent, MatMenuItem } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { OriFavicon } from '../favicon/favicon';
import { OriTabData, OriTabMove } from '../models';
import { OriDisplayUrl } from '../pipes/display-url';
import { OriKeys } from '../shortcut/keys-pipe';
import { OriShortcut, OriShortcutScope } from '../shortcut/shortcut';

/** Spoken name of a tab: the visible title first (WCAG 2.5.3), then every state that is otherwise only visual. */
export function tabAccessibleName(tab: OriTabData): string {
  const states = [
    tab.pinned && 'pinned',
    tab.loading && 'loading',
    tab.crashed && 'page crashed',
    tab.audible && (tab.muted ? 'muted' : 'playing audio'),
  ].filter(Boolean);
  return [tab.title.trim() || 'Untitled', ...states].join(', ');
}

/**
 * The row of browser tabs. Data in (`tabs`, `selected`), intent out (`closeTab`, `moveTab`, …) — the shell
 * owns tab state. Built on Angular Aria `ngTabs`/`ngTabList`/`ngTab` (WAI-ARIA 1.2 tabs pattern, roving focus)
 * and CDK drag and drop.
 *
 * WAI-ARIA 1.2: `tab` has presentational children and `tablist` may own only tabs, so close buttons are not
 * inside the tablist. They are siblings placed over each tab with CSS anchor positioning, reachable by
 * pointer, voice control and screen-reader browse mode; keyboard users close with Delete or Mod+W.
 */
@Component({
  selector: 'ori-tab-strip',
  imports: [
    Tabs,
    TabList,
    Tab,
    CdkDropList,
    CdkDrag,
    MatIconButton,
    MatIcon,
    MatTooltip,
    MatContextMenuTrigger,
    MatMenu,
    MatMenuContent,
    MatMenuItem,
    MatDivider,
    OriFavicon,
    OriShortcut,
    OriKeys,
    OriDisplayUrl,
  ],
  templateUrl: './tab-strip.html',
  styleUrl: './tab-strip.scss',
  host: {
    class: 'ori-tab-strip',
    '[class.ori-tab-strip--drag-region]': 'dragRegion()',
  },
})
export class OriTabStrip {
  readonly tabs = input.required<readonly OriTabData[]>();
  /** Id of the active tab. Two-way: `[(selected)]="activeTabId"`. */
  readonly selected = model<string | undefined>(undefined);
  /** Accessible name of the tablist. */
  readonly label = input('Open tabs');
  /** Listen for Mod+T / Mod+W here. Turn off when the shell already handles them (e.g. Electron accelerators). */
  readonly shortcuts = input(true, { transform: booleanAttribute });
  /** Frameless Electron windows: let empty strip space drag the window (`app-region: drag`). */
  readonly dragRegion = input(false, { transform: booleanAttribute });

  readonly closeTab = output<string>();
  readonly newTab = output<void>();
  readonly moveTab = output<OriTabMove>();
  readonly togglePinned = output<string>();
  readonly toggleMuted = output<string>();
  readonly duplicateTab = output<string>();

  protected readonly shortcutScope = computed<OriShortcutScope>(() => (this.shortcuts() ? 'global' : 'none'));

  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly tabRefs = viewChildren(Tab);
  /** Index whose neighbour should receive focus once the shell has removed a closed tab. */
  private readonly refocus = signal<{ index: number; count: number } | null>(null);

  // WCAG 2.4.3: closing the focused tab must not drop focus to <body>. After the shell re-renders the strip,
  // move focus to the tab now at that position (or the new last tab).
  private readonly keepFocusInStrip = afterRenderEffect(() => {
    const pending = this.refocus();
    const tabs = this.tabRefs();
    if (!pending || tabs.length >= pending.count) {
      return; // nothing closed yet — wait for the shell to remove the tab
    }
    const bar = untracked(this.bar).nativeElement;
    const active = bar.ownerDocument.activeElement;
    if (active === bar.ownerDocument.body || bar.contains(active)) {
      tabs[Math.min(pending.index, tabs.length - 1)]?.element.focus();
    }
    this.refocus.set(null);
  });

  /** The tab a move was asked for and the place it had then, until the shell has moved it. */
  private readonly moved = signal<{ id: string; index: number } | null>(null);

  // WCAG 2.4.3 for a move as well. When the shell puts a tab somewhere else, the tab's element may be taken out
  // and put back in, and focus drops to <body> with it: the next key press would go nowhere. Once the strip
  // shows the tab at its new place, focus goes to it.
  private readonly keepFocusOnMovedTab = afterRenderEffect(() => {
    const pending = this.moved();
    const index = this.tabs().findIndex((tab) => tab.id === pending?.id);
    if (!pending || index === pending.index) {
      return; // nothing moved yet — wait for the shell
    }
    const tab = this.tabRefs().find((ref) => ref.value() === pending.id)?.element;
    const bar = untracked(this.bar).nativeElement;
    const active = bar.ownerDocument.activeElement;
    // Not when the person has gone elsewhere meanwhile. The tab's own menu, still closing, is not elsewhere.
    if (active === bar.ownerDocument.body || bar.contains(active) || active?.closest('.ori-tab-menu')) {
      tab?.focus();
    }
    this.moved.set(null);
  });

  protected readonly view = computed(() => {
    const tabs = this.tabs();
    return tabs.map((tab, index) => ({
      tab,
      index,
      title: tab.title.trim() || 'Untitled',
      name: tabAccessibleName(tab),
      anchor: `--ori-tab-${index}`,
      first: index === 0,
      last: index === tabs.length - 1,
    }));
  });

  protected drop(event: CdkDragDrop<readonly OriTabData[], readonly OriTabData[], OriTabData>): void {
    if (event.previousIndex !== event.currentIndex) {
      this.moveTab.emit({ id: event.item.data.id, toIndex: event.currentIndex });
    }
  }

  protected closeSelected(): void {
    const id = this.selected();
    if (id) {
      this.close(id);
    }
  }

  protected close(id: string): void {
    this.refocus.set({ index: this.tabs().findIndex((tab) => tab.id === id), count: this.tabs().length });
    this.closeTab.emit(id);
  }

  protected move(id: string, toIndex: number): void {
    if (toIndex >= 0 && toIndex < this.tabs().length) {
      this.moved.set({ id, index: this.tabs().findIndex((tab) => tab.id === id) });
      this.moveTab.emit({ id, toIndex });
    }
  }

  /**
   * Focus that lands elsewhere in the strip is where the person is now. A move that was asked for and never
   * made (the shell may refuse one) must not bring focus back to its tab later.
   */
  protected forgetMove(event: FocusEvent): void {
    const pending = this.moved();
    if (pending && this.tabRefs().find((ref) => ref.value() === pending.id)?.element !== event.target) {
      this.moved.set(null);
    }
  }

  /** Keyboard equivalents for pointer-only gestures (WCAG 2.1.1 and 2.5.7). Arrows/Home/End belong to ngTabList. */
  protected onTabKeydown(event: KeyboardEvent, id: string, index: number): void {
    if (event.key === 'Delete' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      this.close(id);
    } else if (event.ctrlKey && event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault();
      this.move(id, index + (event.key === 'PageUp' ? -1 : 1));
    }
  }
}
