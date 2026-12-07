import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TestBed } from '@angular/core/testing';
import type { TabContent } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { LoadError } from './load-error';

const ADDRESS = 'https://tides.example/za/hout-bay';
const OTHER = 'https://radio.example/live';

type Failed = Extract<TabContent, { kind: 'error' }>;

const failed = (code: number, description = 'ERR_CONNECTION_REFUSED'): Failed => ({
  kind: 'error',
  code,
  description,
  failedUrl: ADDRESS,
});

describe('LoadError', () => {
  const said: string[] = [];

  beforeEach(() => {
    said.length = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LiveAnnouncer,
          useValue: {
            announce: (message: string) => {
              said.push(message);
              return Promise.resolve();
            },
          },
        },
      ],
    });
  });

  /** Shows the state in tab `mock-1`, as the page host does when the main process reports a failed load. */
  async function render(content: Failed = failed(-102), before?: () => Promise<void>) {
    const state = TestBed.inject(BrowserState);
    await state.load();
    mockBridge().patchTab('mock-1', { url: ADDRESS, title: ADDRESS, content });
    await before?.();
    const fixture = TestBed.createComponent(LoadError);
    /** Draws the tab as the main process now describes it, as the page host does on every change. */
    const show = async () => {
      const tab = state.tabs()[0];
      fixture.componentRef.setInput('tab', tab);
      fixture.componentRef.setInput('error', tab?.content.kind === 'error' ? tab.content : content);
      await fixture.whenStable();
    };
    await show();
    const element = fixture.nativeElement as HTMLElement;
    return { fixture, element, show, heading: element.querySelector('h1') as HTMLElement };
  }

  it.each([
    [-106, 'You’re offline'],
    [-105, 'This site can’t be found'],
    [-137, 'This site can’t be found'],
    [-7, 'This site took too long to respond'],
    [-118, 'This site took too long to respond'],
    [-102, 'This site can’t be reached'],
    [-324, 'This site can’t be reached'],
  ])('names error %i “%s”', async (code, name) => {
    const { element, heading } = await render(failed(code));

    expect(heading.textContent).toBe(name);
    expect(element.querySelectorAll('h1')).toHaveLength(1);
  });

  it('shows the address as people read it, what to do, and the technical line', async () => {
    const { element } = await render(failed(-105, 'ERR_NAME_NOT_RESOLVED'));

    expect(element.querySelector('.load-error__address')?.textContent).toBe(
      'tides.example/za/hout-bay',
    );
    expect(element.querySelector('.page-lead')?.textContent).toBe(
      'Check the spelling of the address, then try again.',
    );
    expect(element.querySelector('.load-error__technical')?.textContent).toBe(
      'Error code: ERR_NAME_NOT_RESOLVED (-105)',
    );
  });

  it('reloads its own tab with “Try again”', async () => {
    const { element } = await render();

    (element.querySelector('button') as HTMLButtonElement).click();

    expect(element.querySelector('button')?.textContent?.trim()).toBe('Try again');
    expect(mockBridge().calls.at(-1)).toEqual({ channel: 'nav:reload', arg: { id: 'mock-1' } });
  });

  it('says so when trying again ends the same way', async () => {
    const { element, show } = await render();
    const status = element.querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent).toBe('');

    (element.querySelector('button') as HTMLButtonElement).click();
    mockBridge().patchTab('mock-1', { loading: true });
    await show();
    expect(status.textContent).toBe('Trying again…');

    mockBridge().patchTab('mock-1', { loading: false });
    await show();
    expect(status.textContent).toBe('The page still could not be loaded');
  });

  it('puts focus on its heading when it appears in the active tab', async () => {
    const { heading } = await render();

    expect(document.activeElement).toBe(heading);
    expect(said).toEqual([]);
  });

  it('stays where it is when trying again fails the same way', async () => {
    const { element, show } = await render();
    const again = element.querySelector('button') as HTMLButtonElement;
    again.focus();
    again.click();

    mockBridge().patchTab('mock-1', { loading: true });
    await show();
    // What the main process sends when the reload fails again: the same failure, in a new object.
    mockBridge().patchTab('mock-1', { loading: false, content: failed(-102) });
    await show();

    expect(document.activeElement).toBe(again);
    expect(said).toEqual([]);
  });

  it('leaves focus alone when it appears in a background tab', async () => {
    const { heading } = await render(failed(-102), async () => {
      await mockBridge().invoke('tab:new', { url: 'https://radio.example/live' });
    });

    expect(document.activeElement).not.toBe(heading);
    expect(said).toEqual([]);
  });

  describe('with the address bar in focus', () => {
    const bar = document.createElement('ori-omnibox');
    const field = document.createElement('input');
    bar.append(field);

    beforeEach(() => {
      document.body.append(bar);
      field.focus();
    });
    afterEach(() => bar.remove());

    it('takes focus from an address bar that still shows the tab’s address', async () => {
      field.value = ADDRESS;

      const { heading } = await render();

      expect(document.activeElement).toBe(heading);
      expect(said).toEqual([]);
    });

    it('announces itself instead while the person is typing there', async () => {
      field.value = 'radio.example';

      await render();

      expect(document.activeElement).toBe(field);
      expect(said).toEqual(['This site can’t be reached']);
    });

    it('takes focus again when the tab goes on to another failure', async () => {
      field.value = ADDRESS;
      const { heading, show } = await render();
      expect(document.activeElement).toBe(heading);

      // The person types another address that cannot be loaded either, and presses Enter.
      field.focus();
      field.value = OTHER;
      mockBridge().patchTab('mock-1', {
        url: OTHER,
        title: OTHER,
        content: { ...failed(-105, 'ERR_NAME_NOT_RESOLVED'), failedUrl: OTHER },
      });
      await show();

      expect(heading.textContent).toBe('This site can’t be found');
      expect(document.activeElement).toBe(heading);
      expect(said).toEqual([]);
    });
  });

  describe('with another control of the window UI focused last', () => {
    const elsewhere = document.createElement('button');

    beforeEach(() => {
      document.body.append(elsewhere);
      elsewhere.focus();
    });
    afterEach(() => {
      elsewhere.remove();
      vi.restoreAllMocks();
    });

    it('announces itself instead of taking focus from that control', async () => {
      await render();

      expect(document.activeElement).toBe(elsewhere);
      expect(said).toEqual(['This site can’t be reached']);
    });

    it('takes focus when the person was in the page, not in the window UI', async () => {
      // The page is a view of its own: while the person is in it, the window UI's document has no focus.
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      const { heading } = await render();

      expect(document.activeElement).toBe(heading);
      expect(said).toEqual([]);
    });
  });
});
