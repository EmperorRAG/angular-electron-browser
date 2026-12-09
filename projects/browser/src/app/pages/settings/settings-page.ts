import {
  afterRenderEffect,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { form, FormField, FormRoot, submit, type ValidationError } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatError, MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatOption, MatSelect } from '@angular/material/select';
import {
  internalUrl,
  SEARCH_ENGINE_IDS,
  SEARCH_ENGINES,
  SETTING_NAMES,
  type SettingName,
  type Settings,
  type TabState,
} from '@oriel/contract';
import { OriKeys, OriOpensToChoose, OriShortcut, OriThemePicker } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { Confirm } from '../../shared/confirm';
import { PageHeading } from '../../shared/page-heading';
import { PageLink } from '../../shared/page-link';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import {
  adopt,
  changesFor,
  followSaved,
  problemsOf,
  saveProblem,
  SETTINGS_SCHEMA,
} from './settings-form';
import { OnDeviceAi } from './on-device-ai';
import { SettingsSwitch } from './settings-switch';
import { SitePermissionList } from './site-permissions';
import { TranslationLanguages } from './translation';

/** What each setting does, in words that stay true of what the main process does with it. */
const TEXT = {
  restoreTabs: 'Opens the tabs from your last session when Oriel starts',
  homepage:
    'New windows and the Home button open this address. Leave it empty to use the New tab page.',
  customSearchUrl: '%s stands for the words you search for, as in https://search.example/?q=%s',
  cookies:
    'Oriel removes cookies from requests a page makes to other sites and ignores the cookies those sites send back. Some embedded content may stop working.',
  clearData:
    'History and the download list are cleared for the time range you choose. Cookies and site data are cleared for the sites you visited in that range. The cache is always cleared in full.',
  onDeviceAi:
    'A site asks before it uses the model. What it sends to the model and what the model writes stay on this computer.',
  translationCheck:
    'The model reads sentences that look wrong and may correct them. Text of the pages you translate then goes to the model on this computer, also on sites you have not allowed to use it. It needs On-device AI with Google’s Gemma 4 E4B or E2B.',
  reset:
    'Start-up, home, search, appearance, privacy, on-device AI and translation settings go back to their defaults. Site permissions, the files of AI models and of languages, and the languages you always translate are not changed.',
} as const;

let nextId = 0;

/**
 * The Settings page: a form over a copy of the settings the main process holds. A switch or a choice is saved
 * the moment it changes, a text field when the person leaves it or presses Enter. Under the form are the
 * answers remembered for sites, the versions and the licences, and the way back to the defaults.
 */
