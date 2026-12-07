import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { Raise, RaiseWhile } from '../overlay/raise';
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

/** A button whose popup is in the template: it is attached, and holds its raise, when the view is next drawn. */
@Component({
  imports: [RaiseWhile],
  template: `
    <button id="opener" (click)="open.set(true)">Zoom</button>
    @if (open()) {
      <div id="popup" oriRaise></div>
    }
  `,
})
class OpensOnNextRender {
  readonly open = signal(false);
}

describe('FocusHandOff', () => {
  const handOffs = (): number =>
    mockBridge().calls.filter((call) => call.channel === 'focus:page').length;
  let host: HTMLElement;
  let handOff: FocusHandOff;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    host.innerHTML = `
      <button id="back">Back</button>
      <input id="address" />
      <div data-ori-keeps-focus><button id="next">Next match</button></div>
    `;
    document.body.append(host);
    handOff = TestBed.inject(FocusHandOff);
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  const element = (id: string): HTMLElement => host.querySelector(`#${id}`) as HTMLElement;
  /** Lets the view be drawn and the turns after it pass: the hand-off decides after both. */
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(50);
  /** A pointer goes down and up on a control, which takes focus as it does under a real pointer. */
  function press(target: HTMLElement): void {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    target.focus();
    target.dispatchEvent(new Event('pointerup', { bubbles: true }));
  }
  async function click(id: string): Promise<void> {
    press(element(id));
    await settle();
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

  it('waits for a popup that is attached only when the view is next drawn', async () => {
    const fixture = TestBed.createComponent(OpensOnNextRender);
    await settle();
    const opener = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#opener');

    // As a real click goes: the pointer comes up, and then the click sets what the template opens.
    press(opener as HTMLElement);
    opener?.click();
    await settle();

    expect((fixture.nativeElement as HTMLElement).querySelector('#popup')).not.toBeNull();
    expect(handOffs()).toBe(0);

    fixture.componentInstance.open.set(false);
    await settle();
    expect(handOffs()).toBe(1);
  });

  it('gives focus back once when a click closes what was open', async () => {
    const fixture = TestBed.createComponent(OpensOnNextRender);
    await settle();
    const opener = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('#opener');
    press(opener as HTMLElement);
    opener?.click();
    await settle();

    // A click on something in the popup closes it: the click is over, and so is what was open.
    press(element('back'));
    fixture.componentInstance.open.set(false);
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

  describe('while a request is on its way whose answer may open something', () => {
    it('decides nothing after a click, and then waits for what the answer opened', async () => {
      await settle();
      const raise = TestBed.inject(Raise);
      press(element('back'));
      const answered = handOff.hold();
      await settle();
      expect(handOffs()).toBe(0);

      const release = raise.hold(); // the answer opened the bookmark editor
      answered();
      await settle();
      expect(handOffs()).toBe(0);

      release();
      await settle();
      expect(handOffs()).toBe(1);
    });

    it('gives focus back to the page after a click whose answer opened nothing', async () => {
      await settle();
      press(element('back'));
      const answered = handOff.hold();
      await settle();

      answered();
      await settle();

      expect(handOffs()).toBe(1);
    });

    it('knows what the answer opened for what a shortcut from the page opened', async () => {
      await settle();
      const raise = TestBed.inject(Raise);
      mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
      const answered = handOff.hold();
      // The answer takes its time: long enough for the shortcut to be taken for one that opened nothing.
      await settle();
      await settle();

      const release = raise.hold();
      answered();
      await settle();
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      release();
      await settle();

      expect(handOffs()).toBe(1);
    });

    it('knows it too when the answer comes a moment before the shortcut is looked at', async () => {
      const fixture = TestBed.createComponent(OpensOnNextRender);
      await settle();
      mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
      const answered = handOff.hold();
      // The view is drawn, and a turn later the shortcut is looked at: it opened nothing if nothing is open and
      // nothing is on its way. The answer comes within that turn, and the editor it opens is attached only when
      // the view is next drawn.
      TestBed.tick();
      fixture.componentInstance.open.set(true);
      answered();
      await settle();
      expect((fixture.nativeElement as HTMLElement).querySelector('#popup')).not.toBeNull();

      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.componentInstance.open.set(false);
      await settle();

      expect(handOffs()).toBe(1);
    });

    it('leaves focus where a shortcut from the page put it when the answer opened nothing', async () => {
      await settle();
      mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
      element('back').focus();
      const answered = handOff.hold();
      await settle();

      answered();
      await settle();

      // On the star, with a notice that says to try again.
      expect(handOffs()).toBe(0);
    });

    it('is released once: a second call changes nothing', async () => {
      await settle();
      press(element('back'));
      const first = handOff.hold();
      const second = handOff.hold();
      first();
      first();
      await settle();
      // The second request is still on its way.
      expect(handOffs()).toBe(0);

      second();
      await settle();
      expect(handOffs()).toBe(1);
    });
  });
});
