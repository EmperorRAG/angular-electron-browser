import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { Raise } from '../overlay/raise';
import { FocusHandOff, takesText } from './hand-off';

describe('takesText', () => {
  const element = (html: string): Element => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.firstElementChild as Element;
  };

  it('is true for somewhere to type and false for something to press', () => {
    expect(takesText(element('<input />'))).toBe(true);
    expect(takesText(element('<input type="search" />'))).toBe(true);
    expect(takesText(element('<textarea></textarea>'))).toBe(true);
    expect(takesText(element('<select></select>'))).toBe(true);
    expect(takesText(element('<div role="combobox"></div>'))).toBe(true);
    expect(takesText(element('<input type="checkbox" />'))).toBe(false);
    expect(takesText(element('<button>Back</button>'))).toBe(false);
    expect(takesText(null)).toBe(false);
  });
});

describe('FocusHandOff', () => {
  const handOffs = (): number =>
    mockBridge().calls.filter((call) => call.channel === 'focus:page').length;
  let host: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    host.innerHTML = `
      <button id="back">Back</button>
      <input id="address" />
      <div data-ori-keeps-focus><button id="next">Next match</button></div>
    `;
    document.body.append(host);
    TestBed.inject(FocusHandOff);
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  const element = (id: string): HTMLElement => host.querySelector(`#${id}`) as HTMLElement;
  async function click(id: string): Promise<void> {
    const target = element(id);
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    target.focus();
    target.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
  }
  async function settle(): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
  }

  it('gives focus back to the page after a click on a button', async () => {
    await settle();
    await click('back');
    expect(handOffs()).toBe(1);
  });

  it('leaves focus where a click put it when that is somewhere to type', async () => {
    await settle();
    await click('address');
    expect(handOffs()).toBe(0);
  });

  it('leaves focus in a part of the chrome that keeps it', async () => {
    await settle();
    await click('next');
    expect(handOffs()).toBe(0);
  });

  it('leaves focus in the chrome when the keyboard was used last', async () => {
    await settle();
    await click('address');
    element('address').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    element('back').focus();
    element('back').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(handOffs()).toBe(0);
  });

  it('waits for what a click opened to close', async () => {
    await settle();
    const raise = TestBed.inject(Raise);
    element('back').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const release = raise.hold(); // the click opened a menu
    element('back').dispatchEvent(new Event('pointerup', { bubbles: true }));
    await settle();
    expect(handOffs()).toBe(0);

    release();
    await settle();
    expect(handOffs()).toBe(1);
  });

  it('gives focus back when what a shortcut opened from the page closes', async () => {
    await settle();
    const raise = TestBed.inject(Raise);
    mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
    const release = raise.hold(); // the command opened the bookmark editor
    await settle();
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    release();
    await settle();
    expect(handOffs()).toBe(1);
  });

  it('leaves focus where a shortcut from the page put it when nothing opened', async () => {
    await settle();
    mockBridge().emit('command', { id: 'pane.next', from: 'page' });
    element('back').focus();
    await settle();
    await settle();
    expect(handOffs()).toBe(0);
  });
});