@Component({
  selector: 'ori-settings-page',
  imports: [
    PageHeading,
    FormField,
    FormRoot,
    MatButton,
    MatError,
    MatFormField,
    MatHint,
    MatIcon,
    MatInput,
    MatLabel,
    MatOption,
    MatSelect,
    OnDeviceAi,
    OriKeys,
    OriOpensToChoose,
    OriShortcut,
    OriThemePicker,
    PageLink,
    SettingsSwitch,
    SitePermissionList,
    TranslationLanguages,
  ],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.scss',
})
export class SettingsPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly headings = viewChildren<ElementRef<HTMLElement>>('heading');

  /** Starts every id on the page: ids are unique in the window, and several tabs can show this page. */
  protected readonly uid = `ori-settings-${nextId++}`;
  protected readonly text = TEXT;
  protected readonly engines = SEARCH_ENGINE_IDS.map((id) => ({
    id,
    name: id === 'custom' ? 'Custom' : SEARCH_ENGINES[id].name,
  }));
  protected readonly clearDataKeys = computed(() => this.commands.keys('data.clear'));
  /** The Licences page, under "About Oriel". It has no command: the link is the way there. */
  protected readonly licencesUrl = internalUrl('licences');

  /**
   * The settings whose value on this page is the person's own for now: text they are typing or that has a
   * problem, a choice on its way to the main process or refused by it. Every other field shows what is saved.
   */
  private readonly mine = signal<ReadonlySet<SettingName>>(new Set());

  /**
   * The form's copy of the settings. It follows the main process field by field, so a change made in another
   * window or from the application menu shows here, and what the person has not saved yet stays.
   */
  private readonly draft = linkedSignal<Settings, Settings>({
    source: this.state.settings,
    computation: (saved, previous) => followSaved(saved, previous?.value, untracked(this.mine)),
  });

  protected readonly settingsForm = form(this.draft, SETTINGS_SCHEMA, {
    submission: {
      action: () => this.save(SETTING_NAMES),
      onInvalid: (root) => root().errorSummary()[0]?.fieldTree().focusBoundControl(),
    },
  });

  /** Under the search engine: what it is for, or why Custom has not been saved. */
  protected readonly engineHint = computed(() => {
    const draft = this.draft();
    const waiting =
      draft.searchEngine === 'custom' &&
      this.state.settings().searchEngine !== 'custom' &&
      problemsOf(draft).customSearchUrl !== undefined;
    return waiting
      ? 'Custom is not saved until the search address is valid'
      : 'Searches from the address bar use this engine';
  });

  /** This page's tab is the one on show. In a background tab the page is hidden and inert. */
  private readonly shown = computed(() => this.state.activeId() === this.tab().id);
  /** Whether the page has been on show yet. */
  private readonly seen = linkedSignal<boolean, boolean>({
    source: this.shown,
    computation: (shown, previous) => shown || previous?.value === true,
  });

  /** Asked for once, when the page is first on show. */
  protected readonly about = resource({
    params: () => (this.seen() ? true : undefined),
    loader: () => this.bridge.invoke('app:info'),
  });

  /** Whether the section the address names has been brought into view. A new address starts over. */
  private readonly revealed = linkedSignal({ source: this.path, computation: () => false });

  /**
   * When the address names a section, brings it into view and puts focus on its heading: once the page is on
   * show, and again whenever the address changes. Coming back to the tab leaves the page where it was.
   */
  private readonly reveal = afterRenderEffect(() => {
    if (!this.shown() || this.revealed()) {
      return;
    }
    this.revealed.set(true);
    // `oriel://settings/privacy/`, typed with a slash at the end, names the same section.
    const heading = this.sectionHeading(this.path().replace(/^\/+|\/+$/g, ''));
    // Focus alone would bring the heading only as far as the bottom edge of the page.
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus({ preventScroll: true });
  });

  /**
   * Asks for the versions again after they could not be read. The button goes away whatever the answer, so focus
   * waits on the section's heading, right above where the answer appears.
   */
  protected readVersionsAgain(): void {
    this.sectionHeading('about')?.focus();
    this.about.reload();
  }

  /** The person is changing this setting: until it is saved, the page shows their value, not the saved one. */
  protected own(name: SettingName): void {
    this.mine.update((mine) => new Set(mine).add(name));
  }

  /** Saves a setting the person has finished with: a switch or a choice at once, text when they leave it. */
  protected commit(name: SettingName): void {
    this.own(name);
    void submit<Settings[SettingName]>(this.settingsForm[name], () => this.save([name]));
  }

  protected commitOnEnter(event: Event, name: SettingName): void {
    // While an input method is composing, Enter belongs to the input method.
    if (event instanceof KeyboardEvent && event.isComposing) {
      return;
    }
    // With a single text field in it, the form would take Enter as "submit everything".
    event.preventDefault();
    this.commit(name);
  }

  protected clearBrowsingData(): void {
    this.commands.run('data.clear');
  }

  protected async reset(): Promise<void> {
    const sure = await this.confirm.ask({
      title: 'Reset settings?',
      message: TEXT.reset,
      confirm: 'Reset',
      destructive: true,
    });
    if (!sure) {
      return;
    }
    try {
      const saved = await this.bridge.invoke('settings:reset');
      // What the person had typed and not saved goes too: after a reset the page shows the defaults.
      this.mine.set(new Set());
      this.settingsForm().reset(saved);
      this.notifier.show({ message: 'Settings reset' });
    } catch {
      this.notifier.show({ message: 'Settings were not reset. Try again.' });
    }
  }

  /**
   * Sends what the person changed in these settings to the main process. A refusal comes back as an error on
   * the field it is about, in the main process's words; the field keeps what the person entered.
   */
  private async save(
    names: readonly SettingName[],
  ): Promise<ValidationError.WithOptionalFieldTree[]> {
    const refused: ValidationError.WithOptionalFieldTree[] = [];
    for (const name of names) {
      const message = await this.saveOne(name);
      if (message) {
        refused.push({ kind: 'refused', message, fieldTree: this.settingsForm[name] });
      }
    }
    return refused;
  }

  /** Saves one setting and takes the value as saved. Resolves with the words of a refusal, or `null`. */
  private async saveOne(name: SettingName): Promise<string | null> {
    const names = new Set([name]);
    let saved = this.state.settings();
    // Once more for a value the person changed while the last one was on its way.
    for (;;) {
      const sent = changesFor(name, this.draft(), saved);
      if (!sent) {
        this.release(names, saved);
        return null;
      }
      try {
        saved = await this.bridge.invoke('settings:set', sent);
      } catch (error) {
        return saveProblem(error);
      }
      const answer = saved;
      this.draft.update((draft) => adopt(draft, sent, answer));
      for (const each of SETTING_NAMES.filter((each) => each in sent)) {
        names.add(each);
      }
    }
  }

  /** The heading of a section by its name in the address (`privacy`), if the page has one by that name. */
  private sectionHeading(name: string): HTMLElement | undefined {
    if (!name) {
      return undefined;
    }
    const id = `${this.uid}-${name}`;
    return this.headings().find((each) => each.nativeElement.id === id)?.nativeElement;
  }

  /** A setting that is saved as the page shows it is the person's alone no longer: it follows the main process. */
  private release(names: ReadonlySet<SettingName>, saved: Settings): void {
    const draft = this.draft();
    this.mine.update(
      (mine) =>
        new Set([...mine].filter((each) => !names.has(each) || draft[each] !== saved[each])),
    );
  }
}
