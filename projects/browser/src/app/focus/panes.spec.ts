import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { BrowserState } from '../state/browser-state';
import { paneOrder, Panes } from './panes';

describe('paneOrder', () => {
  it('tries every other pane once, nearest first, wrapping round', () => {
    expect(paneOrder(4, 1, 1)).toEqual([2, 3, 0]);
    expect(paneOrder(4, 1, -1)).toEqual([0, 3, 2]);
    expect(paneOrder(4, 3, 1)).toEqual([0, 1, 2]);
    expect(paneOrder(1, 0, 1)).toEqual([]);
  });

  it('starts at the first pane going forward and the last going back when focus is in none', () => {
    expect(paneOrder(3, -1, 1)).toEqual([0, 1, 2]);
    expect(paneOrder(3, -1, -1)).toEqual([2, 1, 0]);
    expect(paneOrder(0, -1, 1)).toEqual([]);
  });
});

describe('Panes', () => {
  const calls = (channel: string): number =>
    mockBridge().calls.filter((call) => call.channel === channel).length;

  async function setup(html: string) {
    await TestBed.inject(BrowserState).load();
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    // jsdom lays nothing out, and the CDK calls an element with no size invisible: give what shows a size.
    for (const element of host.querySelectorAll<HTMLElement>('button, input, a')) {
      if (!element.closest('[hidden]')) {
        Object.defineProperty(element, 'offsetWidth', { value: 40 });
        Object.defineProperty(element, 'offsetHeight', { value: 40 });
      }
    }
    return { host, panes: TestBed.inject(Panes) };
  }
  const focusedId = (): string => document.activeElement?.id ?? '';
  let cleanup: HTMLElement | null = null;
  afterEach(() => {
    cleanup?.remove();
    cleanup = null;
  });

  const SHELL = `
    <div data-ori-pane="strip"><button id="tab-a" tabindex="-1">A</button><button id="tab-b" tabindex="0">B</button></div>
    <div data-ori-pane="toolbar"><button id="back">Back</button><input id="address" /></div>
    <div data-ori-pane="bookmarks"></div>
    <div data-ori-pane="page">
      <button id="in-page">Reload</button>
      <div data-ori-pane="prompt"><button id="allow">Allow</button></div>
    </div>
    <div data-ori-pane="notices" hidden><button id="undo">Undo</button></div>
  `;

  it('moves to the next pane that has something to focus, skipping empty and hidden ones', async () => {
    const { host, panes } = await setup(SHELL);
    cleanup = host;
    (host.querySelector('#back') as HTMLElement).focus();

    panes.move(1, 'ui');
    expect(focusedId()).toBe('in-page'); // the bookmarks pane is empty

    panes.move(1, 'ui');
    expect(focusedId()).toBe('allow'); // a pane inside the page pane is a pane of its own

    panes.move(1, 'ui');
    expect(focusedId()).toBe('tab-b'); // the hidden pane is passed over; the strip's one tab stop takes focus

    panes.move(-1, 'ui');
    expect(focusedId()).toBe('allow');
  });

  it('hands focus to the page itself when the page is a web page', async () => {
    const { host, panes } = await setup(SHELL);
    cleanup = host;
    const id = await mockBridge().invoke('tab:new', { url: 'https://example.com/' });
    expect(TestBed.inject(BrowserState).activeId()).toBe(id);
    (host.querySelector('#back') as HTMLElement).focus();

    panes.move(1, 'ui');

    expect(calls('focus:page')).toBe(1);
    expect(focusedId()).toBe('back');
  });

  it('leaves the page for the pane after it when the key was pressed in the page', async () => {
    const { host, panes } = await setup(SHELL);
    cleanup = host;

    panes.move(1, 'page');
    expect(focusedId()).toBe('allow');

    panes.move(-1, 'page');
    expect(focusedId()).toBe('back');
  });

  it('answers the commands the main process sends for F6 and Shift+F6', async () => {
    const { host } = await setup(SHELL);
    cleanup = host;
    (host.querySelector('#tab-b') as HTMLElement).focus();

    mockBridge().emit('command', { id: 'pane.next', from: 'ui' });
    expect(focusedId()).toBe('back');

    mockBridge().emit('command', { id: 'pane.previous', from: 'ui' });
    expect(focusedId()).toBe('tab-b');
  });
});
