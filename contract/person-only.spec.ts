import { describe, expect, it } from 'vitest';
import { INVOKE_CHANNELS, type InvokeArg, type InvokeChannel } from './channels';
import { COMMAND_IDS, type CommandId } from './commands';
import { INVOKE_GUARDS } from './guards';
import { REACH, type Reach, reachOf, reachOfCommand } from './person-only';
import type { Settings } from './settings';

// One valid argument per channel, each the one whose class is the channel's plainest. The type makes each
// follow the contract, and a channel added to the contract without one fails the type check and the walk below.
const VALID: { readonly [K in InvokeChannel]: InvokeArg<K> } = {
  'state:get': undefined,
  'ui:ready': undefined,
  'app:info': undefined,
  'layout:insets': { top: 0, right: 0, bottom: 0, left: 0 },
  'layout:overlay': { open: true },
  'layout:drawn': { change: 1 },
  'focus:page': undefined,
  'tab:new': undefined,
  'tab:close': { id: 'tab-1' },
  'tab:activate': { id: 'tab-1' },
  'tab:move': { id: 'tab-1', toIndex: 0 },
  'tab:pin': { id: 'tab-1', pinned: true },
  'tab:mute': { id: 'tab-1', muted: true },
  'tab:duplicate': { id: 'tab-1' },
  'tab:reopen': undefined,
  'nav:go': { id: 'tab-1', url: 'https://example.com/' },
  'nav:back': { id: 'tab-1' },
  'nav:forward': { id: 'tab-1' },
  'nav:reload': { id: 'tab-1' },
  'nav:stop': { id: 'tab-1' },
  'nav:proceed': { id: 'tab-1', failedUrl: 'https://tides.example/' },
  'find:open': { id: 'tab-1' },
  'find:query': { id: 'tab-1', query: 'tide' },
  'find:step': { id: 'tab-1', forward: true },
  'find:close': { id: 'tab-1' },
  'popup:open': { id: 'tab-1' },
  'translation:translate': { id: 'tab-1', from: 'de' },
  'translation:show-original': { id: 'tab-1' },
  'pictures:translate': { id: 'tab-1', from: 'ja' },
  'bookmarks:add': { title: 'Tide times', url: 'https://tides.example/' },
  'bookmarks:add-folder': { title: 'Reading' },
  'bookmarks:update': { id: 'b1', title: 'Tides' },
  'bookmarks:move': { id: 'b1', parentId: null, index: 0 },
  'bookmarks:remove': { id: 'b1' },
  'bookmarks:undo-remove': { id: 'bm-1' },
  'downloads:pause': { id: 'd1' },
  'downloads:resume': { id: 'd1' },
  'downloads:cancel': { id: 'd1' },
  'downloads:retry': { id: 'd1' },
  'downloads:open': { id: 'd1' },
  'downloads:show': { id: 'd1' },
  'downloads:remove': { id: 'd1' },
  'downloads:clear': undefined,
  'prompt:permission': { id: 'p1', allow: true, remember: false },
  'prompt:sign-in': { id: 'p1', username: 'oriel', password: '' },
  'prompt:external': { id: 'p1', allow: true },
  'prompt:cancel': { id: 'p1' },
  'permissions:set': { origin: 'https://meet.example', permission: 'camera', setting: 'allow' },
  'permissions:clear': undefined,
  'site:clear-data': { origin: 'https://meet.example' },
  'settings:set': { showHomeButton: true },
  'settings:reset': undefined,
  'history:query': { text: '', limit: 50 },
  'history:remove': { ids: ['v1'] },
  'history:index': undefined,
  'data:clear': { range: 'hour', history: true, cookies: false, cache: true, downloads: false },
  'ai:download': { id: 'gemma-4-e4b' },
  'ai:cancel': { id: 'gemma-4-e4b' },
  'ai:remove': { id: 'gemma-4-e4b' },
  'ai:restart': { id: 'gemma-4-e4b' },
  'ai:add-file': undefined,
  'languages:download': { from: 'de' },
  'languages:cancel': { from: 'de' },
  'languages:remove': { from: 'de' },
  'languages:always': { from: 'de', always: true },
  'readers:download': { from: 'ja' },
  'readers:cancel': { from: 'ja' },
  'readers:remove': { from: 'ja' },
  'licences:list': undefined,
  'licences:text': { id: 'engine-12' },
  'licences:credits': undefined,
  'command:run': { id: 'tab.new' },
  'extensions:enable': { id: 'claude', on: true },
  'extensions:switch': { id: 'claude', name: 'interface', on: true },
  'extensions:forget-sites': { id: 'claude' },
  'extensions:restart': { id: 'claude' },
  'extensions:command': { id: 'claude', command: 'open' },
  'extensions:load': undefined,
  'extensions:remove': { id: 'notes' },
  'control:stop': undefined,
  'control:take-back': { tabId: 'tab-1' },
  'control:hand-over': { tabId: 'tab-1', extensionId: 'claude' },
  'control:allow-again': { extensionId: 'claude' },
};

