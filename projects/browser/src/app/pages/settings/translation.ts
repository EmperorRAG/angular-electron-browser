import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { disabled, form, FormField } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import type { LanguagesState } from '@oriel/contract';
import { OriBytes } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { languageName } from '../../shared/language-name';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { ListFocus } from '../../shared/list-focus';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import {
  alwaysChoices,
  type AlwaysChoices,
  alwaysRefused,
  type FilesActions,
  type FilesView,
  LANGUAGE_ACTIONS,
  type LanguageActionId,
  languagesNews,
  languagesPhase,
  languagesView,
  type LanguageView,
  lockedNote,
  READER_ACTIONS,
  readerRemoveQuestion,
  READERS_HINT,
  readersNews,
  readersPhase,
  readersView,
  type ReaderView,
  removeQuestion,
  sameChoices,
} from './translation-view';

let nextId = 0;
let nextTurn = 0;

/**
 * The languages of the Translation section of the Settings page, under its first switch: for each language Oriel
 * translates from, its size, where its files stand, the one button that fits (Download, Cancel or Remove) and
 * "Always translate". Under them, made the same way, "Text in pictures": for each language Oriel reads in
 * pictures, its picture reader's size, where its files stand and the one button that fits. The main process owns
 * all of it (`BrowserState.languages()`); this draws it and sends the person's requests. A private window shows
 * both lists and changes nothing.
 *
 * A button that a change of state takes away (Download becomes Cancel, Cancel becomes Download, Remove leaves
 * Download) takes focus with it, whether the person asked for the change or the download moved on by itself.
 * `ListFocus` gives focus to the button that took its place in the same row, or to the language's name when the
 * row has no button left, or to a neighbour when the row leaves the list, or to `otherwise` when no row is left.
 * Each list has its own: a language and its picture reader share a code.
 */
@Component({
  selector: 'ori-translation-languages',
  imports: [FormField, ListFocus, MatButton, MatCheckbox, MatIcon],
  providers: [OriBytes],
  templateUrl: './translation.html',
  styleUrl: './translation.scss',
})
export class TranslationLanguages {
  /** What takes focus when the last row of either list, a language or a picture reader, leaves with the focus in it. */
  readonly otherwise = input<HTMLElement | null>(null);

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly bytes = inject(OriBytes);
  private readonly injector = inject(Injector);

  /** Starts every id in the list: ids are unique in the window, and several tabs can show Settings. */
  protected readonly id = `ori-translation-${nextId++}`;
  protected readonly actions = LANGUAGE_ACTIONS;

  private readonly format = (bytes: number): string => this.bytes.transform(bytes);
  private readonly canChange = computed(() => this.state.languages().canChange);
  /** Why this window cannot change the languages, in place of their buttons: it is private, or Oriel saves nothing. */
  protected readonly note = computed(() =>
    lockedNote(this.canChange(), this.state.window().private),
  );
  protected readonly languages = computed(() =>
    languagesView(this.state.languages(), languageName, this.format),
  );
  /** The languages listed, by code, in their order: `ListFocus`'s entries. */
  protected readonly entries = computed(() => this.languages().map(({ from }) => from));

  protected readonly readerActions = READER_ACTIONS;
  protected readonly readersHint = READERS_HINT;
  protected readonly readers = computed(() =>
    readersView(this.state.languages(), languageName, this.format),
  );
  /**
   * What describes the picture readers' list: its hint, and where the languages cannot be changed, the note above
   * both lists, which is said once on the page.
   */
  protected readonly readersDescribedBy = computed(() =>
    this.note() ? `${this.id}-readers-hint ${this.id}-locked` : `${this.id}-readers-hint`,
  );
  /** The picture readers listed, by their language's code, in their order: their `ListFocus`'s entries. */
  protected readonly readerEntries = computed(() => this.readers().map(({ from }) => from));

  /** The slice, compared by where each language's files stand: a download that only moves on is the same moment. */
  private readonly moment = computed(() => this.state.languages(), {
    equal: (a, b) => languagesPhase(a) === languagesPhase(b),
  });
  /**
   * The words of the list's status region: empty when the page opens, then what changed last. The region is there
   * from the start, so that each change is announced, and only a change is.
   */
  protected readonly announcement = linkedSignal<LanguagesState, string>({
    source: this.moment,
    computation: (now, previous) =>
      previous ? languagesNews(previous.source, now, languageName) : '',
  });

