import {
  type EdgeInsets,
  NO_INSETS,
  noticeBounds,
  pageBounds,
  type Rect,
  type Size,
} from './layout';

/** The part of Electron's `View` the page area uses. Tests pass plain objects. */
export interface AreaView {
  setBounds(bounds: Rect): void;
  setVisible(visible: boolean): void;
}

export interface AreaContainer {
  getBounds(): Size;
  /** Re-adding a child moves it; `index` 0 is the bottom of the stack and no index is the top. */
  addChildView(view: AreaView, index?: number): void;
  removeChildView(view: AreaView): void;
}

/**
 * The page area's own account of what is on top where (plan A.7), for automation's picture of the window and for
 * `viewAt`. Pure: the page area answers it from what it already knows.
 */
export interface AreaAccount {
  readonly size: Size;
  readonly ui: Rect;
  readonly page: Rect | null;
  readonly top: 'ui' | 'page' | 'cover';
  readonly raised: boolean;
  readonly notice: boolean;
  readonly owed: boolean;
}

export interface PageArea {
  /** Adds a tab's view to the window, hidden and at the bottom of the stack. */
  attach(view: AreaView): void;
  detach(view: AreaView): void;
  /** Makes `view` the page on show, or shows none (`null`: the window UI is drawing the page). */
  show(view: AreaView | null): void;
  setInsets(insets: EdgeInsets): void;
  /** Raised: the window UI covers the page, for menus, popups and dialogs. Lowered: the page is on top. */
  setRaised(raised: boolean): void;
  readonly raised: boolean;
  /**
   * The page on show has the whole screen (a video, a game): it fills the window and stays above the window UI,
   * raised or not, until it gives the screen back.
   */
  setFullPage(full: boolean): void;
  /**
   * The page that has the whole screen is shown with a notice of it, or (`false`) without one. For the notice
   * the window UI's view shrinks to the notice's place (`noticeBounds`) and, once the UI has drawn the notice
   * there (`setDrawn`), comes above the page: the page keeps every key, and every press beside the notice.
   * A page that has not the whole screen gets no notice, whatever was asked for, and the notice goes when the
   * page gives the screen back.
   */
  setNotice(notice: boolean): void;
  /**
   * Counts the changes of the window UI's view between the window's size and the notice's. The UI is told the
   * count (`WindowState.viewChange`) and answers it when it has drawn itself for it.
   */
  readonly viewChange: number;
  /** The window UI has drawn itself for this change of its view. Said for an earlier change, it changes nothing. */
  setDrawn(change: number): void;
  /** The window UI has yet to draw itself for the last change of its view. */
  readonly owed: boolean;
  /**
   * The page has given the screen back and goes on covering the window, because the window UI has yet to draw
   * the window's parts again. Whoever waits gives the UI its time, and then says `setDrawn` for it: the page
   * must get its place back.
   */
  readonly held: boolean;
  /** Re-applies every bound. Call when the content area changes size. */
  layout(): void;
  /**
   * Gives the page on show its size again, by way of another size. Chromium tells a page what state it is in
   * (whether it has the whole screen, for one) together with its size, and only when that size changes.
   */
  resync(): void;
  /**
   * What is on top where, from the area's own state (plan A.7): automation's picture of the window and `viewAt`
   * read it. `page` is where the page on show is, or `null` while none is (an Oriel page drawn by the UI, or no
   * measure yet).
   */
  account(): AreaAccount;
  /**
   * Gives a page view that is not on show the place a page on show would have, and one visible moment, so that
   * its renderer lays out and draws at that size for automation (AM-3: bounds alone leave it at 0×0). The view is
   * hidden again in the same run of main, keeps its place in the order, and nothing of it reaches the screen. It
   * does nothing for the page on show, for the page that covers the window, or before the UI has measured.
   */
  fit(view: AreaView): void;
}

