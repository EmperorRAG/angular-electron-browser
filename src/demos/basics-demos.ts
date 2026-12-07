import { Component, signal } from '@angular/core';
import { Toolbar } from '@angular/aria/toolbar';
import { form, FormField } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import {
  OriAutoSelect,
  OriBytes,
  OriColorScheme,
  OriDisplayUrl,
  OriFavicon,
  OriKeys,
  OriShortcut,
  OriThemePicker,
  OriToolbarAction,
} from 'oriel-ui';
import { ICONS } from './fixtures';

@Component({
  selector: 'ori-demo-button',
  imports: [MatButton, MatIcon],
  template: `
    <div class="row">
      <button matButton="filled" type="button">Save settings</button>
      <button matButton="tonal" type="button">Open downloads</button>
      <button matButton="outlined" type="button">Block</button>
      <button matButton type="button">Cancel</button>
      <button matButton="elevated" type="button">
        <mat-icon svgIcon="ori:add" aria-hidden="true" />
        New window
      </button>
    </div>
    <div class="row">
      <button matButton="filled" type="button" disabled>Save settings</button>
      <button matButton="outlined" type="button" disabled>Block</button>
      <span class="caption">Disabled stays focusable and announces aria-disabled.</span>
    </div>
  `,
  styles: `
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 16px; }
    .caption { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class ButtonDemo {}

@Component({
  selector: 'ori-demo-icon-button',
  imports: [MatIconButton, MatIcon, MatTooltip],
  template: `
    <div class="row">
      <button matIconButton type="button" aria-label="Downloads" matTooltip="Downloads">
        <mat-icon svgIcon="ori:download" aria-hidden="true" />
      </button>
      <button
        matIconButton
        type="button"
        aria-label="Bookmark this tab"
        [matTooltip]="saved() ? 'Remove bookmark' : 'Bookmark this tab'"
        [attr.aria-pressed]="saved()"
        (click)="saved.set(!saved())"
      >
        <mat-icon [svgIcon]="saved() ? 'ori:star-fill' : 'ori:star'" aria-hidden="true" />
      </button>
      <button matIconButton type="button" aria-label="Extensions" matTooltip="Extensions" disabled>
        <mat-icon svgIcon="ori:extension" aria-hidden="true" />
      </button>
      <span class="caption">Every icon-only button has an aria-label and a matching tooltip; toggles use aria-pressed.</span>
    </div>
  `,
  styles: `
    .row { display: flex; align-items: center; gap: 4px; padding: 16px; }
    .caption { margin-inline-start: 12px; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class IconButtonDemo {
  protected readonly saved = signal(false);
}

@Component({
  selector: 'ori-demo-theme-picker',
  imports: [OriThemePicker, FormField],
  template: `
    <div class="col">
      <ori-theme-picker [formField]="prefsForm.appearance" />
      <span class="caption" role="status">Field value: {{ prefsForm.appearance().value() }} · touched: {{ prefsForm.appearance().touched() }}</span>
    </div>
  `,
  styles: `
    .col { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; }
    .caption { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class ThemePickerDemo {
  protected readonly prefs = signal<{ appearance: OriColorScheme }>({ appearance: 'system' });
  protected readonly prefsForm = form(this.prefs);
}

@Component({
  selector: 'ori-demo-shortcut',
  imports: [MatButton, OriShortcut, OriKeys],
  template: `
    <div class="row">
      <button
        matButton="tonal"
        type="button"
        [oriShortcut]="'Mod+K'"
        #shortcut="oriShortcut"
        (oriShortcutTriggered)="hits.set(hits() + 1)"
        (click)="hits.set(hits() + 1)"
      >
        Quick search
        <kbd class="kbd" aria-hidden="true">{{ shortcut.label() }}</kbd>
      </button>
      <span class="caption" role="status">Triggered {{ hits() }}× · aria-keyshortcuts is set for you</span>
    </div>
    <p class="note">{{ 'Mod+Shift+T' | oriKeys }} · {{ 'Alt+ArrowLeft' | oriKeys }} · {{ 'F6' | oriKeys }}</p>
  `,
  styles: `
    .row { display: flex; align-items: center; gap: 16px; padding: 16px 16px 4px; }
    .kbd { margin-inline-start: 8px; padding: 0 6px; border: 1px solid var(--mat-sys-outline); border-radius: 4px;
      font: var(--mat-sys-label-medium); font-family: var(--ori-font-mono); }
    .caption, .note { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
    .note { margin: 0 16px 12px; font-family: var(--ori-font-mono); }
  `,
})
export class ShortcutDemo {
  protected readonly hits = signal(0);
}

@Component({
  selector: 'ori-demo-toolbar-action',
  imports: [Toolbar, OriToolbarAction, MatIconButton, MatIcon],
  template: `
    <div class="row">
      <div ngToolbar aria-label="Page actions" class="toolbar">
        <button matIconButton type="button" oriToolbarAction="Back" actionShortcut="Alt+ArrowLeft">
          <mat-icon svgIcon="ori:arrow_back" aria-hidden="true" />
        </button>
        <button matIconButton type="button" oriToolbarAction="Forward" actionShortcut="Alt+ArrowRight" [disabled]="true">
          <mat-icon svgIcon="ori:arrow_forward" aria-hidden="true" />
        </button>
        <button matIconButton type="button" oriToolbarAction="Reload" actionShortcut="Mod+R">
          <mat-icon svgIcon="ori:refresh" aria-hidden="true" />
        </button>
      </div>
      <span class="caption">One Tab stop; ← → move between actions; the disabled one stays reachable.</span>
    </div>
  `,
  styles: `
    .row { display: flex; align-items: center; gap: 16px; padding: 16px; }
    .toolbar { display: flex; gap: 4px; }
    .caption { font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class ToolbarActionDemo {}

@Component({
  selector: 'ori-demo-favicon',
  imports: [OriFavicon],
  template: `
    <ul class="list">
      <li><img [oriFavicon]="icons.notes" /> Orchard Notes</li>
      <li><img [oriFavicon]="icons.tides" /> Tide times</li>
      <li><img [oriFavicon]="brokenIcon" /> Broken favicon → globe</li>
      <li><img [oriFavicon]="null" /> No favicon → globe</li>
    </ul>
  `,
  styles: `
    .list { display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 16px; list-style: none;
      font: var(--mat-sys-body-large); color: var(--mat-sys-on-surface); }
    li { display: flex; align-items: center; gap: 12px; }
  `,
})
export class FaviconDemo {
  protected readonly icons = ICONS;
  /** Undecodable on purpose — fails without touching the network. */
  protected readonly brokenIcon = 'data:image/png;base64,AAAA';
}

@Component({
  selector: 'ori-demo-auto-select',
  imports: [OriAutoSelect],
  template: `
    <label class="field">
      <span class="label">Page address</span>
      <input class="input" oriAutoSelect value="https://docs.example/guide/signals" />
    </label>
  `,
  styles: `
    .field { display: flex; flex-direction: column; gap: 6px; padding: 16px; max-width: 420px; }
    .label { font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface); }
    .input { height: 44px; padding: 0 12px; border: 1px solid var(--mat-sys-outline); border-radius: var(--mat-sys-corner-small);
      background: var(--mat-sys-surface-container-lowest); color: var(--mat-sys-on-surface); font: var(--mat-sys-body-large); }
    .input:focus-visible { outline: 3px solid var(--mat-sys-primary); outline-offset: 2px; }
  `,
})
export class AutoSelectDemo {}

@Component({
  selector: 'ori-demo-pipes',
  imports: [OriDisplayUrl, OriBytes, OriKeys],
  template: `
    <table class="table">
      <caption class="caption">Standalone pipes</caption>
      <thead>
        <tr><th scope="col">Expression</th><th scope="col">Result</th></tr>
      </thead>
      <tbody>
        <tr><td><code>url | oriDisplayUrl</code></td><td>{{ url | oriDisplayUrl }}</td></tr>
        <tr><td><code>url | oriDisplayUrl: 'host'</code></td><td>{{ url | oriDisplayUrl: 'host' }}</td></tr>
        <tr><td><code>4200000 | oriBytes</code></td><td>{{ 4200000 | oriBytes }}</td></tr>
        <tr><td><code>'Mod+Shift+T' | oriKeys</code></td><td>{{ 'Mod+Shift+T' | oriKeys }}</td></tr>
      </tbody>
    </table>
  `,
  styles: `
    .table { margin: 16px; border-collapse: collapse; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface); }
    .caption { caption-side: top; text-align: start; padding-block-end: 8px; font: var(--mat-sys-title-small); }
    th, td { padding: 8px 16px 8px 0; text-align: start; border-block-end: 1px solid var(--mat-sys-outline-variant); }
    th { font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    code { font-family: var(--ori-font-mono); }
  `,
})
export class PipesDemo {
  protected readonly url = 'https://www.docs.example/guide/signals?tab=forms';
}
