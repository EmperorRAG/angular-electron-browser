import { Component, computed, linkedSignal, signal } from '@angular/core';
import { Toolbar } from '@angular/aria/toolbar';
import { form, FormField } from '@angular/forms/signals';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatDivider } from '@angular/material/divider';
import {
  OriBookmark,
  OriBookmarkBar,
  OriFindBar,
  OriKeys,
  OriNavToolbar,
  OriOmnibox,
  OriPermissionDecision,
  OriPermissionPrompt,
  OriSecurityState,
  OriShortcut,
  OriSuggestion,
  OriTabData,
  OriTabMove,
  OriTabStrip,
  OriToolbarAction,
} from 'oriel-ui';
import { BOOKMARKS, HISTORY, searchSuggestion, TABS } from './fixtures';

function moveItem<T extends { id: string }>(items: readonly T[], { id, toIndex }: OriTabMove): T[] {
  const next = items.filter((item) => item.id !== id);
  next.splice(toIndex, 0, items.find((item) => item.id === id)!);
  return next;
}

@Component({
  selector: 'ori-demo-tab-strip',
  imports: [OriTabStrip],
  template: `
    <ori-tab-strip
      [tabs]="tabs()"
      [(selected)]="selected"
      (closeTab)="close($event)"
      (newTab)="add()"
      (moveTab)="tabs.set(move(tabs(), $event))"
      (togglePinned)="patch($event, (tab) => ({ pinned: !tab.pinned }))"
      (toggleMuted)="patch($event, (tab) => ({ muted: !tab.muted }))"
      (duplicateTab)="duplicate($event)"
    />
  `,
})
export class TabStripDemo {
  protected readonly tabs = signal<readonly OriTabData[]>(TABS);
  protected readonly selected = signal<string | undefined>('notes');
  protected readonly move = moveItem;
  private count = 0;

  protected close(id: string): void {
    const tabs = this.tabs();
    const index = tabs.findIndex((tab) => tab.id === id);
    const rest = tabs.filter((tab) => tab.id !== id);
    this.tabs.set(rest);
    if (this.selected() === id) {
      this.selected.set(rest[Math.min(index, rest.length - 1)]?.id);
    }
  }

  protected add(): void {
    const id = `new-${++this.count}`;
    this.tabs.update((tabs) => [...tabs, { id, title: 'New tab', url: 'oriel://newtab' }]);
    this.selected.set(id);
  }

  protected duplicate(id: string): void {
    const tab = this.tabs().find((candidate) => candidate.id === id);
    if (tab) {
      const copy = { ...tab, id: `${tab.id}-copy-${++this.count}`, pinned: false };
      this.tabs.update((tabs) => [...tabs, copy]);
    }
  }

  protected patch(id: string, change: (tab: OriTabData) => Partial<OriTabData>): void {
    this.tabs.update((tabs) => tabs.map((tab) => (tab.id === id ? { ...tab, ...change(tab) } : tab)));
  }
}

@Component({
  selector: 'ori-demo-omnibox',
  imports: [OriOmnibox, FormField],
  template: `
    <div class="stack">
      <ori-omnibox
        [url]="url()"
        [suggestions]="suggestions()"
        [formField]="addressForm"
        (navigate)="go($event)"
        (switchTab)="switchTo($event)"
      />
      <ori-omnibox url="http://radio.example/live" security="insecure" />
      <p class="caption" role="status">{{ status() }}</p>
    </div>
  `,
  styles: `
    .stack { display: flex; flex-direction: column; gap: 16px; padding: 16px; max-width: 640px; }
    .caption { margin: 0; min-height: 20px; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class OmniboxDemo {
  protected readonly url = signal('https://docs.example/guide/signals');
  /** What is typed: a Signal Forms model, emptied when the page changes. */
  protected readonly query = linkedSignal({ source: this.url, computation: () => '' });
  protected readonly addressForm = form(this.query);
  protected readonly status = signal('Type “sig” or “tide”, then use ↓ and Enter.');
  /**
   * Suggestions derive from the query — no subscriptions, no manual change detection. The other open tabs come
   * first, as "Switch to tab", and take the place of their pages in the history.
   */
  protected readonly suggestions = computed<readonly OriSuggestion[]>(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return [];
    const matching = (item: { title: string; url: string }) => `${item.title} ${item.url}`.toLowerCase().includes(q);
    const tabs: OriSuggestion[] = TABS.filter((tab) => tab.url !== this.url() && matching(tab)).map((tab) => ({
      id: `tab-${tab.id}`,
      kind: 'tab',
      title: tab.title,
      url: tab.url,
      tabId: tab.id,
    }));
    const open = new Set(tabs.map((tab) => tab.url));
    const pages = HISTORY.filter((item) => matching(item) && !open.has(item.url));
    return [searchSuggestion(this.query().trim()), ...tabs, ...pages].slice(0, 6);
  });

  protected go(target: string): void {
    this.status.set(`Navigate to: ${target}`);
    this.url.set(target.includes('://') ? target : `https://search.example/?q=${encodeURIComponent(target)}`);
  }

  protected switchTo(id: string): void {
    const tab = TABS.find((each) => each.id === id);
    if (tab) {
      this.status.set(`Switch to tab: ${tab.title}`);
      this.url.set(tab.url);
    }
  }
}