// The class of every request with the argument above: plan A.2's table, written out in full. A channel that
// `person-only.ts` does not class fails here (and does not compile there).
const EXPECTED: { readonly [K in InvokeChannel]: Reach } = {
  'state:get': 'free',
  'ui:ready': 'free',
  'app:info': 'free',
  'layout:insets': 'free',
  'layout:overlay': 'free',
  'layout:drawn': 'free',
  'focus:page': 'free',
  'tab:new': 'free',
  'tab:close': 'free',
  'tab:activate': 'free',
  'tab:move': 'free',
  'tab:pin': 'free',
  'tab:mute': 'free',
  'tab:duplicate': 'free',
  'tab:reopen': 'free',
  'nav:go': 'free',
  'nav:back': 'free',
  'nav:forward': 'free',
  'nav:reload': 'free',
  'nav:stop': 'free',
  'nav:proceed': 'vouched',
  'find:open': 'free',
  'find:query': 'free',
  'find:step': 'free',
  'find:close': 'free',
  'popup:open': 'free',
  'translation:translate': 'free',
  'translation:show-original': 'free',
  'pictures:translate': 'free',
  'bookmarks:add': 'free',
  'bookmarks:add-folder': 'free',
  'bookmarks:update': 'free',
  'bookmarks:move': 'free',
  'bookmarks:remove': 'free',
  'bookmarks:undo-remove': 'free',
  'downloads:pause': 'free',
  'downloads:resume': 'free',
  'downloads:cancel': 'free',
  'downloads:retry': 'free',
  'downloads:open': 'leaves',
  'downloads:show': 'leaves',
  'downloads:remove': 'free',
  'downloads:clear': 'free',
  'prompt:permission': 'vouched',
  'prompt:sign-in': 'vouched',
  'prompt:external': 'leaves',
  'prompt:cancel': 'free',
  'permissions:set': 'vouched',
  'permissions:clear': 'vouched',
  'site:clear-data': 'vouched',
  'settings:set': 'free',
  'settings:reset': 'vouched',
  'history:query': 'free',
  'history:remove': 'vouched',
  'history:index': 'free',
  'data:clear': 'vouched',
  'ai:download': 'vouched',
  'ai:cancel': 'free',
  'ai:remove': 'vouched',
  'ai:restart': 'free',
  'ai:add-file': 'person-only',
  'languages:download': 'vouched',
  'languages:cancel': 'free',
  'languages:remove': 'vouched',
  'languages:always': 'free',
  'readers:download': 'vouched',
  'readers:cancel': 'free',
  'readers:remove': 'vouched',
  'licences:list': 'free',
  'licences:text': 'free',
  'licences:credits': 'free',
  'command:run': 'free',
  'extensions:enable': 'person-only',
  'extensions:switch': 'person-only',
  'extensions:forget-sites': 'person-only',
  'extensions:restart': 'person-only',
  'extensions:command': 'free',
  'extensions:load': 'person-only',
  'extensions:remove': 'person-only',
  'control:stop': 'free',
  'control:take-back': 'free',
  'control:hand-over': 'person-only',
  'control:allow-again': 'person-only',
};

