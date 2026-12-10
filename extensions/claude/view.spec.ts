import { describe, expect, it } from 'vitest';
import { viewOf } from './view';

describe('viewOf', () => {
  it('says no program is connected, muted and without a badge', () => {
    expect(viewOf([])).toEqual({
      lines: [{ text: 'No program is connected.', tone: 'muted' }],
      buttons: [],
      badge: null,
    });
  });

  it('gives a line to each program, and the count as the badge', () => {
    expect(viewOf([{ name: 'Claude Code', version: '2.1.0' }])).toEqual({
      lines: [{ text: 'Claude Code 2.1.0 is connected.', tone: 'normal' }],
      buttons: [],
      badge: '1',
    });
  });

  it('holds a line to 200 characters, one line, without controls', () => {
    const view = viewOf([{ name: `a‮\n${'b'.repeat(300)}`, version: '1' }]);
    const text = view.lines[0]?.text ?? '';
    expect(text.length).toBe(200);
    expect(text).not.toMatch(/[\n‮]/);
  });
});
