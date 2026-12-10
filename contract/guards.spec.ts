import { describe, expect, it } from 'vitest';
import { INVOKE_CHANNELS, type InvokeArg, type InvokeChannel } from './channels';
import { fitText, INVOKE_GUARDS, MAX_IDS, MAX_TEXT_LENGTH, MAX_URL_LENGTH } from './guards';

// One valid argument per channel. The type makes each sample follow the contract, so a guard that refuses
// its sample has drifted from the type it guards.
const SAMPLES: { readonly [K in InvokeChannel]: readonly InvokeArg<K>[] } = {
  'state:get': [undefined],
  'ui:ready': [undefined],
  'app:info': [undefined],
  'layout:insets': [{ top: 109.5, right: 0, bottom: 0, left: 0 }],
  'layout:overlay': [{ open: true }, { open: true, modal: true }],
  'layout:drawn': [{ change: 0 }, { change: 7 }],
  'focus:page': [undefined],
  'tab:new': [undefined, {}, { url: 'https://example.com/', background: true, afterId: 'tab-1' }],
  'tab:close': [{ id: 'tab-1' }],
  'tab:activate': [{ id: 'tab-1' }],
  'tab:move': [{ id: 'tab-1', toIndex: 2 }],
  'tab:pin': [{ id: 'tab-1', pinned: true }],
  'tab:mute': [{ id: 'tab-1', muted: false }],
  'tab:duplicate': [{ id: 'tab-1' }],
  'tab:reopen': [undefined],
  'nav:go': [
    { id: 'tab-1', url: 'https://example.com/' },
    { id: 'tab-1', url: 'https://example.com/', typed: true },
  ],
  'nav:back': [{ id: 'tab-1' }],
  'nav:forward': [{ id: 'tab-1' }],
  'nav:reload': [{ id: 'tab-1' }],
  'nav:stop': [{ id: 'tab-1' }],
  'nav:proceed': [{ id: 'tab-1', failedUrl: 'https://tides.example/' }],
  'find:open': [{ id: 'tab-1' }],
  'find:query': [
    { id: 'tab-1', query: 'tide' },
    { id: 'tab-1', query: '' },
  ],
  'find:step': [{ id: 'tab-1', forward: false }],
  'find:close': [{ id: 'tab-1' }],
  'popup:open': [{ id: 'tab-1' }],
  'translation:translate': [
    { id: 'tab-1', from: 'de' },
    { id: 'tab-1', from: 'ja' },
  ],
  'translation:show-original': [{ id: 'tab-1' }],
  'pictures:translate': [
    { id: 'tab-1', from: 'ja' },
    { id: 'tab-1', from: 'de' },
  ],
  'bookmarks:add': [
    { title: 'Tide times', url: 'https://tides.example/' },
    { title: '', url: 'https://tides.example/', parentId: 'b1', index: 0 },
  ],
  'bookmarks:add-folder': [{ title: 'Reading' }, { title: 'Reading', parentId: 'b1', index: 3 }],
  'bookmarks:update': [{ id: 'b1' }, { id: 'b1', title: 'Tides', url: 'https://tides.example/' }],
  'bookmarks:move': [
    { id: 'b1', parentId: null, index: 0 },
    { id: 'b1', parentId: 'f1', index: 2 },
  ],
  'bookmarks:remove': [{ id: 'b1' }],
  'bookmarks:undo-remove': [{ id: 'bm-1' }],
  'downloads:pause': [{ id: 'd1' }],
  'downloads:resume': [{ id: 'd1' }],
  'downloads:cancel': [{ id: 'd1' }],
  'downloads:retry': [{ id: 'd1' }],
  'downloads:open': [{ id: 'd1' }],
  'downloads:show': [{ id: 'd1' }],
  'downloads:remove': [{ id: 'd1' }],
  'downloads:clear': [undefined],
  'prompt:permission': [{ id: 'p1', allow: true, remember: false }],
  'prompt:sign-in': [{ id: 'p1', username: 'oriel', password: '' }],
  'prompt:external': [{ id: 'p1', allow: false }],
  'prompt:cancel': [{ id: 'p1' }],
  'permissions:set': [
    { origin: 'https://meet.example', permission: 'camera', setting: 'ask' },
    { origin: 'https://notes.example', permission: 'language-model', setting: 'allow' },
  ],
  'permissions:clear': [undefined, {}, { origin: 'https://meet.example' }],
  'site:clear-data': [{ origin: 'https://meet.example' }],
  'settings:set': [
    {},
    { homepage: 'https://notes.example/', restoreTabs: false },
    { onDeviceAi: true },
    { aiModel: 'gemma-4-e2b' },
    { aiModel: '' },
    { translationOffer: false, translationCheck: true },
  ],
  'settings:reset': [undefined],
  'history:query': [
    { text: '', limit: 50 },
    { text: 'tide', after: { visitedAt: 1_780_000_000_000, id: '4217' }, limit: 200 },
  ],
  'history:remove': [{ ids: [] }, { ids: ['v1', 'v2'] }],
  'history:index': [undefined],
  'data:clear': [{ range: 'hour', history: true, cookies: false, cache: true, downloads: false }],
  'ai:download': [{ id: 'gemma-4-e4b' }],
  'ai:cancel': [{ id: 'gemma-4-e4b' }],
  'ai:remove': [{ id: 'own-3f9c1e' }],
  'ai:restart': [{ id: 'gemma-4-e4b' }],
  'ai:add-file': [undefined],
  'languages:download': [{ from: 'de' }],
  'languages:cancel': [{ from: 'ja' }],
  'languages:remove': [{ from: 'de' }],
  'languages:always': [
    { from: 'de', always: true },
    { from: 'ja', always: false },
  ],
  'readers:download': [{ from: 'ja' }],
  'readers:cancel': [{ from: 'ja' }],
  'readers:remove': [{ from: 'ja' }],
  'licences:list': [undefined],
  'licences:text': [{ id: 'engine-12' }],
  'licences:credits': [undefined],
  'command:run': [{ id: 'tab.new' }],
  'extensions:enable': [
    { id: 'claude', on: true },
    { id: 'claude', on: false },
  ],
  'extensions:switch': [
    { id: 'claude', name: 'interface', on: true },
    { id: 'claude', name: 'every-site', on: false },
  ],
  'extensions:forget-sites': [{ id: 'claude' }],
  'extensions:restart': [{ id: 'claude' }],
  'extensions:command': [{ id: 'claude', command: 'open' }],
  'extensions:load': [undefined],
  'extensions:remove': [{ id: 'notes' }],
  'control:stop': [undefined, {}, { extensionId: 'claude' }],
  'control:take-back': [{ tabId: 'tab-1' }],
  'control:hand-over': [{ tabId: 'tab-1', extensionId: 'claude' }],
  'control:allow-again': [{ extensionId: 'claude' }],
};

