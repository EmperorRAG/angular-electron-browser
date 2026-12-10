import type { ControlHolder, ControlState, ExtensionItem } from '@oriel/contract';
import { NO_CONTROL, NO_EXTENSIONS } from '@oriel/contract';
import { createMockBridge, MOCK_CLAUDE, type MockBridge } from './mock-bridge';

const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };
const HELPER: ControlHolder = { extensionId: 'helper', name: 'Helper' };

function withControl(bridge: MockBridge, control: Partial<ControlState>): void {
  bridge.set('window', { ...bridge.slice('window'), control: { ...NO_CONTROL, ...control } });
}

const control = (bridge: MockBridge): ControlState => bridge.slice('window').control;

describe('the mock’s control of extensions', () => {
  it('starts with nothing controlled', () => {
    expect(control(createMockBridge())).toEqual(NO_CONTROL);
  });

  it('stops one extension: it is stopped, leaves the window, and its tabs are its no more', async () => {
    const bridge = createMockBridge({ urls: ['https://a.example/', 'https://b.example/'] });
    withControl(bridge, {
      window: CLAUDE,
      tabs: {
        'mock-1': { holder: CLAUDE, how: 'opened', acting: true },
        'mock-2': { holder: HELPER, how: 'handed', acting: false },
      },
    });
    await bridge.invoke('control:stop', { extensionId: 'claude' });
    expect(control(bridge)).toEqual({
      window: null,
      tabs: { 'mock-2': { holder: HELPER, how: 'handed', acting: false } },
      stopped: [CLAUDE],
    });
  });

  it('stops every extension when no one is named', async () => {
    const bridge = createMockBridge({ urls: ['https://a.example/', 'https://b.example/'] });
    withControl(bridge, {
      window: CLAUDE,
      tabs: {
        'mock-1': { holder: CLAUDE, how: 'opened', acting: true },
        'mock-2': { holder: HELPER, how: 'handed', acting: false },
      },
    });
    await bridge.invoke('control:stop', undefined);
    expect(control(bridge).window).toBeNull();
    expect(control(bridge).tabs).toEqual({});
    expect(control(bridge).stopped).toEqual([CLAUDE, HELPER]);
  });

  it('stops every extension for the command, from the band, the key or a menu', async () => {
    const bridge = createMockBridge();
    withControl(bridge, {
      window: CLAUDE,
      tabs: { 'mock-1': { holder: HELPER, how: 'opened', acting: false } },
    });
    await bridge.invoke('command:run', { id: 'control.stop' });
    expect(control(bridge)).toEqual({ window: null, tabs: {}, stopped: [CLAUDE, HELPER] });
  });

  it('stops, with no one named, every extension turned on that holds automation, though it holds nothing', async () => {
    // As main's `everyExtension`: Claude on and holding nothing is stopped too; one turned off, and one on
    // without `automation`, are not.
    const NOTES = {
      ...MOCK_CLAUDE,
      id: 'notes',
      name: 'Notes',
      enabled: true,
      permissions: ['interface'],
    } as const satisfies ExtensionItem;
    const OFF = { ...MOCK_CLAUDE, id: 'off', name: 'Off' } as const satisfies ExtensionItem;
    for (const stop of [
      (bridge: MockBridge) => bridge.invoke('control:stop', undefined),
      (bridge: MockBridge) => bridge.invoke('command:run', { id: 'control.stop' }),
    ]) {
      const bridge = createMockBridge({
        slices: {
          extensions: {
            ...NO_EXTENSIONS,
            items: [{ ...MOCK_CLAUDE, enabled: true, status: { kind: 'idle' } }, NOTES, OFF],
          },
        },
      });
      withControl(bridge, { tabs: { 'mock-1': { holder: HELPER, how: 'opened', acting: false } } });
      await stop(bridge);
      expect(control(bridge)).toEqual({ window: null, tabs: {}, stopped: [HELPER, CLAUDE] });
    }
  });

  it('takes a handed tab back', async () => {
    const bridge = createMockBridge({ urls: ['https://a.example/', 'https://b.example/'] });
    withControl(bridge, {
      tabs: {
        'mock-1': { holder: CLAUDE, how: 'handed', acting: false },
        'mock-2': { holder: CLAUDE, how: 'opened', acting: false },
      },
    });
    await bridge.invoke('control:take-back', { tabId: 'mock-1' });
    expect(control(bridge).tabs).toEqual({
      'mock-2': { holder: CLAUDE, how: 'opened', acting: false },
    });
  });

  it('hands a tab over under the name the extensions slice lists, else the id', async () => {
    const claude = { id: 'claude', name: 'Claude' } as ExtensionItem;
    const bridge = createMockBridge({
      urls: ['https://a.example/', 'https://b.example/'],
      slices: { extensions: { ...NO_EXTENSIONS, items: [claude] } },
    });
    await bridge.invoke('control:hand-over', { tabId: 'mock-1', extensionId: 'claude' });
    await bridge.invoke('control:hand-over', { tabId: 'mock-2', extensionId: 'helper' });
    expect(control(bridge).tabs).toEqual({
      'mock-1': { holder: CLAUDE, how: 'handed', acting: false },
      'mock-2': { holder: { extensionId: 'helper', name: 'helper' }, how: 'handed', acting: false },
    });
  });

  it('lets a stopped extension continue', async () => {
    const bridge = createMockBridge();
    withControl(bridge, { stopped: [CLAUDE, HELPER] });
    await bridge.invoke('control:allow-again', { extensionId: 'claude' });
    expect(control(bridge).stopped).toEqual([HELPER]);
  });

  it('publishes the window slice anew at each change', async () => {
    const bridge = createMockBridge();
    const revisions: number[] = [];
    bridge.on('state', (change) => {
      if (change.slice === 'window') {
        revisions.push(change.rev);
      }
    });
    await bridge.invoke('control:hand-over', { tabId: 'mock-1', extensionId: 'claude' });
    await bridge.invoke('control:take-back', { tabId: 'mock-1' });
    expect(revisions).toHaveLength(2);
  });

  describe('while an extension controls the window', () => {
    it('refuses what only the person may do, with main’s words', async () => {
      const bridge = createMockBridge();
      withControl(bridge, { window: CLAUDE });
      await expect(bridge.invoke('extensions:enable', { id: 'claude', on: true })).rejects.toThrow(
        'extensions:enable: refused, an extension controls this window',
      );
      await expect(bridge.invoke('ai:add-file', undefined)).rejects.toThrow(
        'ai:add-file: refused, an extension controls this window',
      );
      await expect(
        bridge.invoke('control:hand-over', { tabId: 'mock-1', extensionId: 'claude' }),
      ).rejects.toThrow('control:hand-over: refused, an extension controls this window');
      expect(control(bridge).tabs).toEqual({});
    });

    it('lets a vouched request through: the mock has no box to ask in', async () => {
      const bridge = createMockBridge();
      withControl(bridge, { window: CLAUDE });
      await expect(
        bridge.invoke('data:clear', {
          range: 'hour',
          history: true,
          cookies: false,
          cache: false,
          downloads: false,
        }),
      ).resolves.toBeUndefined();
    });

    it('never refuses Stop', async () => {
      const bridge = createMockBridge();
      withControl(bridge, { window: CLAUDE });
      await bridge.invoke('control:stop', { extensionId: 'claude' });
      expect(control(bridge).window).toBeNull();
    });
  });

  it('lets the person’s own requests through while no extension controls the window', async () => {
    const bridge = createMockBridge();
    bridge.set('ai', { ...bridge.slice('ai'), canAdd: true });
    // A tab under control is not the window: the window's own interface is still the person's alone.
    withControl(bridge, { tabs: { 'mock-1': { holder: CLAUDE, how: 'opened', acting: false } } });
    // The mock's Claude is off, and the person says yes to the question (`answerGrant`'s first answer).
    await expect(bridge.invoke('extensions:enable', { id: 'claude', on: true })).resolves.toBe(
      'done',
    );
    expect(bridge.slice('extensions').items.find((each) => each.id === 'claude')?.enabled).toBe(
      true,
    );
    await expect(bridge.invoke('ai:add-file', undefined)).resolves.toEqual({ kind: 'cancelled' });
  });
});
