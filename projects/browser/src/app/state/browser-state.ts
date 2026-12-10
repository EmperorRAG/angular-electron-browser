import { computed, inject, Service, signal, type WritableSignal } from '@angular/core';
import {
  DEFAULT_SETTINGS,
  NO_CONTROL,
  NO_EXTENSIONS,
  type Prompt,
  type Revisioned,
  searchTemplateOf,
  SLICE_NAMES,
  type SliceName,
  type Slices,
  type StateEvent,
  type TabState,
} from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/** What the UI shows for the instant before the first snapshot arrives. */
const EMPTY: Slices = {
  window: {
    platform: 'linux',
    private: false,
    focused: true,
    fullscreen: false,
    pageFullscreen: false,
    fullscreenNotice: null,
    viewChange: 0,
    titleBar: { start: 0, end: 0 },
    backdrop: 'transparent',
    control: NO_CONTROL,
  },
  tabs: { tabs: [], activeId: null, canReopenClosed: false },
  bookmarks: { items: [] },
  downloads: { items: [] },
  prompts: { prompts: [] },
  settings: DEFAULT_SETTINGS,
  sitePermissions: { sites: [] },
  ai: { models: [], chosen: null, picked: null, active: null, canAdd: false },
  languages: { pairs: [], readers: [], canChange: false },
  extensions: NO_EXTENSIONS,
};

type SliceSignals = { readonly [K in SliceName]: WritableSignal<Revisioned<Slices[K]>> };

/**
 * The browser's state as the main process last described it, one signal per slice. The UI never changes it:
 * it sends an intent over the bridge and renders the snapshot that comes back.
 */
@Service()
export class BrowserState {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly slices = Object.fromEntries(
    SLICE_NAMES.map((name) => [name, signal({ rev: 0, value: EMPTY[name] })]),
  ) as unknown as SliceSignals;

  readonly window = computed(() => this.slices.window().value);
  readonly tabs = computed(() => this.slices.tabs().value.tabs);
  readonly activeId = computed(() => this.slices.tabs().value.activeId);
  readonly canReopenClosed = computed(() => this.slices.tabs().value.canReopenClosed);
  readonly activeTab = computed<TabState | undefined>(() => {
    const id = this.activeId();
    return this.tabs().find((tab) => tab.id === id);
  });
  /** The bookmarks bar's items, folders included. */
  readonly bookmarks = computed(() => this.slices.bookmarks().value.items);
  /** Newest first. */
  readonly downloads = computed(() => this.slices.downloads().value.items);
  readonly settings = computed(() => this.slices.settings().value);
  /** Where a search goes, with `%s` where the words go. */
  readonly searchTemplate = computed(() => searchTemplateOf(this.settings()));
  readonly sitePermissions = computed(() => this.slices.sitePermissions().value.sites);
  /** The language model on this computer: which one, and where it stands. */
  readonly ai = computed(() => this.slices.ai().value);
  /** The languages Oriel translates, where their files stand, and whether this window may change them. */
  readonly languages = computed(() => this.slices.languages().value);
  /** The extensions, where each stands, and whether this window may change them. */
  readonly extensions = computed(() => this.slices.extensions().value);
  /** What extensions control of this window: its tabs, its own interface, and who was stopped. */
  readonly control = computed(() => this.slices.window().value.control);
  readonly prompts = computed(() => this.slices.prompts().value.prompts);
  /** The oldest question the active tab's page is waiting on. */
  readonly activePrompt = computed<Prompt | undefined>(() => {
    const id = this.activeId();
    return this.prompts().find((prompt) => prompt.tabId === id);
  });

  /** Starts listening, then loads the first snapshot. The app waits for it, so the first render is complete. */
  async load(): Promise<void> {
    this.bridge.on('state', (event) => this.apply(event));
    const snapshot = await this.bridge.invoke('state:get');
    for (const slice of SLICE_NAMES) {
      this.apply({ slice, ...snapshot[slice] } as StateEvent);
    }
  }

  /**
   * A slice is replaced whole, and only by a newer revision: a late snapshot never undoes an event. An event
   * for a name that is no slice is dropped, and so is one for a name every object inherits (`valueOf`).
   */
  private apply(event: StateEvent): void {
    if (!Object.hasOwn(this.slices, event.slice)) {
      return;
    }
    const slice = this.slices[event.slice] as WritableSignal<Revisioned<unknown>>;
    if (event.rev > slice().rev) {
      slice.set({ rev: event.rev, value: event.value });
    }
  }
}
