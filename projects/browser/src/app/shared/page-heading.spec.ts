import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TabState } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { PageLanding } from '../focus/page-landing';
import { BrowserState } from '../state/browser-state';
import { PageHeading } from './page-heading';

const PAGE = 'https://tides.example/za/hout-bay';

@Component({
  imports: [PageHeading],
  template: `<h1 [oriPageHeading]="tab()">History</h1>`,
})
class Page {
  readonly tab = input.required<TabState>();
}

describe('PageHeading', () => {
  const said: string[] = [];
  const elsewhere = document.createElement('button');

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
  afterEach(() => {
    elsewhere.remove();
    vi.restoreAllMocks();
  });

  /** The person is on a control of the window UI. */
  function busy(): void {
    document.body.append(elsewhere);
    elsewhere.focus();
  }

  /** Draws the page of the mock's first tab, `mock-1`, which is the active one unless `before` changes that. */
  async function render(before?: () => Promise<unknown>) {
    const state = TestBed.inject(BrowserState);
    await state.load();
    mockBridge().patchTab('mock-1', { content: { kind: 'internal', page: 'history', path: '' } });
    await before?.();
    const fixture = TestBed.createComponent(Page);
    /** Draws the tab as the main process now describes it, as the page host does on every change. */
    const show = async () => {
      fixture.componentRef.setInput(
        'tab',
        state.tabs().find((tab) => tab.id === 'mock-1'),
      );
      await fixture.whenStable();
    };
    await show();
    const heading = (fixture.nativeElement as HTMLElement).querySelector('h1') as HTMLElement;
    return { heading, show, landing: TestBed.inject(PageLanding) };
  }

  it('can take focus, and is no stop on the way through the page with Tab', async () => {
    const { heading } = await render();

    expect(heading.getAttribute('tabindex')).toBe('-1');
  });

  describe('when its page appears in the tab on show', () => {
    it('takes the keyboard while it is nowhere in particular', async () => {
      const { heading } = await render();

      expect(document.activeElement).toBe(heading);
      expect(said).toEqual([]);
    });

    it('is announced instead while the person is busy elsewhere', async () => {
      busy();

      await render();

      expect(document.activeElement).toBe(elsewhere);
      expect(said).toEqual(['History']);
    });

    it('takes the keyboard when the person was in the page, a view of its own', async () => {
      busy();
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      const { heading } = await render();

      expect(document.activeElement).toBe(heading);
      expect(said).toEqual([]);
    });
  });

  it('waits in a tab that is not on show', async () => {
    const { heading } = await render(() => mockBridge().invoke('tab:new', { url: PAGE }));

    expect(document.activeElement).not.toBe(heading);
    expect(said).toEqual([]);
  });

  it('does not land again for news of the tab that leaves what it shows as it is', async () => {
    busy();
    const { show } = await render();

    mockBridge().patchTab('mock-1', { title: 'History', loading: true });
    await show();

    expect(said).toEqual(['History']);
  });

  it('lands again when the tab goes on to show something else under the same heading', async () => {
    busy();
    const { show } = await render();

    mockBridge().patchTab('mock-1', {
      content: { kind: 'internal', page: 'history', path: 'week' },
    });
    await show();

    expect(said).toEqual(['History', 'History']);
  });

  describe('when the keyboard is sent into the page area', () => {
    it('takes it, also from where the person was', async () => {
      busy();
      const { heading, show, landing } = await render();

      landing.enter();
      await show();

      expect(document.activeElement).toBe(heading);
      expect(landing.owed()).toBeNull();
    });

    it('takes it when the main process says the page that had it was put away', async () => {
      busy();
      const { heading, show, landing } = await render();

      mockBridge().emit('page', { kind: 'left', tabId: 'mock-1' });
      await show();

      expect(document.activeElement).toBe(heading);
      expect(landing.owed()).toBeNull();
    });

    it('leaves it alone when it was sent to another tab', async () => {
      busy();
      const { heading, show, landing } = await render();
      const other = await mockBridge().invoke('tab:new', { url: 'oriel://settings' });

      landing.enter();
      await show();

      expect(landing.owed()).toBe(other);
      expect(document.activeElement).not.toBe(heading);
    });
  });
});
