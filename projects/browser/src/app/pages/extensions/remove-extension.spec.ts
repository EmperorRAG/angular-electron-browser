import { LiveAnnouncer } from '@angular/cdk/a11y';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import type { ExtensionItem, ExtensionsState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { MOCK_PAGE_NOTES } from '../../mock/mock-extension-loading';
import { BrowserState } from '../../state/browser-state';
import { RemoveExtension } from './remove-extension';

type Fixture = ComponentFixture<RemoveExtension>;

/** What the live announcer was given, in order. */
const said: string[] = [];
let removed: string[] = [];
let removing: string[] = [];

const BUILT_IN: ExtensionItem = {
  ...MOCK_PAGE_NOTES,
  id: 'claude',
  name: 'Claude',
  origin: 'built-in',
};

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the part draw it. */
async function settled(fixture: Fixture): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

/** Main lists these extensions; the part is drawn for the first. */
async function render(
  items: readonly ExtensionItem[] = [MOCK_PAGE_NOTES],
  locked: ExtensionsState['locked'] = null,
): Promise<Fixture> {
  mockBridge().set('extensions', { items, locked });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(RemoveExtension);
  fixture.componentRef.setInput('item', items[0]);
  fixture.componentRef.setInput('locked', locked);
  removed = [];
  removing = [];
  fixture.componentInstance.removed.subscribe((id) => removed.push(id));
  fixture.componentInstance.removing.subscribe((id) => removing.push(id));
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

/** What a screen reader hears of the button: its text, the visually hidden part with it, spaces collapsed. */
const name = (fixture: Fixture): string => words(button(fixture));
/** What the button shows. */
function visible(fixture: Fixture): string {
  const copy = button(fixture).cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.visually-hidden').forEach((each) => each.remove());
  return words(copy);
}

const region = (fixture: Fixture): HTMLElement | null =>
  host(fixture).querySelector('[aria-live="polite"]');

const removals = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'extensions:remove')
    .map((call) => call.arg);

/** Main answers `extensions:remove` without removing anything, as when the person says Cancel in its box. */
function cancelInMainsBox(): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === 'extensions:remove'
      ? (Promise.resolve(undefined) as ReturnType<typeof answer>)
      : answer(asked, ...arg),
  );
}

/** Holds back main's answer to `extensions:remove` until the test gives it, as main does while its box is open. */
function holdRemove(): { give: () => void; asked: () => number } {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  let give: () => void = () => undefined;
  let asked = 0;
  vi.spyOn(bridge, 'invoke').mockImplementation((channel, ...arg) => {
    if (channel === 'extensions:remove') {
      asked += 1;
      return new Promise<void>((resolve) => (give = resolve)) as ReturnType<typeof answer>;
    }
    return answer(channel, ...arg);
  });
  return { give: () => give(), asked: () => asked };
}

/** Main fails `extensions:remove`. */
function failRemove(): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === 'extensions:remove'
      ? Promise.reject(new Error('It did not work'))
      : answer(asked, ...arg),
  );
}

async function press(fixture: Fixture): Promise<void> {
  button(fixture).click();
  await settled(fixture);
}

