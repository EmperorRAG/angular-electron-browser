import { describe, expect, it } from 'vitest';
import type { KeyInput } from './key-match';
import { createReservedMatcher } from './shortcuts';

type Modifier = 'shift' | 'control' | 'alt' | 'meta';
const press = (key: string, code: string, ...held: readonly Modifier[]): KeyInput => ({
  type: 'keyDown',
  key,
  code,
  shift: held.includes('shift'),
  control: held.includes('control'),
  alt: held.includes('alt'),
  meta: held.includes('meta'),
});

describe('createReservedMatcher', () => {
  it('knows the reserved shortcuts of Windows and Linux', () => {
    for (const platform of ['windows', 'linux'] as const) {
      const match = createReservedMatcher(platform);
      expect(match(press('t', 'KeyT', 'control'))).toBe('tab.new');
      expect(match(press('w', 'KeyW', 'control'))).toBe('tab.close');
      expect(match(press('l', 'KeyL', 'control'))).toBe('address.focus');
      expect(match(press('d', 'KeyD', 'alt'))).toBe('address.focus');
      expect(match(press('F6', 'F6'))).toBe('pane.next');
      expect(match(press('F6', 'F6', 'shift'))).toBe('pane.previous');
      expect(match(press('3', 'Digit3', 'control'))).toBe('tab.select3');
      expect(match(press('Tab', 'Tab', 'control', 'shift'))).toBe('tab.previous');
    }
  });

  it('reads Mod as Command on macOS', () => {
    const match = createReservedMatcher('mac');
    expect(match(press('t', 'KeyT', 'meta'))).toBe('tab.new');
    expect(match(press('t', 'KeyT', 'control'))).toBeUndefined();
    expect(match(press('9', 'Digit9', 'meta'))).toBe('tab.selectLast');
  });

  it('knows the way out of the browser where it has a shortcut: not on Windows', () => {
    expect(createReservedMatcher('mac')(press('q', 'KeyQ', 'meta'))).toBe('app.quit');
    expect(createReservedMatcher('linux')(press('q', 'KeyQ', 'control'))).toBe('app.quit');
    // Control+Q on macOS and Command+Q elsewhere are no shortcut of the browser's.
    expect(createReservedMatcher('mac')(press('q', 'KeyQ', 'control'))).toBeUndefined();
    expect(createReservedMatcher('linux')(press('q', 'KeyQ', 'meta'))).toBeUndefined();
    // Windows gives the page the key: there a browser ends with its last window.
    const windows = createReservedMatcher('windows');
    expect(windows(press('q', 'KeyQ', 'control'))).toBeUndefined();
    expect(windows(press('q', 'KeyQ', 'meta'))).toBeUndefined();
    expect(windows(press('q', 'KeyQ'))).toBeUndefined();
  });

  it('leaves everything else to the page: reload, find, plain typing', () => {
    const match = createReservedMatcher('linux');
    expect(match(press('r', 'KeyR', 'control'))).toBeUndefined();
    expect(match(press('f', 'KeyF', 'control'))).toBeUndefined();
    expect(match(press('t', 'KeyT'))).toBeUndefined();
    expect(match({ ...press('t', 'KeyT', 'control'), type: 'keyUp' })).toBeUndefined();
  });
});
