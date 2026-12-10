import type { ComponentFixture } from '@angular/core/testing';
import {
  type ControlState,
  type ExtensionItem,
  type ExtensionsState,
  NO_CONTROL,
} from '@oriel/contract';
import { leaveAsChromium } from '../../../../testing/leaving-focus';
import { mockBridge } from '../../../../testing/mock';
import {
  action,
  actionNames,
  callsTo,
  overlay,
  overlayButton,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
  TAB,
} from '../spec-helpers';
import type { ToolbarActions } from '../toolbar-actions';

function claude(patch: Partial<ExtensionItem> = {}): ExtensionItem {
  return {
    id: 'claude',
    name: 'Claude',
    version: '1.0.0',
    author: 'Oriel',
    description: 'Lets programs use Oriel.',
    origin: 'built-in',
    permissions: ['automation', 'interface', 'endpoint'],
    enabled: true,
    switches: [],
    sites: 0,
    status: { kind: 'running' },
    action: null,
    ...patch,
  };
}

const NOTES = claude({
  id: 'notes',
  name: 'Notes',
  permissions: ['interface'],
  action: {
    title: 'Notes',
    icon: 'description',
    view: {
      lines: [
        { text: '<b>Saved</b>', tone: 'normal' },
        { text: 'Two failed', tone: 'warning' },
      ],
      buttons: [
        { command: 'open', label: 'Open notes' },
        { command: 'clear', label: 'Clear' },
      ],
      badge: '2',
    },
  },
});

const CLAUDE = { extensionId: 'claude', name: 'Claude' };
const held = { holder: CLAUDE, how: 'opened' as const, acting: false };

type Fixture = ComponentFixture<ToolbarActions>;

async function withExtensions(
  fixture: Fixture,
  items: readonly ExtensionItem[],
  locked: ExtensionsState['locked'] = null,
): Promise<void> {
  mockBridge().set('extensions', { items, locked });
  await settle(fixture);
}

async function withControl(fixture: Fixture, control: ControlState): Promise<void> {
  const bridge = mockBridge();
  bridge.set('window', { ...bridge.slice('window'), control });
  await settle(fixture);
}

/** The actions over a web page, with these extensions. */
async function render(items: readonly ExtensionItem[] = [claude()], control = NO_CONTROL) {
  const fixture = await renderActions();
  await showWebPage(fixture);
  await withExtensions(fixture, items);
  await withControl(fixture, control);
  return fixture;
}

/** The Extensions button, whatever its name says now. */
function button(fixture: Fixture): HTMLButtonElement {
  const host: HTMLElement = fixture.nativeElement;
  const found = host.querySelector<HTMLButtonElement>('ori-extensions-action button');
  if (!found) {
    throw new Error(`No Extensions button. There are: ${actionNames(fixture).join(', ')}`);
  }
  return found;
}

async function openPopup(fixture: Fixture): Promise<HTMLButtonElement> {
  const origin = button(fixture);
  origin.focus();
  origin.click();
  await settle(fixture);
  return origin;
}

const headings = (): (string | undefined)[] =>
  [...document.querySelectorAll('.cdk-overlay-container [role="dialog"] h3')].map((heading) =>
    heading.textContent?.trim(),
  );

function heading(name: string): HTMLElement {
  const found = [
    ...document.querySelectorAll<HTMLElement>('.cdk-overlay-container [role="dialog"] h3'),
  ].find((each) => each.textContent?.trim() === name);
  if (!found) {
    throw new Error(`No section "${name}".`);
  }
  return found;
}

const hasButton = (text: string): boolean => {
  try {
    overlayButton(text);
    return true;
  } catch {
    return false;
  }
};

