import { describe, expect, it } from 'vitest';
import type { Rect } from './layout';
import { type AreaContainer, type AreaView, createPageArea } from './page-area';

interface FakeView extends AreaView {
  readonly name: string;
  bounds: Rect | null;
  /** Every height the view was given, in order. */
  readonly heights: number[];
  visible: boolean;
}

/** `log`: where the view notes each size it is given, for tests that read the order of things. */
function view(name: string, log?: string[]): FakeView {
  const self: FakeView = {
    name,
    bounds: null,
    heights: [],
    visible: true,
    setBounds: (bounds) => {
      if (bounds.width !== self.bounds?.width || bounds.height !== self.bounds.height) {
        log?.push(`${name} ${bounds.width}x${bounds.height}`);
      }
      self.bounds = bounds;
      self.heights.push(bounds.height);
    },
    setVisible: (visible) => {
      self.visible = visible;
    },
  };
  return self;
}

/** A window content view that keeps its children in stacking order, bottom first, as Electron does. */
function setup() {
  let stack: AreaView[] = [];
  let adds = 0;
  let size = { width: 1000, height: 700 };
  /** Each view that comes to the top, and each new size of a view that notes it, in the order they happen. */
  const log: string[] = [];
  const container: AreaContainer = {
    getBounds: () => size,
    addChildView(child, index) {
      adds += 1;
      stack = stack.filter((each) => each !== child);
      stack.splice(index ?? stack.length, 0, child);
      if (index === undefined) {
        log.push(`${(child as FakeView).name} on top`);
      }
    },
    removeChildView(child) {
      stack = stack.filter((each) => each !== child);
    },
  };
  const ui = view('ui', log);
  container.addChildView(ui);
  const area = createPageArea(container, ui);
  area.layout();
  return {
    area,
    ui,
    order: () => (stack as FakeView[]).map((each) => each.name).join(' < '),
    adds: () => adds,
    log,
    /** The window gets another size. */
    resize(width: number, height: number): void {
      size = { width, height };
      area.layout();
    },
  };
}

const INSETS = { top: 100, right: 0, bottom: 0, left: 0 };

