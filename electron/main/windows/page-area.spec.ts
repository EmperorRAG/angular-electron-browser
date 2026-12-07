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

function view(name: string): FakeView {
  const self: FakeView = {
    name,
    bounds: null,
    heights: [],
    visible: true,
    setBounds: (bounds) => {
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
  const container: AreaContainer = {
    getBounds: () => ({ width: 1000, height: 700 }),
    addChildView(child, index) {
      adds += 1;
      stack = stack.filter((each) => each !== child);
      stack.splice(index ?? stack.length, 0, child);
    },
    removeChildView(child) {
      stack = stack.filter((each) => each !== child);
    },
  };
  const ui = view('ui');
  container.addChildView(ui);
  const area = createPageArea(container, ui);
  area.layout();
  return {
    area,
    ui,
    order: () => (stack as FakeView[]).map((each) => each.name).join(' < '),
    adds: () => adds,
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
