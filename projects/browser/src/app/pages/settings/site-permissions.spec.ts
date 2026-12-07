import { TestKey } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import type { InvokeChannel, SitePermissions } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { SitePermissionList } from './site-permissions';

type List = ComponentFixture<SitePermissionList>;

const MEET: SitePermissions = {
  origin: 'https://meet.example',
  grants: { microphone: 'allow', camera: 'allow' },
};
const TIDES: SitePermissions = {
  origin: 'https://tides.example',
  grants: { location: 'allow', notifications: 'block' },
};

/** Stands in for the confirm dialog: keeps what was asked and answers as the test says. */
class FakeConfirm {
  readonly asked: ConfirmRequest[] = [];
  answer = true;

  ask(request: ConfirmRequest): Promise<boolean> {
    this.asked.push(request);
    return Promise.resolve(this.answer);
  }
}

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the page draw it. */
async function settled(fixture: List): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

async function render(sites: readonly SitePermissions[]): Promise<List> {
  mockBridge().set('sitePermissions', { sites });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(SitePermissionList);
  await settled(fixture);
  return fixture;
}

const host = (fixture: List): HTMLElement => fixture.nativeElement as HTMLElement;

/** The text of the elements an ARIA attribute points at, with its spaces as a screen reader hears them. */
function referenced(element: Element, attribute: 'aria-labelledby' | 'aria-describedby'): string {
  return (element.getAttribute(attribute) ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter(Boolean)
    .join(' ');
}

const groups = (fixture: List): HTMLElement[] => [
  ...host(fixture).querySelectorAll<HTMLElement>('[role="group"]'),
];

function group(fixture: List, name: string): HTMLElement {
  const found = groups(fixture).find((each) => referenced(each, 'aria-labelledby') === name);
  if (!found) {
    throw new Error(`No group named "${name}"`);
  }
  return found;
}

/** The permission a choice is for: the words beside it, which are the first part of its name. */
function permissionOf(select: Element): string {
  const [label = ''] = (select.getAttribute('aria-labelledby') ?? '').split(' ').filter(Boolean);
  return document.getElementById(label)?.textContent?.trim() ?? '';
}

/** Each group as people meet it: its name, then every choice by its permission and value, as "Camera: Allow". */
function shown(fixture: List): string[][] {
  return groups(fixture).map((group) => [
    referenced(group, 'aria-labelledby'),
    ...[...group.querySelectorAll('mat-select')].map(
      (select) => `${permissionOf(select)}: ${select.textContent?.trim()}`,
    ),
  ]);
}

function button(within: HTMLElement, name: string): HTMLButtonElement {
  const found = [...within.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  );
  if (!found) {
    throw new Error(`No button named "${name}"`);
  }
  return found;
}

/** The choice for a permission, by its place on the page. */
async function choice(fixture: List, index: number): Promise<MatSelectHarness> {
  const all = await TestbedHarnessEnvironment.loader(fixture).getAllHarnesses(MatSelectHarness);
  const found = all[index];
  if (!found) {
    throw new Error(`There is no choice number ${index + 1}`);
  }
  return found;
}

/** The name of the choice that has the focus, with its site: "tides.example, Location". */
function focusedChoice(): string {
  const select = document.activeElement?.closest('mat-select');
  const group = select?.closest('[role="group"]');
  return select && group ? `${referenced(group, 'aria-labelledby')}, ${permissionOf(select)}` : '';
}

const calls = (channel: string): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);

/** Makes the main process refuse one kind of request, as it does when something goes wrong on its side. */
function refuse(channel: InvokeChannel): void {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  vi.spyOn(bridge, 'invoke').mockImplementation((asked, ...arg) =>
    asked === channel ? Promise.reject(new Error('It did not work')) : answer(asked, ...arg),
  );
}

const notice = (): string | undefined => TestBed.inject(Notifier).current()?.message;

