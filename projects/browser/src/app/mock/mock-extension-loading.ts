/**
 * "Load from folder…" and Remove as the main process does them, for the mock bridge: pure functions of the
 * `extensions` slice. No folder is read and no dialog opens here, so whoever drives the mock says how the person
 * answers main's dialog (`MockLoad`); a Remove is always confirmed in main's box.
 */
import {
  type ExtensionItem,
  type ExtensionLoadRefusal,
  type ExtensionLoadResult,
  type ExtensionsState,
  LOADED_EXTENSIONS_MAX,
} from '@oriel/contract';

/**
 * How the next "Load from folder…" goes:
 * - `loaded`: the person picked a folder that main loaded, `item` (by default `MOCK_PAGE_NOTES`);
 * - `cancelled`: they closed the dialog;
 * - `refused`: main would not load what they picked, for `reason`;
 * - `reject`: the request itself fails, as IPC does when main throws.
 */
export type MockLoad =
  | { readonly kind: 'loaded'; readonly item?: ExtensionItem }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'refused'; readonly reason: ExtensionLoadRefusal }
  | { readonly kind: 'reject' };

/** "Page notes", loaded from a folder: off, `storage` only, a view of two lines, two buttons and the badge "2". */
export const MOCK_PAGE_NOTES: ExtensionItem = {
  id: 'page-notes',
  name: 'Page notes',
  version: '1.2.0',
  author: 'Ada Example',
  description: 'Keeps a note for each page you write one for.',
  origin: 'folder',
  permissions: ['storage'],
  enabled: false,
  switches: [],
  sites: 0,
  status: { kind: 'off' },
  action: {
    title: 'Page notes',
    icon: 'description',
    view: {
      lines: [
        { text: 'Two notes on this computer.', tone: 'normal' },
        { text: 'None for this page yet.', tone: 'muted' },
      ],
      buttons: [
        { command: 'new-note', label: 'New note' },
        { command: 'show-notes', label: 'Show notes' },
      ],
      badge: '2',
    },
  },
};

/**
 * An extension as main lists it once it was loaded, new or replacing one: off, nothing granted, no switch on and
 * no site. Its switches are the ones its permissions show (`interface` for `interface`, `every-site` for
 * `automation`), each off.
 */
function turnedOff(item: ExtensionItem): ExtensionItem {
  const switches: ExtensionItem['switches'][number][] = [];
  if (item.permissions.includes('interface')) {
    switches.push({ name: 'interface', on: false });
  }
  if (item.permissions.includes('automation')) {
    switches.push({ name: 'every-site', on: false });
  }
  return {
    ...item,
    origin: 'folder',
    enabled: false,
    status: { kind: 'off' },
    switches,
    sites: 0,
  };
}

/** Main refuses unheard what a window that may change nothing asks. */
function unlocked(state: ExtensionsState, channel: string): void {
  if (state.locked !== null) {
    throw new Error(`${channel}: refused, this window may change no extension (${state.locked})`);
  }
}

/**
 * What became of a press of "Load from folder…", and the slice after it, as main has them. A loaded extension is
 * off; one of an id already loaded from a folder is replaced in its place and turned off; a new one while
 * `LOADED_EXTENSIONS_MAX` are loaded is refused (`full`), and one of a built-in extension's id too (`built-in`).
 */
export function mockLoad(
  state: ExtensionsState,
  answer: MockLoad,
): { readonly state: ExtensionsState; readonly result: ExtensionLoadResult } {
  unlocked(state, 'extensions:load');
  switch (answer.kind) {
    case 'reject':
      throw new Error('extensions:load: failed');
    case 'cancelled':
    case 'refused':
      return { state, result: answer };
    case 'loaded':
      break;
  }
  const item = turnedOff(answer.item ?? MOCK_PAGE_NOTES);
  const refused = (reason: ExtensionLoadRefusal) =>
    ({ state, result: { kind: 'refused', reason } }) as const;
  const old = state.items.find((each) => each.id === item.id);
  if (old?.origin === 'built-in') {
    return refused('built-in');
  }
  if (old) {
    return {
      state: { ...state, items: state.items.map((each) => (each.id === item.id ? item : each)) },
      result: { kind: 'loaded', id: item.id, replaced: true },
    };
  }
  if (state.items.filter((each) => each.origin === 'folder').length >= LOADED_EXTENSIONS_MAX) {
    return refused('full');
  }
  return {
    state: { ...state, items: [...state.items, item] },
    result: { kind: 'loaded', id: item.id, replaced: false },
  };
}

/** The slice once the extension of `id`, loaded from a folder, was removed. Anything else main rejects. */
export function mockRemove(state: ExtensionsState, id: string): ExtensionsState {
  unlocked(state, 'extensions:remove');
  const item = state.items.find((each) => each.id === id);
  if (item?.origin !== 'folder') {
    throw new Error(`extensions:remove: refused, ${id} is not an extension loaded from a folder`);
  }
  return { ...state, items: state.items.filter((each) => each.id !== id) };
}
