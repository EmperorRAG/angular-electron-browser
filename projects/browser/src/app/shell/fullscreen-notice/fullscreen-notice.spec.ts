import { MediaMatcher } from '@angular/cdk/layout';
import { TestBed } from '@angular/core/testing';
import type { FullscreenNotice as NoticeState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { FRAME_SETTLE_MS, FullscreenNotice } from './fullscreen-notice';
import { NOTICE_VIEWPORT } from './notice-viewport';

const SITE: NoticeState = { origin: 'https://example.com' };

/** The media query that says the UI's view is as low as the notice, held or not as the test says. */
function fakeViewport() {
  const list = Object.assign(new EventTarget(), { matches: false, media: NOTICE_VIEWPORT });
  const asked: string[] = [];
  return {
    asked,
    matcher: {
      matchMedia: (query: string) => {
        asked.push(query);
        return list;
      },
    },
    /** The main process has made the UI's view as small as the notice, or as large as the window again. */
    setLow(low: boolean): void {
      list.matches = low;
      list.dispatchEvent(new Event('change'));
    },
  };
}

/**
 * Frames that come only when the test says so, as for a view that Chromium has stopped drawing. Angular, which
 * renders at the next frame or after a moment, whichever is first, goes on rendering after a moment.
 */
function heldFrames() {
  let waiting = new Map<number, FrameRequestCallback>();
  let last = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    last += 1;
    waiting.set(last, callback);
    return last;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => {
    waiting.delete(handle);
  });
  return {
    /** One frame: everything that waited for it runs, and what that asks for waits for the next. */
    frame(): void {
      const due = [...waiting.values()];
      waiting = new Map();
      due.forEach((callback) => callback(performance.now()));
    },
    restore(): void {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

const moment = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Lets this many frames pass, and whatever was promised meanwhile. */
function frames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number): void => {
      if (left === 0) {
        resolve();
      } else {
        requestAnimationFrame(() => step(left - 1));
      }
    };
    step(count);
  });
}

async function render() {
  const viewport = fakeViewport();
  TestBed.configureTestingModule({
    providers: [{ provide: MediaMatcher, useValue: viewport.matcher }],
  });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(FullscreenNotice);
  const host = fixture.nativeElement as HTMLElement;
  const bridge = mockBridge();
  /** The UI has had the time it takes to draw, and to say so. */
  const settle = async (): Promise<void> => {
    await fixture.whenStable();
    await frames(3);
    await fixture.whenStable();
  };
  await settle();
  return {
    host,
    viewport,
    settle,
    /** The UI has rendered what it was told, and no frame has passed yet. */
    rendered: () => fixture.whenStable(),
    status: () => host.querySelector('[role="status"]') as HTMLElement,
    /** What the main process says: the notice, and the count of the view's changes of size. */
    tell(notice: NoticeState | null, viewChange: number): void {
      bridge.set('window', {
        ...bridge.slice('window'),
        pageFullscreen: notice !== null,
        fullscreenNotice: notice,
        viewChange,
      });
    },
    /** The counts the UI has answered, oldest first. */
    answered: () =>
      bridge.calls.filter((call) => call.channel === 'layout:drawn').map((call) => call.arg),
  };
}

