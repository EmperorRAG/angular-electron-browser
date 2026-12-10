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
  /** The extension of that id as the slice listed it when the person pressed: the one a replacement replaced. */
  readonly old: ExtensionItem | undefined;
  /** The one the slice listed when main answered, if it is what main loaded (see `isLoaded`). */
  readonly listed: ExtensionItem | null;
}

/** Off as main lists an extension it has just loaded, new or replacing one. */
const isOff = (item: ExtensionItem): boolean => !item.enabled && item.status.kind === 'off';

/** What an extension shows of itself, from its manifest. */
const shown = (item: ExtensionItem): string =>
  JSON.stringify([
    item.name,
    item.version,
    item.author,
    item.description,
    item.permissions,
    item.action,
  ]);

/**
 * Whether `item`, which the slice lists under the id main loaded, is what main loaded rather than what it replaced.
 * A new id was not listed before. A replacement is listed off, and in a slice that came after the press (the UI
 * gets each slice anew, so an item of the slice before is the same object). Main lists what it keeps before it
 * answers, so such an item listed when the answer comes is the new one; after the answer, one that only came
 * after it counts once it shows otherwise than the old one, or the old one was not off: until main keeps the new
 * record, the old one may change (its host is ended), but it does not turn itself off. So a replacement of an
 * extension that was off by one that shows just as it did, answered before the slice lists it, is never told
 * apart and never announced: main's order rules that out.
 */
function isLoaded(item: ExtensionItem, old: ExtensionItem | undefined, answered: boolean): boolean {
  if (!old) {
    return true;
  }
  if (item === old || !isOff(item)) {
    return false;
  }
  return !answered || !isOff(old) || shown(item) !== shown(old);
}

/**
 * "Load from folder…": asks the main process to load an extension from a folder of the person's own. Main shows
 * the system's dialog for a folder, reads and copies what it finds, and answers once the person is done with
 * it; the page never sees the folder's path, and decides nothing. Meanwhile the button is busy: it says so
 * (`aria-disabled`) and keeps focus, so that the person comes back to it.
 *
 * Why main loaded nothing is said here, under the button and in its description, in words that stay until the
 * next press. What it did load is announced, and `loaded` emitted, once the `extensions` slice lists it, by the
 * name the slice gives: the answer may come before the slice or after it.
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
      [attr.aria-describedby]="describedBy()"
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
  /** The id of the page's words of why this window may change nothing, while `locked`. */
  readonly lockedBy = input<string | null>(null);
  /** Main loaded an extension, and the `extensions` slice lists it under this id, off: emitted once it does. */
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
  /** What describes the button: why it does nothing here, while locked, and why the last press loaded nothing. */
  protected readonly describedBy = computed(() => {
    const ids = [
      ...(this.locked() !== null && this.lockedBy() ? [this.lockedBy()] : []),
      ...(this.refusal() ? [`${this.id}-refused`] : []),
    ];
    return ids.length > 0 ? ids.join(' ') : null;
  });
  /** What main said it loaded, until the slice lists it. */
  private readonly awaited = signal<Pending | null>(null);

  /** The extension main loaded, once the slice lists it as it is now. */
  private readonly arrived = computed(() => {
    const awaited = this.awaited();
    if (!awaited) {
      return null;
    }
    if (awaited.listed) {
      return awaited.listed;
    }
    const item = this.state.extensions().items.find((each) => each.id === awaited.id);
    // One that was replaced is listed already, as it was before: its name is read from a slice that follows.
    return item && isLoaded(item, awaited.old, true) ? item : null;
  });

  private readonly news = effect(() => {
    const item = this.arrived();
    if (!item) {
      return;
    }
    untracked(() => {
      const awaited = this.awaited();
      if (!awaited) {
        return;
      }
      this.awaited.set(null);
      // Only now: a page that moves focus to the new row's heading finds the row drawn.
      this.loaded.emit({ id: awaited.id, replaced: awaited.replaced });
      void this.announcer.announce(
        awaited.replaced ? replacedNews(item.name) : loadedNews(item.name),
      );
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
        const { id, replaced } = result;
        const old = before.find((each) => each.id === id);
        const now = this.state.extensions().items.find((each) => each.id === id);
        const listed = now && isLoaded(now, old, false) ? now : null;
        this.awaited.set({ id, replaced, old, listed });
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
