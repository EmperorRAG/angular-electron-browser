import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PageLink } from './page-link';
import { loadState, recordAnnouncements, sent } from './page-testing';

const ADDRESS = 'https://tides.example/za/hout-bay';

@Component({
  imports: [PageLink],
  template: `<a [oriPageLink]="address" tabId="mock-1">Tide times</a>`,
})
class Host {
  protected readonly address = ADDRESS;
}

async function render() {
  const announcements = recordAnnouncements();
  TestBed.configureTestingModule({ providers: [announcements.provider] });
  await loadState();
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
  return { fixture, link, said: announcements.said };
}

function click(link: HTMLElement, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
  link.dispatchEvent(event);
  return event;
}

describe('PageLink', () => {
  it('is a link to the real address', async () => {
    const { link } = await render();
    expect(link.getAttribute('href')).toBe(ADDRESS);
  });

  it('loads the address in its own tab on a click, and the window UI stays where it is', async () => {
    const { link } = await render();
    const event = click(link);
    expect(event.defaultPrevented).toBe(true);
    expect(sent('nav:go')).toEqual([{ id: 'mock-1', url: ADDRESS }]);
    expect(sent('tab:new')).toEqual([]);
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Command', { metaKey: true }],
  ])('opens a background tab next to its own on a click with %s held', async (_key, init) => {
    const { link, said } = await render();
    const event = click(link, init);
    expect(event.defaultPrevented).toBe(true);
    expect(sent('tab:new')).toEqual([{ url: ADDRESS, background: true, afterId: 'mock-1' }]);
    expect(sent('nav:go')).toEqual([]);
    expect(said).toEqual(['Opened in a new tab']);
  });

  it('opens a background tab on a click with the middle button, and leaves other buttons alone', async () => {
    const { link } = await render();
    const middle = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
    link.dispatchEvent(middle);
    expect(middle.defaultPrevented).toBe(true);
    expect(sent('tab:new')).toEqual([{ url: ADDRESS, background: true, afterId: 'mock-1' }]);

    const right = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 });
    link.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(false);
    expect(sent('tab:new')).toHaveLength(1);
    expect(sent('nav:go')).toEqual([]);
  });
});