describe('RemoveExtension', () => {
  let opened: unknown[];

  beforeEach(() => {
    said.length = 0;
    opened = [];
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
        { provide: MatDialog, useValue: { open: (...args: unknown[]) => opened.push(args) } },
      ],
    });
  });

  it('draws nothing for a built-in extension', async () => {
    const fixture = await render([BUILT_IN]);
    expect(host(fixture).querySelector('button')).toBeNull();
    expect(host(fixture).children).toHaveLength(0);
  });

  it('shows "Remove" and is named "Remove" and the extension, without aria-label', async () => {
    const fixture = await render();
    expect(visible(fixture)).toBe('Remove');
    expect(name(fixture)).toBe('Remove Page notes');
    expect(button(fixture).hasAttribute('aria-label')).toBe(false);
    expect(button(fixture).querySelector('.visually-hidden')?.textContent).toBe(' Page notes');
  });

  it('asks main to remove the extension, by its id, once, and opens no dialog of its own', async () => {
    const fixture = await render([MOCK_PAGE_NOTES, BUILT_IN]);
    await press(fixture);
    expect(removals()).toEqual([{ id: MOCK_PAGE_NOTES.id }]);
    expect(opened).toEqual([]);
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
  });

  it('announces the removal by the name it had, and emits the id, once the slice no longer lists it', async () => {
    const fixture = await render([MOCK_PAGE_NOTES, BUILT_IN]);
    await press(fixture);
    expect(mockBridge().slice('extensions').items).toEqual([BUILT_IN]);
    expect(said).toEqual(['Removed Page notes.']);
    expect(removing).toEqual([MOCK_PAGE_NOTES.id]);
    expect(removed).toEqual([MOCK_PAGE_NOTES.id]);
    expect(words(region(fixture))).toBe('');
  });

  it('tells its page at the press, so that the page can move focus when main lists the removal before it answers', async () => {
    const fixture = await render([MOCK_PAGE_NOTES, BUILT_IN]);
    const held = holdRemove();
    await press(fixture);
    expect(removing).toEqual([MOCK_PAGE_NOTES.id]);
    expect(removed).toEqual([]);

    // Main lists the removal, the page's row goes with this part, and only then does main answer.
    mockBridge().set('extensions', { items: [BUILT_IN], locked: null });
    fixture.destroy();
    const warned = vi.spyOn(console, 'warn');
    held.give();
    await new Promise((resolve) => setTimeout(resolve));
    expect(said).toEqual(['Removed Page notes.']);
    expect(removed).toEqual([]);
    expect(removing).toEqual([MOCK_PAGE_NOTES.id]);
    expect(warned).not.toHaveBeenCalled();
    expect(held.asked()).toBe(1);
  });

  it('says and emits nothing when the extension is still listed: the person said Cancel in main’s box', async () => {
    const fixture = await render();
    cancelInMainsBox();
    await press(fixture);
    expect(removing).toEqual([MOCK_PAGE_NOTES.id]);
    expect(said).toEqual([]);
    expect(removed).toEqual([]);
    expect(words(region(fixture))).toBe('');
    expect(button(fixture).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('says that the extension was not removed when the request fails, under the button', async () => {
    const fixture = await render();
    failRemove();
    await press(fixture);
    expect(words(region(fixture))).toBe('Page notes was not removed. Try again.');
    const describedBy = button(fixture).getAttribute('aria-describedby') ?? '';
    expect(words(document.getElementById(describedBy))).toBe(
      'Page notes was not removed. Try again.',
    );
    expect(said).toEqual([]);
    expect(removed).toEqual([]);
  });

  for (const locked of ['private', 'controlled'] as const) {
    it(`is unavailable but focusable in a window that is ${locked}, and a press asks main nothing`, async () => {
      const fixture = await render([MOCK_PAGE_NOTES], locked);
      const remove = button(fixture);
      expect(remove.getAttribute('aria-disabled')).toBe('true');
      expect(remove.disabled).toBe(false);
      remove.focus();
      expect(document.activeElement).toBe(remove);
      await press(fixture);
      expect(removals()).toEqual([]);
      expect(removing).toEqual([]);
      expect(document.activeElement).toBe(remove);
    });
  }

  it('is unavailable while main answers, and asks only once', async () => {
    const fixture = await render();
    const held = holdRemove();
    const remove = button(fixture);
    remove.focus();
    await press(fixture);
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(remove);
    await press(fixture);
    expect(held.asked()).toBe(1);
    expect(removing).toEqual([MOCK_PAGE_NOTES.id]);
    held.give();
    await settled(fixture);
    expect(remove.getAttribute('aria-disabled')).not.toBe('true');
  });
});
