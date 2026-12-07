import { describe, expect, it } from 'vitest';
import { INVOKE_CHANNELS } from './channels';
import { INVOKE_GUARDS, MAX_URL_LENGTH } from './guards';

describe('INVOKE_GUARDS', () => {
  it('has a guard for every channel', () => {
    expect(Object.keys(INVOKE_GUARDS).sort()).toEqual([...INVOKE_CHANNELS].sort());
  });

  it('accepts what the window UI sends', () => {
    expect(INVOKE_GUARDS['state:get'](undefined)).toBe(true);
    expect(INVOKE_GUARDS['layout:insets']({ top: 109.5, right: 0, bottom: 0, left: 0 })).toBe(true);
    expect(INVOKE_GUARDS['layout:overlay']({ open: true })).toBe(true);
    expect(INVOKE_GUARDS['tab:new'](undefined)).toBe(true);
    expect(INVOKE_GUARDS['tab:new']({ url: 'https://example.com/', background: true })).toBe(true);
    expect(INVOKE_GUARDS['tab:close']({ id: 'tab-1' })).toBe(true);
    expect(INVOKE_GUARDS['tab:move']({ id: 'tab-1', toIndex: 2 })).toBe(true);
    expect(INVOKE_GUARDS['nav:go']({ id: 'tab-1', url: 'https://example.com/' })).toBe(true);
    expect(INVOKE_GUARDS['command:run']({ id: 'tab.new' })).toBe(true);
  });

  it('refuses the wrong shape, extra keys and values out of range', () => {
    expect(INVOKE_GUARDS['state:get']({})).toBe(false);
    expect(INVOKE_GUARDS['layout:insets']({ top: -1, right: 0, bottom: 0, left: 0 })).toBe(false);
    expect(INVOKE_GUARDS['layout:insets']({ top: Number.NaN, right: 0, bottom: 0, left: 0 })).toBe(
      false,
    );
    expect(INVOKE_GUARDS['layout:insets']({ top: 1, right: 0, bottom: 0 })).toBe(false);
    expect(INVOKE_GUARDS['layout:overlay']({ open: 'yes' })).toBe(false);
    expect(INVOKE_GUARDS['tab:new']({ url: 7 })).toBe(false);
    expect(INVOKE_GUARDS['tab:new']({ url: 'https://example.com/', path: '/etc/passwd' })).toBe(
      false,
    );
    expect(INVOKE_GUARDS['tab:close']({ id: '' })).toBe(false);
    expect(INVOKE_GUARDS['tab:close'](['tab-1'])).toBe(false);
    expect(INVOKE_GUARDS['tab:close'](null)).toBe(false);
    expect(INVOKE_GUARDS['tab:move']({ id: 'tab-1', toIndex: 1.5 })).toBe(false);
    expect(INVOKE_GUARDS['nav:go']({ id: 'tab-1', url: 'x'.repeat(MAX_URL_LENGTH + 1) })).toBe(
      false,
    );
    expect(INVOKE_GUARDS['command:run']({ id: 'format.disk' })).toBe(false);
    expect(INVOKE_GUARDS['command:run']({ id: 'toString' })).toBe(false);
  });
});
