/**
 * Which of a window's views has the keyboard, and where the keyboard goes when that view is put away.
 *
 * A window is the window UI's view and one view per tab, and the keyboard is in exactly one of them. A tab's
 * view is put away when the tab stops showing a web page (the load failed, the page crashed, the tab went to
 * one of Oriel's own pages), when another tab becomes active, and when its tab closes. Chromium leaves the
 * keyboard in a view that is put away: every key the person presses then goes to something they cannot see.
 * So the keyboard follows the page area: it goes to the page that is on show now, or, when the window UI draws
 * what the tab shows, to the window UI.
 *
 * Pure: the tab controller passes in what focuses a view.
 */
export interface KeyboardDeps<Page> {
  /**
   * The window is the one the person is working in. A view is given the keyboard only then: in a window behind
   * others, focusing a view can bring the window forward. What is held back is handed on by `settle`.
   */
  readonly windowFocused: () => boolean;
  readonly focusPage: (page: Page) => void;
  /** No page is on show: the window UI draws what the tab shows, and takes the keyboard. */
  readonly focusUi: () => void;
}

export interface Keyboard<Page> {
  /** A page's view gained the keyboard: the person clicked in it, or the browser put the keyboard there. */
  pageFocused(page: Page): void;
  /** The window UI's view gained the keyboard. */
  uiFocused(): void;
  /**
   * `page` is the page on show now; `null` when the window UI draws what the tab shows, or there is no tab.
   * When the keyboard was in a page that is not the one on show any more, it is handed on.
   */
  shown(page: Page | null): void;
  /** The window has become the one the person is working in: hands on what was held back while it was not. */
  settle(): void;
}

export function createKeyboard<Page>(deps: KeyboardDeps<Page>): Keyboard<Page> {
  /** The page whose view has the keyboard. `null`: the window UI has it, or nothing has had it yet. */
  let holder: Page | null = null;
  let onShow: Page | null = null;

  function follow(): void {
    if (holder === null || holder === onShow || !deps.windowFocused()) {
      return;
    }
    // Said before it is done: a view that does not report its focus must not be handed the keyboard twice.
    holder = onShow;
    if (onShow === null) {
      deps.focusUi();
    } else {
      deps.focusPage(onShow);
    }
  }

  return {
    pageFocused(page) {
      holder = page;
    },
    uiFocused() {
      holder = null;
    },
    shown(page) {
      onShow = page;
      follow();
    },
    settle: follow,
  };
}
