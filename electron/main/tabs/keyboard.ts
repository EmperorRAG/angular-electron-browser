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
 * Windows and Linux do part of this by themselves, and too little of it: when the view that has the keyboard is
 * destroyed (its tab closed), they give the keyboard to the window UI's view, and say so before they say that
 * the page has gone. That is not the person going to the window UI. The page that was there a moment ago still
 * counts as the one that had the keyboard, and the keyboard is handed on from it as on macOS, where it stays
 * in the view that went.
 *
 * Pure: the tab controller passes in what focuses a view, and what tells a moment from a while.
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
  /**
   * Calls `done` once the system has said all it has to say of what is happening now, and before anything the
   * person does next: a view that is destroyed loses the keyboard and is gone within one such moment.
   * `setImmediate` does this.
   */
  readonly afterThisMoment: (done: () => void) => void;
}

export interface Keyboard<Page> {
  /** A page's view gained the keyboard: the person clicked in it, or the browser put the keyboard there. */
  pageFocused(page: Page): void;
  /** The window UI's view gained the keyboard: the system says so, also when it took it from a view that went. */
  uiFocused(): void;
  /**
   * A command wants the window UI's keyboard while the window is behind others (the window's `sendCommand`, AM-6):
   * Oriel's bookkeeping names the window UI from now, and a page held back for `settle` is dropped, so that the
   * later of the two wishes wins. Focuses nothing: the window hands the UI the keyboard at its focus.
   */
  wantUi(): void;
  /**
   * `page` is the page on show now; `null` when the window UI draws what the tab shows, or there is no tab.
   * When the keyboard was in a page that is not the one on show any more, it is handed on.
   */
  shown(page: Page | null): void;
  /**
   * The browser puts the keyboard in `page` (the person sent its tab somewhere, or asked for the page). Done at
   * once in the window the person is working in; in a window behind others it is held back for `settle`, since
   * focusing a view there brings the window forward over other apps (AM-6).
   */
  focus(page: Page): void;
  /** The page that has the keyboard by Oriel's own bookkeeping; `null`: the window UI, or nothing yet. */
  held(): Page | null;
  /** The window has become the one the person is working in: hands on what was held back while it was not. */
  settle(): void;
}

export function createKeyboard<Page>(deps: KeyboardDeps<Page>): Keyboard<Page> {
  /** The page whose view has the keyboard. `null`: the window UI has it, or nothing has had it yet. */
  let holder: Page | null = null;
  let onShow: Page | null = null;
  /**
   * The page the window UI's view took the keyboard from within this moment. Put away before the moment is
   * over, it is the page that had the keyboard: the system took the keyboard out of a view that was going.
   */
  let justLeft: Page | null = null;
  /** The page the browser put the keyboard in while the window was behind others: focused at `settle`. */
  let owed: Page | null = null;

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
      justLeft = null;
      owed = null;
    },
    uiFocused() {
      const from = holder;
      holder = null;
      if (from !== null) {
        justLeft = from;
        deps.afterThisMoment(() => {
          if (justLeft === from) {
            justLeft = null;
          }
        });
      }
    },
    wantUi() {
      holder = null;
      justLeft = null;
      owed = null;
    },
    shown(page) {
      onShow = page;
      if (holder === null && justLeft !== null && justLeft !== page) {
        holder = justLeft;
        justLeft = null;
      }
      follow();
    },
    focus(page) {
      holder = page;
      justLeft = null;
      if (deps.windowFocused()) {
        owed = null;
        deps.focusPage(page);
      } else {
        owed = page;
      }
    },
    held: () => holder,
    settle() {
      if (!deps.windowFocused()) {
        return;
      }
      const due = owed;
      owed = null;
      // Still the page on show: it is given the keyboard now, also when the system gave the window UI the
      // keyboard back as the window came forward.
      if (due !== null && due === onShow) {
        holder = due;
        justLeft = null;
        deps.focusPage(due);
        return;
      }
      follow();
    },
  };
}
