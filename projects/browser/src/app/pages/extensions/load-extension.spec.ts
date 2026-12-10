import { LiveAnnouncer } from '@angular/cdk/a11y';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  EXTENSION_LOAD_REFUSALS,
  type ExtensionItem,
  type ExtensionLoadResult,
  type ExtensionsState,
} from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { MOCK_PAGE_NOTES } from '../../mock/mock-extension-loading';
import { BrowserState } from '../../state/browser-state';
import { LOAD_FAILED, LOAD_REFUSED } from './folder-words';
import { LoadExtension } from './load-extension';

type Fixture = ComponentFixture<LoadExtension>;

/** What the live announcer was given, in order. */
const said: string[] = [];

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the part draw it. */
async function settled(fixture: Fixture): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

let emitted: { id: string; replaced: boolean }[] = [];

async function render(locked: ExtensionsState['locked'] = null): Promise<Fixture> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(LoadExtension);
  fixture.componentRef.setInput('locked', locked);
  emitted = [];
  fixture.componentInstance.loaded.subscribe((value) => emitted.push(value));
  await settled(fixture);
  return fixture;
}

const host = (fixture: Fixture): HTMLElement => fixture.nativeElement as HTMLElement;
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function button(fixture: Fixture): HTMLButtonElement {
  const found = host(fixture).querySelector('button');
  if (!found) {
    throw new Error('No button.');
  }
  return found;
}

const region = (fixture: Fixture): HTMLElement | null =>
  host(fixture).querySelector('[aria-live="polite"]');

/** What the button says besides its name. */
const description = (fixture: Fixture): string =>
  (button(fixture).getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => words(document.getElementById(id)))
    .join(' ');

const loads = (): number =>
  mockBridge().calls.filter((call) => call.channel === 'extensions:load').length;

/** How often `extensions:load` was asked while `holdLoad` held its answer. */
let heldAsked = (): number => 0;

/** Holds back main's answer to `extensions:load` until the test gives it, as main does while its dialog is open. */
function holdLoad(): (result: ExtensionLoadResult) => void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  let give: (result: ExtensionLoadResult) => void = () => undefined;
  const held = {
    answer: new Promise<ExtensionLoadResult>((resolve) => (give = resolve)),
    asked: 0,
  };
  heldAsked = () => held.asked;
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) => {
    if (asked === 'extensions:load') {
      held.asked += 1;
      return held.answer as ReturnType<typeof answer>;
    }
    return answer(asked, ...arg);
  });
  return (result) => give(result);
}

/** Main lists the extensions it has. */
function list(...items: ExtensionItem[]): void {
  mockBridge().set('extensions', { ...mockBridge().slice('extensions'), items });
}

async function press(fixture: Fixture): Promise<void> {
  button(fixture).click();
  await settled(fixture);
}

