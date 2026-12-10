import { describe, expect, it } from 'vitest';
import { bandRows, type ControlHolder, type ControlState, NO_CONTROL } from './control';

const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };
const HELPER: ControlHolder = { extensionId: 'helper', name: 'Helper' };

function held(tabs: ControlState['tabs'], window: ControlHolder | null = null): ControlState {
  return { tabs, window, stopped: [] };
}

describe('bandRows', () => {
  it('has no row while nothing is controlled', () => {
    expect(bandRows(NO_CONTROL, 'tab-1')).toEqual([]);
    expect(bandRows(NO_CONTROL, null)).toEqual([]);
  });

  it('says that a tab an extension opened is controlled', () => {
    const control = held({ 'tab-1': { holder: CLAUDE, how: 'opened', acting: false } });
    expect(bandRows(control, 'tab-1')).toEqual([{ kind: 'tab', holder: CLAUDE, tabId: 'tab-1' }]);
  });

  it('says the same words while the extension acts', () => {
    const control = held({ 'tab-1': { holder: CLAUDE, how: 'opened', acting: true } });
    expect(bandRows(control, 'tab-1')).toEqual([{ kind: 'tab', holder: CLAUDE, tabId: 'tab-1' }]);
  });

  it('says that the person handed a tab over', () => {
    const control = held({ 'tab-1': { holder: CLAUDE, how: 'handed', acting: true } });
    expect(bandRows(control, 'tab-1')).toEqual([
      { kind: 'handed', holder: CLAUDE, tabId: 'tab-1' },
    ]);
  });

  it('says that the window is controlled, alone', () => {
    expect(bandRows(held({}, CLAUDE), 'tab-1')).toEqual([{ kind: 'window', holder: CLAUDE }]);
    expect(bandRows(held({}, CLAUDE), null)).toEqual([{ kind: 'window', holder: CLAUDE }]);
  });

  it('has one row for the window and a tab of the same extension: one Stop says it all', () => {
    const control = held({ 'tab-1': { holder: CLAUDE, how: 'opened', acting: false } }, CLAUDE);
    expect(bandRows(control, 'tab-1')).toEqual([{ kind: 'window', holder: CLAUDE }]);
  });

  it('has two rows for the window and a tab of another extension, the window first', () => {
    const control = held({ 'tab-1': { holder: HELPER, how: 'opened', acting: false } }, CLAUDE);
    expect(bandRows(control, 'tab-1')).toEqual([
      { kind: 'window', holder: CLAUDE },
      { kind: 'tab', holder: HELPER, tabId: 'tab-1' },
    ]);
  });

  it('keeps a handed tab’s row beside the window of the same extension: it carries Take back', () => {
    const control = held({ 'tab-1': { holder: CLAUDE, how: 'handed', acting: false } }, CLAUDE);
    expect(bandRows(control, 'tab-1')).toEqual([
      { kind: 'window', holder: CLAUDE },
      { kind: 'handed', holder: CLAUDE, tabId: 'tab-1' },
    ]);
  });

  it('has no tab row for a tab that is not on show', () => {
    const control = held({ 'tab-2': { holder: CLAUDE, how: 'opened', acting: false } });
    expect(bandRows(control, 'tab-1')).toEqual([]);
    expect(bandRows(control, null)).toEqual([]);
    expect(
      bandRows(
        held({ 'tab-2': { holder: HELPER, how: 'handed', acting: false } }, CLAUDE),
        'tab-1',
      ),
    ).toEqual([{ kind: 'window', holder: CLAUDE }]);
  });

  it('reads nothing for a tab id that names something of every object', () => {
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(bandRows(NO_CONTROL, id), id).toEqual([]);
    }
    // A tab id that is such a name, and held for real, is read as any other.
    const tabs = JSON.parse(
      '{"__proto__":{"holder":{"extensionId":"claude","name":"Claude"},"how":"opened","acting":false}}',
    ) as ControlState['tabs'];
    expect(bandRows(held(tabs), '__proto__')).toEqual([
      { kind: 'tab', holder: CLAUDE, tabId: '__proto__' },
    ]);
  });
});