describe('page area', () => {
  it('gives the UI the whole window', () => {
    const { ui } = setup();
    expect(ui.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
  });

  it('keeps a new tab hidden at the bottom of the stack', () => {
    const { area, order } = setup();
    const tab = view('a');
    area.attach(tab);
    expect(tab.visible).toBe(false);
    expect(order()).toBe('a < ui');
  });

  it('shows no page until the UI has said where the page area is', () => {
    const { area, order } = setup();
    const tab = view('a');
    area.attach(tab);
    area.show(tab);
    expect(tab.visible).toBe(false);
    expect(order()).toBe('a < ui');

    area.setInsets(INSETS);
    expect(tab.visible).toBe(true);
    expect(tab.bounds).toEqual({ x: 0, y: 100, width: 1000, height: 600 });
    expect(order()).toBe('ui < a');
  });

  it('puts the page on show above the UI and hides the one it replaces', () => {
    const { area, order } = setup();
    const [a, b] = [view('a'), view('b')];
    area.setInsets(INSETS);
    area.attach(a);
    area.attach(b);
    area.show(a);
    expect(order()).toBe('b < ui < a');
    area.show(b);
    expect(order()).toBe('ui < a < b');
    expect([a.visible, b.visible]).toEqual([false, true]);
  });

  it('raises the UI above the page and lowers it again', () => {
    const { area, order } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);
    area.setRaised(true);
    expect(order()).toBe('a < ui');
    expect(a.visible).toBe(true);
    area.setRaised(false);
    expect(order()).toBe('ui < a');
  });

  it('keeps the UI on top when the page changes while it is raised', () => {
    const { area, order } = setup();
    const [a, b] = [view('a'), view('b')];
    area.setInsets(INSETS);
    area.attach(a);
    area.attach(b);
    area.show(a);
    area.setRaised(true);
    area.show(b);
    expect(order()).toBe('a < b < ui');
    expect([a.visible, b.visible]).toEqual([false, true]);
    area.setRaised(false);
    expect(order()).toBe('a < ui < b');
  });

  it('puts the UI on top when no native page shows', () => {
    const { area, order } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);
    area.show(null);
    expect(a.visible).toBe(false);
    expect(order()).toBe('a < ui');
  });

  it('does not restack when nothing changes', () => {
    const { area, adds } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);
    const before = adds();
    area.setRaised(false);
    area.show(a);
    area.setInsets({ ...INSETS, top: 120 });
    expect(adds()).toBe(before);
    expect(a.bounds?.y).toBe(120);
  });

  it('gives a page that has the whole screen the whole window, above the UI', () => {
    const { area, order } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);
    area.setFullPage(true);
    expect(a.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
    expect(order()).toBe('ui < a');

    // The UI cannot cover it, and where the page area is does not matter, until the page gives the screen back.
    area.setRaised(true);
    area.setInsets({ ...INSETS, top: 120 });
    expect(order()).toBe('ui < a');
    expect(a.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 700 });

    area.setFullPage(false);
    expect(a.bounds).toEqual({ x: 0, y: 120, width: 1000, height: 580 });
    expect(order()).toBe('a < ui');
    area.setRaised(false);
    expect(order()).toBe('ui < a');
  });

  it('shows another page above the UI while the first has the whole screen', () => {
    const { area, order } = setup();
    const [a, b] = [view('a'), view('b')];
    area.setInsets(INSETS);
    area.attach(a);
    area.attach(b);
    area.show(a);
    area.setRaised(true);
    area.setFullPage(true);
    area.show(b);
    expect(order()).toBe('ui < a < b');
    expect(b.bounds).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
  });

  it('gives the page on show its size again by way of another size', () => {
    const { area, ui } = setup();
    const [a, b] = [view('a'), view('b')];
    area.setInsets(INSETS);
    area.attach(a);
    area.attach(b);
    area.show(a);
    a.heights.length = 0;
    ui.heights.length = 0;

    area.resync();

    expect(a.heights).toEqual([601, 600]);
    expect(a.bounds).toEqual({ x: 0, y: 100, width: 1000, height: 600 });
    // Only the page on show: the UI and the tabs that are put away keep what they have.
    expect(ui.heights).toEqual([]);
    expect(b.heights).toEqual([]);
  });

  it('has nothing to give a size to while no page shows', () => {
    const { area } = setup();
    const a = view('a');
    area.attach(a);
    area.show(a); // the UI has not said where the page area is yet
    area.resync();
    expect(a.heights).toEqual([]);

    area.setInsets(INSETS);
    area.show(null);
    a.heights.length = 0;
    area.resync();
    expect(a.heights).toEqual([]);
  });

  it('forgets a detached view', () => {
    const { area, order } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);
    area.detach(a);
    expect(order()).toBe('ui');
    area.layout(); // must not touch the detached view
    expect(a.bounds).toEqual({ x: 0, y: 100, width: 1000, height: 600 });
  });
});

