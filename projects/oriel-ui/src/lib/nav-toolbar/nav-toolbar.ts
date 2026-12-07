import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { Toolbar } from '@angular/aria/toolbar';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { OriToolbarAction } from '../toolbar-action/toolbar-action';

/**
 * Back, forward, reload/stop and home, plus a slot for the omnibox and the shell's own actions.
 * The buttons form one Angular Aria `ngToolbar` (WAI-ARIA 1.2 toolbar: one Tab stop, arrow keys inside).
 * The omnibox is projected *beside* that toolbar, never inside it — a text field inside a horizontal
 * toolbar would steal the arrow keys it needs for editing.
 *
 * ```html
 * <ori-nav-toolbar [canGoBack]="canGoBack()" [loading]="loading()" (back)="goBack()" (reload)="reload()">
 *   <ori-omnibox [url]="url()" (navigate)="go($event)" />
 *   <div oriToolbarEnd ngToolbar aria-label="Browser actions">…</div>
 * </ori-nav-toolbar>
 * ```
 */
@Component({
  selector: 'ori-nav-toolbar',
  imports: [Toolbar, MatIconButton, MatIcon, MatProgressBar, OriToolbarAction],
  templateUrl: './nav-toolbar.html',
  styleUrl: './nav-toolbar.scss',
  host: { class: 'ori-nav-toolbar' },
})
export class OriNavToolbar {
  readonly canGoBack = input(false, { transform: booleanAttribute });
  readonly canGoForward = input(false, { transform: booleanAttribute });
  /** While true, Reload becomes Stop and the progress bar shows. */
  readonly loading = input(false, { transform: booleanAttribute });
  /** Load progress 0–100; `null` (default) shows indeterminate progress while `loading`. */
  readonly progress = input<number | null>(null);
  readonly showHome = input(true, { transform: booleanAttribute });
  /** Accessible name of the navigation toolbar. */
  readonly label = input('Navigation');

  readonly back = output<void>();
  readonly forward = output<void>();
  readonly reload = output<void>();
  readonly stop = output<void>();
  readonly home = output<void>();

  protected readonly progressMode = computed(() => (this.progress() === null ? 'indeterminate' : 'determinate'));
  protected readonly progressValue = computed(() => Math.min(100, Math.max(0, this.progress() ?? 0)));
}