describe('FullscreenNotice', () => {
  it('asks for the height that tells it the view is the notice', async () => {
    const { viewport } = await render();
    expect(viewport.asked).toEqual([NOTICE_VIEWPORT]);
  });

  it("holds an empty status message while the UI is the window's own parts", async () => {
    const { status } = await render();
    expect(status()).not.toBeNull();
    expect(status().textContent.trim()).toBe('');
  });

  it('says whose page has the screen, and how to get it back, once its view is the notice', async () => {
    const { status, tell, viewport, settle } = await render();
    const empty = status();

    tell(SITE, 1);
    await settle();
    // The news is there before the view has shrunk: nothing is said into a view that is still the window.
    expect(status().textContent.trim()).toBe('');

    viewport.setLow(true);
    await settle();
    const [who, how] = [...status().querySelectorAll('p')].map((line) =>
      line.textContent.replace(/\s+/g, ' ').trim(),
    );
    expect(who).toBe('example.com has the whole screen.');
    expect(how).toBe('Press Esc to leave.');
    expect(status().querySelector('bdi')?.textContent).toBe('example.com');
    expect(status().querySelector('kbd')?.textContent).toBe('Esc');
    // The words came into the element that was there: that is the change a screen reader speaks.
    expect(status()).toBe(empty);
  });

  it('says nothing in a low view that the main process has told of no notice', async () => {
    const { status, viewport, settle } = await render();
    viewport.setLow(true);
    await settle();
    expect(status().textContent.trim()).toBe('');
  });

  it('takes the words away with the notice', async () => {
    const { status, tell, viewport, settle } = await render();
    tell(SITE, 1);
    viewport.setLow(true);
    await settle();
    expect(status().textContent).toContain('example.com');

    tell(null, 2);
    await settle();
    expect(status().textContent.trim()).toBe('');
  });

  it('names a page from a file, and a page of no site, without an address', async () => {
    const { status, tell, viewport, settle } = await render();
    viewport.setLow(true);

    tell({ origin: 'file://' }, 1);
    await settle();
    expect(status().querySelector('p')?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      'This file has the whole screen.',
    );

    tell({ origin: null }, 1);
    await settle();
    expect(status().querySelector('p')?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      'This page has the whole screen.',
    );
  });

  describe('answering the main process', () => {
    it('answers the size it starts with, once it has drawn', async () => {
      const { answered } = await render();
      expect(answered()).toEqual([{ change: 0 }]);
    });

    it('answers a change when its view has the size that goes with the news, and not before', async () => {
      const { tell, viewport, settle, answered } = await render();

      // The notice is announced, and the view is still the window's.
      tell(SITE, 1);
      await settle();
      expect(answered()).toEqual([{ change: 0 }]);
      viewport.setLow(true);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);

      // The view grows again before the news that the notice is gone.
      viewport.setLow(false);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);
      tell(null, 2);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 1 }, { change: 2 }]);
    });

    it('answers each change once, whatever else it hears and draws', async () => {
      const { tell, viewport, settle, answered } = await render();
      tell(SITE, 1);
      viewport.setLow(true);
      await settle();

      const bridge = mockBridge();
      bridge.set('window', { ...bridge.slice('window'), focused: false });
      await settle();
      tell({ origin: 'https://other.example' }, 1);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);
    });

    describe('with frames that come when the test says', () => {
      let held: ReturnType<typeof heldFrames>;

      /** The UI shows the window's parts and has answered for them; from here on, frames are held. */
      async function shown() {
        const all = await render();
        held = heldFrames();
        return all;
      }

      afterEach(() => held.restore());

      it('answers a frame after the one that draws what it rendered', async () => {
        const { tell, viewport, rendered, answered } = await shown();
        tell(SITE, 1);
        viewport.setLow(true);
        await rendered();
        expect(answered()).toEqual([{ change: 0 }]);

        // The frame that draws the notice.
        held.frame();
        expect(answered()).toEqual([{ change: 0 }]);
        // The next one: the notice is on the screen.
        held.frame();
        expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);
      });

      it('answers after the time of two frames when no frame follows the one that draws', async () => {
        const { tell, viewport, rendered, answered } = await shown();
        tell(SITE, 1);
        viewport.setLow(true);
        await rendered();

        held.frame();
        await moment(FRAME_SETTLE_MS / 2);
        expect(answered()).toEqual([{ change: 0 }]);
        await moment(FRAME_SETTLE_MS);
        expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);

        // The frame that did not come in time changes nothing when it does.
        held.frame();
        held.frame();
        expect(answered()).toEqual([{ change: 0 }, { change: 1 }]);
      });

      it('does not answer for what no frame has drawn, however long it takes', async () => {
        const { tell, viewport, rendered, answered } = await shown();
        tell(SITE, 1);
        viewport.setLow(true);
        await rendered();

        await moment(FRAME_SETTLE_MS * 3);
        expect(answered()).toEqual([{ change: 0 }]);
      });
    });

    it('does not answer a change that another has overtaken', async () => {
      const { tell, viewport, settle, rendered, answered } = await render();
      tell(SITE, 1);
      viewport.setLow(true);
      await rendered();
      await frames(1);
      // The notice went again before the UI had answered for it.
      tell(null, 2);
      viewport.setLow(false);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 2 }]);
    });

    it('answers the last change also when it never saw the view for the ones before', async () => {
      const { tell, settle, answered } = await render();
      // The UI was busy while the notice came and went: its view is the window's, as it always was.
      tell(null, 2);
      await settle();
      expect(answered()).toEqual([{ change: 0 }, { change: 2 }]);
    });
  });
});