// Every command's class, whoever pressed, written out in full.
const COMMAND_EXPECTED: { readonly [K in CommandId]: Reach } = {
  'tab.new': 'free',
  'tab.close': 'free',
  'tab.reopen': 'free',
  'tab.next': 'free',
  'tab.previous': 'free',
  'tab.duplicate': 'free',
  'tab.select1': 'free',
  'tab.select2': 'free',
  'tab.select3': 'free',
  'tab.select4': 'free',
  'tab.select5': 'free',
  'tab.select6': 'free',
  'tab.select7': 'free',
  'tab.select8': 'free',
  'tab.selectLast': 'free',
  'window.new': 'free',
  'window.newPrivate': 'free',
  'window.close': 'vouched',
  'app.quit': 'vouched',
  'address.focus': 'free',
  'pane.next': 'free',
  'pane.previous': 'free',
  'nav.back': 'free',
  'nav.forward': 'free',
  'nav.reload': 'free',
  'nav.reloadHard': 'free',
  'nav.stop': 'free',
  'nav.home': 'free',
  'find.open': 'free',
  'find.next': 'free',
  'find.previous': 'free',
  'zoom.in': 'free',
  'zoom.out': 'free',
  'zoom.reset': 'free',
  'page.print': 'leaves',
  'page.translate': 'free',
  'page.showOriginal': 'free',
  'view.fullscreen': 'leaves',
  'view.devtools': 'vouched',
  'bookmarks.add': 'free',
  'bookmarks.toggleBar': 'free',
  'open.history': 'free',
  'open.downloads': 'free',
  'open.bookmarks': 'free',
  'open.settings': 'free',
  'open.extensions': 'free',
  'control.stop': 'free',
  'data.clear': 'free',
  'menu.open': 'free',
};

describe('REACH', () => {
  it('classes every channel, and nothing else', () => {
    expect(Object.keys(REACH).sort()).toEqual([...INVOKE_CHANNELS].sort());
  });

  it.each([...INVOKE_CHANNELS])('classes %s as plan A.2 does', (channel) => {
    expect(Object.hasOwn(VALID, channel), `no argument for ${channel}`).toBe(true);
    expect(Object.hasOwn(EXPECTED, channel), `no class written for ${channel}`).toBe(true);
    const arg = VALID[channel];
    // The arguments are real ones: each passes its channel's guard, as every argument does before its class
    // is read.
    expect(INVOKE_GUARDS[channel](arg), `${channel} ${JSON.stringify(arg)}`).toBe(true);
    expect(reachOf(channel, arg as never)).toBe(EXPECTED[channel]);
  });

  it('refuses only what changes what extensions may do, and adding a model’s file', () => {
    const personOnly = INVOKE_CHANNELS.filter((channel) => EXPECTED[channel] === 'person-only');
    expect([...personOnly].sort()).toEqual(
      [
        'ai:add-file',
        'control:allow-again',
        'control:hand-over',
        'extensions:enable',
        'extensions:forget-sites',
        'extensions:load',
        'extensions:remove',
        'extensions:restart',
        'extensions:switch',
      ].sort(),
    );
  });

  it('never stands between the person and Stop', () => {
    expect(reachOf('control:stop', undefined)).toBe('free');
    expect(reachOf('control:stop', {})).toBe('free');
    expect(reachOf('control:stop', { extensionId: 'claude' })).toBe('free');
    expect(reachOf('control:take-back', { tabId: 'tab-1' })).toBe('free');
    expect(reachOf('command:run', { id: 'control.stop' })).toBe('free');
  });

  it.each(['toString', 'constructor', 'hasOwnProperty', '__proto__', 'no:such-channel'])(
    'classes %s, which is no channel of the table, as person-only',
    (name) => {
      expect(reachOf(name as InvokeChannel, undefined as never)).toBe('person-only');
    },
  );
});