describe('page area, with the notice of a page that has the whole screen', () => {
  const WINDOW = { x: 0, y: 0, width: 1000, height: 700 };
  const PAGE = { x: 0, y: 100, width: 1000, height: 600 };
  /** Centred under the top edge of a window of 1000 by 700. */
  const NOTICE_PLACE = { x: 220, y: 24, width: 560, height: 64 };

  /** A window whose page `a` has the whole screen. */
  function fullScreen() {
    const all = setup();
    const a = view('a', all.log);
    all.area.setInsets(INSETS);
    all.area.attach(a);
    all.area.show(a);
    all.area.setFullPage(true);
    all.log.length = 0;
    return { ...all, a };
  }

  it('owes nothing and counts nothing before a notice', () => {
    const { area } = fullScreen();
    expect(area.viewChange).toBe(0);
    expect(area.owed).toBe(false);
    expect(area.held).toBe(false);
  });

  it('shrinks the UI behind the page, and brings it above as the notice once the UI has drawn it', () => {
    const { area, ui, a, order } = fullScreen();

    area.setNotice(true);
    expect(ui.bounds).toEqual(NOTICE_PLACE);
    expect(a.bounds).toEqual(WINDOW);
    expect(order()).toBe('ui < a');
    expect(area.viewChange).toBe(1);
    expect(area.owed).toBe(true);
    // Nothing is held for it: the page has the screen, and the notice comes when it is drawn.
    expect(area.held).toBe(false);

    area.setDrawn(1);
    expect(order()).toBe('a < ui');
    expect(ui.bounds).toEqual(NOTICE_PLACE);
    expect(a.bounds).toEqual(WINDOW);
    expect(area.owed).toBe(false);
  });

  it('keeps the notice under the top edge of a window that changes size', () => {
    const { area, ui, a, resize } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);

    resize(1728, 1084);
    expect(ui.bounds).toEqual({ x: 584, y: 24, width: 560, height: 64 });
    expect(a.bounds).toEqual({ x: 0, y: 0, width: 1728, height: 1084 });
    // The size of the window is no change between the window's size and the notice's: nothing new is owed.
    expect(area.viewChange).toBe(1);
    expect(area.owed).toBe(false);
  });

  it('takes an answer for the last change only, and only once', () => {
    const { area, order } = fullScreen();
    area.setNotice(true); // change 1
    area.setNotice(false); // change 2
    area.setNotice(true); // change 3
    expect(area.viewChange).toBe(3);

    area.setDrawn(1);
    area.setDrawn(2);
    area.setDrawn(4);
    expect(area.owed).toBe(true);
    expect(order()).toBe('ui < a');

    area.setDrawn(3);
    expect(area.owed).toBe(false);
    expect(order()).toBe('a < ui');
  });

  it('does not restack or lay out again for an answer it has had', () => {
    const { area, adds, log } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    const before = adds();
    log.length = 0;
    area.setDrawn(1);
    expect(adds()).toBe(before);
    expect(log).toEqual([]);
  });

  it('puts the page above the UI before the UI gets the window again, when the notice goes', () => {
    const { area, ui, a, order, log } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    log.length = 0;

    area.setNotice(false);
    expect(log).toEqual(['a on top', 'ui 1000x700']);
    expect(order()).toBe('ui < a');
    expect(ui.bounds).toEqual(WINDOW);
    expect(a.bounds).toEqual(WINDOW);
    expect(area.viewChange).toBe(2);
    expect(area.owed).toBe(true);
    // The page still has the screen: it is held for nothing.
    expect(area.held).toBe(false);

    // The UI has drawn the window's parts behind the page: nothing that anyone sees changes.
    log.length = 0;
    area.setDrawn(2);
    expect(log).toEqual([]);
    expect(order()).toBe('ui < a');
    expect(area.owed).toBe(false);
  });

  it('gives the page its place at once when it gives the screen back after the notice has gone', () => {
    const { area, a, order } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    area.setNotice(false);
    area.setDrawn(2);

    area.setFullPage(false);
    expect(area.held).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('ui < a');
    expect(area.viewChange).toBe(2);
  });

  it('holds the page over the window when it gives the screen back under the notice', () => {
    const { area, ui, a, order, log } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    log.length = 0;

    // The notice goes with the screen, and the page covers the UI before the UI's view grows.
    area.setFullPage(false);
    expect(log).toEqual(['a on top', 'ui 1000x700']);
    expect(order()).toBe('ui < a');
    expect(ui.bounds).toEqual(WINDOW);
    expect(a.bounds).toEqual(WINDOW);
    expect(area.viewChange).toBe(2);
    expect(area.owed).toBe(true);
    expect(area.held).toBe(true);

    // The UI has drawn the window's parts: the page goes back into the page area.
    area.setDrawn(2);
    expect(area.held).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('ui < a');
  });

  it("holds the page too when the UI still owes the window's parts from a notice that went before", () => {
    const { area, a } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    area.setNotice(false); // at a press; the UI has not drawn the window's parts yet

    area.setFullPage(false);
    expect(area.held).toBe(true);
    expect(a.bounds).toEqual(WINDOW);
    // No new change: the answer that was owed is the one that lets the page go.
    expect(area.viewChange).toBe(2);
    area.setDrawn(2);
    expect(a.bounds).toEqual(PAGE);
  });

  it('holds the page when it gives the screen back before the notice was drawn', () => {
    const { area, ui, a, order } = fullScreen();
    area.setNotice(true);

    area.setFullPage(false);
    expect(order()).toBe('ui < a');
    expect(ui.bounds).toEqual(WINDOW);
    expect(a.bounds).toEqual(WINDOW);
    expect(area.held).toBe(true);

    // The answer for the notice comes late, and is nobody's.
    area.setDrawn(1);
    expect(area.held).toBe(true);
    area.setDrawn(2);
    expect(a.bounds).toEqual(PAGE);
  });

  it('does not let the UI cover a page that is held, and covers it afterwards', () => {
    const { area, a, order } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);
    area.setFullPage(false);

    area.setRaised(true);
    expect(order()).toBe('ui < a');
    area.setDrawn(2);
    expect(order()).toBe('a < ui');
    expect(a.bounds).toEqual(PAGE);
  });

  it('covers the window with the page that comes on show while another was held', () => {
    const { area, a, order } = fullScreen();
    const b = view('b');
    area.attach(b);
    area.setNotice(true);
    area.setDrawn(1);
    area.setFullPage(false);

    area.show(b);
    expect(b.bounds).toEqual(WINDOW);
    expect(order()).toBe('ui < a < b');
    area.setDrawn(2);
    expect(b.bounds).toEqual(PAGE);
  });

  /** Page `a` gave the screen back under the notice and is held over the window. */
  function heldPage() {
    const all = fullScreen();
    all.area.setNotice(true);
    all.area.setDrawn(1);
    all.area.setFullPage(false);
    all.log.length = 0;
    return all;
  }

  it('lets the held page go on covering the window when the UI itself becomes the page', () => {
    const { area, ui, a, order, log } = heldPage();

    // A new tab, which the UI draws: nothing else is there to cover the UI's old picture.
    area.show(null);
    expect(a.visible).toBe(true);
    expect(a.bounds).toEqual(WINDOW);
    expect(order()).toBe('ui < a');
    expect(log).toEqual([]);
    expect(area.held).toBe(true);

    // The UI has drawn the window: the page is put away, in the place of a page.
    area.setDrawn(2);
    expect(a.visible).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('a < ui');
    expect(ui.bounds).toEqual(WINDOW);
    expect(area.held).toBe(false);
  });

  it('keeps a page that covers the window as large as the window', () => {
    const { area, a, resize } = heldPage();
    area.show(null);

    resize(800, 500);

    expect(a.bounds).toEqual({ x: 0, y: 0, width: 800, height: 500 });
    area.setDrawn(2);
    expect(a.bounds).toEqual({ x: 0, y: 100, width: 800, height: 400 });
  });

  it('puts the covering page away when another comes on show, which covers the window in its stead', () => {
    const { area, a, order } = heldPage();
    const b = view('b');
    area.attach(b);
    area.show(null);

    area.show(b);

    expect(a.visible).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(b.visible).toBe(true);
    expect(b.bounds).toEqual(WINDOW);
    expect(order()).toBe('ui < a < b');
    area.setDrawn(2);
    expect(b.bounds).toEqual(PAGE);
    expect(a.visible).toBe(false);
  });

  it('has the covering page on show again when its tab is shown again', () => {
    const { area, a, order } = heldPage();
    area.show(null);

    area.show(a);

    expect(a.visible).toBe(true);
    expect(a.bounds).toEqual(WINDOW);
    area.setDrawn(2);
    expect(a.visible).toBe(true);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('ui < a');
  });

  it('forgets a covering page whose tab is closed', () => {
    const { area, a, order } = heldPage();
    area.show(null);

    area.detach(a);

    expect(order()).toBe('ui');
    area.setDrawn(2);
    area.layout();
    expect(a.bounds).toEqual(WINDOW);
    expect(a.visible).toBe(true);
  });

  it('puts the covering page away when the screen is taken', () => {
    const { area, a, order } = heldPage();
    area.show(null);

    area.setFullPage(true);

    expect(a.visible).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('a < ui');
  });

  it('hides a page that leaves the show at once when the UI owes no picture', () => {
    const { area, a, order } = fullScreen();
    area.setFullPage(false);

    area.show(null);

    expect(a.visible).toBe(false);
    expect(a.bounds).toEqual(PAGE);
    expect(order()).toBe('a < ui');
  });

  it('gives a page that leaves the show while it has the screen the place of a page', () => {
    const { area, a } = fullScreen();

    area.show(null);

    expect(a.visible).toBe(false);
    expect(a.bounds).toEqual(PAGE);
  });

  it("takes nothing the UI measures for the page's place while the UI is the notice", () => {
    const { area, a } = fullScreen();
    area.setNotice(true);
    area.setDrawn(1);

    // What a view of 560 by 64 measures says nothing about where the page goes in the window.
    area.setInsets({ top: 0, right: 0, bottom: 0, left: 0 });
    area.setFullPage(false);
    area.setDrawn(2);
    expect(a.bounds).toEqual(PAGE);

    // With the window's size again, the UI is believed.
    area.setInsets({ ...INSETS, top: 120 });
    expect(a.bounds).toEqual({ x: 0, y: 120, width: 1000, height: 580 });
  });

  it('gives no notice of a page that has not the whole screen', () => {
    const { area, ui, order } = setup();
    const a = view('a');
    area.setInsets(INSETS);
    area.attach(a);
    area.show(a);

    area.setNotice(true);
    expect(ui.bounds).toEqual(WINDOW);
    expect(order()).toBe('ui < a');
    expect(area.viewChange).toBe(0);
    expect(area.owed).toBe(false);
  });

  it('gives no notice while no native page shows', () => {
    const { area, ui } = setup();
    area.setInsets(INSETS);
    area.setFullPage(true);
    area.setNotice(true);
    expect(ui.bounds).toEqual(WINDOW);
    expect(area.viewChange).toBe(0);
  });

  it('counts a notice that is asked for twice, or taken away twice, once', () => {
    const { area } = fullScreen();
    area.setNotice(true);
    area.setNotice(true);
    expect(area.viewChange).toBe(1);
    area.setNotice(false);
    area.setNotice(false);
    expect(area.viewChange).toBe(2);
  });
});

