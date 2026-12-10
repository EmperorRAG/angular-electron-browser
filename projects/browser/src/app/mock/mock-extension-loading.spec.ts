import {
  type ExtensionItem,
  type ExtensionsState,
  LOADED_EXTENSIONS_MAX,
  NO_EXTENSIONS,
} from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { MOCK_PAGE_NOTES, mockLoad, mockRemove } from './mock-extension-loading';

/** An extension built into Oriel. */
const BUILT_IN: ExtensionItem = {
  ...MOCK_PAGE_NOTES,
  id: 'claude',
  name: 'Claude',
  origin: 'built-in',
  permissions: ['automation', 'interface', 'endpoint'],
  switches: [
    { name: 'interface', on: true },
    { name: 'every-site', on: false },
  ],
  action: null,
};

/** An extension loaded from a folder, by its id. */
const loaded = (id: string): ExtensionItem => ({ ...MOCK_PAGE_NOTES, id, name: id });

const state = (...items: ExtensionItem[]): ExtensionsState => ({ items, locked: null });

describe('the mock of loading extensions from a folder', () => {
  describe('in the mock bridge', () => {
    it('answers cancelled until it is told otherwise, and lists nothing new', async () => {
      const bridge = mockBridge();
      const before = bridge.slice('extensions');
      await expect(bridge.invoke('extensions:load')).resolves.toEqual({ kind: 'cancelled' });
      expect(bridge.slice('extensions')).toBe(before);
    });

    it('lists what it loaded, off, and removes it again', async () => {
      const bridge = mockBridge();
      bridge.answerLoad({ kind: 'loaded' });
      await expect(bridge.invoke('extensions:load')).resolves.toEqual({
        kind: 'loaded',
        id: MOCK_PAGE_NOTES.id,
        replaced: false,
      });
      expect(bridge.slice('extensions').items.at(-1)).toEqual(MOCK_PAGE_NOTES);
      await bridge.invoke('extensions:remove', { id: MOCK_PAGE_NOTES.id });
      expect(bridge.slice('extensions').items.some((each) => each.id === MOCK_PAGE_NOTES.id)).toBe(
        false,
      );
    });

    it('rejects a load when it is told to', async () => {
      const bridge = mockBridge();
      bridge.answerLoad({ kind: 'reject' });
      await expect(bridge.invoke('extensions:load')).rejects.toThrow();
    });
  });

  describe('mockLoad', () => {
    it('adds the extension it loaded, off with every switch off and no site, and says it replaced nothing', () => {
      const on: ExtensionItem = {
        ...loaded('helper'),
        permissions: ['automation', 'interface', 'storage'],
        enabled: true,
        status: { kind: 'running' },
        switches: [{ name: 'interface', on: true }],
        sites: 3,
      };
      const { state: after, result } = mockLoad(state(BUILT_IN), { kind: 'loaded', item: on });
      expect(result).toEqual({ kind: 'loaded', id: 'helper', replaced: false });
      expect(after.items).toEqual([
        BUILT_IN,
        {
          ...on,
          enabled: false,
          status: { kind: 'off' },
          switches: [
            { name: 'interface', on: false },
            { name: 'every-site', on: false },
          ],
          sites: 0,
        },
      ]);
    });

    it('lists no switch for an extension whose permissions show none', () => {
      const { state: after } = mockLoad(state(), {
        kind: 'loaded',
        item: { ...loaded('helper'), switches: [{ name: 'interface', on: true }] },
      });
      expect(after.items[0]?.switches).toEqual([]);
    });

    it('loads Page notes by default, and replaces it in its place, off, when it is loaded again', () => {
      const first = mockLoad(state(BUILT_IN), { kind: 'loaded' });
      expect(first.result).toEqual({ kind: 'loaded', id: 'page-notes', replaced: false });
      const running = state(
        { ...first.state.items[1], enabled: true, status: { kind: 'running' }, sites: 2 },
        BUILT_IN,
      );
      const second = mockLoad(running, {
        kind: 'loaded',
        item: { ...MOCK_PAGE_NOTES, version: '1.3.0' },
      });
      expect(second.result).toEqual({ kind: 'loaded', id: 'page-notes', replaced: true });
      expect(second.state.items).toEqual([{ ...MOCK_PAGE_NOTES, version: '1.3.0' }, BUILT_IN]);
    });

    it('refuses a new extension while as many are loaded as Oriel keeps, but replaces one of them', () => {
      const ids = Array.from({ length: LOADED_EXTENSIONS_MAX }, (_, index) => `loaded-${index}`);
      const full = state(BUILT_IN, ...ids.map(loaded));
      const refused = mockLoad(full, { kind: 'loaded' });
      expect(refused.result).toEqual({ kind: 'refused', reason: 'full' });
      expect(refused.state).toBe(full);
      const again = mockLoad(full, { kind: 'loaded', item: loaded('loaded-3') });
      expect(again.result).toEqual({ kind: 'loaded', id: 'loaded-3', replaced: true });
    });

    it('refuses an extension of a built-in one’s id', () => {
      const before = state(BUILT_IN);
      const { state: after, result } = mockLoad(before, {
        kind: 'loaded',
        item: { ...MOCK_PAGE_NOTES, id: BUILT_IN.id },
      });
      expect(result).toEqual({ kind: 'refused', reason: 'built-in' });
      expect(after).toBe(before);
    });

    it('answers a refusal as it was told, and lists nothing new', () => {
      const before = state(BUILT_IN);
      const { state: after, result } = mockLoad(before, { kind: 'refused', reason: 'manifest' });
      expect(result).toEqual({ kind: 'refused', reason: 'manifest' });
      expect(after).toBe(before);
    });

    it('answers cancelled, and lists nothing new', () => {
      const before = state(BUILT_IN);
      expect(mockLoad(before, { kind: 'cancelled' })).toEqual({
        state: before,
        result: { kind: 'cancelled' },
      });
    });

    for (const locked of ['private', 'controlled'] as const) {
      it(`rejects a load and a removal in a window that is ${locked}`, () => {
        const shut: ExtensionsState = { items: [BUILT_IN, MOCK_PAGE_NOTES], locked };
        expect(() => mockLoad(shut, { kind: 'loaded' })).toThrow(/^extensions:load: refused/);
        expect(() => mockLoad(shut, { kind: 'cancelled' })).toThrow(/^extensions:load: refused/);
        expect(() => mockRemove(shut, MOCK_PAGE_NOTES.id)).toThrow(/^extensions:remove: refused/);
      });
    }
  });

  describe('mockRemove', () => {
    it('takes out an extension loaded from a folder', () => {
      expect(mockRemove(state(BUILT_IN, MOCK_PAGE_NOTES), MOCK_PAGE_NOTES.id)).toEqual(
        state(BUILT_IN),
      );
    });

    it('rejects a built-in extension, and one it does not list', () => {
      expect(() => mockRemove(state(BUILT_IN), BUILT_IN.id)).toThrow(/^extensions:remove: refused/);
      expect(() => mockRemove({ ...NO_EXTENSIONS }, 'page-notes')).toThrow(
        /^extensions:remove: refused/,
      );
    });
  });
});