describe('reachOf, by the argument', () => {
  it.each([
    'file:///Users/someone/.ssh/id_ed25519',
    'FILE:///etc/hosts',
    'File://localhost/C:/x.txt',
  ])('keeps a page of this computer, %s, the person’s alone to open', (url) => {
    expect(INVOKE_GUARDS['nav:go']({ id: 'tab-1', url })).toBe(true);
    expect(reachOf('nav:go', { id: 'tab-1', url })).toBe('person-only');
    expect(reachOf('nav:go', { id: 'tab-1', url, typed: true })).toBe('person-only');
    expect(INVOKE_GUARDS['tab:new']({ url })).toBe(true);
    expect(reachOf('tab:new', { url })).toBe('person-only');
    expect(reachOf('tab:new', { url, background: true })).toBe('person-only');
  });

  it.each(['https://example.com/', 'http://localhost:4310/', 'oriel://newtab/', 'about:blank'])(
    'lets an address that is no file, %s, go through, and a new tab without one',
    (url) => {
      expect(reachOf('nav:go', { id: 'tab-1', url })).toBe('free');
      expect(reachOf('tab:new', { url })).toBe('free');
      expect(reachOf('tab:new', undefined)).toBe('free');
      expect(reachOf('tab:new', { background: true })).toBe('free');
    },
  );

  it('vouches for allowing a page’s permission, and not for refusing it', () => {
    expect(reachOf('prompt:permission', { id: 'p1', allow: true, remember: true })).toBe('vouched');
    expect(reachOf('prompt:permission', { id: 'p1', allow: false, remember: true })).toBe('free');
    expect(reachOf('prompt:permission', { id: 'p1', allow: false, remember: false })).toBe('free');
  });

  it('vouches for loosening a site’s permission, and not for blocking it', () => {
    const at = { origin: 'https://meet.example', permission: 'camera' } as const;
    expect(reachOf('permissions:set', { ...at, setting: 'allow' })).toBe('vouched');
    expect(reachOf('permissions:set', { ...at, setting: 'ask' })).toBe('vouched');
    expect(reachOf('permissions:set', { ...at, setting: 'block' })).toBe('free');
  });

  it('lets opening another app leave the browser, and refusing it go through', () => {
    expect(reachOf('prompt:external', { id: 'p1', allow: true })).toBe('leaves');
    expect(reachOf('prompt:external', { id: 'p1', allow: false })).toBe('free');
  });

  it.each(['homepage', 'searchEngine', 'customSearchUrl', 'aiModel'] as const)(
    'vouches for any change of %s, whatever the value',
    (name) => {
      const values: Partial<Settings>[] = [
        { [name]: '' },
        { [name]: name === 'searchEngine' ? 'duckduckgo' : 'https://notes.example/' },
      ];
      for (const patch of values) {
        expect(reachOf('settings:set', patch), JSON.stringify(patch)).toBe('vouched');
      }
      // A key sent without a value still counts: it is read as present, not by its value.
      const present = { [name]: undefined } as Partial<Settings>;
      expect(reachOf('settings:set', present)).toBe('vouched');
    },
  );

  it('vouches for letting third-party cookies in, and not for blocking them', () => {
    expect(reachOf('settings:set', { blockThirdPartyCookies: false })).toBe('vouched');
    expect(reachOf('settings:set', { blockThirdPartyCookies: true })).toBe('free');
  });

  it.each(['onDeviceAi', 'translationCheck'] as const)(
    'vouches for turning %s on, and not for turning it off',
    (name) => {
      expect(reachOf('settings:set', { [name]: true })).toBe('vouched');
      expect(reachOf('settings:set', { [name]: false })).toBe('free');
    },
  );

  it('lets a setting outside the list go through, alone, and not beside one in it', () => {
    expect(reachOf('settings:set', {})).toBe('free');
    expect(reachOf('settings:set', { showHomeButton: false })).toBe('free');
    expect(reachOf('settings:set', { restoreTabs: true, showBookmarksBar: true })).toBe('free');
    expect(reachOf('settings:set', { showHomeButton: false, homepage: 'https://a.example/' })).toBe(
      'vouched',
    );
    expect(reachOf('settings:set', { restoreTabs: false, onDeviceAi: true })).toBe('vouched');
  });

  it('lets command:run through, and leaves a command’s class to the command runner', () => {
    // The runner checks `reachOfCommand` for every command, whoever pressed: classing the request too would
    // have main ask the person twice for one press.
    for (const id of ['app.quit', 'page.print', 'tab.new', 'control.stop'] as const) {
      expect(reachOf('command:run', { id }), id).toBe('free');
    }
    expect(reachOfCommand('app.quit')).toBe('vouched');
    expect(reachOfCommand('page.print')).toBe('leaves');
    expect(reachOfCommand('tab.new')).toBe('free');
  });
});

describe('reachOfCommand', () => {
  it.each([...COMMAND_IDS])('classes %s', (id) => {
    expect(Object.hasOwn(COMMAND_EXPECTED, id), `no class written for ${id}`).toBe(true);
    expect(reachOfCommand(id)).toBe(COMMAND_EXPECTED[id]);
  });

  it('lists every command of the table, and nothing else', () => {
    expect(Object.keys(COMMAND_EXPECTED).sort()).toEqual([...COMMAND_IDS].sort());
  });

  it('leaves Stop and the Extensions page free', () => {
    expect(reachOfCommand('control.stop')).toBe('free');
    expect(reachOfCommand('open.extensions')).toBe('free');
  });
});