describe('page area, its account of what is on top where', () => {
  const WINDOW = { x: 0, y: 0, width: 1000, height: 700 };
  const PAGE = { x: 0, y: 100, width: 1000, height: 600 };
  const NOTICE_PLACE = { x: 220, y: 24, width: 560, height: 64 };
  const SIZE = { width: 1000, height: 700 };

  /** A window with page `a` on show. */
  function onShow() {
    const all = setup();
    const a = view('a');
    all.area.setInsets(INSETS);
    all.area.attach(a);
    all.area.show(a);
    return { ...all, a };
  }

  it('has no page and the UI on top before any measure', () => {
    const { area } = setup();
    area.attach(view('a'));
    expect(area.account()).toEqual({
      size: SIZE,
      ui: WINDOW,
      page: null,
      top: 'ui',
      raised: false,
      notice: false,
      owed: false,
    });
  });

  it('has no page before a measure even while a page is to be on show', () => {
    const { area } = setup();
    const a = view('a');
    area.attach(a);
    area.show(a);
    expect(area.account()).toMatchObject({ page: null, top: 'ui' });
  });

  it('has the page on show in its place and on top', () => {
    const { area } = onShow();
    expect(area.account()).toEqual({
      size: SIZE,
      ui: WINDOW,
      page: PAGE,
      top: 'page',
      raised: false,
      notice: false,
      owed: false,
    });
  });

  it('has the UI on top while it is raised, the page still in its place', () => {
    const { area } = onShow();
    area.setRaised(true);
    expect(area.account()).toMatchObject({ page: PAGE, top: 'ui', raised: true });
    area.setRaised(false);
    expect(area.account()).toMatchObject({ top: 'page', raised: false });
  });

  it('has the page over the whole window, on top, while it has the whole screen', () => {
    const { area } = onShow();
    area.setFullPage(true);
    expect(area.account()).toMatchObject({ page: WINDOW, top: 'page', notice: false, owed: false });
    // Raised or not: the page that has the screen stays above.
    area.setRaised(true);
    expect(area.account()).toMatchObject({ page: WINDOW, top: 'page', raised: true });
  });

  it('owes a picture, and shows no notice yet, while the notice is asked for and not drawn', () => {
    const { area } = onShow();
    area.setFullPage(true);
    area.setNotice(true);
    expect(area.account()).toEqual({
      size: SIZE,
      ui: NOTICE_PLACE,
      page: WINDOW,
      top: 'page',
      raised: false,
      notice: false,
      owed: true,
    });
  });

  it('shows the notice once it is drawn, the UI above as the notice', () => {
    const { area } = onShow();
    area.setFullPage(true);
    area.setNotice(true);
    area.setDrawn(area.viewChange);
    expect(area.account()).toMatchObject({
      ui: NOTICE_PLACE,
      page: WINDOW,
      top: 'ui',
      notice: true,
      owed: false,
    });
  });

  it('holds the page over the whole window, owing a picture, when the screen is given back under the notice', () => {
    const { area } = onShow();
    area.setFullPage(true);
    area.setNotice(true);
    area.setDrawn(area.viewChange);
    area.setFullPage(false);
    expect(area.held).toBe(true);
    expect(area.account()).toMatchObject({
      ui: WINDOW,
      page: WINDOW,
      top: 'page',
      notice: false,
      owed: true,
    });
    area.setDrawn(area.viewChange);
    expect(area.account()).toMatchObject({ page: PAGE, top: 'page', owed: false });
  });

  it('says a page covers the window when the UI itself became the page while one was held', () => {
    const { area } = onShow();
    area.setFullPage(true);
    area.setNotice(true);
    area.setDrawn(area.viewChange);
    area.setFullPage(false);
    area.show(null);
    expect(area.account()).toMatchObject({ page: null, top: 'cover', owed: true });
    area.setDrawn(area.viewChange);
    expect(area.account()).toMatchObject({ page: null, top: 'ui', owed: false });
  });

  it('has no page once the page on show is detached', () => {
    const { area, a } = onShow();
    area.detach(a);
    expect(area.account()).toMatchObject({ page: null, top: 'ui' });
  });

  it('has the UI on top, and no page, while no native page shows', () => {
    const { area } = onShow();
    area.show(null);
    expect(area.account()).toMatchObject({ page: null, top: 'ui' });
  });

  it('follows the window’s size', () => {
    const { area, resize } = onShow();
    resize(800, 500);
    expect(area.account()).toMatchObject({
      size: { width: 800, height: 500 },
      ui: { x: 0, y: 0, width: 800, height: 500 },
      page: { x: 0, y: 100, width: 800, height: 400 },
    });
  });
});

