import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { InvokeChannel, OrielBridge, SitePermissions } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { createMockBridge, type MockBridge } from '../../mock/mock-bridge';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { SiteInfo } from './site-info';

const TIDES = 'https://tides.example/za/hout-bay';
const TIDES_GRANTS: SitePermissions = {
  origin: 'https://tides.example',
  grants: { location: 'allow', notifications: 'block' },
};

/** The shell, as far as the popup needs it: an address bar with its site-information button, and the popup. */
@Component({
  imports: [SiteInfo],
  template: `
    <div>
      <button #chip type="button" id="chip" aria-label="View site information">i</button>
      <input id="address" aria-label="Address" />
    </div>
    <button type="button" id="reload">Reload</button>
    <ori-site-info [(open)]="open" [anchor]="chip" />
  `,
})
class Shell {
  readonly open = signal(false);
}

/**
 * The main process, refusing one kind of request: what the UI gets when something goes wrong over there. The
 * refusal arrives at once, or `late`: on a later task, when the UI has drawn what the person did.
 */
function refuse(channel: InvokeChannel, late = false): void {
  TestBed.overrideProvider(ORIEL_BRIDGE, {
    useFactory: (): MockBridge => {
      const mock = createMockBridge();
      const refused = (): Promise<never> =>
        late
          ? new Promise((_resolve, reject) => setTimeout(() => reject(new Error('refused'))))
          : Promise.reject(new Error('refused'));
      const invoke: OrielBridge['invoke'] = (name, ...args) =>
        name === channel ? refused() : mock.invoke(name, ...args);
      return { ...mock, invoke };
    },
    deps: [],
  });
}

/** Answers the question asked before something that cannot be undone, and keeps what was asked. */
function answer(goAhead: boolean): ConfirmRequest[] {
  const asked: ConfirmRequest[] = [];
  TestBed.overrideProvider(Confirm, {
    useValue: {
      ask: (request: ConfirmRequest): Promise<boolean> => {
        asked.push(request);
        return Promise.resolve(goAhead);
      },
    },
  });
  return asked;
}

/** Renders the shell with the first tab on `url`; without one it stays on the new tab page. */
async function render(url?: string): Promise<ComponentFixture<Shell>> {
  if (url) {
    await mockBridge().invoke('nav:go', { id: 'mock-1', url });
  }
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(Shell);
  await fixture.whenStable();
  return fixture;
}

async function open(fixture: ComponentFixture<Shell>): Promise<HTMLElement> {
  fixture.componentInstance.open.set(true);
  await fixture.whenStable();
  const popup = dialog();
  if (!popup) {
    throw new Error('The popup did not open');
  }
  return popup;
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function element(fixture: ComponentFixture<Shell>, id: string): HTMLElement {
  const shell: HTMLElement = fixture.nativeElement;
  const found = shell.querySelector<HTMLElement>(`#${id}`);
  if (!found) {
    throw new Error(`The shell has no #${id}`);
  }
  return found;
}

function named(popup: HTMLElement, attribute: string): HTMLElement | null {
  return document.getElementById(popup.getAttribute(attribute) ?? '');
}

function buttonOf(popup: HTMLElement, name: string): HTMLButtonElement {
  const found = [...popup.querySelectorAll('button')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent.trim()) === name,
  );
  if (!found) {
    throw new Error(`The popup has no "${name}" button`);
  }
  return found;
}

/** What each permission's choice shows: `Location: Allow`. */
function choices(popup: HTMLElement): string[] {
  return [...popup.querySelectorAll('[role="radiogroup"]')].map((group) => {
    const chosen = group.querySelector('[role="radio"][aria-checked="true"]');
    return `${group.getAttribute('aria-label')}: ${chosen?.textContent.trim()}`;
  });
}

function choose(popup: HTMLElement, permission: string, choice: string): void {
  const group = popup.querySelector(`[role="radiogroup"][aria-label="${permission}"]`);
  const radio = [...(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])].find(
    (each) => each.textContent.trim() === choice,
  );
  if (!radio) {
    throw new Error(`"${permission}" has no "${choice}"`);
  }
  radio.click();
}

