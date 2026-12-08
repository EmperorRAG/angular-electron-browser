import { type EdgeInsets, NO_INSETS, pageBounds, type Rect, type Size } from './layout';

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
  /** Re-applies every bound. Call when the content area changes size. */
  layout(): void;
  /**
   * Gives the page on show its size again, by way of another size. Chromium tells a page what state it is in
   * (whether it has the whole screen, for one) together with its size, and only when that size changes.
   */
  resync(): void;
}

/**
 * Keeps the window UI and the tabs' native views in place and in order.
 *
 * The UI view fills the window and is transparent where the page shows. The page on show sits on top of it,
 * inside the page area, until the UI needs to draw over the page; then the UI is moved to the top. Views are
 * re-added, never removed, to change their order: that is what keeps the switch free of flicker.
 */
export function createPageArea(container: AreaContainer, ui: AreaView): PageArea {
  let insets: EdgeInsets = NO_INSETS;
  let measured = false; // no page is shown until the UI has said where the page area is
  let page: AreaView | null = null;
  let raised = false;
  let fullPage = false;
  let top: AreaView | null = null;

  const bounds = (): Rect => {
    const size = container.getBounds();
    return fullPage
      ? { x: 0, y: 0, width: size.width, height: size.height }
      : pageBounds(size, insets);
  };
  /** The UI covers the page: it was raised, and the page has not taken the whole screen. */
  const covered = (): boolean => raised && !fullPage;

  function restack(): void {
    const wanted = covered() || !page || !measured ? ui : page;
    if (wanted !== top) {
      container.addChildView(wanted);
      top = wanted;
    }
  }

  function layout(): void {
    const { width, height } = container.getBounds();
    ui.setBounds({ x: 0, y: 0, width, height });
    if (page && measured) {
      page.setBounds(bounds());
    }
  }

  return {
    get raised() {
      return raised;
    },
    attach(view) {
      view.setVisible(false);
      container.addChildView(view, 0);
    },
    detach(view) {
      if (page === view) {
        page = null;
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
      const previous = page;
      page = view;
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
      previous?.setVisible(false);
    },
    setInsets(next) {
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
  };
}
