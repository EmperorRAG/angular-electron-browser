import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import type { ExtensionItem, ExtensionsState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';
import { LOAD_BUTTON, LOAD_FAILED, LOAD_REFUSED, loadedNews, replacedNews } from './folder-words';

let nextId = 0;

/** A load main answered `loaded`, until the `extensions` slice lists what it loaded. */
interface Pending {
  readonly id: string;
  readonly replaced: boolean;
  /** The list as it was when the person pressed: an extension it replaced is listed there under the same id. */
  readonly before: readonly ExtensionItem[];
}

/**
 * "Load from folder…": asks the main process to load an extension from a folder of the person's own. Main shows
 * the system's dialog for a folder, reads and copies what it finds, and answers once the person is done with
 * it; the page never sees the folder's path, and decides nothing. Meanwhile the button is busy: it says so
 * (`aria-disabled`) and keeps focus, so that the person comes back to it.
 *
 * Why main loaded nothing is said here, under the button and in its description, in words that stay until the
 * next press. What it did load is announced once the `extensions` slice lists it, by the name the slice gives:
 * the answer may come before the slice or after it.
 *
 * While the window may change nothing (`locked`: it is private, or an extension controls it), the button is
 * unavailable, and a press does nothing.
 */
@Component({
  selector: 'ori-load-extension',
  imports: [MatButton, MatIcon],
  template: `
    <!-- Busy or locked, it stays focusable and says that it is unavailable (provideOriel's disabledInteractive). -->
    <button
      matButton="outlined"
      type="button"
      [disabled]="busy() || locked() !== null"
      [attr.aria-describedby]="refusal() ? id + '-refused' : null"
      (click)="load()"
    >
      <mat-icon svgIcon="ori:add" aria-hidden="true" />
      {{ words }}
    </button>
    <!-- Always in the page, so that a screen reader hears a refusal the moment it appears. -->
    <p class="load__refused" aria-live="polite" [id]="id + '-refused'">
      @if (refusal(); as said) {
        <mat-icon svgIcon="ori:error" aria-hidden="true" />
        <span>{{ said }}</span>
      }
    </p>
  `,
  styleUrl: './load-extension.scss',
})
export class LoadExtension {
  /** Why this window may change nothing: `ExtensionsState.locked`. */
  readonly locked = input<ExtensionsState['locked']>(null);
  /** Main loaded an extension: the `extensions` slice lists it under this id, off. */
  readonly loaded = output<{ id: string; replaced: boolean }>();

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly announcer = inject(LiveAnnouncer);

  protected readonly id = `ori-load-extension-${nextId++}`;
  protected readonly words = LOAD_BUTTON;
  /** Main is showing its dialog, and has not answered yet. */
  protected readonly busy = signal(false);
  /** Why the last press loaded nothing, until the next press. */
  protected readonly refusal = signal<string | null>(null);
  /** What main said it loaded, until the slice lists it. */
  private readonly awaited = signal<Pending | null>(null);

  /** The extension main loaded, once the slice lists it as it is now. */
  private readonly arrived = computed(() => {
    const awaited = this.awaited();
    if (!awaited) {
      return null;
    }
    const item = this.state.extensions().items.find((each) => each.id === awaited.id);
    // One that was replaced is listed already, as it was before: its name is read from the slice that follows.
    const old = awaited.before.find((each) => each.id === awaited.id);
    return item && item !== old ? item : null;
  });

  private readonly news = effect(() => {
    const item = this.arrived();
    if (!item) {
      return;
    }
    untracked(() => {
      const replaced = this.awaited()?.replaced ?? false;
      this.awaited.set(null);
      void this.announcer.announce(replaced ? replacedNews(item.name) : loadedNews(item.name));
    });
  });

  protected async load(): Promise<void> {
    if (this.busy() || this.locked() !== null) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    this.awaited.set(null);
    const before = this.state.extensions().items;
    try {
      const result = await this.bridge.invoke('extensions:load');
      if (result.kind === 'loaded') {
        this.awaited.set({ id: result.id, replaced: result.replaced, before });
        this.loaded.emit({ id: result.id, replaced: result.replaced });
      } else if (result.kind === 'refused') {
        this.refusal.set(LOAD_REFUSED[result.reason]);
      }
    } catch {
      this.refusal.set(LOAD_FAILED);
    } finally {
      this.busy.set(false);
    }
  }
}
