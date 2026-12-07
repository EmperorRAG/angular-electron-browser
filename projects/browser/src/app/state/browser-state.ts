import { computed, inject, Service, signal, type WritableSignal } from '@angular/core';
import type { Revisioned, SliceName, Slices, StateEvent, TabState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/** What the UI shows for the instant before the first snapshot arrives. */
const EMPTY: Slices = {
  window: {
    platform: 'linux',
    private: false,
    focused: true,
    fullscreen: false,
    pageFullscreen: false,
    titleBar: { start: 0, end: 0 },
  },
  tabs: { tabs: [], activeId: null, canReopenClosed: false },
};

type SliceSignals = { readonly [K in SliceName]: WritableSignal<Revisioned<Slices[K]>> };

/**
 * The browser's state as the main process last described it, one signal per slice. The UI never changes it:
 * it sends an intent over the bridge and renders the snapshot that comes back.
 */
@Service()
export class BrowserState {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly slices: SliceSignals = {
    window: signal({ rev: 0, value: EMPTY.window }),
    tabs: signal({ rev: 0, value: EMPTY.tabs }),
  };

  readonly window = computed(() => this.slices.window().value);
  readonly tabs = computed(() => this.slices.tabs().value.tabs);
  readonly activeId = computed(() => this.slices.tabs().value.activeId);
  readonly activeTab = computed<TabState | undefined>(() => {
    const id = this.activeId();
    return this.tabs().find((tab) => tab.id === id);
  });

  /** Starts listening, then loads the first snapshot. The app waits for it, so the first render is complete. */
  async load(): Promise<void> {
    this.bridge.on('state', (event) => this.apply(event));
    const snapshot = await this.bridge.invoke('state:get');
    for (const slice of Object.keys(snapshot) as SliceName[]) {
      this.apply({ slice, ...snapshot[slice] } as StateEvent);
    }
  }

  /** A slice is replaced whole, and only by a newer revision: a late snapshot never undoes an event. */
  private apply(event: StateEvent): void {
    const slice = this.slices[event.slice] as WritableSignal<Revisioned<unknown>> | undefined;
    if (slice && event.rev > slice().rev) {
      slice.set({ rev: event.rev, value: event.value });
    }
  }
}
