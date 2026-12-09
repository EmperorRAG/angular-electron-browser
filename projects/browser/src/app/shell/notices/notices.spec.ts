import type { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { mockBridge } from '../../../testing/mock';
import { PageLanding } from '../../focus/page-landing';
import { OverlayWatch, provideOverlayWatch } from '../../overlay/overlay-watch';
import { Raise } from '../../overlay/raise';
import { BrowserState } from '../../state/browser-state';
import { DownloadsOnShow } from '../../state/downloads-on-show';
import { type Notice, Notifier } from '../../state/notifier';
import { Notices } from './notices';

const PLAIN: Notice = { message: 'Downloaded harbour-map.png' };

/** Lets `ms` pass. Change detection runs on timers too, so this is also what renders. */
const pass = (ms = 50) => vi.advanceTimersByTimeAsync(ms);

async function render(providers: Provider[] = []) {
  // The snack bar's entrance and exit wait for animation events, and jsdom sends none.
  TestBed.configureTestingModule({
    providers: [
      { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } },
      ...providers,
    ],
  });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(Notices);
  await fixture.whenStable();
  vi.useFakeTimers();
  const band = fixture.nativeElement as HTMLElement;
  const notifier = TestBed.inject(Notifier);

  return {
    band,
    notifier,
    bridge: mockBridge(),
    /** The snack bar's text, or null while there is none in the band. */
    shown: () => band.querySelector('[matSnackBarLabel]')?.textContent?.trim() ?? null,
    /** The notice's one action in words. */
    action: () => band.querySelector('button.ori-notice__action') as HTMLButtonElement,
    /** The button that sends the notice off. */
    dismiss: () => band.querySelector('button.ori-notice__dismiss') as HTMLButtonElement,
    async show(notice: Notice) {
      notifier.show(notice);
      await pass();
    },
    undo(run = vi.fn()): Notice {
      return { message: 'Closed “Tide times, Hout Bay”', action: { label: 'Undo', run } };
    },
  };
}

/** A control elsewhere in the window, with focus: where the person was before going to the notice. */
function elsewhere(): HTMLButtonElement {
  const button = document.createElement('button');
  document.body.append(button);
  button.focus();
  return button;
}