describe('ExtensionsAction', () => {
  it('is there while an extension that is on has something to show, after Downloads', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    expect(actionNames(fixture)).not.toContain('Extensions');

    await withExtensions(fixture, [claude({ enabled: false })]);
    expect(actionNames(fixture)).not.toContain('Extensions');

    mockBridge().set('downloads', {
      items: [
        {
          id: 'd1',
          fileName: 'map.zip',
          url: 'https://example.com/map.zip',
          state: 'complete',
          receivedBytes: 10,
          totalBytes: 10,
          startedAt: 0,
          bytesPerSecond: 0,
        },
      ],
    });
    await withExtensions(fixture, [claude()]);
    expect(actionNames(fixture)).toEqual([
      'Bookmark this tab',
      'Downloads',
      'Extensions',
      'Oriel menu',
    ]);
    const origin = action(fixture, 'Extensions');
    expect(origin.getAttribute('aria-haspopup')).toBe('dialog');
    expect(origin.getAttribute('aria-expanded')).toBe('false');
    expect(origin.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe('extension');
  });

  it('says in its name and with a mark that the window is under control', async () => {
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.extensions__mark')).toBeNull();

    await withControl(fixture, { ...NO_CONTROL, tabs: { t2: held, t3: held } });
    expect(button(fixture).getAttribute('aria-label')).toBe(
      'Extensions, \u2068Claude\u2069 is using 2 tabs',
    );
    const mark = host.querySelector('.extensions__mark');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.closest('button')).toBeNull();

    await withControl(fixture, { ...NO_CONTROL, window: CLAUDE });
    expect(button(fixture).getAttribute('aria-label')).toBe(
      'Extensions, \u2068Claude\u2069 is controlling this window',
    );

    // A stopped extension holds nothing: no mark, and the plain name.
    await withControl(fixture, { ...NO_CONTROL, stopped: [CLAUDE] });
    expect(button(fixture).getAttribute('aria-label')).toBe('Extensions');
    expect(host.querySelector('.extensions__mark')).toBeNull();
  });

  it('is never there in a private window', async () => {
    const fixture = await render([claude(), NOTES], { ...NO_CONTROL, stopped: [CLAUDE] });
    expect(actionNames(fixture)).toContain('Extensions');

    const bridge = mockBridge();
    bridge.set('window', { ...bridge.slice('window'), private: true });
    await withExtensions(fixture, [claude(), NOTES], 'private');
    expect(fixture.nativeElement.querySelector('ori-extensions-action')).toBeNull();
  });

  it('opens a popup with a section for each extension under its name, and the badge as text', async () => {
    const fixture = await render([NOTES, claude()]);
    const origin = await openPopup(fixture);

    expect(origin.getAttribute('aria-expanded')).toBe('true');
    const dialog = overlay('[role="dialog"]');
    const title = overlay('[role="dialog"] h2');
    expect(title?.textContent?.trim()).toBe('Extensions');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(title?.id);
    expect(headings()).toEqual(['Notes', 'Claude']);
    const sections = [...document.querySelectorAll('.cdk-overlay-container section')];
    expect(sections.map((section) => section.getAttribute('aria-labelledby'))).toEqual([
      heading('Notes').id,
      heading('Claude').id,
    ]);
    // The badge is beside the heading, not in it.
    expect(sections[0]?.querySelector('.extensions__badge')?.textContent?.trim()).toBe('2');
    expect(heading('Notes').textContent?.trim()).toBe('Notes');
    // What the extension wrote stays text.
    expect(sections[0]?.textContent).toContain('<b>Saved</b>');
    expect(sections[0]?.querySelector('b')).toBeNull();
  });

  it('draws the view in a box of its own, below Oriel’s rows, whose buttons a view cannot draw', async () => {
    // A view that imitates Oriel's rows: a line in their words, and a button titled "Stop".
    const mimic = claude({
      action: {
        title: 'Claude',
        icon: 'description',
        view: {
          lines: [{ text: 'Claude is using 2 tabs', tone: 'normal' }],
          buttons: [{ command: 'halt', label: 'Stop' }],
          badge: null,
        },
      },
    });
    const fixture = await render([mimic], { ...NO_CONTROL, tabs: { t3: held } });
    await openPopup(fixture);

    const section = overlay('[role="dialog"] section');
    const box = section?.querySelector('.extensions__view');
    const rows = section?.querySelector('.extensions__control');
    expect(box?.querySelector('ori-action-view')).not.toBeNull();
    expect(rows?.contains(box ?? null)).toBe(false);
    // Oriel's rows come first, right under the heading.
    expect(rows && box && rows.compareDocumentPosition(box)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const stops = [...(section?.querySelectorAll('button') ?? [])].filter(
      (each) => each.textContent?.trim() === 'Stop',
    );
    expect(stops).toHaveLength(2);
    const [oriels, views] = [
      stops.find((each) => rows?.contains(each)),
      stops.find((each) => box?.contains(each)),
    ];
    expect(oriels?.classList).toContain('mat-mdc-outlined-button');
    expect(views?.classList).not.toContain('mat-mdc-outlined-button');

    views?.click();
    oriels?.click();
    await settle(fixture);
    expect(callsTo('extensions:command')).toEqual([{ id: 'claude', command: 'halt' }]);
    expect(callsTo('control:stop')).toEqual([{ extensionId: 'claude' }]);
  });

  it('sets the name apart in its heading and in each of Oriel’s rows', async () => {
    const fixture = await render([claude()], { ...NO_CONTROL, tabs: { [TAB]: held } });
    await openPopup(fixture);

    const section = overlay('[role="dialog"] section');
    expect(section?.querySelector('h3 bdi')?.textContent).toBe('Claude');
    const row = section?.querySelector('.extensions__row');
    expect(row?.querySelector('bdi')?.textContent).toBe('Claude');
    expect(row?.textContent?.trim()).toBe('Claude is using 1 tab');
  });

  it('sends a press of a view’s button as the extension’s command', async () => {
    const fixture = await render([NOTES]);
    await openPopup(fixture);

    overlayButton('Clear').click();
    overlayButton('Open notes').click();
    await settle(fixture);

    expect(callsTo('extensions:command')).toEqual([
      { id: 'notes', command: 'clear' },
      { id: 'notes', command: 'open' },
    ]);
    expect(overlay('[role="dialog"]')).not.toBeNull();
  });

  it('asks main to hand the tab on show over, and keeps the popup open', async () => {
    const fixture = await render();
    await openPopup(fixture);

    const handOver = overlayButton('Let Claude use this tab');
    expect(handOver.getAttribute('aria-describedby')).toBe(heading('Claude').id);
    handOver.click();
    await settle(fixture);

    expect(callsTo('control:hand-over')).toEqual([{ tabId: TAB, extensionId: 'claude' }]);
    expect(overlay('[role="dialog"]')).not.toBeNull();
  });

  it('says how many tabs an extension uses and that it controls the window, and stops it', async () => {
    const fixture = await render([claude()], {
      tabs: { [TAB]: held },
      window: CLAUDE,
      stopped: [],
    });
    await openPopup(fixture);

    const text = overlay('[role="dialog"] section')?.textContent ?? '';
    expect(text).toContain('Claude is using 1 tab');
    expect(text).toContain('Claude is controlling this window.');
    // The tab on show is held: nothing to hand over.
    expect(hasButton('Let Claude use this tab')).toBe(false);

    const stop = overlayButton('Stop');
    expect(stop.getAttribute('aria-describedby')).toBe(heading('Claude').id);
    stop.click();
    await settle(fixture);
    expect(callsTo('control:stop')).toEqual([{ extensionId: 'claude' }]);
  });

  it('lets a stopped extension continue, through main', async () => {
    const fixture = await render([claude()], { ...NO_CONTROL, stopped: [CLAUDE] });
    await openPopup(fixture);

    expect(overlay('[role="dialog"] section')?.textContent).toContain('Claude was stopped.');
    expect(hasButton('Stop')).toBe(false);
    expect(hasButton('Let Claude use this tab')).toBe(false);
    overlayButton('Let Claude continue').click();
    await settle(fixture);
    expect(callsTo('control:allow-again')).toEqual([{ extensionId: 'claude' }]);
  });

  it('offers neither the hand-over nor continue in a window an extension controls', async () => {
    const fixture = await render([claude(), claude({ id: 'other', name: 'Other' })]);
    await withExtensions(fixture, [claude(), claude({ id: 'other', name: 'Other' })], 'controlled');
    await withControl(fixture, {
      tabs: {},
      window: { extensionId: 'other', name: 'Other' },
      stopped: [CLAUDE],
    });
    await openPopup(fixture);

    expect(headings()).toEqual(['Claude', 'Other']);
    expect(overlay('[role="dialog"]')?.textContent).toContain('Claude was stopped.');
    expect(hasButton('Let Claude continue')).toBe(false);
    expect(hasButton('Let Other use this tab')).toBe(false);
    expect(hasButton('Stop')).toBe(true);
  });

  it('offers no person-only request while only the window’s control says an extension holds it', async () => {
    // The extensions slice has not yet said `controlled`: the window's control is enough.
    const fixture = await render([claude(), claude({ id: 'other', name: 'Other' })], {
      tabs: {},
      window: { extensionId: 'other', name: 'Other' },
      stopped: [CLAUDE],
    });
    await openPopup(fixture);

    expect(overlay('[role="dialog"]')?.textContent).toContain('Claude was stopped.');
    expect(hasButton('Let Claude continue')).toBe(false);
    expect(hasButton('Let Other use this tab')).toBe(false);
    expect(callsTo('control:allow-again')).toEqual([]);
    expect(callsTo('control:hand-over')).toEqual([]);
  });

  it('opens the Extensions page and closes, giving focus back to its button', async () => {
    const fixture = await render();
    const origin = await openPopup(fixture);

    overlayButton('Manage extensions').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([{ id: 'open.extensions' }]);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(origin.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(origin);
  });

  it('closes on Escape and on a click outside, and gives focus back to its button', async () => {
    const fixture = await render();
    const origin = await openPopup(fixture);

    pressEscape();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(origin);

    origin.click();
    await settle(fixture);
    overlay('.cdk-overlay-backdrop')?.click();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(origin);
  });

  it('keeps its button while the popup is open and nothing is left to show, then passes focus on', async () => {
    const fixture = await render();
    await openPopup(fixture);

    await withExtensions(fixture, []);
    expect(actionNames(fixture)).toContain('Extensions');
    expect(headings()).toEqual([]);

    pressEscape();
    await settle(fixture);
    expect(actionNames(fixture)).not.toContain('Extensions');
    expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
  });
});

describe('ExtensionsAction, when its rows change under the keyboard', () => {
  // As in the browser the popup runs in: a button that leaves the page is told that it has lost focus.
  let asBefore = (): void => undefined;
  beforeEach(() => {
    asBefore = leaveAsChromium();
  });
  afterEach(() => asBefore());

  it('moves focus to the section’s heading when the pressed row’s button goes', async () => {
    const fixture = await render();
    await openPopup(fixture);
    const handOver = overlayButton('Let Claude use this tab');
    handOver.focus();
    handOver.click();
    await settle(fixture);

    // Main's answer: the person said yes, and the tab is Claude's.
    await withControl(fixture, { ...NO_CONTROL, tabs: { [TAB]: { ...held, how: 'handed' } } });

    expect(hasButton('Let Claude use this tab')).toBe(false);
    expect(document.activeElement).toBe(heading('Claude'));
    expect(heading('Claude').tabIndex).toBe(-1);
  });

  it('moves focus to the next section’s heading when a whole section goes, else to "Manage extensions"', async () => {
    const other = { extensionId: 'other', name: 'Other' };
    const fixture = await render([], {
      tabs: { t2: held, t3: { holder: other, how: 'opened', acting: false } },
      window: null,
      stopped: [],
    });
    await openPopup(fixture);
    expect(headings()).toEqual(['Claude', 'Other']);
    overlayButton('Stop').focus();

    // Main's answer: Claude's tab went back to the person elsewhere, so Claude's whole section goes. (Stop
    // itself keeps a section, as the extension's stopped one: the next test.)
    await withControl(fixture, {
      tabs: { t3: { holder: other, how: 'opened', acting: false } },
      window: null,
      stopped: [],
    });
    expect(headings()).toEqual(['Other']);
    expect(document.activeElement).toBe(heading('Other'));

    overlayButton('Stop').focus();
    await withControl(fixture, NO_CONTROL);
    expect(headings()).toEqual([]);
    expect(document.activeElement).toBe(overlayButton('Manage extensions'));
  });

  it('keeps a stopped extension’s section, after the others, and moves focus to its heading', async () => {
    const other = { extensionId: 'other', name: 'Other' };
    const fixture = await render([], {
      tabs: { t2: held, t3: { holder: other, how: 'opened', acting: false } },
      window: null,
      stopped: [],
    });
    await openPopup(fixture);
    const stop = overlayButton('Stop');
    stop.focus();
    stop.click();
    await settle(fixture);

    // The mock answers as main does: Claude is stopped, and leaves its tab.
    expect(mockBridge().slice('window').control.stopped).toEqual([CLAUDE]);
    expect(headings()).toEqual(['Other', 'Claude']);
    expect(document.activeElement).toBe(heading('Claude'));
  });
});
