import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  InjectionToken,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Prompt } from '@oriel/contract';
import {
  detectPlatform,
  type OriPermissionDecision,
  OriPermissionPrompt,
  parseShortcuts,
  toShortcutLabel,
} from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { takesText } from '../../focus/hand-off';
import { Raise, RaiseWhile } from '../../overlay/raise';
import { BrowserState } from '../../state/browser-state';
import { PromptView } from '../../state/prompt-view';
import { ExternalPrompt } from './external-prompt';
import { askerName, spokenText } from './prompt-text';
import { type SignInDetails, SignInPrompt } from './sign-in-prompt';

/** A menu, a panel or a dialog of the window UI. Focus inside one stays there. */
const OVERLAY = '.cdk-overlay-pane';
/**
 * How long the words of an announcement stay in the live region. A screen reader speaks them when they are put
 * there; taking them out again keeps a question that has gone from being found there later.
 */
const SPOKEN_FOR_MS = 10_000;

/**
 * How long a question has to be on show before a yes to it counts, in milliseconds. A page knows where its
 * question will be drawn and can ask at the moment a person is about to click or press a key there for another
 * reason: a yes that comes sooner than a person can have read the question is not an answer to it. Half a
 * second is the time Chromium keeps its own permission prompts from being answered.
 */
export const ANSWER_DELAY = new InjectionToken<number>('ANSWER_DELAY', { factory: () => 500 });

/**
 * What a page asks of the person, drawn over the top of the page area: a permission, a user name and password,
 * leave to open another app. One question shows at a time, the oldest of the active tab.
 *
 * None of them is modal. A question takes keyboard focus only when focus is already in the window UI, and not
 * from someone who is typing there; a person who is in the page, or typing, is told about it instead and comes
 * here with F6. An answer goes to the main process and focus goes back to the page. A question can also be put
 * aside without an answer (Escape or × on a permission, a press on the page beside any of them, Tab pressed in
 * the page under it): it then waits behind the toolbar's button.
 *
 * While no question waits, the layer has no box at all (`prompt-layer--idle`): it lies over nothing of the page
 * area, and over none of the text of Oriel's own pages.
 */
@Component({
  selector: 'ori-prompt-layer',
  imports: [OriPermissionPrompt, SignInPrompt, ExternalPrompt, RaiseWhile],
  templateUrl: './prompt-layer.html',
  styleUrl: './prompt-layer.scss',
  host: {
    'data-ori-pane': 'prompt',
    '[class.prompt-layer--idle]': '!asking()',
    '(document:pointerdown)': 'onPress($event)',
  },
})
export class PromptLayer {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly view = inject(PromptView);
  private readonly raise = inject(Raise);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly commands = inject(UiCommands);
  private readonly answerDelay = inject(ANSWER_DELAY);
  private readonly platform = detectPlatform();

  /** A question waits for the person: the window UI has to be above the page to show it. */
  protected readonly asking = computed(() => this.view.showing() !== null);
  protected readonly askerName = askerName;

  /**
   * The question on show, as a list of at most one: `@for` gives every question a card of its own, so nothing
   * ticked or typed in one is carried into the next. It waits for the raise, because until the window UI is
   * above the page the question would be drawn behind it.
   */
  protected readonly shown = computed<readonly Prompt[]>(() => {
    const prompt = this.view.showing();
    return prompt && this.raise.raised() ? [prompt] : [];
  });
  private readonly shownId = computed(() => this.shown()[0]?.id ?? null);

  private readonly question = viewChild('question', { read: ElementRef<HTMLElement> });
  private readonly signInPrompt = viewChild(SignInPrompt);

  /** Where focus was when a question took it. Putting the question aside gives focus back to it. */
  private readonly returnTo = signal<HTMLElement | null>(null);
  /** A question the person is done with (answered, or pressed away): once it has gone, focus is the page's. */
  private readonly toPage = signal<string | null>(null);
  /** The question that has been on show long enough for a yes to it to count (see `ANSWER_DELAY`). */
  private readonly settled = signal<string | null>(null);

  /** "Press F6 to answer.", with the key the main process listens for. */
  private readonly hint = computed(() => {
    const [key] = parseShortcuts(this.commands.keys('pane.next'), this.platform);
    return key ? `Press ${toShortcutLabel(key, this.platform)} to answer.` : '';
  });

  /**
   * Looks after focus when the question on show changes. A component's effects run before its template does, so
   * the question that is going is still in the document here: focus leaves it now, for somewhere that stays,
   * instead of being dropped when the question is taken away.
   */
  private readonly leaving = effect(() => {
    const next = this.shownId();
    untracked(() => {
      const done = this.toPage();
      if (done !== null && done !== next) {
        this.toPage.set(null);
        this.returnTo.set(null);
        // Another question of this tab takes focus when it is drawn. Otherwise the person goes back to the page.
        if (next === null) {
          void this.bridge.invoke('focus:page');
        }
        return;
      }
      // Put aside from the keyboard, a change of tab, or the page withdrew its question.
      if (this.element.contains(this.element.ownerDocument.activeElement)) {
        // With another question on its way, focus stays in the window UI for it: handed to the page, it
        // would leave that question neither focused nor announced.
        this.giveFocusBack(next === null);
      }
      if (next === null) {
        this.returnTo.set(null);
      }
    });
  });