describe('SitePermissionList', () => {
  let confirm: FakeConfirm;

  beforeEach(() => {
    confirm = new FakeConfirm();
    TestBed.configureTestingModule({ providers: [{ provide: Confirm, useValue: confirm }] });
  });

  it('says what will appear when no site has an answer', async () => {
    const fixture = await render([]);

    expect(host(fixture).textContent?.trim()).toBe('Sites you allow or block appear here');
    expect(host(fixture).querySelector('button')).toBeNull();
  });

  it('shows a group for each site, with a named choice for each remembered answer', async () => {
    const fixture = await render([MEET, TIDES]);

    expect(shown(fixture)).toEqual([
      ['meet.example', 'Camera: Allow', 'Microphone: Allow'],
      ['tides.example', 'Location: Allow', 'Notifications: Block'],
    ]);
    const titles = [...host(fixture).querySelectorAll('h3')].map((each) =>
      each.textContent?.trim(),
    );
    expect(titles).toEqual(['meet.example', 'tides.example']);
  });

  it('says what Ask does before the first choice, and again as each group’s description', async () => {
    const fixture = await render([MEET, TIDES]);
    const words =
      'Choose Ask to forget an answer: it leaves this list and the site asks again next time';
    const lead = host(fixture).querySelector('p');
    const first = host(fixture).querySelector('mat-select');

    expect(lead?.textContent?.trim()).toBe(words);
    expect(first && lead && lead.compareDocumentPosition(first)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(groups(fixture).map((each) => referenced(each, 'aria-describedby'))).toEqual([
      words,
      words,
    ]);
  });

  it('offers Allow, Ask and Block, with Ask between the two answers', async () => {
    const fixture = await render([MEET]);
    const camera = await choice(fixture, 0);

    await camera.open();
    const options = await Promise.all((await camera.getOptions()).map((each) => each.getText()));

    expect(options).toEqual(['Allow', 'Ask', 'Block']);
  });

  it('names every choice and button with its site, so that a list of the page’s controls tells them apart', async () => {
    const fixture = await render([
      MEET,
      { origin: 'http://radio.example', grants: { camera: 'block' } },
    ]);

    const names = [...host(fixture).querySelectorAll('mat-select, .site__actions button')].map(
      (each) => referenced(each, 'aria-labelledby'),
    );

    expect(names).toEqual([
      'Camera meet.example',
      'Microphone meet.example',
      'Forget this site meet.example',
      'Clear cookies and site data meet.example',
      'Camera radio.example Not secure',
      'Forget this site radio.example Not secure',
      'Clear cookies and site data radio.example Not secure',
    ]);
    // The site is in the name: said again as a description, it would be heard twice.
    expect(host(fixture).querySelector('button[aria-describedby]')).toBeNull();
  });

  it.each([
    ['Arrow up', TestKey.UP_ARROW],
    ['Arrow down', TestKey.DOWN_ARROW],
    ['Home', TestKey.HOME],
  ])('opens the list on %s instead of changing the answer', async (_name, key) => {
    const fixture = await render([TIDES]);
    const notifications = await choice(fixture, 1);

    await (await notifications.host()).sendKeys(key);
    await settled(fixture);

    expect(await notifications.isOpen()).toBe(true);
    expect(calls('permissions:set')).toEqual([]);
    expect(shown(fixture)).toEqual([['tides.example', 'Location: Allow', 'Notifications: Block']]);
  });

  it('changes an answer from the keyboard only when it is chosen in the open list', async () => {
    const fixture = await render([TIDES]);
    const notifications = await choice(fixture, 1);
    const list = await notifications.host();

    // Opens on "Block"; two steps up is "Allow", and nothing is asked of the main process on the way.
    await list.sendKeys(TestKey.UP_ARROW);
    await list.sendKeys(TestKey.UP_ARROW, TestKey.UP_ARROW);
    await settled(fixture);
    expect(calls('permissions:set')).toEqual([]);

    await list.sendKeys(TestKey.ENTER);
    await settled(fixture);

    expect(calls('permissions:set')).toEqual([
      { origin: 'https://tides.example', permission: 'notifications', setting: 'allow' },
    ]);
  });

  it('names every site by its host, never its scheme, so that no two can be mistaken for one', async () => {
    const fixture = await render([
      { origin: 'file://', grants: { clipboard: 'allow' } },
      { origin: 'http://radio.example', grants: { notifications: 'block' } },
      { origin: 'https://radio.example', grants: { notifications: 'allow' } },
      { origin: 'https://radio.example:8443', grants: { notifications: 'allow' } },
      { origin: 'https://www.radio.example', grants: { notifications: 'allow' } },
    ]);

    expect(shown(fixture).map(([name]) => name)).toEqual([
      'Local files',
      'radio.example Not secure',
      'radio.example',
      'radio.example:8443',
      'www.radio.example',
    ]);
    // The warning is said in words; its icon is only for the eye.
    const warning = host(fixture).querySelector('h3 mat-icon');
    expect(warning?.getAttribute('aria-hidden')).toBe('true');
  });

  it('follows the main process when an answer changes there', async () => {
    const fixture = await render([MEET]);

    mockBridge().set('sitePermissions', {
      sites: [{ origin: MEET.origin, grants: { camera: 'block' } }, TIDES],
    });
    await settled(fixture);

    expect(shown(fixture)).toEqual([
      ['meet.example', 'Camera: Block'],
      ['tides.example', 'Location: Allow', 'Notifications: Block'],
    ]);
  });

  it('asks the main process to change an answer', async () => {
    const fixture = await render([MEET]);

    await (await choice(fixture, 1)).clickOptions({ text: 'Block' });
    await settled(fixture);

    expect(calls('permissions:set')).toEqual([
      { origin: 'https://meet.example', permission: 'microphone', setting: 'block' },
    ]);
    expect(shown(fixture)).toEqual([['meet.example', 'Camera: Allow', 'Microphone: Block']]);
    expect(TestBed.inject(Notifier).current()).toBeNull();
  });

  it('forgets an answer on Ask: the row goes, focus moves to the next one, and it can be undone', async () => {
    const fixture = await render([MEET, TIDES]);

    await (await choice(fixture, 0)).clickOptions({ text: 'Ask' });
    await settled(fixture);

    expect(calls('permissions:set')).toEqual([
      { origin: 'https://meet.example', permission: 'camera', setting: 'ask' },
    ]);
    expect(shown(fixture)[0]).toEqual(['meet.example', 'Microphone: Allow']);
    expect(focusedChoice()).toBe('meet.example, Microphone');

    const undo = TestBed.inject(Notifier).current()?.action;
    expect(notice()).toBe('meet.example will ask before it can use your camera');
    expect(undo?.label).toBe('Undo');

    undo?.run();
    await settled(fixture);

    expect(shown(fixture)[0]).toEqual(['meet.example', 'Camera: Allow', 'Microphone: Allow']);
  });

  it('keeps focus in the site when its last row goes: it moves to the row before', async () => {
    const fixture = await render([MEET, TIDES]);

    await (await choice(fixture, 1)).clickOptions({ text: 'Ask' });
    await settled(fixture);

    expect(shown(fixture)[0]).toEqual(['meet.example', 'Camera: Allow']);
    expect(focusedChoice()).toBe('meet.example, Camera');
  });

  it('moves focus to the next site when the only answer of a site is forgotten', async () => {
    const fixture = await render([{ origin: MEET.origin, grants: { camera: 'block' } }, TIDES]);

    await (await choice(fixture, 0)).clickOptions({ text: 'Ask' });
    await settled(fixture);

    expect(shown(fixture).map(([name]) => name)).toEqual(['tides.example']);
    expect(focusedChoice()).toBe('tides.example, Location');
  });

  it('moves focus to the note when the only answer is forgotten', async () => {
    const fixture = await render([{ origin: MEET.origin, grants: { camera: 'block' } }]);

    await (await choice(fixture, 0)).clickOptions({ text: 'Ask' });
    await settled(fixture);

    expect(groups(fixture)).toEqual([]);
    expect(document.activeElement?.textContent?.trim()).toBe(
      'Sites you allow or block appear here',
    );
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
  });

  it('puts the choice back and says so when the main process refuses a change', async () => {
    const fixture = await render([MEET]);
    refuse('permissions:set');

    await (await choice(fixture, 0)).clickOptions({ text: 'Block' });
    await settled(fixture);

    expect(shown(fixture)).toEqual([['meet.example', 'Camera: Allow', 'Microphone: Allow']]);
    expect(notice()).toBe('The permission was not changed. Try again.');
  });

  it('leaves the row and the focus where they are when an answer cannot be forgotten', async () => {
    const fixture = await render([MEET, TIDES]);
    refuse('permissions:set');

    await (await choice(fixture, 0)).clickOptions({ text: 'Ask' });
    await settled(fixture);

    expect(shown(fixture)[0]).toEqual(['meet.example', 'Camera: Allow', 'Microphone: Allow']);
    expect(focusedChoice()).toBe('meet.example, Camera');
    expect(notice()).toBe('The permission was not changed. Try again.');
  });

  it('forgets a site, moves focus to its neighbour, and can undo it', async () => {
    const fixture = await render([MEET, TIDES]);
    const forget = button(group(fixture, 'meet.example'), 'Forget this site');

    forget.click();
    await settled(fixture);

    expect(calls('permissions:clear')).toEqual([{ origin: 'https://meet.example' }]);
    expect(confirm.asked).toEqual([]);
    expect(shown(fixture).map(([name]) => name)).toEqual(['tides.example']);
    expect(focusedChoice()).toBe('tides.example, Location');

    expect(notice()).toBe('Permissions forgotten for meet.example');

    TestBed.inject(Notifier).current()?.action?.run();
    await settled(fixture);

    expect(shown(fixture)).toEqual([
      ['meet.example', 'Camera: Allow', 'Microphone: Allow'],
      ['tides.example', 'Location: Allow', 'Notifications: Block'],
    ]);
  });

  it('keeps a site and says so when the main process does not forget it', async () => {
    const fixture = await render([MEET, TIDES]);
    refuse('permissions:clear');

    button(group(fixture, 'meet.example'), 'Forget this site').click();
    await settled(fixture);

    expect(shown(fixture)).toHaveLength(2);
    expect(notice()).toBe('The site was not forgotten. Try again.');
  });

  it('asks before it clears a site’s cookies and data, then says it is done', async () => {
    const fixture = await render([MEET, TIDES]);

    button(group(fixture, 'tides.example'), 'Clear cookies and site data').click();
    await settled(fixture);

    expect(confirm.asked).toEqual([
      {
        title: 'Clear cookies and site data for tides.example?',
        message:
          'This signs you out of the site and removes what it has stored on this computer. Its permissions stay as they are.',
        confirm: 'Clear',
        destructive: true,
      },
    ]);
    expect(calls('site:clear-data')).toEqual([{ origin: 'https://tides.example' }]);
    expect(notice()).toBe('Cookies and site data cleared for tides.example');
    expect(shown(fixture)).toHaveLength(2);
  });

  it('says so when a site’s cookies and data were not cleared', async () => {
    const fixture = await render([TIDES]);
    refuse('site:clear-data');

    button(host(fixture), 'Clear cookies and site data').click();
    await settled(fixture);

    expect(notice()).toBe('Cookies and site data were not cleared for tides.example. Try again.');
  });

  it('clears nothing when the person does not confirm', async () => {
    confirm.answer = false;
    const fixture = await render([MEET]);

    button(host(fixture), 'Clear cookies and site data').click();
    button(host(fixture), 'Forget all permissions').click();
    await settled(fixture);

    expect(confirm.asked).toHaveLength(2);
    expect(calls('site:clear-data')).toEqual([]);
    expect(calls('permissions:clear')).toEqual([]);
    expect(shown(fixture)).toHaveLength(1);
  });

  it('asks before it forgets every site, then moves focus to the note', async () => {
    const fixture = await render([MEET, TIDES]);

    button(host(fixture), 'Forget all permissions').click();
    await settled(fixture);

    expect(confirm.asked).toEqual([
      {
        title: 'Forget all permissions?',
        message:
          'Every site listed here goes back to asking before it uses your camera, microphone, location, notifications, clipboard or the AI model on this computer.',
        confirm: 'Forget all',
        destructive: true,
      },
    ]);
    expect(calls('permissions:clear')).toEqual([undefined]);
    expect(groups(fixture)).toEqual([]);
    expect(document.activeElement?.textContent?.trim()).toBe(
      'Sites you allow or block appear here',
    );
  });
});