function press(target: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const sent = (channel: InvokeChannel): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);

const announced = (): string =>
  document.querySelector('.cdk-live-announcer-element')?.textContent ?? '';

describe('SiteInfo', () => {
  it('shows nothing until it is opened', async () => {
    await render(TIDES);
    expect(dialog()).toBeNull();
  });

  it('opens as a dialog that is not modal, named by the site and described by its connection', async () => {
    const fixture = await render(TIDES);
    const popup = await open(fixture);
    const heading = named(popup, 'aria-labelledby');
    expect(heading?.tagName).toBe('H2');
    expect(heading?.textContent).toBe('tides.example');
    expect(popup.getAttribute('aria-modal')).toBeNull();
    const connection = named(popup, 'aria-describedby');
    expect(connection?.textContent).toContain('Connection is secure');
    expect(connection?.textContent).toContain('What you send to this site is private.');
  });

  it('takes focus when it opens', async () => {
    const fixture = await render(TIDES);
    element(fixture, 'chip').focus();
    const popup = await open(fixture);
    expect(document.activeElement).toBe(popup);
  });

  it('warns in words, not by colour alone, when the connection is not secure', async () => {
    const fixture = await render('http://radio.example/live');
    const popup = await open(fixture);
    expect(named(popup, 'aria-labelledby')?.textContent).toBe('radio.example');
    const connection = named(popup, 'aria-describedby');
    expect(connection?.textContent).toContain('Connection is not secure');
    expect(connection?.textContent).toContain('Do not enter passwords or card numbers here.');
  });

  it('shows only the name and the connection for a page with no site of its own', async () => {
    const fixture = await render();
    const popup = await open(fixture);
    expect(named(popup, 'aria-labelledby')?.textContent).toBe('Oriel');
    expect(named(popup, 'aria-describedby')?.textContent).toContain('Oriel page');
    expect(popup.querySelector('h3')).toBeNull();
    expect(
      [...popup.querySelectorAll('button')].map((each) => each.getAttribute('aria-label')),
    ).toEqual(['Close']);
  });

  describe('closing', () => {
    it('closes on Escape and gives focus back to the button that opened it', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      press(popup, { key: 'Escape', keyCode: 27 });
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(document.activeElement).toBe(element(fixture, 'chip'));
    });

    it('closes with its close button and gives focus back', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      buttonOf(popup, 'Close').click();
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(document.activeElement).toBe(element(fixture, 'chip'));
    });

    it('closes on a click outside it and gives focus back', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      element(fixture, 'reload').click();
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(document.activeElement).toBe(element(fixture, 'chip'));
    });

    it('stays open on a click on the button it hangs from', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      element(fixture, 'chip').click();
      await fixture.whenStable();
      expect(dialog()).not.toBeNull();
      expect(fixture.componentInstance.open()).toBe(true);
    });

    it('closes when keyboard focus goes elsewhere in the window, and leaves focus there', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      const address = element(fixture, 'address');
      address.focus();
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(document.activeElement).toBe(address);
    });

    it('closes on Shift+Tab from its start and gives focus back, so Tab order never leaves it open', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      const event = press(popup, { key: 'Tab', shiftKey: true });
      await fixture.whenStable();
      expect(event.defaultPrevented).toBe(true);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(element(fixture, 'chip'));
    });

    it('lets Tab move into it', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      const event = press(popup, { key: 'Tab' });
      await fixture.whenStable();
      expect(event.defaultPrevented).toBe(false);
      expect(dialog()).not.toBeNull();
    });

    it('opens again after it has closed', async () => {
      const fixture = await render(TIDES);
      press(await open(fixture), { key: 'Escape', keyCode: 27 });
      await fixture.whenStable();
      const popup = await open(fixture);
      expect(document.activeElement).toBe(popup);
    });
  });

  describe('when the tab shows something else', () => {
    it('closes when another tab becomes active', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      await mockBridge().invoke('tab:new', { url: 'http://radio.example/live' });
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
      expect(document.activeElement).toBe(element(fixture, 'chip'));
    });

    it('closes when the tab goes to another site', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      await mockBridge().invoke('nav:go', { id: 'mock-1', url: 'https://weather.example/' });
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(fixture.componentInstance.open()).toBe(false);
    });

    it('stays open for another page of the same site', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      await mockBridge().invoke('nav:go', {
        id: 'mock-1',
        url: 'https://tides.example/za/kommetjie',
      });
      await fixture.whenStable();
      expect(dialog()).toBe(popup);
      expect(fixture.componentInstance.open()).toBe(true);
    });

    it('is about the new site when it is opened again', async () => {
      const fixture = await render(TIDES);
      await open(fixture);
      await mockBridge().invoke('nav:go', { id: 'mock-1', url: 'https://weather.example/' });
      await fixture.whenStable();
      const popup = await open(fixture);
      expect(named(popup, 'aria-labelledby')?.textContent).toBe('weather.example');
    });
  });

  describe('permissions', () => {
    it('says so when the site has no saved permissions', async () => {
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      expect(popup.querySelector('h3')?.textContent).toBe('Permissions');
      expect(popup.textContent).toContain('This site has no saved permissions');
      expect(choices(popup)).toEqual([]);
    });

    it('lists every permission the site has an answer for, each with its choice', async () => {
      mockBridge().set('sitePermissions', {
        sites: [{ origin: 'https://weather.example', grants: { camera: 'allow' } }, TIDES_GRANTS],
      });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      expect(choices(popup)).toEqual(['Location: Allow', 'Notifications: Block']);
      const group = popup.querySelector('[role="radiogroup"]');
      expect(
        [...(group?.querySelectorAll('[role="radio"]') ?? [])].map((radio) =>
          radio.textContent.trim(),
        ),
      ).toEqual(['Allow', 'Ask', 'Block']);
      expect(popup.textContent).not.toContain('This site has no saved permissions');
    });

    it('never allows a site by the way: the arrow keys go from "Block" to "Ask" and stop at the ends', async () => {
      mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      const blocked = popup.querySelector<HTMLElement>(
        '[role="radiogroup"][aria-label="Notifications"] [role="radio"][aria-checked="true"]',
      );
      blocked?.focus();

      // Past the last choice there is nothing: Material's own group would go round to "Allow" here.
      press(blocked ?? popup, { key: 'ArrowRight', keyCode: 39 });
      press(blocked ?? popup, { key: 'ArrowDown', keyCode: 40 });
      await fixture.whenStable();
      expect(sent('permissions:set')).toEqual([]);
      expect(choices(popup)).toEqual(['Location: Allow', 'Notifications: Block']);

      press(blocked ?? popup, { key: 'ArrowLeft', keyCode: 37 });
      await fixture.whenStable();
      expect(sent('permissions:set')).toEqual([
        { origin: 'https://tides.example', permission: 'notifications', setting: 'ask' },
      ]);
      expect(choices(popup)).toEqual(['Location: Allow', 'Notifications: Ask']);
    });

    it('changes an answer at once, and announces it', async () => {
      mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      choose(popup, 'Location', 'Block');
      await fixture.whenStable();
      expect(sent('permissions:set')).toEqual([
        { origin: 'https://tides.example', permission: 'location', setting: 'block' },
      ]);
      expect(choices(popup)).toEqual(['Location: Block', 'Notifications: Block']);
      await expect.poll(announced).toBe('Location for tides.example set to Block');
    });

    it('keeps the row of an answer set back to "Ask" until the popup closes', async () => {
      mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      choose(popup, 'Location', 'Ask');
      await fixture.whenStable();
      expect(sent('permissions:set')).toEqual([
        { origin: 'https://tides.example', permission: 'location', setting: 'ask' },
      ]);
      // The main process has forgotten the answer; the row is still there to change it back.
      expect(mockBridge().slice('sitePermissions').sites[0]?.grants).toEqual({
        notifications: 'block',
      });
      expect(choices(popup)).toEqual(['Location: Ask', 'Notifications: Block']);
      press(popup, { key: 'Escape', keyCode: 27 });
      await fixture.whenStable();
      expect(choices(await open(fixture))).toEqual(['Notifications: Block']);
    });

    it('follows the main process when an answer changes there', async () => {
      mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      mockBridge().set('sitePermissions', {
        sites: [{ origin: 'https://tides.example', grants: { camera: 'block' } }],
      });
      await fixture.whenStable();
      expect(choices(popup)).toEqual(['Camera: Block']);
    });

    it('keeps the answers of local files under "file://", and says they are for every file', async () => {
      mockBridge().set('sitePermissions', {
        sites: [{ origin: 'file://', grants: { clipboard: 'allow' } }],
      });
      const fixture = await render('file:///Users/sam/notes.html');
      const popup = await open(fixture);
      expect(named(popup, 'aria-labelledby')?.textContent).toBe('This file');
      expect(choices(popup)).toEqual(['Clipboard: Allow']);
      expect(popup.textContent).toContain('These answers apply to every file on this computer.');
      choose(popup, 'Clipboard', 'Block');
      await fixture.whenStable();
      expect(sent('permissions:set')).toEqual([
        { origin: 'file://', permission: 'clipboard', setting: 'block' },
      ]);
      await expect.poll(announced).toBe('Clipboard for local files set to Block');
    });

    it.each([
      ['before the view has drawn the choice', false],
      ['after the view has drawn the choice', true],
    ])(
      'puts the choice back and says what to do when the answer could not be changed, %s',
      async (_when, late) => {
        refuse('permissions:set', late);
        mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
        const fixture = await render(TIDES);
        const popup = await open(fixture);
        choose(popup, 'Location', 'Block');
        await expect
          .poll(() => TestBed.inject(Notifier).current()?.message)
          .toBe('Location for tides.example was not changed. Try again.');
        await fixture.whenStable();
        expect(choices(popup)).toEqual(['Location: Allow', 'Notifications: Block']);
      },
    );

    it('still says so when the popup has closed before the answer could not be changed', async () => {
      refuse('permissions:set', true);
      mockBridge().set('sitePermissions', { sites: [TIDES_GRANTS] });
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      choose(popup, 'Location', 'Block');
      press(popup, { key: 'Escape', keyCode: 27 });
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      await expect
        .poll(() => TestBed.inject(Notifier).current()?.message)
        .toBe('Location for tides.example was not changed. Try again.');
    });
  });

  describe('clearing cookies and site data', () => {
    it('asks first, then clears the site and says so', async () => {
      const asked = answer(true);
      const fixture = await render(TIDES);
      const popup = await open(fixture);
      buttonOf(popup, 'Clear cookies and site data').click();
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(asked).toEqual([
        {
          title: 'Clear cookies and site data?',
          message:
            'This signs you out of tides.example and deletes what it has saved on this computer. It cannot be undone.',
          confirm: 'Clear data',
          destructive: true,
        },
      ]);
      expect(sent('site:clear-data')).toEqual([{ origin: 'https://tides.example' }]);
      expect(TestBed.inject(Notifier).current()?.message).toBe(
        'Cookies and site data cleared for tides.example',
      );
    });

    it('clears nothing when the answer is no', async () => {
      answer(false);
      const fixture = await render(TIDES);
      buttonOf(await open(fixture), 'Clear cookies and site data').click();
      await fixture.whenStable();
      expect(dialog()).toBeNull();
      expect(sent('site:clear-data')).toEqual([]);
      expect(TestBed.inject(Notifier).current()).toBeNull();
    });

    it('says what to do when the data could not be cleared', async () => {
      refuse('site:clear-data');
      answer(true);
      const fixture = await render(TIDES);
      buttonOf(await open(fixture), 'Clear cookies and site data').click();
      await fixture.whenStable();
      expect(TestBed.inject(Notifier).current()?.message).toBe(
        'Cookies and site data for tides.example were not cleared. Try again.',
      );
    });
  });

  it('runs the "open settings" command and closes for "Site settings"', async () => {
    const fixture = await render(TIDES);
    buttonOf(await open(fixture), 'Site settings').click();
    await fixture.whenStable();
    expect(sent('command:run')).toEqual([{ id: 'open.settings' }]);
    expect(dialog()).toBeNull();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
