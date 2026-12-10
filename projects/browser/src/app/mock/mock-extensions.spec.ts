import type { ExtensionItem, ExtensionsState } from '@oriel/contract';
import {
  createMockBridge,
  MOCK_CLAUDE,
  MOCK_EXTENSIONS,
  type MockBridge,
  type MockOptions,
} from './mock-bridge';

const OTHER: ExtensionItem = {
  ...MOCK_CLAUDE,
  id: 'reader',
  name: 'Reader',
  permissions: ['endpoint'],
  switches: [],
  action: null,
};

function bridgeWith(
  extensions: Partial<ExtensionsState> = {},
  options: MockOptions = {},
): MockBridge {
  return createMockBridge({
    ...options,
    slices: { ...options.slices, extensions: { ...MOCK_EXTENSIONS, ...extensions } },
  });
}

const claudeOf = (bridge: MockBridge): ExtensionItem | undefined =>
  bridge.slice('extensions').items.find((item) => item.id === 'claude');

const CLAUDE_ON: ExtensionItem = { ...MOCK_CLAUDE, enabled: true, status: { kind: 'idle' } };

describe('the mock main process’s extensions', () => {
  it('lists Claude, built in and off, with both of its switches off and no site', () => {
    const bridge = createMockBridge();

    expect(bridge.slice('extensions')).toEqual({ items: [MOCK_CLAUDE], locked: null });
    expect(MOCK_EXTENSIONS).toEqual({ items: [MOCK_CLAUDE], locked: null });
    expect(MOCK_CLAUDE).toEqual({
      id: 'claude',
      name: 'Claude',
      version: '1.0.0',
      author: 'Oriel',
      description:
        'Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic.',
      origin: 'built-in',
      permissions: ['automation', 'interface', 'endpoint'],
      enabled: false,
      switches: [
        { name: 'interface', on: false },
        { name: 'every-site', on: false },
      ],
      sites: 0,
      status: { kind: 'off' },
      action: { title: 'Claude', icon: 'neurology', view: { lines: [], buttons: [], badge: null } },
    });
  });

  it('locks a private window, as main publishes it there', () => {
    const bridge = createMockBridge({
      slices: { window: { ...createMockBridge().slice('window'), private: true } },
    });

    expect(bridge.slice('extensions').locked).toBe('private');
  });

  describe('extensions:enable', () => {
    it('turns one on when the person says yes, and it waits until it is needed', async () => {
      const bridge = createMockBridge();

      await expect(bridge.invoke('extensions:enable', { id: 'claude', on: true })).resolves.toBe(
        'done',
      );
      expect(claudeOf(bridge)).toEqual({ ...MOCK_CLAUDE, enabled: true, status: { kind: 'idle' } });
    });

    it('changes nothing when the person cancels', async () => {
      const bridge = createMockBridge();
      bridge.answerGrant('cancelled');

      await expect(bridge.invoke('extensions:enable', { id: 'claude', on: true })).resolves.toBe(
        'cancelled',
      );
      expect(claudeOf(bridge)).toEqual(MOCK_CLAUDE);
    });

    it('answers done for one that is on already, asking nothing', async () => {
      const bridge = bridgeWith({ items: [CLAUDE_ON] });
      bridge.answerGrant('cancelled');

      await expect(bridge.invoke('extensions:enable', { id: 'claude', on: true })).resolves.toBe(
        'done',
      );
      expect(claudeOf(bridge)).toEqual(CLAUDE_ON);
    });

    it('turns one off with its switches, keeping its sites, without a question', async () => {
      const bridge = bridgeWith({
        items: [
          {
            ...CLAUDE_ON,
            status: { kind: 'running' },
            sites: 3,
            switches: [
              { name: 'interface', on: true },
              { name: 'every-site', on: true },
            ],
          },
        ],
      });
      bridge.answerGrant('cancelled');

      await expect(bridge.invoke('extensions:enable', { id: 'claude', on: false })).resolves.toBe(
        'done',
      );
      expect(claudeOf(bridge)).toEqual({ ...MOCK_CLAUDE, sites: 3 });
    });

    it.each([
      { kind: 'stopped', deaths: 4 },
      { kind: 'broken', why: 'message' },
    ] as const)('keeps %j through off and on: that is no way round Start again', async (status) => {
      const bridge = bridgeWith({ items: [{ ...CLAUDE_ON, status }] });

      await bridge.invoke('extensions:enable', { id: 'claude', on: false });
      expect(claudeOf(bridge)?.status).toEqual({ kind: 'off' });
      await bridge.invoke('extensions:enable', { id: 'claude', on: true });
      expect(claudeOf(bridge)?.status).toEqual(status);

      // Start again clears it, and off and on then gives idle.
      await bridge.invoke('extensions:restart', { id: 'claude' });
      await bridge.invoke('extensions:enable', { id: 'claude', on: false });
      await bridge.invoke('extensions:enable', { id: 'claude', on: true });
      expect(claudeOf(bridge)?.status).toEqual({ kind: 'idle' });
    });

    it('keeps the status for a later yes when the person cancels turning it on', async () => {
      const bridge = bridgeWith({
        items: [{ ...CLAUDE_ON, status: { kind: 'stopped', deaths: 2 } }],
      });

      await bridge.invoke('extensions:enable', { id: 'claude', on: false });
      bridge.answerGrant('cancelled');
      await bridge.invoke('extensions:enable', { id: 'claude', on: true });
      expect(claudeOf(bridge)?.status).toEqual({ kind: 'off' });
      bridge.answerGrant('done');
      await bridge.invoke('extensions:enable', { id: 'claude', on: true });
      expect(claudeOf(bridge)?.status).toEqual({ kind: 'stopped', deaths: 2 });
    });

    it('refuses an id it does not list', async () => {
      await expect(
        createMockBridge().invoke('extensions:enable', { id: 'nobody', on: true }),
      ).rejects.toThrow();
    });
  });

  describe('extensions:switch', () => {
    it('cancels for an extension that is off', async () => {
      const bridge = createMockBridge();

      await expect(
        bridge.invoke('extensions:switch', { id: 'claude', name: 'interface', on: true }),
      ).resolves.toBe('cancelled');
      expect(claudeOf(bridge)).toEqual(MOCK_CLAUDE);
    });

    it('cancels for a switch the extension does not list', async () => {
      const bridge = bridgeWith({ items: [{ ...OTHER, enabled: true, status: { kind: 'idle' } }] });

      await expect(
        bridge.invoke('extensions:switch', { id: 'reader', name: 'every-site', on: true }),
      ).resolves.toBe('cancelled');
    });

    it('turns one on when the person says yes, and keeps it off when they cancel', async () => {
      const bridge = bridgeWith({ items: [CLAUDE_ON] });

      await expect(
        bridge.invoke('extensions:switch', { id: 'claude', name: 'every-site', on: true }),
      ).resolves.toBe('done');
      bridge.answerGrant('cancelled');
      await expect(
        bridge.invoke('extensions:switch', { id: 'claude', name: 'interface', on: true }),
      ).resolves.toBe('cancelled');

      expect(claudeOf(bridge)?.switches).toEqual([
        { name: 'interface', on: false },
        { name: 'every-site', on: true },
      ]);
    });

    it('turns one off without a question', async () => {
      const bridge = bridgeWith({
        items: [
          {
            ...CLAUDE_ON,
            switches: [
              { name: 'interface', on: true },
              { name: 'every-site', on: false },
            ],
          },
        ],
      });
      bridge.answerGrant('cancelled');

      await expect(
        bridge.invoke('extensions:switch', { id: 'claude', name: 'interface', on: false }),
      ).resolves.toBe('done');
      expect(claudeOf(bridge)?.switches).toEqual(MOCK_CLAUDE.switches);
    });

    it('refuses an id it does not list', async () => {
      await expect(
        createMockBridge().invoke('extensions:switch', {
          id: 'nobody',
          name: 'interface',
          on: true,
        }),
      ).rejects.toThrow();
    });
  });

  it('forgets the sites the person chose', async () => {
    const bridge = bridgeWith({ items: [{ ...CLAUDE_ON, sites: 5 }] });

    await bridge.invoke('extensions:forget-sites', { id: 'claude' });

    expect(claudeOf(bridge)).toEqual(CLAUDE_ON);
  });

  describe('extensions:restart', () => {
    it.each([
      { kind: 'stopped', deaths: 4 },
      { kind: 'broken', why: 'message' },
    ] as const)('starts one again from %j', async (status) => {
      const bridge = bridgeWith({ items: [{ ...CLAUDE_ON, status }] });

      await bridge.invoke('extensions:restart', { id: 'claude' });

      expect(claudeOf(bridge)?.status).toEqual({ kind: 'idle' });
    });

    it.each([{ kind: 'off' }, { kind: 'running' }, { kind: 'waiting' }] as const)(
      'leaves one alone that is %j',
      async (status) => {
        const bridge = bridgeWith({ items: [{ ...CLAUDE_ON, status }] });

        await bridge.invoke('extensions:restart', { id: 'claude' });

        expect(claudeOf(bridge)?.status).toEqual(status);
      },
    );
  });

  describe('extensions:command', () => {
    it('runs a command of one that is on', async () => {
      const bridge = bridgeWith({ items: [CLAUDE_ON] });

      await bridge.invoke('extensions:command', { id: 'claude', command: 'open' });

      expect(claudeOf(bridge)?.status).toEqual({ kind: 'running' });
    });

    it('does nothing for one that is off', async () => {
      const bridge = createMockBridge();

      await bridge.invoke('extensions:command', { id: 'claude', command: 'open' });

      expect(claudeOf(bridge)).toEqual(MOCK_CLAUDE);
    });

    it('goes through in a window an extension controls, as a person’s press there may', async () => {
      const bridge = bridgeWith({ items: [CLAUDE_ON], locked: 'controlled' });

      await bridge.invoke('extensions:command', { id: 'claude', command: 'open' });

      expect(claudeOf(bridge)?.status).toEqual({ kind: 'running' });
    });

    it('is refused in a private window', async () => {
      const bridge = createMockBridge({
        slices: { window: { ...createMockBridge().slice('window'), private: true } },
      });

      await expect(
        bridge.invoke('extensions:command', { id: 'claude', command: 'open' }),
      ).rejects.toThrow();
    });
  });

  describe.each(['private', 'controlled'] as const)(
    'in a window that is %s, changing nothing',
    (locked) => {
      function lockedBridge(): MockBridge {
        const window = { ...createMockBridge().slice('window'), private: locked === 'private' };
        return bridgeWith(
          {
            items: [{ ...CLAUDE_ON, status: { kind: 'stopped', deaths: 4 }, sites: 2 }],
            locked,
          },
          { slices: { window } },
        );
      }

      it.each([
        ['extensions:enable', { id: 'claude', on: false }],
        ['extensions:switch', { id: 'claude', name: 'interface', on: true }],
        ['extensions:forget-sites', { id: 'claude' }],
        ['extensions:restart', { id: 'claude' }],
      ] as const)('refuses %s', async (channel, arg) => {
        const bridge = lockedBridge();
        const before = bridge.slice('extensions');

        await expect(
          (bridge.invoke as (channel: string, arg: unknown) => Promise<unknown>)(channel, arg),
        ).rejects.toThrow();
        expect(bridge.slice('extensions')).toBe(before);
      });
    },
  );

  it('opens the Extensions page at its command, and goes back to it when it is open', async () => {
    const bridge = createMockBridge();

    await bridge.invoke('command:run', { id: 'open.extensions' });
    const { tabs, activeId } = bridge.slice('tabs');
    const page = tabs.find((tab) => tab.id === activeId);
    expect(page?.url).toBe('oriel://extensions/');
    expect(page?.content).toEqual({ kind: 'internal', page: 'extensions', path: '/' });

    await bridge.invoke('tab:activate', { id: 'mock-1' });
    await bridge.invoke('command:run', { id: 'open.extensions' });
    expect(bridge.slice('tabs').tabs).toHaveLength(tabs.length);
    expect(bridge.slice('tabs').activeId).toBe(activeId);
  });
});
