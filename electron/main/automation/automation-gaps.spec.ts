/**
 * Two of A.7's promises that came late, over the service's real parts (no module is mocked): a download refused
 * in a tab under control goes on that tab's list of what its page asked and was refused, and `open` without an
 * address opens the person's own new tab, which shows no web page.
 */
import { describe, expect, it } from 'vitest';
import { automationRig, EPOCH, type Rig } from '../../testing/automation-fakes';
import { createAutomation } from './automation';

const SITE = 'https://example.com';
/** A site the tests allow for the extension once the empty tab is to go there. */
const ALLOWED = 'https://allowed.test';
/** `Accessibility.getFullAXTree` as Chromium answers it, for the real outline: a page with one button. */
const AX_TREE = {
  nodes: [
    {
      nodeId: '1',
      ignored: false,
      role: { type: 'role', value: 'RootWebArea' },
      name: { type: 'computedString', value: 'Allowed' },
      childIds: ['2'],
      backendDOMNodeId: 101,
    },
    {
      nodeId: '2',
      parentId: '1',
      ignored: false,
      role: { type: 'role', value: 'button' },
      name: { type: 'computedString', value: 'Go' },
      childIds: [],
      backendDOMNodeId: 102,
    },
  ],
};
/** The quiet of a tab's document that settles it. */
const QUIET = 600;

function value(answer: unknown): unknown {
  const read = answer as { readonly ok?: unknown; readonly value?: unknown };
  if (read.ok !== true) {
    throw new Error(`not ok: ${JSON.stringify(answer)}`);
  }
  return read.value;
}

/** A tab of `w1` handed to `claude`, its site allowed, attached once settled. */
async function handed(rig: Rig, tabId: string): Promise<void> {
  const door = rig.addTab(tabId, { url: `${SITE}/` });
  door.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
  rig.extensions.sites.set(`claude ${SITE}`, 'allow');
  rig.automation.handOver(tabId, 'claude');
  await rig.clock.advance(QUIET);
}

async function refusedOf(rig: Rig, tabId: string): Promise<unknown> {
  const targets = value(await rig.call('targets', {})) as {
    readonly tabs: readonly { readonly tab: string; readonly refused: unknown }[];
  };
  return targets.tabs.find((tab) => tab.tab === tabId)?.refused;
}

describe('a download refused under control', () => {
  it('goes on the list of a tab the extension holds, which targets returns once', async () => {
    const rig = automationRig(createAutomation);
    await handed(rig, 't1');
    await rig.clock.advance(250);
    const at = EPOCH + rig.clock.timers.now();
    rig.log.length = 0;
    const delivered = rig.extensions.delivered.length;
    rig.automation.downloadRefused('t1');
    // Nothing is published and no event is sent: the list waits for `targets`, as the other refusals do.
    expect(rig.log).toEqual([]);
    expect(rig.extensions.delivered).toHaveLength(delivered);
    expect(await refusedOf(rig, 't1')).toEqual([{ what: 'download', at }]);
    expect(await refusedOf(rig, 't1')).toEqual([]);
  });

  it('changes nothing for a tab nobody controls, nor for a tab it does not know', async () => {
    const rig = automationRig(createAutomation);
    rig.addTab('t2', { url: `${SITE}/` });
    rig.log.length = 0;
    rig.automation.downloadRefused('t2');
    rig.automation.downloadRefused('nothing');
    expect(rig.log).toEqual([]);
    // Handed over later, the tab brings no refusal from before.
    await handed(rig, 't3');
    rig.automation.handOver('t2', 'claude');
    await rig.clock.advance(QUIET);
    expect(await refusedOf(rig, 't2')).toEqual([]);
  });

  it('goes on the list of the tab on show in a window the extension controls', async () => {
    const rig = automationRig(createAutomation, {
      granted: { claude: ['automation', 'interface'] },
    });
    rig.addTab('t2', { url: `${SITE}/` });
    rig.addTab('t3', { url: `${SITE}/` });
    rig.window.state.activeTab = 't2';
    // A command in the window's own interface puts the window under the extension's control.
    expect(await rig.call('command', { window: 'w1', id: 'find.open' })).toMatchObject({
      ok: true,
    });
    expect(rig.automation.controlled('t2')).toBe(true);
    expect(rig.automation.controlled('t3')).toBe(false);
    const at = EPOCH + rig.clock.timers.now();
    rig.automation.downloadRefused('t2');
    rig.automation.downloadRefused('t3');
    // `targets` lists only the extension's own tabs: the list of `t2` is read once it holds the tab.
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.automation.handOver('t2', 'claude');
    rig.automation.handOver('t3', 'claude');
    expect(await refusedOf(rig, 't2')).toEqual([{ what: 'download', at }]);
    expect(await refusedOf(rig, 't3')).toEqual([]);
  });
});