describe('INVOKE_GUARDS', () => {
  it('has a guard for every channel', () => {
    expect(Object.keys(INVOKE_GUARDS).sort()).toEqual([...INVOKE_CHANNELS].sort());
  });

  it.each(INVOKE_CHANNELS)('%s accepts what the window UI sends', (channel) => {
    for (const sample of SAMPLES[channel]) {
      expect(INVOKE_GUARDS[channel](sample), JSON.stringify(sample)).toBe(true);
    }
  });

  it.each(INVOKE_CHANNELS)('%s refuses an extra key and the wrong kind of value', (channel) => {
    const guard = INVOKE_GUARDS[channel];
    expect(guard(null)).toBe(false);
    expect(guard(7)).toBe(false);
    expect(guard(['tab-1'])).toBe(false);
    for (const sample of SAMPLES[channel]) {
      if (sample !== undefined) {
        expect(guard({ ...sample, path: '/etc/passwd' }), JSON.stringify(sample)).toBe(false);
      }
    }
  });

  it('refuses values out of range', () => {
    const refused: readonly [InvokeChannel, unknown][] = [
      ['state:get', {}],
      ['layout:insets', { top: -1, right: 0, bottom: 0, left: 0 }],
      ['layout:insets', { top: Number.NaN, right: 0, bottom: 0, left: 0 }],
      ['layout:insets', { top: 1, right: 0, bottom: 0 }],
      ['layout:overlay', { open: 'yes' }],
      ['layout:overlay', { open: true, modal: 1 }],
      ['layout:drawn', {}],
      ['layout:drawn', { change: -1 }],
      ['layout:drawn', { change: 1.5 }],
      ['layout:drawn', { change: '1' }],
      ['layout:drawn', { change: Number.MAX_SAFE_INTEGER + 1 }],
      ['layout:drawn', { change: 1, as: 'notice' }],
      ['tab:new', { url: 7 }],
      ['tab:new', { url: '' }],
      ['tab:close', { id: '' }],
      ['tab:close', { id: 'x'.repeat(65) }],
      ['tab:move', { id: 'tab-1', toIndex: 1.5 }],
      ['tab:move', { id: 'tab-1', toIndex: -1 }],
      ['tab:pin', { id: 'tab-1' }],
      ['nav:go', { id: 'tab-1', url: 'x'.repeat(MAX_URL_LENGTH + 1) }],
      ['nav:go', { id: 'tab-1', url: 'https://example.com/', typed: 'yes' }],
      ['nav:proceed', { id: 'tab-1' }],
      ['nav:proceed', { id: 'tab-1', failedUrl: '' }],
      ['find:query', { id: 'tab-1', query: 'x'.repeat(MAX_TEXT_LENGTH + 1) }],
      ['bookmarks:add', { title: 'No address' }],
      ['bookmarks:move', { id: 'b1', index: 0 }],
      ['bookmarks:move', { id: 'b1', parentId: '', index: 0 }],
      ['bookmarks:undo-remove', undefined],
      ['bookmarks:undo-remove', { id: '' }],
      ['prompt:permission', { id: 'p1', allow: 'yes', remember: false }],
      ['permissions:set', { origin: 'https://meet.example', permission: 'usb', setting: 'allow' }],
      ['permissions:set', { origin: 'https://meet.example', permission: 'camera', setting: 'x' }],
      ['settings:set', { homepage: 7 }],
      ['settings:set', { theme: 'dark' }],
      ['settings:set', { restoreTabs: 'yes' }],
      ['settings:set', { onDeviceAi: 1 }],
      ['settings:set', { aiModel: 7 }],
      ['settings:set', { aiModel: null }],
      ['settings:set', { translationOffer: 'no' }],
      ['settings:set', { translationCheck: 1 }],
      ['history:query', { text: '', limit: 0 }],
      ['history:query', { text: '', limit: 201 }],
      ['history:query', { text: '', after: { visitedAt: Infinity, id: '1' }, limit: 10 }],
      ['history:query', { text: '', after: { visitedAt: 1_780_000_000_000 }, limit: 10 }],
      ['history:query', { text: '', after: 1_780_000_000_000, limit: 10 }],
      ['history:query', { text: '', before: 1_780_000_000_000, limit: 10 }],
      ['history:remove', { ids: Array.from({ length: MAX_IDS + 1 }, () => 'v') }],
      ['history:remove', { ids: [7] }],
      ['data:clear', { range: 'year', history: true, cookies: true, cache: true, downloads: true }],
      ['data:clear', { range: 'all', history: true }],
      ['ai:download', undefined],
      ['ai:download', {}],
      ['ai:download', { id: '' }],
      ['ai:download', { id: 7 }],
      ['ai:download', { id: 'gemma-4-e4b', url: 'https://models.example/any.gguf' }],
      ['ai:download', { url: 'https://models.example/any.gguf' }],
      ['ai:cancel', undefined],
      ['ai:cancel', { id: 'x'.repeat(65) }],
      ['ai:remove', undefined],
      ['ai:remove', 'gemma-4-e4b'],
      ['ai:restart', undefined],
      ['ai:restart', { id: ['gemma-4-e4b'] }],
      ['ai:add-file', { path: '/Users/someone/model.gguf' }],
      ['ai:add-file', '/Users/someone/model.gguf'],
      ['ai:add-file', {}],
      ['translation:translate', { id: 'tab-1' }],
      ['translation:translate', { from: 'de' }],
      ['translation:translate', { id: '', from: 'de' }],
      ['translation:translate', { id: 'x'.repeat(65), from: 'de' }],
      ['translation:translate', { id: 'tab-1', from: 'DE' }],
      ['translation:translate', { id: 'tab-1', from: 'de-DE' }],
      ['translation:translate', { id: 'tab-1', from: 'd' }],
      ['translation:translate', { id: 'tab-1', from: 'deut' }],
      ['translation:translate', { id: 'tab-1', from: 7 }],
      ['translation:translate', { id: 'tab-1', from: 'de', to: 'en' }],
      ['translation:show-original', undefined],
      ['translation:show-original', { id: '' }],
      ['translation:show-original', { id: 'tab-1', from: 'de' }],
      ['languages:download', undefined],
      ['languages:download', {}],
      ['languages:download', { from: '' }],
      ['languages:download', { from: 'German' }],
      ['languages:download', { from: 'de', url: 'https://files.example/de.bin' }],
      ['languages:download', { id: 'de' }],
      ['languages:cancel', { from: 'zh-Hant' }],
      ['languages:cancel', 'de'],
      ['languages:remove', { from: '../de' }],
      ['languages:remove', { from: ['de'] }],
      ['languages:always', { from: 'de' }],
      ['languages:always', { from: 'de', always: 'yes' }],
      ['languages:always', { from: 'de', always: 1 }],
      ['languages:always', { from: 'EN', always: true }],
      ['languages:always', { always: true }],
      ['pictures:translate', undefined],
      ['pictures:translate', { id: 'tab-1' }],
      ['pictures:translate', { from: 'ja' }],
      ['pictures:translate', { id: '', from: 'ja' }],
      ['pictures:translate', { id: 'x'.repeat(65), from: 'ja' }],
      ['pictures:translate', { id: 'tab-1', from: 'JA' }],
      ['pictures:translate', { id: 'tab-1', from: 'ja-JP' }],
      ['pictures:translate', { id: 'tab-1', from: 'j' }],
      ['pictures:translate', { id: 'tab-1', from: 'japa' }],
      ['pictures:translate', { id: 'tab-1', from: 7 }],
      ['pictures:translate', { id: 7, from: 'ja' }],
      ['pictures:translate', { id: 'tab-1', from: 'ja', to: 'en' }],
      ['pictures:translate', { id: 'tab-1', from: 'ja', url: 'https://pictures.example/a.png' }],
      ['readers:download', undefined],
      ['readers:download', {}],
      ['readers:download', { from: '' }],
      ['readers:download', { from: 'Japanese' }],
      ['readers:download', { from: 'ja', url: 'https://huggingface.co/x/resolve/y/z.onnx' }],
      ['readers:download', { id: 'ja' }],
      ['readers:cancel', { from: 'ja-JP' }],
      ['readers:cancel', 'ja'],
      ['readers:cancel', { from: null }],
      ['readers:remove', { from: '../ja' }],
      ['readers:remove', { from: ['ja'] }],
      ['readers:remove', { from: 'ja', part: 'detector' }],
      ['command:run', { id: 'format.disk' }],
      ['command:run', { id: 'toString' }],
      ['extensions:enable', { id: 'Claude', on: true }],
      ['extensions:enable', { id: 'c', on: true }],
      ['extensions:enable', { id: 'claude', on: 'yes' }],
      ['extensions:switch', { id: 'claude', name: 'storage', on: true }],
      ['extensions:command', { id: 'claude', command: 'Open' }],
      ['extensions:command', { id: 'claude', command: 'open', label: 'Open' }],
      ['control:stop', { extensionId: '' }],
      ['control:hand-over', { tabId: 'tab-1' }],
      ['control:allow-again', undefined],
    ];
    for (const [channel, value] of refused) {
      expect(INVOKE_GUARDS[channel](value), `${channel} ${JSON.stringify(value)}`).toBe(false);
    }
  });
});

