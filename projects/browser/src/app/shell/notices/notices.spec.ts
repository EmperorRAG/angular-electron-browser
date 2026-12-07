import type { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { mockBridge } from '../../../testing/mock';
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
    action: () => band.querySelector('button') as HTMLButtonElement,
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
    // The action is the stop for the keyboard, so the band is not one too.
    expect(action().textContent?.trim()).toBe('Undo');
    expect(band.hasAttribute('tabindex')).toBe(false);
  });

  it('takes focus itself when the notice has nothing to press, and stands still meanwhile', async () => {
    const { band, shown, show } = await render();
    const focus = elsewhere();
    await show(PLAIN);
    expect(band.getAttribute('data-ori-pane')).toBe('notices');
    expect(band.getAttribute('tabindex')).toBe('0');

    band.focus();
    await pass(60_000);
    expect(shown()).toBe('Downloaded harbour-map.png');

    focus.focus();
    await pass(6_100);
    expect(shown()).toBeNull();
    expect(band.hasAttribute('tabindex')).toBe(false);
  });

  it('leaves on Escape while focus is on the band itself, and gives focus back', async () => {
    const { band, notifier, shown, show } = await render();
    const focus = elsewhere();
    await show(PLAIN);
    band.focus();

    band.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await pass();

    expect(shown()).toBeNull();
    expect(notifier.current()).toBeNull();
    expect(document.activeElement).toBe(focus);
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

  it('stays six seconds, and ten with an action', async () => {
    const { band, notifier, shown, show, undo } = await render();

    await show(PLAIN);
    await pass(5_900);
    expect(shown()).toBe('Downloaded harbour-map.png');
    await pass(200);
    expect(shown()).toBeNull();
    expect(notifier.current()).toBeNull();
    // Gone without a trace: the band takes no room again.
    expect(band.childNodes).toHaveLength(0);
    expect(band.hasAttribute('data-ori-pane')).toBe(false);

    await show(undo());
    await pass(9_900);
    expect(shown()).toBe('Closed “Tide times, Hout Bay”');
    await pass(200);
    expect(shown()).toBeNull();
  });

  it('stands still while the pointer is over it, then goes on where it was', async () => {
    const { band, shown, show } = await render();
    await show(PLAIN);
    await pass(5_000);

    band.dispatchEvent(new Event('pointerenter'));
    await pass(60_000);
    expect(shown()).toBe('Downloaded harbour-map.png');

    band.dispatchEvent(new Event('pointerleave'));
    await pass(800);
    expect(shown()).toBe('Downloaded harbour-map.png');
    await pass(300);
    expect(shown()).toBeNull();
  });

  it('stands still while focus is in it', async () => {
    const { shown, action, show, undo } = await render();
    const focus = elsewhere();
    await show(undo());

    action().focus();
    await pass(60_000);
    expect(shown()).toBe('Closed “Tide times, Hout Bay”');

    focus.focus();
    await pass(10_100);
    expect(shown()).toBeNull();
  });

  it('leaves on Escape while focus is in it, and gives focus back', async () => {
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

  it('gives focus back before it runs the action, so what the action focuses keeps it', async () => {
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

  it('gives focus back when the notice is taken away from elsewhere while focus is in it', async () => {
    const { notifier, shown, action, show, undo } = await render();
    const focus = elsewhere();
    await show(undo());
    action().focus();

    notifier.dismiss();
    await pass();

    expect(shown()).toBeNull();
    expect(document.activeElement).toBe(focus);
  });

  it('sends focus to the page when there is nowhere else to give it back to', async () => {
    const { bridge, band, action, show, undo } = await render();
    const focus = elsewhere();
    await show(undo());
    action().focus();
    focus.remove();

    action().click();
    await pass();

    expect(bridge.calls.at(-1)?.channel).toBe('focus:page');
    expect(band.contains(document.activeElement)).toBe(false);
  });

  it('shows the next notice when the one on show is done', async () => {
    const { shown, action, show, undo } = await render();
    await show(undo());
    await show(PLAIN);
    expect(shown()).toBe('Closed “Tide times, Hout Bay”');

    action().click();
    await pass();

    expect(shown()).toBe('Downloaded harbour-map.png');
  });

  it('gives the same notice two turns when it is shown twice in a row', async () => {
    const { notifier, shown, show } = await render();
    await show(PLAIN);
    await show(PLAIN);

    await pass(6_100);
    expect(shown()).toBe('Downloaded harbour-map.png');
    expect(notifier.current()).toBe(PLAIN);

    await pass(6_100);
    expect(shown()).toBeNull();
    expect(notifier.current()).toBeNull();
  });
});
