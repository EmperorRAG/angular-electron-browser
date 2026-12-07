import { DestroyRef, DOCUMENT, effect, inject, Service, untracked } from '@angular/core';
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
 */
@Service()
export class FocusHandOff {
  private readonly document = inject(DOCUMENT);
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly raise = inject(Raise);
  private readonly destroyRef = inject(DestroyRef);

  /** The last thing the person did in the window UI was done with a pointer. */
  private pointer = false;
  /** Where that pointer went down. */
  private target: Element | null = null;
  /** A shortcut pressed in the page opened what is open now. */
  private fromPage = false;

  private readonly listening = this.listen();

  private readonly whenClosed = effect(() => {
    if (!this.raise.held()) {
      untracked(() => this.later(() => this.settle()));
    }
  });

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
      this.later(() => {
        if (!this.raise.held()) {
          this.fromPage = false; // it opened nothing: focus is where the command put it
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      view.removeEventListener('pointerdown', onPointerDown, true);
      view.removeEventListener('keydown', onKeyDown, true);
      view.removeEventListener('pointerup', onPointerDone, true);
      view.removeEventListener('dragend', onPointerDone, true);
      stopCommands();
    });
  }

  /** After the event's own handlers, and after an overlay that closed has put focus back on what opened it. */
  private later(task: () => void): void {
    setTimeout(task);
  }

  private settle(): void {
    if (this.raise.held()) {
      return; // decided when what is open closes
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
    void this.bridge.invoke('focus:page');
  }
}