describe('part C', () => {
  it('takes "Load from folder…" with no argument', () => {
    expect(INVOKE_GUARDS['extensions:load'](undefined)).toBe(true);
    expect(INVOKE_GUARDS['extensions:load']({})).toBe(false);
    expect(INVOKE_GUARDS['extensions:load'](null)).toBe(false);
  });

  it('takes Remove for an extension id alone', () => {
    expect(INVOKE_GUARDS['extensions:remove']({ id: 'notes' })).toBe(true);
    for (const value of [{ id: 'Notes' }, { id: 'a' }, { id: 'notes', extra: 1 }, {}, 'notes']) {
      expect(INVOKE_GUARDS['extensions:remove'](value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe('fitText', () => {
  it('leaves text that fits as it is', () => {
    expect(fitText('')).toBe('');
    expect(fitText('Tide tables')).toBe('Tide tables');
    expect(fitText('x'.repeat(MAX_TEXT_LENGTH))).toHaveLength(MAX_TEXT_LENGTH);
  });

  it('cuts longer text to what the guard for text takes', () => {
    const title = 'x'.repeat(5 * MAX_TEXT_LENGTH);
    const fitted = fitText(title);
    expect(fitted).toBe('x'.repeat(MAX_TEXT_LENGTH));
    expect(INVOKE_GUARDS['bookmarks:add']({ title: fitted, url: 'https://example.com/' })).toBe(
      true,
    );
    expect(INVOKE_GUARDS['bookmarks:add']({ title, url: 'https://example.com/' })).toBe(false);
  });

  it('never cuts inside a character', () => {
    // A wave is two UTF-16 units: an odd allowance cannot end between its halves.
    expect(fitText('\u{1F30A}'.repeat(10), 5)).toBe('\u{1F30A}'.repeat(2));
    // A family is one character to a person and eleven units: it stays whole or goes.
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
    expect(fitText(`ab${family}cd`, 6)).toBe('ab');
    expect(fitText(`ab${family}cd`, 13)).toBe(`ab${family}`);
    // A letter and the mark on it stay together.
    expect(fitText('e\u0301e\u0301e\u0301', 3)).toBe('e\u0301');
  });

  it('cuts by units when a single character is longer than the whole allowance', () => {
    const piled = `e${'\u0301'.repeat(40)}`;
    expect(fitText(piled, 8)).toBe(piled.slice(0, 8));
    // And still not between the halves of a code point.
    const wave = '\u{1F30A}' + '\u200D\u{1F30A}'.repeat(10);
    expect(fitText(wave, 4)).toBe('\u{1F30A}\u200D');
  });
});

describe('the guards of control', () => {
  const check = (channel: InvokeChannel, value: unknown) => INVOKE_GUARDS[channel](value);

  it('lets Stop name one extension, or none', () => {
    expect(check('control:stop', undefined)).toBe(true);
    expect(check('control:stop', {})).toBe(true);
    expect(check('control:stop', { extensionId: 'claude' })).toBe(true);
    expect(check('control:stop', { extensionId: 'my-helper-2' })).toBe(true);
  });

  it('refuses Stop with anything else', () => {
    for (const value of [
      null,
      0,
      'claude',
      [],
      { extensionId: 'claude', tabId: 'tab-1' },
      { extensionId: 7 },
      { extensionId: '' },
      { extensionId: 'Claude' },
      { extensionId: 'c' },
      { extensionId: '1claude' },
      { extensionId: 'claude_code' },
      { extensionId: `c${'a'.repeat(32)}` },
      { id: 'claude' },
    ]) {
      expect(check('control:stop', value), JSON.stringify(value)).toBe(false);
    }
  });

  it('takes a tab back by its id alone', () => {
    expect(check('control:take-back', { tabId: 'tab-1' })).toBe(true);
    for (const value of [
      undefined,
      {},
      { tabId: '' },
      { tabId: 4 },
      { tabId: 'x'.repeat(65) },
      { tabId: 'tab-1', extensionId: 'claude' },
      { id: 'tab-1' },
    ]) {
      expect(check('control:take-back', value), JSON.stringify(value)).toBe(false);
    }
  });

  it('hands a tab over to one extension', () => {
    expect(check('control:hand-over', { tabId: 'tab-1', extensionId: 'claude' })).toBe(true);
    for (const value of [
      undefined,
      {},
      { tabId: 'tab-1' },
      { extensionId: 'claude' },
      { tabId: 'tab-1', extensionId: 'Claude' },
      { tabId: 'tab-1', extensionId: 1 },
      { tabId: 1, extensionId: 'claude' },
      { tabId: '', extensionId: 'claude' },
      { tabId: 'tab-1', extensionId: 'claude', acting: true },
    ]) {
      expect(check('control:hand-over', value), JSON.stringify(value)).toBe(false);
    }
  });

  it('lets one stopped extension continue', () => {
    expect(check('control:allow-again', { extensionId: 'claude' })).toBe(true);
    for (const value of [
      undefined,
      {},
      { extensionId: 'claude!' },
      { extensionId: 42 },
      { extensionId: 'claude', name: 'Claude' },
      { id: 'claude' },
    ]) {
      expect(check('control:allow-again', value), JSON.stringify(value)).toBe(false);
    }
  });
});
