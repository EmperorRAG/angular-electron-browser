import {
  afterNextRender,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import {
  NEW_TAB_URL,
  type OriTabMove,
  parseInternalUrl,
  resolveNavigation,
  type TabContent,
} from '@oriel/contract';
import { OriNavToolbar, OriOmnibox, OriTabStrip } from 'oriel-ui';
import { ORIEL_BRIDGE } from './bridge/bridge';
import { PageSlot } from './shell/page-slot';
import { BrowserState } from './state/browser-state';

interface Notice {
  readonly heading: string;
  readonly detail: string;
}

/** What the page area says while the full Oriel pages are not built yet. */
function noticeFor(content: TabContent, title: string): Notice | null {
  switch (content.kind) {
    case 'web':
      return null;
    case 'internal':
      return { heading: title, detail: '' };
    case 'error':
      return {
        heading: 'This site can’t be reached',
        detail: `${content.failedUrl} (${content.description})`,
      };
    case 'certificate':
      return {
        heading: 'Your connection is not private',
        detail: `${content.host} (${content.error})`,
      };
    case 'crashed':
      return { heading: 'This page stopped working', detail: 'Reload the page to try again.' };
  }
}

/** The window UI: tab strip, toolbar and address bar, above the area where the page shows. */
@Component({
  selector: 'ori-root',
  imports: [OriTabStrip, OriNavToolbar, OriOmnibox, PageSlot],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly omnibox = viewChild.required(OriOmnibox);

  protected readonly titleBar = computed(() => this.state.window().titleBar);
  protected readonly tabs = this.state.tabs;
  protected readonly active = this.state.activeTab;
  /** Follows the main process, and shows a click at once while its answer is on the way. */
  protected readonly selectedId = linkedSignal(() => this.state.activeId() ?? undefined);
  protected readonly query = signal('');

  /** The address bar's text: a navigation on its way wins, and the new tab page shows an empty field. */
  protected readonly address = computed(() => {
    const tab = this.active();
    const url = tab?.pendingUrl ?? tab?.url ?? '';
    return parseInternalUrl(url)?.page === 'newtab' ? '' : url;
  });
  protected readonly notice = computed(() => {
    const tab = this.active();
    return tab ? noticeFor(tab.content, tab.title) : null;
  });

  private readonly started = afterNextRender(() => {
    void this.bridge.invoke('ui:ready');
    if (this.address() === '') {
      this.omnibox().focus();
    }
  });

  protected activate(id: string | undefined): void {
    if (!id || id === this.state.activeId()) {
      return;
    }
    this.selectedId.set(id);
    void this.bridge.invoke('tab:activate', { id }).then((found) => {
      if (!found) {
        this.selectedId.set(this.state.activeId() ?? undefined);
      }
    });
  }

  protected newTab(): void {
    void this.bridge.invoke('tab:new').then(() => this.omnibox().focus());
  }

  protected closeTab(id: string): void {
    void this.bridge.invoke('tab:close', { id });
  }

  protected moveTab(move: OriTabMove): void {
    void this.bridge.invoke('tab:move', move);
  }

  protected go(text: string): void {
    const id = this.state.activeId();
    const target = resolveNavigation(text);
    if (id && target) {
      void this.bridge.invoke('nav:go', { id, url: target.url });
    }
  }

  protected back(): void {
    this.withActive((id) => this.bridge.invoke('nav:back', { id }));
  }

  protected forward(): void {
    this.withActive((id) => this.bridge.invoke('nav:forward', { id }));
  }

  protected reload(): void {
    this.withActive((id) => this.bridge.invoke('nav:reload', { id }));
  }

  protected stop(): void {
    this.withActive((id) => this.bridge.invoke('nav:stop', { id }));
  }

  protected home(): void {
    this.withActive((id) => this.bridge.invoke('nav:go', { id, url: NEW_TAB_URL }));
  }

  private withActive(send: (id: string) => Promise<unknown>): void {
    const id = this.state.activeId();
    if (id) {
      void send(id);
    }
  }
}
