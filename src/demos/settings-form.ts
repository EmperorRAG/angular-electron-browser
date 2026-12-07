import { Component, signal } from '@angular/core';
import {
  debounce,
  form,
  FormField,
  FormRoot,
  hidden,
  pattern,
  required,
  schema,
  validate,
} from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatOption } from '@angular/material/core';
import { MatError, MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { OriColorScheme, OriThemePicker } from 'oriel-ui';

type SearchEngine = 'duckduckgo' | 'startpage' | 'ecosia' | 'custom';

interface BrowserSettings {
  homepage: string;
  searchEngine: SearchEngine;
  customSearchUrl: string;
  appearance: OriColorScheme;
  restoreTabs: boolean;
  blockThirdPartyCookies: boolean;
}

function isWebAddress(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Every rule lives in one reusable schema — the template only binds fields. */
export const settingsSchema = schema<BrowserSettings>((path) => {
  required(path.homepage, { message: 'Enter a homepage address.' });
  validate(path.homepage, ({ value }) =>
    !value() || isWebAddress(value())
      ? undefined
      : { kind: 'webAddress', message: 'Use a full address that starts with https://' },
  );
  debounce(path.homepage, 'blur');

  hidden(path.customSearchUrl, { when: ({ valueOf }) => valueOf(path.searchEngine) !== 'custom' });
  required(path.customSearchUrl, { message: 'Enter the search address.' });
  pattern(path.customSearchUrl, /%s/, { message: 'Put %s where the search words go.' });
});

@Component({
  selector: 'ori-demo-settings-form',
  imports: [
    FormField,
    FormRoot,
    MatFormField,
    MatLabel,
    MatHint,
    MatError,
    MatInput,
    MatSelect,
    MatOption,
    MatSlideToggle,
    MatCheckbox,
    MatButton,
    OriThemePicker,
  ],
  template: `
    <form [formRoot]="settingsForm" class="settings" aria-labelledby="settings-title">
      <h2 id="settings-title" class="settings__title">Browser settings</h2>

      <mat-form-field>
        <mat-label>Homepage</mat-label>
        <input matInput type="url" autocomplete="url" [formField]="settingsForm.homepage" />
        <mat-hint>Opens in new windows</mat-hint>
        <mat-error>{{ settingsForm.homepage().errors()[0]?.message }}</mat-error>
      </mat-form-field>

      <mat-form-field>
        <mat-label>Search engine</mat-label>
        <mat-select [formField]="settingsForm.searchEngine">
          @for (engine of engines; track engine.value) {
            <mat-option [value]="engine.value">{{ engine.label }}</mat-option>
          }
        </mat-select>
      </mat-form-field>

      @if (!settingsForm.customSearchUrl().hidden()) {
        <mat-form-field>
          <mat-label>Search address</mat-label>
          <input matInput type="url" [formField]="settingsForm.customSearchUrl" />
          <mat-hint>Use %s for the search words</mat-hint>
          <mat-error>{{ settingsForm.customSearchUrl().errors()[0]?.message }}</mat-error>
        </mat-form-field>
      }

      <div class="settings__row">
        <span id="appearance-label" class="settings__label">Appearance</span>
        <ori-theme-picker label="Appearance" [formField]="settingsForm.appearance" />
      </div>

      <mat-slide-toggle [formField]="settingsForm.restoreTabs">Continue where you left off</mat-slide-toggle>
      <mat-checkbox [formField]="settingsForm.blockThirdPartyCookies">Block third-party cookies</mat-checkbox>

      <div class="settings__actions">
        <button matButton type="button" (click)="reset()">Reset</button>
        <button matButton="filled" type="submit" [disabled]="settingsForm().submitting()">
          {{ settingsForm().submitting() ? 'Saving…' : 'Save settings' }}
        </button>
      </div>
      <p class="settings__status" role="status">{{ saved() }}</p>
    </form>
  `,
  styles: `
    .settings { display: flex; flex-direction: column; gap: 12px; max-width: 440px; padding: 16px 24px 8px; }
    .settings__title { margin: 0 0 4px; font: var(--mat-sys-title-large); color: var(--mat-sys-on-surface); }
    .settings__row { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .settings__label { font: var(--mat-sys-body-large); color: var(--mat-sys-on-surface); }
    .settings__actions { display: flex; justify-content: flex-end; gap: 8px; }
    .settings__status { min-height: 20px; margin: 0; font: var(--mat-sys-body-medium); color: var(--mat-sys-on-surface-variant); }
  `,
})
export class SettingsFormDemo {
  protected readonly engines: readonly { value: SearchEngine; label: string }[] = [
    { value: 'duckduckgo', label: 'DuckDuckGo' },
    { value: 'startpage', label: 'Startpage' },
    { value: 'ecosia', label: 'Ecosia' },
    { value: 'custom', label: 'Custom…' },
  ];

  private readonly defaults: BrowserSettings = {
    homepage: 'https://notes.example/',
    searchEngine: 'duckduckgo',
    customSearchUrl: '',
    appearance: 'system',
    restoreTabs: true,
    blockThirdPartyCookies: true,
  };

  /** The model is the single source of truth; the form is a view of it. */
  protected readonly settings = signal<BrowserSettings>(this.defaults);
  protected readonly saved = signal('');

  protected readonly settingsForm = form(this.settings, settingsSchema, {
    submission: {
      action: async (field) => {
        await new Promise((resolve) => setTimeout(resolve, 600)); // stand-in for IPC / storage
        this.saved.set(`Saved. Homepage: ${field.homepage().value()}`);
        return undefined;
      },
      onInvalid: (field) => {
        this.saved.set('Fix the highlighted fields, then save again.');
        // WCAG 3.3.1: take the person to the first problem instead of leaving them at the button.
        field().errorSummary()[0]?.fieldTree().focusBoundControl();
      },
    },
  });

  protected reset(): void {
    this.settingsForm().reset(this.defaults); // value + touched/dirty in one call
    this.saved.set('');
  }
}
