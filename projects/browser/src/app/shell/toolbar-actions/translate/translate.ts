import { LiveAnnouncer } from '@angular/cdk/a11y';
import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  model,
  viewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCheckbox, type MatCheckboxChange } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import type { TabState } from '@oriel/contract';
import { OriBytes, OriToolbarAction } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { UiCommands } from '../../../commands/ui-commands';
import { languageName } from '../../../shared/language-name';
import { BrowserState } from '../../../state/browser-state';
import { Notifier } from '../../../state/notifier';
import { TOOLBAR_POPUP, ToolbarPopup } from '../popup/popup';
import { tooltipSide } from '../tooltip-side';
import {
  picturesNews,
  picturesRead,
  type PicturesSeen,
  type TranslateButton,
  type TranslateRequest,
  translateView,
  translationNews,
  type TranslationSeen,
} from './translate-view';

let nextId = 0;

/**
 * The Translate action of a web page and its popup, which says what Oriel can do with the page's language and
 * how far a translation has got, and under that the same for the text in the page's pictures. The button shows
 * from the moment Oriel offers to translate the page or reads its pictures, and while the popup is open. The
 * `page.translate` command ("Translate page…" in the menus) opens the popup also where Oriel cannot tell the
 * page's language, and offers every language it translates and every one it reads in pictures.
 *
 * The component is there for every web page, also while its button is not: it carries out the command and
 * tells a screen reader, once, when the translation or the reading of the pictures changes phase.
 */
@Component({
  selector: 'ori-translate-action',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    FormField,
    MatButton,
    MatCheckbox,
    MatIcon,
    MatIconButton,
    MatProgressBar,
    OriToolbarAction,
    ToolbarPopup,
  ],
  providers: [OriBytes],
  templateUrl: './translate.html',
  styleUrl: './translate.scss',
})
export class TranslateAction {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly notifier = inject(Notifier);
  private readonly bytes = inject(OriBytes);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly side = tooltipSide();
  protected readonly popup = TOOLBAR_POPUP;
  protected readonly titleId = `ori-translate-popup-title-${nextId++}`;

  /** The active tab, which shows a web page. */
  readonly tab = input.required<TabState>();
  /** The toolbar shows the button: Oriel offers to translate the page, and there is room, or the popup is open. */
  readonly shown = input(false);
  /**
   * The popup is open, or has closed and not yet given focus back to the button. The toolbar keeps the button
   * for that long, also where Oriel offers nothing: the popup hangs from it and focus returns to it.
   */
  readonly showing = model(false);

  private readonly tabId = computed(() => this.tab().id);
  /** Another tab closes the popup: what it says is the active tab's. */
  protected readonly open = linkedSignal({ source: this.tabId, computation: () => false });

  private readonly button = viewChild('button', { read: ElementRef<HTMLButtonElement> });
  private readonly title = viewChild('title', { read: ElementRef<HTMLElement> });

  private readonly pair = computed(() => {
    const from = this.tab().translation.from;
    return this.state.languages().pairs.find((pair) => pair.from === from);
  });

  protected readonly view = computed(() =>
    translateView({
      tabId: this.tab().id,
      translation: this.tab().translation,
      pictures: this.tab().pictures,
      languages: this.state.languages(),
      privateWindow: this.state.window().private,
      bytes: (bytes) => this.bytes.transform(bytes),
    }),
  );
  /** Main's choice for the page's language: "Always translate" it. */
  private readonly alwaysOfMain = computed(() => this.pair()?.always ?? false);
  /** The checkbox shows main's choice, and the person's while it is on its way there. */
  private readonly always = linkedSignal(() => ({ always: this.alwaysOfMain() }));
  protected readonly alwaysForm = form(this.always);

  private readonly onCommand = this.commands.handle('page.translate', () => this.openFromCommand());

  /**
   * The phases, where they were seen last: a change of one on the same page is news to a screen reader. Each
   * look is a value of its own, so that the same words are said again when they are news again. The words of
   * both go out as one message: a second one would take the place of the first before it was read.
   */
  private readonly news = linkedSignal<
    { readonly text: TranslationSeen; readonly pictures: PicturesSeen },
    { readonly words: string | null }
  >({
    source: () => {
      const { id, url, translation, pictures } = this.tab();
      return {
        text: { tabId: id, url, phase: translation.phase, from: translation.from },
        pictures: {
          tabId: id,
          url,
          phase: pictures.phase,
          from: pictures.from,
          read: picturesRead(pictures),
        },
      };
    },
    computation: (now, before) => {
      const said = [
        translationNews(before?.source.text, now.text),
        picturesNews(before?.source.pictures, now.pictures),
      ].filter((words) => words !== null);
      return { words: said.length > 0 ? said.join('. ') : null };
    },
  });

  private readonly tell = effect(() => {
    const { words } = this.news();
    if (words) {
      void this.announcer.announce(words);
    }
  });

  /**
   * A control that the new state does not have takes focus with it ("Translate" once the translation runs).
   * Focus then goes to the popup's first control, or its heading, as it does when the popup opens.
   */
  private readonly keepFocus = afterRenderEffect(() => {
    this.view();
    const title: HTMLElement | undefined = this.title()?.nativeElement;
    const panel = title?.parentElement;
    if (!panel || panel.contains(this.document.activeElement)) {
      return;
    }
    panel.querySelector<HTMLElement>('[cdkfocusinitial]')?.focus();
  });

  protected show(): void {
    this.showing.set(true);
    this.open.set(true);
  }

  /** The overlay has closed, whatever closed it, and focus is back on the button. */
  protected closed(): void {
    this.open.set(false);
    this.showing.set(false);
  }

  protected send(button: TranslateButton): void {
    const request: TranslateRequest = button.request;
    switch (request.channel) {
      case 'translation:translate':
        void this.bridge.invoke(request.channel, request.arg);
        break;
      case 'translation:show-original':
        void this.bridge.invoke(request.channel, request.arg);
        break;
      case 'languages:cancel':
        void this.bridge.invoke(request.channel, request.arg);
        break;
      case 'pictures:translate':
        void this.bridge.invoke(request.channel, request.arg);
        break;
      case 'readers:cancel':
        void this.bridge.invoke(request.channel, request.arg);
        break;
    }
  }

  protected setAlways(from: string, event: MatCheckboxChange): void {
    // Taken, it comes back in the languages slice, which the checkbox follows.
    this.bridge.invoke('languages:always', { from, always: event.checked }).then(
      () => undefined,
      () => {
        this.notifier.show({
          message: `Always translate ${languageName(from)} was not changed. Try again.`,
        });
        this.putBack();
      },
    );
  }

  /**
   * Shows main's choice again, after a choice that was not taken.
   *
   * Signal Forms gives a control a value only when it differs from the one it gave it last, and the control
   * made the person's choice itself. So main's choice goes back after the view has drawn the person's.
   */
  private putBack(): void {
    if (this.destroyRef.destroyed) {
      return;
    }
    afterNextRender(() => this.always.set({ always: this.alwaysOfMain() }), {
      injector: this.injector,
    });
  }

  /**
   * The command opens the popup from the button, as a click would, so that focus comes back to the button when
   * it closes. Where Oriel offers nothing the button is not there yet: the toolbar draws it first.
   */
  private openFromCommand(): void {
    if (this.open()) {
      return;
    }
    const button: HTMLButtonElement | undefined = this.button()?.nativeElement;
    if (button) {
      button.focus();
      this.show();
      return;
    }
    this.showing.set(true);
    afterNextRender(
      () => {
        this.button()?.nativeElement.focus();
        this.open.set(true);
      },
      { injector: this.injector },
    );
  }
}