  /** The slice, compared by where each picture reader's files stand. */
  private readonly readersMoment = computed(() => this.state.languages(), {
    equal: (a, b) => readersPhase(a) === readersPhase(b),
  });
  /** The words of the picture readers' status region, as the languages' (`announcement`). */
  protected readonly readersAnnouncement = linkedSignal<LanguagesState, string>({
    source: this.readersMoment,
    computation: (now, previous) =>
      previous ? readersNews(previous.source, now, languageName) : '',
  });

  /** Main's "Always translate" for each language. A download that moves on changes none of it. */
  private readonly alwaysOfMain = computed(() => alwaysChoices(this.state.languages()), {
    equal: sameChoices,
  });
  /**
   * The checkboxes' model, one field for each language: it follows main's choices, and holds the person's while it
   * is on its way there. Where the window cannot change the languages, every checkbox shows main's choice and is
   * unavailable.
   */
  private readonly always = linkedSignal<AlwaysChoices>(() => this.alwaysOfMain());
  protected readonly alwaysForm = form(this.always, (path) => {
    disabled(path, { when: () => !this.canChange() });
  });

  /** The newest request about each language's "Always translate", by code: the one whose answer counts. */
  private readonly turns = signal<ReadonlyMap<string, number>>(new Map());

  /** Starts the ids of a language's row. */
  protected prefixOf(view: LanguageView): string {
    return `${this.id}-${view.from}`;
  }

  /** Starts the ids of a picture reader's row: apart from its language's. */
  protected readerPrefixOf(view: ReaderView): string {
    return `${this.id}-reader-${view.from}`;
  }

  /** What describes a row's button: where the row's files stand, and why a download failed. */
  protected describedBy(prefix: string, view: FilesView): string {
    return view.reason ? `${prefix}-state ${prefix}-reason` : `${prefix}-state`;
  }

  protected act(action: LanguageActionId, view: LanguageView): void {
    void this.request(LANGUAGE_ACTIONS, removeQuestion, action, view);
  }

  protected actOnReader(action: LanguageActionId, view: ReaderView): void {
    void this.request(READER_ACTIONS, readerRemoveQuestion, action, view);
  }

  /**
   * Asks the main process to translate a language by itself, or no longer. The checkbox's field holds the click
   * until the main process has answered, and then what the main process holds: its new choice, or the old one
   * after a refusal, which a notice also says. The site-information popup's choices work the same way.
   */
  protected async setAlways(view: LanguageView, always: boolean): Promise<void> {
    const { from } = view;
    const turn = nextTurn++;
    this.turns.update((turns) => new Map(turns).set(from, turn));
    // Signal Forms gives a control a value only when it differs from the one it gave it last, and the checkbox
    // made the click itself. Main's choice goes back once the click is drawn, even if the answer comes first.
    const drawn = new Promise<void>((resolve) => {
      afterNextRender(() => resolve(), { injector: this.injector });
    });
    try {
      await this.bridge.invoke('languages:always', { from, always });
    } catch {
      this.notifier.show({ message: alwaysRefused(view.name) });
    }
    await drawn;
    // A later click about the same language is still on its way: its answer says what the checkbox shows.
    if (this.turns().get(from) !== turn) {
      return;
    }
    const held = this.alwaysOfMain()[from] ?? false;
    this.always.update((choices) => ({ ...choices, [from]: held }));
  }

  /**
   * Asks the main process for a change to a row's files, with the button of `actions` the person pressed. Remove
   * deletes files that take a while to fetch again: it asks first (`question`). How it goes is in the `languages`
   * slice; a refusal is said in a notice.
   */
  private async request<View extends FilesView>(
    actions: FilesActions,
    question: (view: View) => ConfirmRequest,
    action: LanguageActionId,
    view: View,
  ): Promise<void> {
    if (action === 'remove' && !(await this.confirm.ask(question(view)))) {
      return;
    }
    const { channel, refused } = actions[action];
    try {
      await this.bridge.invoke(channel, { from: view.from });
    } catch {
      this.notifier.show({ message: refused(view.name) });
    }
  }
}
