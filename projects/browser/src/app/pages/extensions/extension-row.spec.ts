import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, computed, inject, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSlideToggle, MatSlideToggleChange } from '@angular/material/slide-toggle';
import { By } from '@angular/platform-browser';
import type { ExtensionItem, ExtensionStatus } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { MOCK_CLAUDE } from '../../mock/mock-bridge';
import { BrowserState } from '../../state/browser-state';
import { ExtensionRow } from './extension-row';

/** The rows as the page draws them: one for each extension of the slice, in its order. */
@Component({
  imports: [ExtensionRow],
  template: `
    @for (item of items(); track item.id) {
      <ori-extension-row [item]="item" [locked]="locked()" [lockedBy]="lockedBy()" />
    }
  `,
})
class Rows {
  private readonly state = inject(BrowserState);
  readonly items = computed(() => this.state.extensions().items);
  readonly locked = signal(false);
  readonly lockedBy = signal<string | null>(null);
}

type Fixture = ComponentFixture<Rows>;

/** Lets the mock answer, as IPC does a moment later, and the rows draw what came. */
async function settled(fixture: Fixture): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }
}

async function render(items: readonly ExtensionItem[] = [MOCK_CLAUDE]): Promise<Fixture> {
  mockBridge().set('extensions', { items, locked: null });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(Rows);
  await settled(fixture);
  return fixture;
}

const host = (fixture: Fixture): HTMLElement => fixture.nativeElement as HTMLElement;
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** A row's switch, found by the words of its label. */
function toggle(fixture: Fixture, label: string): HTMLButtonElement {
  for (const each of host(fixture).querySelectorAll<HTMLButtonElement>('button[role="switch"]')) {
    const named = (each.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => words(document.getElementById(id)))
      .join(' ');
    if (named === label) {
      return each;
    }
  }
  throw new Error(`No switch labelled "${label}"`);
}

function button(fixture: Fixture, label: string): HTMLButtonElement | undefined {
  return [...host(fixture).querySelectorAll<HTMLButtonElement>('button:not([role])')].find(
    (each) => words(each) === label,
  );
}

/**
 * Flips a switch past Material's halt of a disabled one, as if a press had reached the row anyway: the switch
 * turns and tells the form, then says it changed.
 */
function forceFlip(fixture: Fixture, element: HTMLButtonElement): void {
  const flipped = fixture.debugElement
    .queryAll(By.directive(MatSlideToggle))
    .map((each) => each.componentInstance as MatSlideToggle)
    .find((each) => each.buttonId === element.id);
  if (!flipped) {
    throw new Error('No slide toggle owns that switch');
  }
  flipped.toggle();
  flipped.change.emit(new MatSlideToggleChange(flipped, flipped.checked));
}

const on = (element: HTMLElement): boolean => element.getAttribute('aria-checked') === 'true';
const unavailable = (element: HTMLElement): boolean =>
  element.getAttribute('aria-disabled') === 'true';

/** Every request the rows made about extensions. */
const asked = () => mockBridge().calls.filter((call) => call.channel.startsWith('extensions:'));

/** The words the rows had said aloud, apart from anything else that speaks. */
function spoken(): () => string[] {
  const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
  return () => announce.mock.calls.map(([message]) => String(message));
}

function claude(patch: Partial<ExtensionItem> = {}): ExtensionItem {
  return { ...MOCK_CLAUDE, ...patch };
}

const CLAUDE_ON = claude({ enabled: true, status: { kind: 'idle' } });