describe('page area, fitting a page that is not on show', () => {
  const PAGE = { x: 0, y: 100, width: 1000, height: 600 };

  /** A view that notes every call, in order. */
  function noted(name: string) {
    const calls: string[] = [];
    const inner = view(name);
    const self: FakeView & { readonly calls: string[] } = Object.assign(inner, {
      calls,
      setBounds: (bounds: Rect) => {
        calls.push(`bounds ${bounds.x},${bounds.y} ${bounds.width}x${bounds.height}`);
        inner.bounds = bounds;
      },
      setVisible: (visible: boolean) => {
        calls.push(`visible ${visible}`);
        inner.visible = visible;
      },
    });
    return self;
  }

  it('gives a hidden view the place of a page, one visible moment, and leaves it hidden where it was', () => {
    const { area, order, adds } = setup();
    area.setInsets(INSETS);
    const a = noted('a');
    const b = noted('b');
    area.attach(a);
    area.attach(b);
    area.show(a);
    const before = adds();
    b.calls.length = 0;

    area.fit(b);
    expect(b.calls).toEqual(['bounds 0,100 1000x600', 'visible true', 'visible false']);
    expect(b.bounds).toEqual(PAGE);
    expect(b.visible).toBe(false);
    expect(adds()).toBe(before);
    expect(order()).toBe('b < ui < a');
  });

  it('gives the place of a page that does not have the whole screen, while another page has it', () => {
    const { area } = setup();
    area.setInsets(INSETS);
    const a = noted('a');
    const b = noted('b');
    area.attach(a);
    area.attach(b);
    area.show(a);
    area.setFullPage(true);
    area.fit(b);
    expect(b.bounds).toEqual(PAGE);
    expect(b.visible).toBe(false);
  });

  it('leaves the page on show alone', () => {
    const { area } = setup();
    area.setInsets(INSETS);
    const a = noted('a');
    area.attach(a);
    area.show(a);
    a.calls.length = 0;
    area.fit(a);
    expect(a.calls).toEqual([]);
  });

  it('leaves the page that covers the window alone', () => {
    const { area } = setup();
    area.setInsets(INSETS);
    const a = noted('a');
    area.attach(a);
    area.show(a);
    area.setFullPage(true);
    area.setNotice(true);
    area.setDrawn(area.viewChange);
    area.setFullPage(false);
    area.show(null);
    expect(area.account().top).toBe('cover');
    a.calls.length = 0;
    area.fit(a);
    expect(a.calls).toEqual([]);
  });

  it('leaves the window UI’s own view alone', () => {
    const { area, ui, order } = setup();
    area.setInsets(INSETS);
    const a = noted('a');
    area.attach(a);
    area.show(a);
    const bounds = ui.bounds;
    const visible = ui.visible;
    area.fit(ui);
    expect(ui.bounds).toEqual(bounds);
    expect(ui.visible).toBe(visible);
    expect(order()).toBe('ui < a');
  });

  it('does nothing before the UI has measured the page area', () => {
    const { area } = setup();
    const a = noted('a');
    area.attach(a);
    a.calls.length = 0;
    area.fit(a);
    expect(a.calls).toEqual([]);
  });
});
