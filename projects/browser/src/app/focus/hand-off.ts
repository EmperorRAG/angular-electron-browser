import {
  afterNextRender,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  Injector,
  Service,
  untracked,
} from '@angular/core';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { Raise } from '../overlay/raise';

/** Inside an element with this attribute, a pointer leaves keyboard focus where it put it (the find bar). */
const KEEPS_FOCUS = '[data-ori-keeps-focus]';
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);
const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** The element is somewhere to type: focus that a pointer put there is meant to stay. */
export function takesText(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  const tag = element.tagName;
  if (tag === 'INPUT') {
    return !NOT_TEXT.has(element.getAttribute('type')?.toLowerCase() ?? 'text');
  }
  return (
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (element as HTMLElement).isContentEditable === true ||
    TEXT_ROLES.has(element.getAttribute('role') ?? '')
  );
}

/**
 * Gives keyboard focus back to the page when the person is done in the chrome.
 *
 * The window UI and the page are separate documents, so a click on a toolbar button would leave focus on that
 * button, and Space would press it again instead of scrolling the page. The rules, as in every browser:
 * - a pointer action in the chrome hands focus back to the page once it is over, and once whatever it opened
 *   has closed, unless it put focus somewhere to type;
 * - what a shortcut opened while focus was in the page hands focus back when it closes;
 * - focus that the keyboard brought into the chrome (Tab, F6, a shortcut used there) stays in the chrome.
 * The main process has the last word: it moves focus only when the active tab shows a web page.
 *
 * Whether something has opened is known only once it is on the page. A popup is attached when the view is next
 * drawn, so nothing is decided before that; and what opens only on the main process's answer (the bookmark
 * editor, on a new bookmark) says so with `hold`.
 */
@Service()
export class FocusHandOff {
  private readonly document = inject(DOCUMENT);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly raise = inject(Raise);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** The last thing the person did in the window UI was done with a pointer. */
  private pointer = false;
  /** Where that pointer went down. */
  private target: Element | null = null;
  /** A shortcut pressed in the page opened what is open now. */
  private fromPage = false;
  /** How many requests are on their way whose answer may open something. */
  private waiting = 0;

  private readonly listening = this.listen();

  private readonly whenClosed = effect(() => {
    if (!this.raise.held()) {
      untracked(() => this.later(() => this.settle()));
    }
  });

  /**
   * What the person has just asked for is not over: a request is on its way to the main process, and what its
   * answer opens is not on show yet. Nothing is decided until the returned function is called; then the
   * hand-off goes on as after any click or shortcut, and waits for what has opened to close.
   *
   * The request counts as on its way until what its answer opened is on the page. The answer comes between
   * two drawings of the view, and for that moment nothing is open yet: a look at what the shortcut opened that
   * fell there would find nothing, and what then opened would keep the keyboard when it closed.
   */
  hold(): () => void {
    let held = true;
    this.waiting++;
    return () => {
      if (!held) {
        return;
      }
      held = false;
      this.later(() => {
        this.waiting--;
        this.forgetShortcutThatOpenedNothing();
        this.settle();
      });
    };
  }

  private listen(): void {
    const view = this.document.defaultView;
    if (!view) {
      return;
    }
    const onPointerDown = (event: Event): void => {
      this.pointer = true;
      this.target = event.target instanceof view.Element ? event.target : null;
    };
    const onKeyDown = (): void => {
      this.pointer = false;
    };
    const onPointerDone = (): void => this.later(() => this.settle());
    // Capturing: a handler that stops the event must not hide it from here.
    view.addEventListener('pointerdown', onPointerDown, true);
    view.addEventListener('keydown', onKeyDown, true);
    view.addEventListener('pointerup', onPointerDone, true);
    view.addEventListener('dragend', onPointerDone, true);
    const stopCommands = this.bridge.on('command', ({ from }) => {
      // A command comes from a key or a menu. From a key pressed in the page, what it opens belongs to the page.
      this.pointer = false;
      this.fromPage = from === 'page';
      this.later(() => this.forgetShortcutThatOpenedNothing());
    });
    this.destroyRef.onDestroy(() => {
      view.removeEventListener('pointerdown', onPointerDown, true);
      view.removeEventListener('keydown', onKeyDown, true);
      view.removeEventListener('pointerup', onPointerDone, true);
      view.removeEventListener('dragend', onPointerDone, true);
      stopCommands();
    });
  }

  /** A shortcut that opened nothing was for moving focus: focus stays where the command put it. */
  private forgetShortcutThatOpenedNothing(): void {
    if (!this.raise.held() && this.waiting === 0) {
      this.fromPage = false;
    }
  }

  /**
   * After the event's own handlers, after what they changed is on the page (that is when a popup they opened is
   * attached, and holds its raise), and one turn after that, when an overlay that closed has put focus back on
   * what opened it.
   */
  private later(task: () => void): void {
    afterNextRender({ read: () => setTimeout(task) }, { injector: this.injector });
  }

  private settle(): void {
    if (this.raise.held() || this.waiting > 0) {
      return; // decided when what is open closes, or when what is on its way has arrived
    }
    const wanted = this.pointer || this.fromPage;
    this.fromPage = false;
    if (
      !wanted ||
      takesText(this.document.activeElement) ||
      (this.pointer && this.target?.closest(KEEPS_FOCUS))
    ) {
      return;
    }
    // Handed on once: a click that closes a popup comes here twice, for the click and for the popup.
    this.pointer = false;
    void this.bridge.invoke('focus:page');
  }
}