  /** Starts the wait before a yes counts, for every question as it comes on show. */
  private readonly settling = effect((onCleanup) => {
    const id = this.shownId();
    untracked(() => this.settled.set(null));
    if (id !== null) {
      const timer = setTimeout(() => this.settled.set(id), this.answerDelay);
      onCleanup(() => clearTimeout(timer));
    }
  });

  /**
   * The person tabs on in the page while its question lies over it. The question steps aside, so that nothing
   * they tab to is hidden under it (WCAG 2.4.11), and they are told where it went.
   */
  private readonly steppingAside = inject(DestroyRef).onDestroy(
    this.bridge.on('page', ({ kind, tabId }) => {
      const prompt = this.view.showing();
      if (kind === 'tabbed' && prompt?.tabId === tabId) {
        this.view.putAside(prompt.id);
        void this.announcer.announce(
          'The site’s question is waiting in the toolbar.',
          'polite',
          SPOKEN_FOR_MS,
        );
      }
    }),
  );

  /** A question has been drawn: take the person to it, or tell them about it. */
  private readonly arriving = afterRenderEffect({
    mixedReadWrite: () => {
      const question = this.question()?.nativeElement;
      if (question) {
        untracked(() => this.greet(question));
      }
    },
  });

  protected decide(id: string, rememberable: boolean, decision: OriPermissionDecision): void {
    if (decision.allow && this.settled() !== id) {
      return;
    }
    this.answer(id, () =>
      this.bridge.invoke('prompt:permission', {
        id,
        allow: decision.allow,
        remember: rememberable && decision.remember,
      }),
    );
  }

  protected signIn(id: string, { username, password }: SignInDetails): void {
    this.answer(id, () => this.bridge.invoke('prompt:sign-in', { id, username, password }));
  }

  protected openApp(id: string, allow: boolean): void {
    if (allow && this.settled() !== id) {
      return;
    }
    this.answer(id, () => this.bridge.invoke('prompt:external', { id, allow }));
  }

  protected cancel(id: string): void {
    this.answer(id, () => this.bridge.invoke('prompt:cancel', { id }));
  }

  /** Hides the question without an answer. The page keeps waiting, and the toolbar offers the question again. */
  protected putAside(id: string): void {
    this.view.putAside(id);
  }

  /** A press on the page area beside the question: the person wants the page, not the question. */
  protected onPress(event: Event): void {
    const id = this.shownId();
    const target = event.target;
    // The page area is the element this layer lies over. The layer itself lets presses through (see the
    // stylesheet), so a press beside the question lands on the page area or on something in it.
    const pageArea = this.element.parentElement;
    if (
      id === null ||
      !(target instanceof Node) ||
      !pageArea?.contains(target) ||
      this.element.contains(target)
    ) {
      return;
    }
    this.toPage.set(id);
    this.view.putAside(id);
  }

  /**
   * Sends an answer. The question stays until the main process has taken it away, so a second press while the
   * answer is on its way adds nothing.
   */
  private answer(id: string, send: () => Promise<void>): void {
    if (this.toPage() === id) {
      return;
    }
    this.toPage.set(id);
    void send().catch(() => {
      // The answer did not arrive. The question is still there to answer, and focus stays with it.
      if (this.toPage() === id) {
        this.toPage.set(null);
      }
      void this.announcer.announce(
        'Your answer could not be sent. Try again.',
        'assertive',
        SPOKEN_FOR_MS,
      );
    });
  }

  private greet(question: HTMLElement): void {
    const owner = question.ownerDocument;
    const active = owner.activeElement;
    // The document has focus when the person is in the window UI. In the page (or in another window) it has
    // none, and a question that took focus would pull them out of what they are doing.
    if (!owner.hasFocus() || active?.closest(OVERLAY) || (takesText(active) && !this.awaited())) {
      void this.announcer.announce(spokenText(question, this.hint()), 'assertive', SPOKEN_FOR_MS);
      return;
    }
    if (active instanceof HTMLElement && active !== owner.body && !this.element.contains(active)) {
      this.returnTo.set(active);
    }
    const signIn = this.signInPrompt();
    if (signIn) {
      signIn.focus();
    } else {
      question.focus();
    }
  }

  /**
   * Whether the question on show is the answer to something the person is waiting for: a sign-in that a server
   * wants before it gives the page they just sent this tab to. Only that question may take focus from a field
   * they are typing in, which is then the address bar they sent the tab from.
   *
   * Any other question arrives when its page chooses. Focus that moved to it from a text field would put what
   * the person types next, and the Enter that follows, into the question: a page could have a search or a
   * password sent to its own server as a user name.
   */
  private awaited(): boolean {
    const prompt = this.shown()[0];
    return (
      prompt?.kind === 'signIn' &&
      this.state.tabs().some((tab) => tab.id === prompt.tabId && tab.pendingUrl !== null)
    );
  }

  /**
   * Focus goes back to where the question took it from. When that is gone it goes to the page, unless another
   * question is about to take it (`toPage` false).
   */
  private giveFocusBack(toPage: boolean): void {
    const target = this.returnTo();
    this.returnTo.set(null);
    if (target?.isConnected) {
      target.focus();
      if (target.ownerDocument.activeElement === target) {
        return;
      }
    }
    if (toPage) {
      void this.bridge.invoke('focus:page');
    }
  }
}