describe('ExtensionRow', () => {
  afterEach(() => vi.restoreAllMocks());

  describe('the switch that turns it on', () => {
    it('is labelled with the extension’s name and sends the flip to the main process', async () => {
      const fixture = await render();
      const said = spoken();
      const main = toggle(fixture, 'Turn on Claude');
      expect(on(main)).toBe(false);

      main.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:enable', arg: { id: 'claude', on: true } }]);
      expect(on(toggle(fixture, 'Turn on Claude'))).toBe(true);
      expect(said()).toEqual(['Claude is on.']);
    });

    it('goes back when the person cancels main’s question, keeps focus and says nothing', async () => {
      const fixture = await render();
      const said = spoken();
      mockBridge().answerGrant('cancelled');
      const main = toggle(fixture, 'Turn on Claude');
      main.focus();

      main.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:enable', arg: { id: 'claude', on: true } }]);
      expect(on(main)).toBe(false);
      expect(mockBridge().slice('extensions').items[0]?.enabled).toBe(false);
      expect(document.activeElement).toBe(main);
      expect(said()).toEqual([]);
    });

    it('says when the extension is off', async () => {
      const fixture = await render([CLAUDE_ON]);
      const said = spoken();

      toggle(fixture, 'Turn on Claude').click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:enable', arg: { id: 'claude', on: false } }]);
      expect(on(toggle(fixture, 'Turn on Claude'))).toBe(false);
      expect(said()).toEqual(['Claude is off.']);
    });

    it('goes back when the main process refuses the request', async () => {
      const fixture = await render();
      const said = spoken();
      vi.spyOn(mockBridge(), 'invoke').mockRejectedValueOnce(new Error('refused'));
      const main = toggle(fixture, 'Turn on Claude');

      main.click();
      await settled(fixture);

      expect(on(main)).toBe(false);
      expect(said()).toEqual([]);
    });

    it('takes no other flip while main’s question is open', async () => {
      const fixture = await render();
      const invoke = vi.spyOn(mockBridge(), 'invoke').mockReturnValue(new Promise(() => undefined));
      const main = toggle(fixture, 'Turn on Claude');

      main.click();
      await settled(fixture);
      expect(unavailable(main)).toBe(true);
      main.click();
      await settled(fixture);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(on(main)).toBe(true);
    });

    it('undoes a flip that reaches it while main’s question is open, and keeps the one that is out', async () => {
      const fixture = await render();
      const invoke = vi.spyOn(mockBridge(), 'invoke').mockReturnValue(new Promise(() => undefined));
      const main = toggle(fixture, 'Turn on Claude');

      main.click();
      await settled(fixture);
      forceFlip(fixture, main);
      await settled(fixture);

      expect(invoke).toHaveBeenCalledTimes(1);
      expect(on(main)).toBe(true);
    });

    it('undoes a flip that reaches it while the window is locked, and sends nothing', async () => {
      const fixture = await render();
      fixture.componentInstance.locked.set(true);
      await settled(fixture);
      const main = toggle(fixture, 'Turn on Claude');

      forceFlip(fixture, main);
      await settled(fixture);

      expect(asked()).toEqual([]);
      expect(on(main)).toBe(false);
    });
  });

  describe('its own switches', () => {
    it('draws each switch main lists, with its label, unavailable while the extension is off', async () => {
      const fixture = await render();

      for (const label of ['Let it control Oriel’s own window', 'Use every site without asking']) {
        expect(unavailable(toggle(fixture, label))).toBe(true);
      }
      expect(unavailable(toggle(fixture, 'Turn on Claude'))).toBe(false);
    });

    it('draws no switch main does not list', async () => {
      const fixture = await render([
        claude({ permissions: ['endpoint'], switches: [], enabled: true }),
      ]);

      expect(host(fixture).querySelectorAll('button[role="switch"]')).toHaveLength(1);
    });

    it('sends a flip of each to the main process while the extension is on', async () => {
      const fixture = await render([CLAUDE_ON]);
      const window = toggle(fixture, 'Let it control Oriel’s own window');
      expect(unavailable(window)).toBe(false);

      window.click();
      await settled(fixture);
      toggle(fixture, 'Use every site without asking').click();
      await settled(fixture);

      expect(asked()).toEqual([
        { channel: 'extensions:switch', arg: { id: 'claude', name: 'interface', on: true } },
        { channel: 'extensions:switch', arg: { id: 'claude', name: 'every-site', on: true } },
      ]);
      expect(on(toggle(fixture, 'Let it control Oriel’s own window'))).toBe(true);
      expect(on(toggle(fixture, 'Use every site without asking'))).toBe(true);
    });

    it('puts one back when the person cancels main’s question', async () => {
      const fixture = await render([CLAUDE_ON]);
      const said = spoken();
      mockBridge().answerGrant('cancelled');
      const every = toggle(fixture, 'Use every site without asking');
      every.focus();

      every.click();
      await settled(fixture);

      expect(on(every)).toBe(false);
      expect(document.activeElement).toBe(every);
      expect(said()).toEqual([]);
    });
  });

  describe('the status', () => {
    it.each<[ExtensionStatus, string, boolean]>([
      [{ kind: 'off' }, 'Off', false],
      [{ kind: 'idle' }, 'On. It starts when it is needed.', false],
      [{ kind: 'starting' }, 'Starting…', false],
      [{ kind: 'running' }, 'Running', false],
      [{ kind: 'waiting' }, 'It stopped. Oriel starts it again when it is needed.', false],
      [{ kind: 'stopped', deaths: 4 }, 'It stopped 4 times in 10 minutes.', true],
      [
        { kind: 'broken', why: 'message' },
        'Oriel stopped it: it sent a message no extension may send.',
        true,
      ],
      [{ kind: 'broken', why: 'flood' }, 'Oriel stopped it: it sent too many messages.', true],
      [
        { kind: 'broken', why: 'start' },
        'Oriel stopped it: it did not start within 30 seconds.',
        true,
      ],
      [{ kind: 'broken', why: 'script' }, 'Its script failed as it started.', true],
    ])('words %j as "%s", with "Start again": %s', async (status, text, again) => {
      const fixture = await render([claude({ enabled: status.kind !== 'off', status })]);

      expect(words(host(fixture).querySelector('.extension__status'))).toBe(text);
      expect(button(fixture, 'Start again') !== undefined).toBe(again);
    });

    it('describes each switch', async () => {
      const fixture = await render();
      const status = host(fixture).querySelector('.extension__status');

      for (const each of host(fixture).querySelectorAll('button[role="switch"]')) {
        expect(each.getAttribute('aria-describedby')).toBe(status?.id);
      }
    });

    it('sends "Start again" to the main process', async () => {
      const fixture = await render([
        claude({ enabled: true, status: { kind: 'stopped', deaths: 4 } }),
      ]);

      button(fixture, 'Start again')?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:restart', arg: { id: 'claude' } }]);
      expect(words(host(fixture).querySelector('.extension__status'))).toBe(
        'On. It starts when it is needed.',
      );
      expect(button(fixture, 'Start again')).toBeUndefined();
    });

    it.each<ExtensionStatus>([
      { kind: 'stopped', deaths: 4 },
      { kind: 'broken', why: 'flood' },
    ])('says once that Oriel stopped it: %j', async (status) => {
      const fixture = await render([CLAUDE_ON]);
      const said = spoken();

      mockBridge().set('extensions', { items: [claude({ enabled: true, status })], locked: null });
      await settled(fixture);
      // Another change of the extension that leaves its status as it is says nothing more.
      mockBridge().set('extensions', {
        items: [claude({ enabled: true, status, sites: 2 })],
        locked: null,
      });
      await settled(fixture);

      const text = words(host(fixture).querySelector('.extension__status'));
      expect(said()).toEqual([text]);
    });

    it('says nothing of a status that was there when the page opened, nor of one that comes and goes', async () => {
      const fixture = await render([
        claude({ enabled: true, status: { kind: 'stopped', deaths: 4 } }),
      ]);
      const said = spoken();

      for (const status of [
        { kind: 'stopped', deaths: 4 },
        { kind: 'idle' },
        { kind: 'starting' },
        { kind: 'running' },
        { kind: 'waiting' },
        { kind: 'idle' },
      ] as const) {
        mockBridge().set('extensions', {
          items: [claude({ enabled: true, status, sites: 1 })],
          locked: null,
        });
        await settled(fixture);
      }

      expect(said()).toEqual([]);
    });
  });

  describe('the sites', () => {
    it('says how many the person chose and forgets them at "Forget them"', async () => {
      const fixture = await render([claude({ ...CLAUDE_ON, sites: 3 })]);
      expect(words(host(fixture).querySelector('.extension__sites'))).toBe(
        'It may use 3 sites you chose.',
      );

      button(fixture, 'Forget them')?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:forget-sites', arg: { id: 'claude' } }]);
      expect(host(fixture).querySelector('.extension__sites')).toBeNull();
      expect(button(fixture, 'Forget them')).toBeUndefined();
    });

    it('has no line for none', async () => {
      const fixture = await render([CLAUDE_ON]);

      expect(host(fixture).querySelector('.extension__sites')).toBeNull();
    });
  });
});