/**
 * Keeps the window UI and the tabs' native views in place and in order.
 *
 * The UI view fills the window and is transparent where the page shows. The page on show sits on top of it,
 * inside the page area, until the UI needs to draw over the page; then the UI is moved to the top. Views are
 * re-added, never removed, to change their order: that is what keeps the switch free of flicker.
 *
 * One thing makes the UI view smaller than the window: the notice of a page that has the whole screen
 * (`setNotice`). The UI is then that notice and nothing else, above the page.
 *
 * A view goes on showing the picture it drew for its old size, in its top left corner, until it has drawn one
 * for the new size. So the UI's view changes between the two sizes only where nobody sees it, behind a page
 * that fills the window, and comes into sight again when the UI has said that it has drawn itself (`setDrawn`):
 *
 * - The notice comes: the view shrinks behind the page, and comes above it as the drawn notice. A UI that never
 *   draws the notice never shows one: a picture of something else would be no notice either.
 * - The notice goes and the page keeps the screen: the page comes above the view first, and the view gets the
 *   window again behind it.
 * - The page gives the screen back before the UI has drawn the window's parts again: the page goes on filling
 *   the window, above the UI, until it has (`held`). It does so even when it is the page on show no longer,
 *   because the UI itself has become the page (a new tab, one of Oriel's own pages). Another page that comes on
 *   show covers the window in its stead.
 *
 * A tab that is closed, or whose page ends, while the UI owes that picture leaves nothing to cover the UI when
 * no other page comes on show: the old picture then shows for the frames it takes.
 */