@Component({
  selector: 'ori-demo-nav-toolbar',
  imports: [OriNavToolbar, OriOmnibox, Toolbar, OriToolbarAction, MatIconButton, MatIcon],
  template: `
    <ori-nav-toolbar
      [canGoBack]="true"
      [canGoForward]="false"
      [loading]="loading()"
      [progress]="progress()"
      (reload)="startLoading()"
      (stop)="loading.set(false)"
    >
      <ori-omnibox url="https://tides.example/za/hout-bay" />
      <div oriToolbarEnd ngToolbar aria-label="Browser actions">
        <button matIconButton type="button" oriToolbarAction="Downloads">
          <mat-icon svgIcon="ori:download" aria-hidden="true" />
        </button>
        <button matIconButton type="button" oriToolbarAction="Extensions">
          <mat-icon svgIcon="ori:extension" aria-hidden="true" />
        </button>
        <button matIconButton type="button" oriToolbarAction="Menu">
          <mat-icon svgIcon="ori:more_vert" aria-hidden="true" />
        </button>
      </div>
    </ori-nav-toolbar>
  `,
})
export class NavToolbarDemo {
  protected readonly loading = signal(true);
  protected readonly progress = signal<number | null>(42);

  protected startLoading(): void {
    this.loading.set(true);
    this.progress.set(null);
  }
}

@Component({
  selector: 'ori-demo-bookmark-bar',
  imports: [OriBookmarkBar],
  template: `
    <ori-bookmark-bar [bookmarks]="bookmarks" (openBookmark)="opened.set($event.title)" />
    <p class="caption">In a narrow window, what does not fit is in “All bookmarks”:</p>
    <ori-bookmark-bar class="narrow" label="Bookmarks in a narrow window" [bookmarks]="bookmarks" (openBookmark)="opened.set($event.title)" />
    <p class="caption" role="status">{{ opened() ? 'Opened: ' + opened() : 'Arrow keys move between bookmarks.' }}</p>
  `,
  styles: `
    .caption { margin: 8px 16px; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
    .narrow { max-width: 480px; }
  `,
})
export class BookmarkBarDemo {
  protected readonly bookmarks: readonly OriBookmark[] = BOOKMARKS;
  protected readonly opened = signal('');
}

const PAGE_TEXT =
  'Tide tables for Hout Bay. High tide 06:42, low tide 12:58. Spring tides follow the full moon; ' +
  'the next spring tide is on Thursday. Tide heights are given in metres above chart datum.';

@Component({
  selector: 'ori-demo-find-bar',
  imports: [OriFindBar, FormField],
  template: `
    <div class="frame">
      <ori-find-bar
        [formField]="findForm"
        [activeMatch]="active()"
        [totalMatches]="total()"
        [autoFocus]="false"
        (next)="step(1)"
        (previous)="step(-1)"
        (closed)="query.set('')"
      />
    </div>
  `,
  styles: `.frame { display: flex; justify-content: flex-end; padding: 16px; }`,
})
export class FindBarDemo {
  protected readonly query = signal('tide');
  /** The bar is a Signal Forms control: the form owns its text. */
  protected readonly findForm = form(this.query);
  private readonly index = signal(0);
  protected readonly total = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? PAGE_TEXT.toLowerCase().split(q).length - 1 : 0;
  });
  protected readonly active = computed(() => (this.total() ? (this.index() % this.total()) + 1 : 0));

  protected step(direction: 1 | -1): void {
    this.index.update((i) => (i + direction + this.total()) % Math.max(this.total(), 1));
  }
}