describe('open without an address', () => {
  it('opens the person’s new tab through openEmpty, claims it, never attaches, and answers no address', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', {});
    await rig.clock.advance(QUIET);
    expect(value(await opening)).toEqual({
      tab: 'new1',
      url: '',
      title: 'New tab',
      settled: true,
    });
    expect(rig.openedEmpty).toEqual([{ windowId: null, background: false }]);
    expect(rig.opened).toEqual([]);
    // No site was asked about: there is no destination.
    expect(rig.window.asks).toEqual([]);
    const door = rig.tabs.get('new1');
    expect(door?.protocol.attached).toBe(false);
    expect(door?.protocol.sent).toEqual([]);
    expect(rig.automation.control('w1').tabs['new1']?.how).toBe('opened');
    expect(rig.automation.controlled('new1')).toBe(true);
    expect(value(await rig.call('targets', {}))).toMatchObject({
      tabs: [{ tab: 'new1', how: 'opened', shows: 'internal', site: 'block', title: '' }],
    });
  });

  it('opens in the window named, in the background when asked; a window that is not there is gone', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', { window: 'w1', background: true });
    await rig.clock.advance(QUIET);
    expect(value(await opening)).toMatchObject({ tab: 'new1', url: '' });
    expect(rig.openedEmpty).toEqual([{ windowId: 'w1', background: true }]);
    expect(await rig.call('open', { window: 'w9' })).toMatchObject({ ok: false, detail: 'gone' });
    expect(rig.openedEmpty).toHaveLength(1);
  });

  it('answers not-allowed to every read of the empty tab, and attaches nothing', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', {});
    await rig.clock.advance(QUIET);
    await opening;
    const target = { tab: 'new1' };
    expect(
      await rig.call('tree', { target, filter: 'all', depth: 5, maxChars: 1_000 }),
    ).toMatchObject({ ok: false, detail: 'not-allowed' });
    expect(
      await rig.call('capture', {
        target,
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'jpeg',
      }),
    ).toMatchObject({ ok: false, detail: 'not-allowed' });
    expect(await rig.call('pageText', { tab: 'new1', maxChars: 1_000 })).toMatchObject({
      ok: false,
      detail: 'not-allowed',
    });
    const door = rig.tabs.get('new1');
    expect(door?.protocol.attached).toBe(false);
    expect(door?.protocol.sent).toEqual([]);
  });

  it('is taken to a web page by navigate, which the site check governs as always', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', {});
    await rig.clock.advance(QUIET);
    await opening;
    // A site nothing says of yet: the person is asked, and the tab stays where it is.
    expect(await rig.call('navigate', { tab: 'new1', url: 'https://new.test/' })).toMatchObject({
      ok: false,
      detail: 'site-asked',
    });
    expect(rig.window.asks).toHaveLength(1);
    expect(rig.tabs.get('new1')?.state.url).toBe('oriel://newtab/');
  });

  it('becomes usable once navigate takes it to an allowed site: attached then, and read', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', {});
    await rig.clock.advance(QUIET);
    await opening;
    const door = rig.tabs.get('new1');
    if (!door) {
      throw new Error('no tab');
    }
    rig.extensions.sites.set(`claude ${ALLOWED}`, 'allow');
    door.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
    door.protocol.answers.set('Accessibility.getFullAXTree', AX_TREE);
    const going = rig.call('navigate', { tab: 'new1', url: `${ALLOWED}/` });
    await rig.clock.advance(100);
    expect(door.calls).toContain(`navigate ${ALLOWED}/`);
    // The page arrives: the tab shows the allowed site from now on.
    door.state.shows = 'web';
    door.state.title = 'Allowed';
    door.moveDocument(`${ALLOWED}/`);
    await rig.clock.advance(QUIET * 2);
    expect(value(await going)).toEqual({ url: `${ALLOWED}/`, title: 'Allowed', settled: true });
    expect(door.protocol.attached).toBe(true);
    expect(
      await rig.call('tree', { target: { tab: 'new1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
    ).toMatchObject({ ok: true });
  });

  it('answers no title of a site the person took the new tab to while the call waited', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    const opening = rig.call('open', {});
    await rig.clock.advance(100);
    const door = rig.tabs.get('new1');
    if (!door) {
      throw new Error('no tab');
    }
    // The person types an address of a site nothing allows for the extension into the new tab.
    door.state.shows = 'web';
    door.state.title = 'Private matters';
    door.moveDocument('https://unasked.test/');
    await rig.clock.advance(QUIET * 2);
    const answer = await opening;
    expect(answer).toMatchObject({ ok: false });
    expect(JSON.stringify(answer)).not.toContain('Private matters');
    expect(JSON.stringify(answer)).not.toContain('unasked.test');
    expect(door.protocol.attached).toBe(false);
    // The tab the person took elsewhere is theirs again: the extension was never told its id.
    expect(rig.automation.controlled('new1')).toBe(false);
  });

  it('answers the page a person took the new tab to only when its site is allowed', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    rig.extensions.sites.set(`claude ${ALLOWED}`, 'allow');
    const opening = rig.call('open', {});
    await rig.clock.advance(100);
    const door = rig.tabs.get('new1');
    if (!door) {
      throw new Error('no tab');
    }
    door.state.shows = 'web';
    door.state.title = 'Allowed';
    door.moveDocument(`${ALLOWED}/`);
    await rig.clock.advance(QUIET * 2);
    expect(value(await opening)).toEqual({
      tab: 'new1',
      url: `${ALLOWED}/`,
      title: 'Allowed',
      settled: true,
    });
  });

  it('answers not-allowed, with no title, when the new tab came to an error page meanwhile', async () => {
    const rig = automationRig(createAutomation, { openEmpty: true });
    rig.extensions.sites.set(`claude ${ALLOWED}`, 'allow');
    const opening = rig.call('open', {});
    await rig.clock.advance(100);
    const door = rig.tabs.get('new1');
    if (!door) {
      throw new Error('no tab');
    }
    // An error page's title is the address that failed, which may be of any site.
    door.state.shows = 'error';
    door.state.title = 'https://elsewhere.test/secret';
    door.moveDocument('https://elsewhere.test/secret');
    await rig.clock.advance(QUIET * 2);
    const answer = await opening;
    expect(answer).toMatchObject({ ok: false, detail: 'not-allowed' });
    expect(JSON.stringify(answer)).not.toContain('elsewhere');
    expect(rig.automation.controlled('new1')).toBe(false);
  });

  it('answers gone, claiming and opening nothing, when openEmpty opens no tab', async () => {
    const rig = automationRig(createAutomation, { openEmpty: 'none' });
    expect(await rig.call('open', {})).toMatchObject({ ok: false, detail: 'gone' });
    expect(rig.openedEmpty).toEqual([{ windowId: null, background: false }]);
    expect(rig.tabs.size).toBe(0);
    expect(rig.automation.control('w1').tabs).toEqual({});
    expect(value(await rig.call('targets', {}))).toMatchObject({ tabs: [] });
  });

  it('answers not-allowed when the service was given no openEmpty', async () => {
    const rig = automationRig(createAutomation);
    expect(await rig.call('open', {})).toMatchObject({ ok: false, detail: 'not-allowed' });
    expect(rig.opened).toEqual([]);
    expect(rig.tabs.size).toBe(0);
  });
});
