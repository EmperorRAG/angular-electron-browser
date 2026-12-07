import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { InvokeChannel } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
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
  const said: string[] = [];
  const announcer: Pick<LiveAnnouncer, 'announce'> = {
    announce: (message: string): Promise<void> => {
      said.push(message);
      return Promise.resolve();
    },
  };
  TestBed.configureTestingModule({ providers: [{ provide: LiveAnnouncer, useValue: announcer }] });
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const link = (fixture.nativeElement as HTMLElement).querySelector('a') as HTMLAnchorElement;
  return { fixture, link, said };
}

/** Sends a mouse event and says whether the link's own action was stopped. */
function press(link: HTMLElement, type: 'click' | 'auxclick', init: MouseEventInit = {}): boolean {
  return !link.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
}

const sent = (channel: InvokeChannel): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);

describe('PageLink', () => {
  it('is a link to the real address', async () => {
    const { link } = await render();

    expect(link.getAttribute('href')).toBe(ADDRESS);
  });

  it('cannot be dragged: its address goes nowhere but where a click sends it', async () => {
    const { link } = await render();

    expect(link.getAttribute('draggable')).toBe('false');
    expect(link.draggable).toBe(false);
  });

  it('loads the address in its own tab on a click, and never lets the window navigate', async () => {
    const { link, said } = await render();

    expect(press(link, 'click')).toBe(true);

    expect(sent('nav:go')).toEqual([{ id: 'mock-1', url: ADDRESS }]);
    expect(sent('tab:new')).toEqual([]);
    expect(said).toEqual([]);
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Command', { metaKey: true }],
  ])(
    'opens a background tab next to its own on a click with %s held, and says so',
    async (_key, keys) => {
      const { link, said } = await render();

      expect(press(link, 'click', keys)).toBe(true);

      expect(sent('tab:new')).toEqual([{ url: ADDRESS, background: true, afterId: 'mock-1' }]);
      expect(sent('nav:go')).toEqual([]);
      expect(said).toEqual(['Opened in a new tab']);
    },
  );

  it('opens a background tab on a click with the middle button, and says so', async () => {
    const { link, said } = await render();

    expect(press(link, 'auxclick', { button: 1 })).toBe(true);

    expect(sent('tab:new')).toEqual([{ url: ADDRESS, background: true, afterId: 'mock-1' }]);
    expect(said).toEqual(['Opened in a new tab']);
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