export function createPageArea(container: AreaContainer, ui: AreaView): PageArea {
  let insets: EdgeInsets = NO_INSETS;
  let measured = false; // no page is shown until the UI has said where the page area is
  let page: AreaView | null = null;
  let raised = false;
  let fullPage = false;
  let notice = false;
  let viewChange = 0;
  /** The UI has drawn itself since its view last changed between the two sizes. */
  let drawn = true;
  /**
   * A page that is on show no longer and covers the window all the same: it was held over a UI that owes its
   * picture of the window when the UI itself became the page. It is put away when the hold ends.
   */
  let cover: AreaView | null = null;
  let top: AreaView | null = null;

  /** The UI's view changes between the two sizes: a new count, and a picture the UI owes for it. */
  function changeView(toNotice: boolean): void {
    notice = toNotice;
    viewChange += 1;
    drawn = false;
  }
  /**
   * The page has given the screen back, and the UI has yet to draw the window's parts: the page stays where it
   * was, over the whole window and above the UI. (Without the screen there is no notice, so what the UI owes
   * is the window's parts.)
   */
  const held = (): boolean => !fullPage && !drawn;
  const filling = (): boolean => fullPage || held();
  const whole = (size: Size): Rect => ({ x: 0, y: 0, width: size.width, height: size.height });
  const bounds = (): Rect => {
    const size = container.getBounds();
    return filling() ? whole(size) : pageBounds(size, insets);
  };
  /** The UI covers the page: it was raised, and the page does not fill the window. */
  const covered = (): boolean => raised && !filling();
  /** The UI is above the page as the notice, which it has drawn. */
  const noticing = (): boolean => notice && drawn;

  function restack(): void {
    const wanted = cover ?? (noticing() || covered() || !page || !measured ? ui : page);
    if (wanted !== top) {
      container.addChildView(wanted);
      top = wanted;
    }
  }

  function layout(): void {
    const size = container.getBounds();
    ui.setBounds(notice ? noticeBounds(size) : whole(size));
    if (page && measured) {
      page.setBounds(bounds());
    }
    cover?.setBounds(whole(size));
  }

  /**
   * A page leaves the show. One that filled the window gets the place of a page first, as a page that gives the
   * screen back does: that is where it is when it is next shown, and its new size is what tells it that it has
   * the screen no longer.
   */
  function putAway(view: AreaView, filled: boolean): void {
    if (filled && measured) {
      view.setBounds(pageBounds(container.getBounds(), insets));
    }
    view.setVisible(false);
  }

  /** The hold has ended: a page that covered the window without being on show is put away. */
  function uncover(): void {
    if (cover) {
      const view = cover;
      cover = null;
      putAway(view, true);
    }
  }

  return {
    get raised() {
      return raised;
    },
    get viewChange() {
      return viewChange;
    },
    get owed() {
      return !drawn;
    },
    get held() {
      return held();
    },
    attach(view) {
      view.setVisible(false);
      container.addChildView(view, 0);
    },
    detach(view) {
      if (page === view) {
        page = null;
      }
      if (cover === view) {
        cover = null;
      }
      container.removeChildView(view);
      if (top === view) {
        top = null;
      }
      restack();
    },
    show(view) {
      if (view === page) {
        return;
      }
      // Whichever page covers the window, without the screen, for a UI that owes its picture: the one that leaves
      // the show, when the UI itself is the page from here on. A page that comes on show covers it instead.
      const leaving = page ?? cover;
      const filled = filling();
      page = view;
      cover = !view && held() ? leaving : null;
      if (view && measured) {
        view.setBounds(bounds());
        view.setVisible(true);
      }
      if (covered() && view && measured) {
        // Above every other tab, below the UI.
        container.addChildView(view);
        container.addChildView(ui);
        top = ui;
      } else {
        restack();
      }
      if (leaving && leaving !== view && leaving !== cover) {
        putAway(leaving, filled);
      }
    },
    setInsets(next) {
      if (notice) {
        // The UI's view has the size of the notice, and nothing measured there says where the page goes. The UI
        // sends no such measure (`shell/page-slot.ts`); one that came would put the page in the wrong place.
        return;
      }
      insets = next;
      const first = !measured;
      measured = true;
      layout();
      if (first && page) {
        page.setVisible(true);
        restack();
      }
    },
    setRaised(next) {
      raised = next;
      restack();
    },
    setFullPage(next) {
      if (next === fullPage) {
        return;
      }
      fullPage = next;
      if (!next && notice) {
        // The notice goes with the screen.
        changeView(false);
      }
      if (next) {
        // With the screen taken, no page is held any more.
        uncover();
      }
      // The page comes above the UI before either changes size: taking the screen it covers the UI, and giving
      // the screen back under a notice it covers the view that now gets the window again.
      restack();
      layout();
    },
    setNotice(next) {
      if (next === notice || (next && (!fullPage || !page || !measured))) {
        return;
      }
      changeView(next);
      // Going, the notice leaves the page above the UI's view before that view grows. Coming, it changes no
      // order yet: the view shrinks behind the page, and waits there until the UI has drawn the notice.
      restack();
      layout();
    },
    setDrawn(change) {
      if (change !== viewChange || drawn) {
        return;
      }
      drawn = true;
      uncover();
      layout();
      restack();
    },
    layout,
    resync() {
      if (page && measured) {
        const now = bounds();
        page.setBounds({ ...now, height: now.height + 1 });
        page.setBounds(now);
      }
    },
    account() {
      const { width, height } = container.getBounds();
      const size = { width, height };
      return {
        size,
        ui: notice ? noticeBounds(size) : whole(size),
        page: page && measured ? bounds() : null,
        top: cover ? 'cover' : page !== null && top === page ? 'page' : 'ui',
        raised,
        notice: noticing(),
        owed: !drawn,
      };
    },
    fit(view) {
      // Never the page on show, the cover, or the window UI's own view, which would take the page's place and
      // vanish until the next layout.
      if (!measured || view === page || view === cover || view === ui) {
        return;
      }
      view.setBounds(pageBounds(container.getBounds(), insets));
      // One visible moment, in the same synchronous run: the renderer takes a size only from a visible view, and
      // nothing reaches the screen within one task (the view lies under the UI and the page on show anyway).
      view.setVisible(true);
      view.setVisible(false);
    },
  };
}
