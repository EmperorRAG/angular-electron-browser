import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { PageSlot } from './page-slot';

@Component({
  imports: [PageSlot],
  template: `<div oriPageSlot></div>`,
})
class Host {}

const measures = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'layout:insets')
    .map((call) => call.arg);

describe('PageSlot', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tells the main process where the page goes, and again only when that changes', async () => {
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    box.mockReturnValue(new DOMRect(0, 154, innerWidth, innerHeight - 154));
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    expect(measures()).toEqual([{ top: 154, right: 0, bottom: 0, left: 0 }]);

    dispatchEvent(new Event('resize'));
    expect(measures()).toHaveLength(1);

    box.mockReturnValue(new DOMRect(0, 109, innerWidth, innerHeight - 109));
    dispatchEvent(new Event('resize'));
    expect(measures()).toEqual([
      { top: 154, right: 0, bottom: 0, left: 0 },
      { top: 109, right: 0, bottom: 0, left: 0 },
    ]);
  });

  it('measures nothing while it has no box', async () => {
    // The shell is not drawn while the UI's view is the notice of a page that has the whole screen.
    const shown = vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(false);
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    box.mockReturnValue(new DOMRect(0, 0, 0, 0));
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    dispatchEvent(new Event('resize'));
    expect(measures()).toEqual([]);

    // With its box again it says where the page goes.
    shown.mockReturnValue(true);
    box.mockReturnValue(new DOMRect(0, 154, innerWidth, innerHeight - 154));
    dispatchEvent(new Event('resize'));
    expect(measures()).toEqual([{ top: 154, right: 0, bottom: 0, left: 0 }]);
  });

  it('stops listening to the window when it is gone', async () => {
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    box.mockReturnValue(new DOMRect(0, 154, innerWidth, innerHeight - 154));
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    fixture.destroy();

    box.mockReturnValue(new DOMRect(0, 109, innerWidth, innerHeight - 109));
    dispatchEvent(new Event('resize'));
    expect(measures()).toHaveLength(1);
  });
});