@Component({
  selector: 'ori-demo-permission-prompt',
  imports: [OriPermissionPrompt],
  template: `
    <div class="frame">
      <ori-permission-prompt
        origin="https://meet.example"
        permission="camera"
        (decided)="decided($event)"
        (dismissed)="status.set('Dismissed — the site can ask again.')"
      />
      <p class="caption" role="status">{{ status() }}</p>
    </div>
  `,
  styles: `
    .frame { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .caption { margin: 0; min-height: 20px; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class PermissionPromptDemo {
  protected readonly status = signal('');

  protected decided({ allow, remember }: OriPermissionDecision): void {
    this.status.set(`${allow ? 'Allowed' : 'Blocked'}${remember ? ', remembered' : ' for this visit'}.`);
  }
}

/** The whole shell: tabs, navigation, omnibox, actions, bookmarks — composed only from Oriel parts. */
@Component({
  selector: 'ori-demo-browser-chrome',
  imports: [
    OriTabStrip,
    OriNavToolbar,
    OriOmnibox,
    OriBookmarkBar,
    OriPermissionPrompt,
    OriFindBar,
    OriToolbarAction,
    OriShortcut,
    OriKeys,
    FormField,
    Toolbar,
    MatIconButton,
    MatIcon,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger,
    MatDivider,
  ],
  template: `
    <div class="chrome">
      <ori-tab-strip
        [tabs]="tabs()"
        [(selected)]="selected"
        [shortcuts]="false"
        (closeTab)="close($event)"
        (moveTab)="tabs.set(move(tabs(), $event))"
      />
      <ori-nav-toolbar [canGoBack]="true" [loading]="active()?.loading ?? false">
        <ori-omnibox
          [url]="active()?.url ?? ''"
          [security]="security()"
          [suggestions]="suggestions()"
          [formField]="addressForm"
        />
        <div oriToolbarEnd ngToolbar aria-label="Browser actions">
          <button matIconButton type="button" oriToolbarAction="Find in page" actionShortcut="Mod+F" (click)="findOpen.set(!findOpen())">
            <mat-icon svgIcon="ori:search" aria-hidden="true" />
          </button>
          <button matIconButton type="button" oriToolbarAction="Downloads">
            <mat-icon svgIcon="ori:download" aria-hidden="true" />
          </button>
          <button matIconButton type="button" oriToolbarAction="Menu" [matMenuTriggerFor]="appMenu">
            <mat-icon svgIcon="ori:more_vert" aria-hidden="true" />
          </button>
        </div>
      </ori-nav-toolbar>
      <ori-bookmark-bar [bookmarks]="bookmarks" />
      <div class="page" role="region" aria-label="Page content">
        <div class="page__placeholder">{{ active()?.title }}</div>
        @if (findOpen()) {
          <ori-find-bar class="page__find" [totalMatches]="3" [activeMatch]="1" value="tide" [autoFocus]="false" (closed)="findOpen.set(false)" />
        }
        <ori-permission-prompt class="page__prompt" origin="https://tides.example" permission="location" />
      </div>
    </div>

    <mat-menu #appMenu="matMenu">
      <button mat-menu-item type="button" [oriShortcut]="'Mod+T'" oriShortcutScope="none">
        <mat-icon svgIcon="ori:tab" aria-hidden="true" /><span>New tab</span>
        <kbd class="ori-menu-shortcut" aria-hidden="true">{{ 'Mod+T' | oriKeys }}</kbd>
      </button>
      <button mat-menu-item type="button" [oriShortcut]="'Mod+H'" oriShortcutScope="none">
        <mat-icon svgIcon="ori:history" aria-hidden="true" /><span>History</span>
        <kbd class="ori-menu-shortcut" aria-hidden="true">{{ 'Mod+H' | oriKeys }}</kbd>
      </button>
      <mat-divider />
      <button mat-menu-item type="button">
        <mat-icon svgIcon="ori:settings" aria-hidden="true" /><span>Settings</span>
      </button>
    </mat-menu>
  `,
  styles: `
    .chrome { display: flex; flex-direction: column; min-height: 560px; background: var(--mat-sys-surface); }
    .page { position: relative; flex: 1 1 auto; min-height: 320px; background: var(--mat-sys-surface-container-lowest); }
    .page__placeholder { padding: 48px; font: var(--mat-sys-headline-small); color: var(--mat-sys-on-surface-variant); }
    .page__find { position: absolute; top: 8px; right: 16px; }
    .page__prompt { position: absolute; top: 8px; left: 56px; }
  `,
})
export class BrowserChromeDemo {
  protected readonly tabs = signal<readonly OriTabData[]>(TABS);
  protected readonly selected = signal<string | undefined>('tides');
  protected readonly bookmarks = BOOKMARKS;
  protected readonly query = signal('');
  protected readonly addressForm = form(this.query);
  protected readonly findOpen = signal(false);
  protected readonly move = moveItem;
  protected readonly active = computed(() => this.tabs().find((tab) => tab.id === this.selected()));
  protected readonly security = computed<OriSecurityState>(() =>
    this.active()?.url.startsWith('https:') ? 'secure' : 'internal',
  );
  protected readonly suggestions = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? HISTORY.filter((item) => item.title.toLowerCase().includes(q)).slice(0, 5) : [];
  });

  protected close(id: string): void {
    this.tabs.update((tabs) => tabs.filter((tab) => tab.id !== id));
  }
}
