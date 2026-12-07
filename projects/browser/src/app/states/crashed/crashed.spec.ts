import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { Crashed } from './crashed';

describe('Crashed', () => {
  /** Shows the state in tab `mock-1`, with Electron's reason for the page's process ending. */
  async function render(reason = 'crashed') {
    const state = TestBed.inject(BrowserState);
    await state.load();
    mockBridge().patchTab('mock-1', { crashed: true, content: { kind: 'crashed', reason } });
    const fixture = TestBed.createComponent(Crashed);
    fixture.componentRef.setInput('tab', state.tabs()[0]);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('says the page stopped, and puts focus on saying so', async () => {
    const element = await render();

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('h1')?.textContent).toBe('This page stopped working');
    expect(element.querySelector('.page-lead')?.textContent).toBe(
      'Something went wrong while the page was open. Reload it to carry on.',
    );
    expect(document.activeElement).toBe(element.querySelector('h1'));
  });

  it.each(['oom', 'memory-eviction'])(
    'says when the page ran out of memory (%s)',
    async (reason) => {
      const element = await render(reason);

      expect(element.querySelector('.page-lead')?.textContent).toBe(
        'The page ran out of memory. Reload it to carry on.',
      );
    },
  );

  it('reloads its own tab with “Reload”', async () => {
    const element = await render();
    const button = element.querySelector('button') as HTMLButtonElement;

    button.click();

    expect(button.textContent?.trim()).toBe('Reload');
    expect(mockBridge().calls.at(-1)).toEqual({ channel: 'nav:reload', arg: { id: 'mock-1' } });
  });
});