describe('LoadExtension', () => {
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

  it('says "Load from folder…", with an icon a screen reader skips', async () => {
    const fixture = await render();
    expect(words(button(fixture))).toBe('Load from folder…');
    expect(button(fixture).querySelector('mat-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(button(fixture).getAttribute('aria-disabled')).not.toBe('true');
    expect(button(fixture).getAttribute('aria-describedby')).toBeNull();
  });

  for (const locked of ['private', 'controlled'] as const) {
    it(`is unavailable but focusable in a window that is ${locked}, and a press asks main nothing`, async () => {
      const fixture = await render(locked);
      const load = button(fixture);
      expect(load.getAttribute('aria-disabled')).toBe('true');
      expect(load.disabled).toBe(false);
      load.focus();
      expect(document.activeElement).toBe(load);
      await press(fixture);
      expect(loads()).toBe(0);
      expect(document.activeElement).toBe(load);
    });
  }

  it('is busy while main answers, keeps focus, and asks main only once', async () => {
    const fixture = await render();
    const give = holdLoad();
    const load = button(fixture);
    load.focus();
    await press(fixture);
    expect(load.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(load);
    await press(fixture);
    expect(heldAsked()).toBe(1);
    give({ kind: 'cancelled' });
    await settled(fixture);
    expect(button(fixture).getAttribute('aria-disabled')).not.toBe('true');
    expect(document.activeElement).toBe(load);
  });

  for (const reason of EXTENSION_LOAD_REFUSALS) {
    it(`says why main refused, for ${reason}, and the button is described by it until the next press`, async () => {
      const fixture = await render();
      mockBridge().answerLoad({ kind: 'refused', reason });
      await press(fixture);
      expect(words(region(fixture))).toBe(LOAD_REFUSED[reason]);
      expect(region(fixture)?.querySelector('mat-icon')?.getAttribute('aria-hidden')).toBe('true');
      expect(description(fixture)).toBe(LOAD_REFUSED[reason]);
      expect(said).toEqual([]);
      expect(emitted).toEqual([]);

      const give = holdLoad();
      await press(fixture);
      expect(words(region(fixture))).toBe('');
      expect(button(fixture).getAttribute('aria-describedby')).toBeNull();
      give({ kind: 'cancelled' });
      await settled(fixture);
    });
  }

  it('keeps its live region in the page while it says nothing', async () => {
    const fixture = await render();
    expect(region(fixture)).not.toBeNull();
    expect(words(region(fixture))).toBe('');
  });

  it('says that the extension was not loaded when the request fails', async () => {
    const fixture = await render();
    mockBridge().answerLoad({ kind: 'reject' });
    await press(fixture);
    expect(words(region(fixture))).toBe(LOAD_FAILED);
    expect(description(fixture)).toBe(LOAD_FAILED);
    expect(button(fixture).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('says nothing when the person closes the dialog', async () => {
    const fixture = await render();
    await press(fixture);
    expect(loads()).toBe(1);
    expect(words(region(fixture))).toBe('');
    expect(button(fixture).getAttribute('aria-describedby')).toBeNull();
    expect(said).toEqual([]);
    expect(emitted).toEqual([]);
  });

  describe('once main loaded an extension', () => {
    it('emits what it loaded, and announces it by the name the slice gives, when the slice comes first', async () => {
      const fixture = await render();
      mockBridge().answerLoad({ kind: 'loaded' });
      await press(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: false }]);
      expect(said).toEqual(['Loaded Page notes. It is off.']);
    });

    it('emits and announces it only once the slice lists it, when the answer comes first, and only once', async () => {
      const fixture = await render();
      const give = holdLoad();
      await press(fixture);
      give({ kind: 'loaded', id: 'helper', replaced: false });
      await settled(fixture);
      expect(emitted).toEqual([]);
      expect(said).toEqual([]);

      list({ ...MOCK_PAGE_NOTES, id: 'helper', name: 'Little helper' });
      await settled(fixture);
      expect(emitted).toEqual([{ id: 'helper', replaced: false }]);
      expect(said).toEqual(['Loaded Little helper. It is off.']);

      list({ ...MOCK_PAGE_NOTES, id: 'helper', name: 'Little helper', sites: 1 });
      await settled(fixture);
      expect(emitted).toEqual([{ id: 'helper', replaced: false }]);
      expect(said).toEqual(['Loaded Little helper. It is off.']);
    });

    it('announces one that replaced another once the slice lists the new one, by its name', async () => {
      list({ ...MOCK_PAGE_NOTES, name: 'Old notes', enabled: true, status: { kind: 'idle' } });
      const fixture = await render();
      const give = holdLoad();
      await press(fixture);
      give({ kind: 'loaded', id: MOCK_PAGE_NOTES.id, replaced: true });
      await settled(fixture);
      expect(emitted).toEqual([]);
      expect(said).toEqual([]);

      list(MOCK_PAGE_NOTES);
      await settled(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: true }]);
      expect(said).toEqual(['Replaced Page notes. It is off.']);
    });

    it('does not take the one it replaced for it when that one changes while main loads, the answer first', async () => {
      const old: ExtensionItem = {
        ...MOCK_PAGE_NOTES,
        name: 'Old notes',
        enabled: true,
        status: { kind: 'running' },
      };
      list(old);
      const fixture = await render();
      const give = holdLoad();
      await press(fixture);
      // Main ends the old one's host before it keeps the new record: the old one is listed anew, still on.
      list({ ...old, status: { kind: 'stopped', deaths: 0 } });
      await settled(fixture);
      give({ kind: 'loaded', id: MOCK_PAGE_NOTES.id, replaced: true });
      await settled(fixture);
      list({ ...old, status: { kind: 'idle' } });
      await settled(fixture);
      expect(emitted).toEqual([]);
      expect(said).toEqual([]);

      list(MOCK_PAGE_NOTES);
      await settled(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: true }]);
      expect(said).toEqual(['Replaced Page notes. It is off.']);
    });

    it('does not take an unchanged slice for the one it loaded, when the one it replaced was off', async () => {
      list({ ...MOCK_PAGE_NOTES, name: 'Old notes' });
      const fixture = await render();
      const give = holdLoad();
      await press(fixture);
      give({ kind: 'loaded', id: MOCK_PAGE_NOTES.id, replaced: true });
      await settled(fixture);
      // The old one listed anew, as it was: not what main loaded.
      list({ ...MOCK_PAGE_NOTES, name: 'Old notes' });
      await settled(fixture);
      expect(emitted).toEqual([]);
      expect(said).toEqual([]);

      list(MOCK_PAGE_NOTES);
      await settled(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: true }]);
      expect(said).toEqual(['Replaced Page notes. It is off.']);
    });

    it('announces one that replaced an off one that showed just the same, when the slice comes first', async () => {
      list(MOCK_PAGE_NOTES);
      const fixture = await render();
      mockBridge().answerLoad({ kind: 'loaded' });
      await press(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: true }]);
      expect(said).toEqual(['Replaced Page notes. It is off.']);
    });

    it('announces one that replaced another when the slice comes first', async () => {
      list({ ...MOCK_PAGE_NOTES, enabled: true, status: { kind: 'idle' } });
      const fixture = await render();
      mockBridge().answerLoad({ kind: 'loaded' });
      await press(fixture);
      expect(emitted).toEqual([{ id: MOCK_PAGE_NOTES.id, replaced: true }]);
      expect(said).toEqual(['Replaced Page notes. It is off.']);
    });

    it('keeps focus on the button', async () => {
      const fixture = await render();
      mockBridge().answerLoad({ kind: 'loaded' });
      const load = button(fixture);
      load.focus();
      await press(fixture);
      expect(document.activeElement).toBe(load);
    });
  });
});
