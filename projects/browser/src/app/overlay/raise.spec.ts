import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { OrielBridge } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { Raise, RAISING_CLASS, RaiseWhile } from './raise';

const root = (): HTMLElement => document.documentElement;
const overlayCalls = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'layout:overlay')
    .map((call) => call.arg);

describe('Raise', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    root().classList.remove(RAISING_CLASS);
  });

  it('asks once however many hold, and keeps what waits unseen until the answer', async () => {
    const raise = TestBed.inject(Raise);

    const first = raise.hold();
    const second = raise.hold();

    expect(overlayCalls()).toEqual([{ open: true }]);
    expect(raise.held()).toBe(true);
    expect(raise.raised()).toBe(false);
    expect(root().classList.contains(RAISING_CLASS)).toBe(true);

    await vi.advanceTimersByTimeAsync(0);
    expect(raise.raised()).toBe(true);
    expect(root().classList.contains(RAISING_CLASS)).toBe(false);

    first();
    second();
  });

  it('lowers one turn after the last release', async () => {
    const raise = TestBed.inject(Raise);
    const first = raise.hold();
    const second = raise.hold();
    await vi.advanceTimersByTimeAsync(0);

    first();
    first(); // releasing twice counts once
    await vi.advanceTimersByTimeAsync(0);
    expect(raise.held()).toBe(true);
    expect(overlayCalls()).toEqual([{ open: true }]);

    second();
    expect(raise.held()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(overlayCalls()).toEqual([{ open: true }, { open: false }]);
    expect(raise.raised()).toBe(false);
  });

  it('stays raised when something opens as something else closes', async () => {
    const raise = TestBed.inject(Raise);
    const menu = raise.hold();
    await vi.advanceTimersByTimeAsync(0);

    menu();
    const dialog = raise.hold();
    await vi.advanceTimersByTimeAsync(10);

    expect(overlayCalls()).toEqual([{ open: true }]);
    expect(raise.raised()).toBe(true);
    dialog();
  });

  it('says when what is open has the keyboard, and when it no longer has', async () => {
    const raise = TestBed.inject(Raise);
    const suggestions = raise.hold();
    await vi.advanceTimersByTimeAsync(0);
    expect(overlayCalls()).toEqual([{ open: true }]);

    const menu = raise.hold({ modal: true });
    const submenu = raise.hold({ modal: true });
    expect(overlayCalls()).toEqual([{ open: true }, { open: true, modal: true }]);
    // Telling who has the keyboard hides nothing: the UI is raised already.
    expect(root().classList.contains(RAISING_CLASS)).toBe(false);
    expect(raise.raised()).toBe(true);

    submenu();
    expect(overlayCalls()).toHaveLength(2);
    menu();
    expect(overlayCalls()).toEqual([{ open: true }, { open: true, modal: true }, { open: true }]);

    suggestions();
    await vi.advanceTimersByTimeAsync(0);
    expect(overlayCalls().at(-1)).toEqual({ open: false });
  });

  it('opens with the keyboard when the first thing to open is a menu', async () => {
    const raise = TestBed.inject(Raise);

    const menu = raise.hold({ modal: true });
    expect(overlayCalls()).toEqual([{ open: true, modal: true }]);

    menu();
    await vi.advanceTimersByTimeAsync(0);
    expect(overlayCalls()).toEqual([{ open: true, modal: true }, { open: false }]);
  });

  it('shows what waits anyway when the main process does not answer', async () => {
    const silent: OrielBridge = {
      invoke: () => new Promise(() => undefined),
      on: () => () => undefined,
    };
    TestBed.overrideProvider(ORIEL_BRIDGE, { useValue: silent });
    const raise = TestBed.inject(Raise);

    raise.hold();
    await vi.advanceTimersByTimeAsync(100);
    expect(raise.raised()).toBe(false);
    expect(root().classList.contains(RAISING_CLASS)).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    expect(raise.raised()).toBe(true);
    expect(root().classList.contains(RAISING_CLASS)).toBe(false);
  });

  it('does not mistake a late answer for the newest one', async () => {
    let answerRaise: () => void = () => undefined;
    const slow: OrielBridge = {
      invoke: ((channel: string, arg: { open: boolean }) =>
        channel === 'layout:overlay' && arg.open
          ? new Promise<{ backdrop: null }>((resolve) => {
              answerRaise = () => resolve({ backdrop: null });
            })
          : Promise.resolve({ backdrop: null })) as OrielBridge['invoke'],
      on: () => () => undefined,
    };
    TestBed.overrideProvider(ORIEL_BRIDGE, { useValue: slow });
    const raise = TestBed.inject(Raise);

    const release = raise.hold();
    release();
    await vi.advanceTimersByTimeAsync(10); // lowered again before the raise was answered
    answerRaise();
    await vi.advanceTimersByTimeAsync(200);

    expect(raise.raised()).toBe(false);
  });
});

@Component({
  imports: [RaiseWhile],
  template: `
    @if (shown()) {
      <div class="always" oriRaise></div>
    }
    <div class="sometimes" [oriRaise]="open()"></div>
  `,
})
class Host {
  readonly shown = signal(false);
  readonly open = signal(false);
}

describe('oriRaise', () => {
  it('holds a raise while its element exists, or while its value is true', async () => {
    const fixture = TestBed.createComponent(Host);
    const raise = TestBed.inject(Raise);
    await fixture.whenStable();
    expect(raise.held()).toBe(false);

    fixture.componentInstance.shown.set(true);
    await fixture.whenStable();
    expect(raise.held()).toBe(true);
    const always = fixture.nativeElement.querySelector('.always') as HTMLElement;
    expect(always.classList.contains('ori-raises')).toBe(true);

    fixture.componentInstance.shown.set(false);
    await fixture.whenStable();
    expect(raise.held()).toBe(false);

    fixture.componentInstance.open.set(true);
    await fixture.whenStable();
    expect(raise.held()).toBe(true);
    const sometimes = fixture.nativeElement.querySelector('.sometimes') as HTMLElement;
    expect(sometimes.classList.contains('ori-raises')).toBe(true);

    fixture.componentInstance.open.set(false);
    await fixture.whenStable();
    expect(raise.held()).toBe(false);
    expect(sometimes.classList.contains('ori-raises')).toBe(false);
  });
});