describe('Notices', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.querySelectorAll(':scope > button').forEach((button) => button.remove());
  });

  it('takes no room and is no pane with nothing to say', async () => {
    const { band } = await render();

    expect(band.childNodes).toHaveLength(0);
    expect(band.hasAttribute('data-ori-pane')).toBe(false);
    expect(band.hasAttribute('role')).toBe(false);
    expect(band.hasAttribute('tabindex')).toBe(false);
  });

  it('shows a notice in the band itself, announced politely, without taking focus', async () => {
    const { band, shown, show } = await render();
    const focus = elsewhere();

    await show(PLAIN);
    await pass(200);

    expect(shown()).toBe('Downloaded harbour-map.png');
    expect(band.querySelector('[aria-live="polite"]')?.textContent).toContain(
      'Downloaded harbour-map.png',
    );
    expect(document.activeElement).toBe(focus);
    // Not in the layer the CDK keeps over the window, where the page would cover it.
    expect(document.querySelector('.cdk-overlay-container')).toBeNull();
  });

  it('leaves the page on top: the band raises nothing', async () => {
    const { shown, show, undo } = await render([provideOverlayWatch()]);
    const heard = vi.spyOn(TestBed.inject(OverlayWatch), 'add');

    await show(undo());

    expect(shown()).toBe('Closed “Tide times, Hout Bay”');
    // The watch hears of the band's snack bar as of every overlay, and knows it for a docked one.
    expect(heard).toHaveBeenCalledOnce();
    expect(TestBed.inject(OverlayWatch).open()).toBe(false);
    expect(TestBed.inject(Raise).held()).toBe(false);
    expect(mockBridge().calls.some((call) => call.channel === 'layout:overlay')).toBe(false);
  });

  it('is a pane, named by what it says, while a notice shows', async () => {
    const { band, action, show, undo } = await render();

    await show(undo());

    expect(band.getAttribute('data-ori-pane')).toBe('notices');
    expect(band.getAttribute('role')).toBe('region');
    expect(band.getAttribute('aria-label')).toBe('Closed “Tide times, Hout Bay”');
    // Its buttons are the stops for the keyboard, so the band is not one too.
    expect(action().textContent?.trim()).toBe('Undo');
    expect(band.hasAttribute('tabindex')).toBe(false);
  });

  it('gives every notice the button that sends it off, and an action only where there is one', async () => {
    const { band, action, dismiss, show, undo } = await render();
    const names = () =>
      [...band.querySelectorAll('button')].map((each) => each.textContent?.trim());

    await show(PLAIN);
    expect(action()).toBeNull();
    // In words, as the action is: there is no tooltip to read it from.
    expect(names()).toEqual(['Dismiss']);
    expect(dismiss().hasAttribute('aria-label')).toBe(false);

    await show(undo());
    // The action comes first: it is what F6 lands on.
    expect(names()).toEqual(['Undo', 'Dismiss']);
  });

  describe('no notice leaves because time has passed', () => {
    it('stays, with nothing to press', async () => {
      const { notifier, shown, show } = await render();
      await show(PLAIN);

      await pass(3_600_000);

      expect(shown()).toBe('Downloaded harbour-map.png');
      expect(notifier.current()).toBe(PLAIN);
    });

    it('stays, with an action', async () => {
      const run = vi.fn();
      const { shown, show, undo } = await render();
      await show(undo(run));

      await pass(3_600_000);

      expect(shown()).toBe('Closed “Tide times, Hout Bay”');
      expect(run).not.toHaveBeenCalled();
    });
  });

  describe('a notice leaves', () => {
    it('when its action is taken', async () => {
      const run = vi.fn();
      const { band, notifier, shown, action, show, undo } = await render();
      await show(undo(run));

      action().click();
      await pass();

      expect(run).toHaveBeenCalledOnce();
      expect(shown()).toBeNull();
      expect(notifier.current()).toBeNull();
      // Gone without a trace: the band takes no room again.
      await pass(500);
      expect(band.childNodes).toHaveLength(0);
      expect(band.hasAttribute('data-ori-pane')).toBe(false);
    });

    it('when the person sends it off, and its action is not taken', async () => {
      const run = vi.fn();
      const { notifier, shown, dismiss, show, undo } = await render();
      await show(undo(run));

      dismiss().click();
      await pass();

      expect(shown()).toBeNull();
      expect(notifier.current()).toBeNull();
      expect(run).not.toHaveBeenCalled();
    });

    it('on Escape while focus is in it, and gives focus back', async () => {
      const { bridge, notifier, shown, action, show, undo } = await render();
      const run = vi.fn();
      const focus = elsewhere();
      await show(undo(run));
      action().focus();

      action().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await pass();

      expect(shown()).toBeNull();
      expect(notifier.current()).toBeNull();
      expect(run).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(focus);
      expect(bridge.calls.some((call) => call.channel === 'focus:page')).toBe(false);
    });

    it('when a newer notice takes its place', async () => {
      const run = vi.fn();
      const { band, shown, action, show, undo } = await render();
      await show(undo(run));

      await show(PLAIN);
      await pass(500);

      expect(shown()).toBe('Downloaded harbour-map.png');
      expect(band.querySelectorAll('mat-snack-bar-container')).toHaveLength(1);
      // The action of the notice that left went with it.
      expect(action()).toBeNull();
      expect(run).not.toHaveBeenCalled();
    });

    it('when the person goes on to another tab', async () => {
      const { bridge, notifier, shown, show } = await render();
      await show(PLAIN);

      await bridge.invoke('tab:new', { url: 'https://tides.example/za/hout-bay' });
      await pass();

      expect(shown()).toBeNull();
      expect(notifier.current()).toBeNull();
    });

    it('when the tab goes on to another page', async () => {
      const { bridge, shown, show } = await render();
      await show(PLAIN);

      await bridge.invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/za/hout-bay' });
      await pass();

      expect(shown()).toBeNull();
    });
  });

  describe('a notice stays', () => {
    it('for news of the tab that is not another page: a title, a load, a jump within the page', async () => {
      const { bridge, shown, show } = await render();
      await bridge.invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/za/hout-bay' });
      await pass();
      await show(PLAIN);

      bridge.patchTab('mock-1', { title: 'Tide times, Hout Bay', loading: true });
      await pass();
      bridge.patchTab('mock-1', { url: 'https://tides.example/za/hout-bay#thursday' });
      await pass();

      expect(shown()).toBe('Downloaded harbour-map.png');
    });

    it('when another tab opens behind the one on show', async () => {
      const { bridge, shown, show } = await render();
      await show(PLAIN);

      await bridge.invoke('tab:new', { url: 'https://radio.example/live', background: true });
      await pass();

      expect(shown()).toBe('Downloaded harbour-map.png');
    });

    it('when it is shown after the person has gone on: each notice is news of where they are then', async () => {
      const { bridge, shown, show } = await render();
      await show(PLAIN);
      await bridge.invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/za/hout-bay' });
      await pass();
      expect(shown()).toBeNull();

      await show(PLAIN);
      await pass(500);

      expect(shown()).toBe('Downloaded harbour-map.png');
    });

    it('when it appears as the person arrives somewhere: it is news of where they are now', async () => {
      const { bridge, notifier, shown } = await render();

      // Both in one turn: the tab went on, and the notice came with it.
      bridge.patchTab('mock-1', { url: 'https://tides.example/za/hout-bay' });
      notifier.show(PLAIN);
      await pass();

      expect(shown()).toBe('Downloaded harbour-map.png');
    });
  });

  describe('what the band does itself is not taken for the person’s doing', () => {
    it('when a newer notice takes the place of one', async () => {
      const { show, undo } = await render();
      const run = vi.fn();
      const sent = vi.spyOn(TestBed.inject(PageLanding), 'enter');
      await show(undo(run));

      await show(PLAIN);
      await pass(500);

      expect(run).not.toHaveBeenCalled();
      expect(sent).not.toHaveBeenCalled();
    });

    it('when the notice is taken away from elsewhere', async () => {
      const { notifier, shown, show } = await render();
      const sent = vi.spyOn(TestBed.inject(PageLanding), 'enter');
      await show(PLAIN);
      const dismissing = vi.spyOn(notifier, 'dismiss');

      notifier.dismiss();
      await pass(500);

      expect(shown()).toBeNull();
      // Once, by whoever took it away: the band does not hear it as the person's and dismiss it again.
      expect(dismissing).toHaveBeenCalledOnce();
      expect(sent).not.toHaveBeenCalled();
    });
  });

  it('says the same notice again when it is shown again', async () => {
    const { band, notifier, shown, show } = await render();
    await show(PLAIN);
    await pass(500);
    const first = band.querySelector('mat-snack-bar-container');

    await show(PLAIN);
    await pass(500);

    // A snack bar of its own, which Material announces as it does the first.
    expect(band.querySelector('mat-snack-bar-container')).not.toBe(first);
    expect(band.querySelectorAll('mat-snack-bar-container')).toHaveLength(1);
    expect(shown()).toBe('Downloaded harbour-map.png');
    expect(notifier.current()).toBe(PLAIN);
  });

  it('leaves news to the list that tells it too, while that list is on show', async () => {
    const { bridge, shown } = await render();
    const finished = {
      message: 'Downloaded “harbour-map.png”',
      action: { label: 'Show downloads', command: 'open.downloads' },
      alsoIn: 'downloads',
    } as const;
    const onShow = TestBed.inject(DownloadsOnShow);

    // The popup lists the downloads: the row says it, in sight and to a screen reader.
    onShow.popup.set(true);
    bridge.emit('notice', finished);
    await pass();
    expect(shown()).toBeNull();

    // News that no row tells is shown all the same.
    bridge.emit('notice', { message: 'Could not open “harbour-map.png”' });
    await pass();
    expect(shown()).toBe('Could not open “harbour-map.png”');
  });

  it('shows a download’s news when its list is not on show', async () => {
    const { bridge, shown } = await render();

    bridge.emit('notice', {
      message: 'Downloaded “harbour-map.png”',
      action: { label: 'Show downloads', command: 'open.downloads' },
      alsoIn: 'downloads',
    });
    await pass();

    expect(shown()).toBe('Downloaded “harbour-map.png”');
  });

  it('shows what the main process says, and its action runs the command', async () => {
    const { bridge, shown, action } = await render();

    bridge.emit('notice', {
      message: 'Closed “Tide times, Hout Bay”',
      action: { label: 'Undo', command: 'tab.reopen' },
    });
    await pass();
    expect(shown()).toBe('Closed “Tide times, Hout Bay”');

    action().click();
    await pass();

    expect(bridge.calls.at(-1)).toEqual({ channel: 'command:run', arg: { id: 'tab.reopen' } });
    expect(shown()).toBeNull();
  });

  describe('focus that is in a notice when it leaves', () => {
    it('goes back before the action runs, so what the action focuses keeps it', async () => {
      const { shown, action, show, undo } = await render();
      const focus = elsewhere();
      const run = vi.fn(() => expect(document.activeElement).toBe(focus));
      await show(undo(run));
      action().focus();

      action().click();
      await pass();

      expect(run).toHaveBeenCalledOnce();
      expect(shown()).toBeNull();
    });

    it('goes back when the person sends the notice off', async () => {
      const { shown, dismiss, show } = await render();
      const focus = elsewhere();
      await show(PLAIN);
      dismiss().focus();

      dismiss().click();
      await pass();

      expect(shown()).toBeNull();
      expect(document.activeElement).toBe(focus);
    });

    it('goes back when the notice is taken away from elsewhere', async () => {
      const { notifier, shown, action, show, undo } = await render();
      const focus = elsewhere();
      await show(undo());
      action().focus();

      notifier.dismiss();
      await pass();

      expect(shown()).toBeNull();
      expect(document.activeElement).toBe(focus);
    });

    it('goes back when a newer notice takes its place', async () => {
      const { shown, action, show, undo } = await render();
      const focus = elsewhere();
      await show(undo());
      action().focus();

      await show(PLAIN);

      expect(shown()).toBe('Downloaded harbour-map.png');
      expect(document.activeElement).toBe(focus);
    });

    it('goes into the page when the keyboard came from the page', async () => {
      const { bridge, band, shown, dismiss, show } = await render();
      await bridge.invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/za/hout-bay' });
      await pass();
      // The address bar had focus when the page was asked for, and the page then took the keyboard.
      const addressBar = elsewhere();
      bridge.emit('page', { kind: 'entered', tabId: 'mock-1' });
      await show(PLAIN);
      // F6 in the page, or a click on the button.
      dismiss().focus();

      dismiss().click();
      await pass();

      expect(shown()).toBeNull();
      expect(bridge.calls.at(-1)?.channel).toBe('focus:page');
      // Not to the address bar: it is only where this document had left its focus.
      expect(document.activeElement).not.toBe(addressBar);
      expect(band.contains(document.activeElement)).toBe(false);
    });

    it('goes into the page when there is nowhere else to give it back to', async () => {
      const { bridge, band, action, show, undo } = await render();
      await bridge.invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/za/hout-bay' });
      await pass();
      const focus = elsewhere();
      await show(undo());
      action().focus();
      focus.remove();

      action().click();
      await pass();

      expect(bridge.calls.at(-1)?.channel).toBe('focus:page');
      expect(band.contains(document.activeElement)).toBe(false);
    });

    it('goes to the heading of what the window UI draws in the page area', async () => {
      const { band, dismiss, show } = await render();
      const focus = elsewhere();
      await show(PLAIN);
      dismiss().focus();
      focus.remove();

      dismiss().click();
      await pass();

      // The tab shows the new tab page: the keyboard is owed to it, and the address bar takes it there.
      expect(TestBed.inject(PageLanding).owed()).toBe('mock-1');
      expect(band.contains(document.activeElement)).toBe(false);
    });
  });
});
