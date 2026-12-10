import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { commandKeys, type OriTabMove, parseInternalUrl, resolveNavigation } from '@oriel/contract';
import { OriNavToolbar, OriOmnibox, OriTabStrip } from 'oriel-ui';
import { AddressSuggestions } from './address/suggestions';
import { ORIEL_BRIDGE } from './bridge/bridge';
import { UiCommands } from './commands/ui-commands';
import { PageLanding } from './focus/page-landing';
import { OmniboxRaise } from './overlay/omnibox-raise';
import { PageHost } from './pages/page-host/page-host';
import { BookmarksBand } from './shell/bookmarks-band/bookmarks-band';
import { ControlBand } from './shell/control-band/control-band';
import { Dialogs } from './shell/dialogs/dialogs';
import { FindBand } from './shell/find-band/find-band';
import { FullscreenNotice } from './shell/fullscreen-notice/fullscreen-notice';
import { Notices } from './shell/notices/notices';
import { PageSlot } from './shell/page-slot';
import { withPageIcons } from './shell/page-icons';
import { PromptLayer } from './shell/prompt-layer/prompt-layer';
import { SiteInfo } from './shell/site-info/site-info';
import { ToolbarActions } from './shell/toolbar-actions/toolbar-actions';
import { BrowserState } from './state/browser-state';

/**
 * The window UI: the tab strip, the toolbar with the address bar, the bookmarks bar and the bands around the
 * page, laid out around the area where the active tab's page shows. That is the shell. Beside it stands the
 * notice of a page that has the whole screen, which is all the UI draws while it shows.
 */
@Component({
  selector: 'ori-root',
  imports: [
    OriTabStrip,
    OriNavToolbar,
    OriOmnibox,
    FormField,
    OmniboxRaise,
    PageSlot,
    PageHost,
    ToolbarActions,
    BookmarksBand,
    FindBand,
    ControlBand,
    PromptLayer,
    Notices,
    SiteInfo,
    Dialogs,
    FullscreenNotice,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly suggester = inject(AddressSuggestions);
  private readonly landing = inject(PageLanding);
  protected readonly omnibox = viewChild.required(OriOmnibox);
  protected readonly siteInfoOpen = signal(false);
  /** The address bar's site-information button opens the popup, and closes it when it is open. */
  protected toggleSiteInfo(): void {
    this.siteInfoOpen.update((open) => !open);
  }

  protected readonly titleBar = computed(() => this.state.window().titleBar);
  protected readonly pageFullscreen = computed(() => this.state.window().pageFullscreen);
  protected readonly settings = this.state.settings;
  protected readonly tabs = this.state.tabs;
  /** The tabs as the strip shows them: a tab on one of Oriel's pages carries that page's icon. */
  protected readonly stripTabs = computed(() => withPageIcons(this.tabs()));
  protected readonly active = this.state.activeTab;
  /** Follows the main process, and shows a click at once while its answer is on the way. */
  protected readonly selectedId = linkedSignal(() => this.state.activeId() ?? undefined);
  /** What is typed in the address bar: empty while nobody is editing, and again once the address changes. */
  protected readonly query = linkedSignal({ source: () => this.address(), computation: () => '' });
  /** The address bar is a Signal Forms control bound to `query`. */
  protected readonly addressForm = form(this.query);
  /** The keys that go to the address bar on this platform. Main dispatches them; the bar only announces them. */
  protected readonly addressKeys = computed(() =>
    commandKeys('address.focus', this.state.window().platform),
  );
  /** What the address bar offers for the text typed so far. */
  protected readonly suggestions = computed(() => this.suggester.matching(this.query()));
  /** A web page is showing: the page area holds the tab's native view, not something the UI draws. */
  protected readonly showsWebPage = computed(() => this.active()?.content.kind === 'web');

  /** The address bar's text: a navigation on its way wins, and the new tab page shows an empty field. */
  protected readonly address = computed(() => {
    const tab = this.active();
    const url = tab?.pendingUrl ?? tab?.url ?? '';
    return parseInternalUrl(url)?.page === 'newtab' ? '' : url;
  });

  private readonly started = afterNextRender(() => {
    void this.bridge.invoke('ui:ready');
    if (this.address() === '') {
      this.omnibox().focus();
    }
  });

  private readonly onFocusAddress = this.commands.handle('address.focus', () =>
    this.omnibox().focus(),
  );

  /**
   * The keyboard was sent into the page area while it shows the new tab page. That page's heading is for
   * screen readers only, and focus on something nobody can see is no place for a keyboard: it goes to the
   * address bar, where it is when a new tab opens.
   */
  private readonly landingOnNewTab = afterRenderEffect(() => {
    const content = this.active()?.content;
    const onNewTab = content?.kind === 'internal' && content.page === 'newtab';
    if (onNewTab && this.landing.owed() === this.state.activeId()) {
      untracked(() => {
        this.omnibox().focus();
        this.landing.taken();
      });
    }
  });

  /** Resolves whether the tab was made the active one. */
  protected activate(id: string | undefined): Promise<boolean> {
    if (!id || id === this.state.activeId()) {
      return Promise.resolve(false);
    }
    this.selectedId.set(id);
    return this.bridge.invoke('tab:activate', { id }).then((found) => {
      if (!found) {
        this.selectedId.set(this.state.activeId() ?? undefined);
      }
      return found;
    });
  }

  /**
   * An open tab chosen in the address bar: it is shown, and the keyboard goes into its page. The main process
   * publishes the new active tab before it answers, so the page area is the new tab's by then.
   */
  protected switchToTab(id: string): void {
    void this.activate(id).then((found) => {
      if (found && this.state.activeId() === id) {
        this.landing.enter();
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

  protected togglePinned(id: string): void {
    const tab = this.tabs().find((each) => each.id === id);
    if (tab) {
      void this.bridge.invoke('tab:pin', { id, pinned: !tab.pinned });
    }
  }

  protected toggleMuted(id: string): void {
    const tab = this.tabs().find((each) => each.id === id);
    if (tab) {
      void this.bridge.invoke('tab:mute', { id, muted: !tab.muted });
    }
  }

  protected duplicateTab(id: string): void {
    void this.bridge.invoke('tab:duplicate', { id });
  }

  /**
   * The address bar has focus, or is being typed in: have the history at hand. Focus alone is not enough, since
   * the field keeps it while the person reads the page they went to from it.
   */
  protected refreshSuggestions(): void {
    this.suggester.refresh();
  }

  protected go(text: string): void {
    const id = this.state.activeId();
    const target = resolveNavigation(text, this.state.searchTemplate());
    if (id && target) {
      // The one place an address counts as typed: the history weighs such a visit above one by link.
      void this.bridge.invoke('nav:go', { id, url: target.url, typed: true });
    }
  }

  protected back(): void {
    this.commands.run('nav.back');
  }

  protected forward(): void {
    this.commands.run('nav.forward');
  }

  protected reload(): void {
    this.commands.run('nav.reload');
  }

  protected stop(): void {
    this.commands.run('nav.stop');
  }

  protected home(): void {
    this.commands.run('nav.home');
  }

  protected focusPage(): void {
    void this.bridge.invoke('focus:page');
  }
}
