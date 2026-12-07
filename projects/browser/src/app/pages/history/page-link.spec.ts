import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../../testing/mock';
import { PageLink } from './page-link';

const ADDRESS = 'https://tides.example/za/hout-bay';

@Component({
  imports: [PageLink],
  template: `<a [oriPageLink]="url()" tabId="mock-1">Tide times</a>`,
})
class Host {
  readonly url = signal(ADDRESS);
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const link = (fixture.nativeElement as HTMLElement).querySelector('a') as HTMLAnchorElement;
  return { fixture, link };
}

/** Sends a mouse event and says whether the link's own action was stopped. */
function press(link: HTMLElement, type: 'click' | 'auxclick', init: MouseEventInit = {}): boolean {
  return !link.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
}

describe('PageLink', () => {
  it('is a link to the address', async () => {
    const { link } = await render();

    expect(link.getAttribute('href')).toBe(ADDRESS);
  });

  it('opens the address in its own tab, and never lets the window navigate', async () => {
    const { link } = await render();

    expect(press(link, 'click')).toBe(true);

    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'nav:go',
      arg: { id: 'mock-1', url: ADDRESS },
    });
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'opens a tab behind its own with %o',
    async (keys) => {
      const { link } = await render();

      expect(press(link, 'click', keys)).toBe(true);

      expect(mockBridge().calls.at(-1)).toEqual({
        channel: 'tab:new',
        arg: { url: ADDRESS, background: true, afterId: 'mock-1' },
      });
    },
  );

  it('opens a tab behind its own with the middle button', async () => {
    const { link } = await render();

    expect(press(link, 'auxclick', { button: 1 })).toBe(true);

    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'tab:new',
      arg: { url: ADDRESS, background: true, afterId: 'mock-1' },
    });
  });

  it('leaves the other extra buttons alone', async () => {
    const { link } = await render();

    expect(press(link, 'auxclick', { button: 2 })).toBe(false);

    expect(mockBridge().calls).toEqual([]);
  });

  it('never gives a script address as the link', async () => {
    const { fixture, link } = await render();

    fixture.componentInstance.url.set('javascript:alert(1)');
    await fixture.whenStable();

    expect(link.getAttribute('href')).toBe('unsafe:javascript:alert(1)');
  });
});
