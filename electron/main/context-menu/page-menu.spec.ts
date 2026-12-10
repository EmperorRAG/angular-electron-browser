import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BaseWindow,
  ContextMenuParams,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron';
import { DEFAULT_SETTINGS, NO_PICTURES } from '@oriel/contract';
import { buildPageMenu, type PageMenuDeps, showPageMenu } from './page-menu';

const electron = vi.hoisted(() => ({
  popup: vi.fn(),
  buildFromTemplate: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: electron.buildFromTemplate },
  clipboard: { writeText: electron.writeText },
}));

const EDIT_FLAGS = {
  canUndo: true,
  canRedo: false,
  canCut: true,
  canCopy: true,
  canPaste: true,
  canSelectAll: true,
  canDelete: true,
  canEditRichly: false,
};

/** A right-click on the page itself, with nothing under the pointer. */
function params(changes: Partial<ContextMenuParams> = {}): ContextMenuParams {
  return {
    x: 10.4,
    y: 20.6,
    linkURL: '',
    mediaType: 'none',
    srcURL: '',
    hasImageContents: false,
    selectionText: '',
    isEditable: false,
    formControlType: 'none',
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: { ...EDIT_FLAGS, canUndo: false, canCut: false, canPaste: false },
    menuSourceType: 'mouse',
    frame: null,
    ...changes,
  } as unknown as ContextMenuParams;
}

const LINK = params({ linkURL: 'https://example.com/next' });
const IMAGE = params({
  mediaType: 'image',
  srcURL: 'https://example.com/cat.png',
  hasImageContents: true,
});
const SELECTION = params({ selectionText: 'a few words' });
const FIELD = params({
  isEditable: true,
  formControlType: 'input-text',
  selectionText: 'typed',
  editFlags: EDIT_FLAGS,
});

interface Fakes {
  readonly contents: WebContents & Record<string, ReturnType<typeof vi.fn> | unknown>;
  readonly deps: PageMenuDeps;
  readonly calls: {
    readonly focus: ReturnType<typeof vi.fn>;
    readonly undo: ReturnType<typeof vi.fn>;
    readonly redo: ReturnType<typeof vi.fn>;
    readonly selectAll: ReturnType<typeof vi.fn>;
    readonly openTab: ReturnType<typeof vi.fn>;
    readonly runCommand: ReturnType<typeof vi.fn>;
    readonly downloadURL: ReturnType<typeof vi.fn>;
    readonly print: ReturnType<typeof vi.fn>;
    readonly inspectElement: ReturnType<typeof vi.fn>;
    readonly copyImageAt: ReturnType<typeof vi.fn>;
  };
  destroyPage(): void;
  destroyWindow(): void;
  blurWindow(): void;
}

function fakes(overrides: Partial<PageMenuDeps> = {}): Fakes {
  let pageGone = false;
  let windowGone = false;
  let windowFocused = true;
  const calls = {
    focus: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    selectAll: vi.fn(),
    openTab: vi.fn(),
    runCommand: vi.fn(),
    downloadURL: vi.fn(),
    print: vi.fn(),
    inspectElement: vi.fn(),
    copyImageAt: vi.fn(),
  };
  const contents = {
    isDestroyed: () => pageGone,
    isFocused: () => false,
    focus: calls.focus,
    undo: calls.undo,
    redo: calls.redo,
    selectAll: calls.selectAll,
    downloadURL: calls.downloadURL,
    print: calls.print,
    inspectElement: calls.inspectElement,
    copyImageAt: calls.copyImageAt,
    replaceMisspelling: vi.fn(),
    session: { addWordToSpellCheckerDictionary: vi.fn() },
    navigationHistory: { canGoBack: () => true, canGoForward: () => false },
  } as unknown as Fakes['contents'];
  const base = {
    isDestroyed: () => windowGone,
    isFocused: () => windowFocused,
  } as unknown as BaseWindow;
  const deps: PageMenuDeps = {
    base,
    origin: { x: 100, y: 50 },
    settings: { get: () => DEFAULT_SETTINGS, subscribe: () => () => undefined },
    private: false,
    webPage: true,
    translation: 'translated',
    pictures: NO_PICTURES,
    runCommand: calls.runCommand,
    openTab: calls.openTab,
    openWindow: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    ...overrides,
  };
  return {
    contents,
    deps,
    calls,
    destroyPage: () => (pageGone = true),
    destroyWindow: () => (windowGone = true),
    blurWindow: () => (windowFocused = false),
  };
}

/** The template the last native menu was built from. */
function lastTemplate(): readonly MenuItemConstructorOptions[] {
  const template = electron.buildFromTemplate.mock.calls.at(-1)?.[0];
  if (!Array.isArray(template)) {
    throw new Error('No native menu was built.');
  }
  return template as readonly MenuItemConstructorOptions[];
}

function menuOf(fake: Fakes, click: ContextMenuParams) {
  const menu = buildPageMenu(fake.contents, click, fake.deps);
  if (menu === null) {
    throw new Error('No menu.');
  }
  return menu;
}

const NEVER_OFFERED = [
  'selection.copy',
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.pasteAsText',
  'link.copyAddress',
  'image.copy',
  'image.copyAddress',
  'spelling.add',
  'inspect',
  'link.openPrivateWindow',
  'page.print',
];

/** A right-click on a misspelled word in a field, with two suggestions. */
const MISSPELLED = params({
  isEditable: true,
  formControlType: 'input-text',
  misspelledWord: 'recieve',
  dictionarySuggestions: ['receive', 'relieve'],
  editFlags: EDIT_FLAGS,
});

beforeEach(() => {
  electron.popup.mockReset();
  electron.writeText.mockReset();
  electron.buildFromTemplate.mockReset();
  electron.buildFromTemplate.mockImplementation(() => ({ popup: electron.popup }));
});

describe('the offer', () => {
  it.each([
    ['a link', LINK, ['link.openTab', 'link.openWindow']],
    ['an image', IMAGE, ['image.openTab', 'image.save']],
    ['a selection', SELECTION, ['selection.search']],
    ['an editable field', FIELD, ['selection.search', 'edit.undo', 'edit.redo', 'edit.selectAll']],
    [
      'the page',
      params(),
      ['page.back', 'page.forward', 'page.reload', 'page.translate', 'page.showOriginal'],
    ],
  ])('for %s holds no clipboard item, no Inspect, no private window, no print', (_, click, ids) => {
    const fake = fakes();
    const { offered } = menuOf(fake, click);
    expect(offered.items.map((item) => item.id)).toEqual(ids);
    for (const id of NEVER_OFFERED) {
      expect(offered.items.map((item) => item.id)).not.toContain(id);
    }
    // Nothing of the offer is a separator, and it is numbered from 0 in the native menu's order.
    expect(offered.items.map((item) => item.index)).toEqual(ids.map((__, index) => index));
    menuOf(fake, click).popup();
    const native = lastTemplate()
      .filter((entry) => entry.type !== 'separator')
      .map((entry) => entry.label?.replaceAll('&&', '&'));
    const labels = offered.items.map((item) => item.label);
    expect(native.filter((label) => labels.includes(label ?? ''))).toEqual(labels);
  });

  it('labels the items as the menu does, enabled or not, without doubling an ampersand', () => {
    const fake = fakes();
    const { offered } = menuOf(fake, params({ selectionText: 'Tom & Jerry' }));
    expect(offered.items).toEqual([
      { index: 0, id: 'selection.search', label: expect.any(String), enabled: true },
    ]);
    expect(offered.items[0]?.label).toMatch(/^Search .+ for “Tom & Jerry”$/);
    expect(offered.items[0]?.label).not.toContain('&&');
    const field = menuOf(fake, FIELD).offered.items;
    expect(field.find((item) => item.id === 'edit.redo')).toMatchObject({
      label: 'Redo',
      enabled: false,
    });
  });

  it('offers the spelling suggestions but never adds a word to the profile’s dictionary', () => {
    const fake = fakes();
    const { offered } = menuOf(fake, MISSPELLED);
    const ids = offered.items.map((item) => item.id);
    expect(ids.slice(0, 2)).toEqual(['spelling.replace', 'spelling.replace']);
    expect(ids).not.toContain('spelling.add');
    expect(offered.choose(0)).toBe(true);
    expect(fake.contents['replaceMisspelling']).toHaveBeenCalledWith('receive');
    // A person's menu still has it.
    menuOf(fake, MISSPELLED).popup();
    const add = lastTemplate().find((entry) => entry.label === 'Add to dictionary');
    expect(add).toBeDefined();
    add?.click?.(undefined as never, undefined, undefined as never);
    const session = fake.contents.session as unknown as {
      addWordToSpellCheckerDictionary: ReturnType<typeof vi.fn>;
    };
    expect(session.addWordToSpellCheckerDictionary).toHaveBeenCalledWith('recieve');
  });

  it('a private window offers no private window either', () => {
    const fake = fakes({ private: true });
    expect(menuOf(fake, LINK).offered.items.map((item) => item.id)).toEqual([
      'link.openTab',
      'link.openWindow',
    ]);
  });
});

describe('choose', () => {
  it('a link opens in a background tab next to the page, as the native click does', () => {
    const fake = fakes();
    const { offered } = menuOf(fake, LINK);
    expect(offered.choose(0)).toBe(true);
    expect(fake.calls.openTab).toHaveBeenCalledWith('https://example.com/next', {
      background: true,
    });
    menuOf(fake, LINK).popup();
    const native = lastTemplate().find((entry) => entry.label === 'Open link in new tab');
    fake.calls.openTab.mockClear();
    native?.click?.(undefined as never, undefined, undefined as never);
    expect(fake.calls.openTab).toHaveBeenCalledWith('https://example.com/next', {
      background: true,
    });
  });

  it('"Show original" runs the command', () => {
    const fake = fakes();
    const { offered } = menuOf(fake, params());
    const index = offered.items.find((item) => item.id === 'page.showOriginal')?.index ?? -1;
    expect(offered.choose(index)).toBe(true);
    expect(fake.calls.runCommand).toHaveBeenCalledWith('page.showOriginal');
  });

  it('saving an image goes through the downloads', () => {
    const fake = fakes();
    const { offered } = menuOf(fake, IMAGE);
    expect(offered.choose(1)).toBe(true);
    expect(fake.calls.downloadURL).toHaveBeenCalledWith('https://example.com/cat.png');
    expect(electron.writeText).not.toHaveBeenCalled();
    expect(fake.calls.copyImageAt).not.toHaveBeenCalled();
  });

  it.each([
    ['edit.undo', 'undo'],
    ['edit.selectAll', 'selectAll'],
  ] as const)('%s calls the page’s own method, and focuses nothing', (id, method) => {
    const fake = fakes();
    const { offered } = menuOf(fake, FIELD);
    const index = offered.items.find((item) => item.id === id)?.index ?? -1;
    expect(offered.choose(index)).toBe(true);
    expect(fake.calls[method]).toHaveBeenCalledOnce();
    expect(fake.calls.focus).not.toHaveBeenCalled();
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
  });

  it('redo calls the page’s own method when it is enabled', () => {
    const fake = fakes();
    const { offered } = menuOf(
      fake,
      params({ ...FIELD, editFlags: { ...EDIT_FLAGS, canRedo: true } }),
    );
    const index = offered.items.find((item) => item.id === 'edit.redo')?.index ?? -1;
    expect(offered.choose(index)).toBe(true);
    expect(fake.calls.redo).toHaveBeenCalledOnce();
  });

  it('refuses a disabled item, an index out of range, a second choice and a page that is gone', () => {
    const fake = fakes();
    const field = menuOf(fake, FIELD).offered;
    const redo = field.items.find((item) => item.id === 'edit.redo')?.index ?? -1;
    expect(field.choose(redo)).toBe(false);
    expect(fake.calls.redo).not.toHaveBeenCalled();
    for (const index of [-1, field.items.length, 1.5, Number.NaN]) {
      expect(field.choose(index)).toBe(false);
    }
    expect(field.choose(0)).toBe(true);
    expect(field.choose(0)).toBe(false);
    expect(fake.calls.openTab).toHaveBeenCalledOnce();

    const gone = menuOf(fake, LINK).offered;
    fake.destroyPage();
    expect(gone.choose(0)).toBe(false);
    const closed = fakes();
    const offer = menuOf(closed, LINK).offered;
    closed.destroyWindow();
    expect(offer.choose(0)).toBe(false);
    expect(closed.calls.openTab).not.toHaveBeenCalled();
  });

  it('copies, cuts and pastes nothing whatever index is chosen', () => {
    for (const click of [LINK, IMAGE, SELECTION, FIELD, params()]) {
      const fake = fakes();
      const { offered } = menuOf(fake, click);
      for (let index = 0; index < offered.items.length; index++) {
        menuOf(fake, click).offered.choose(index);
      }
      expect(electron.writeText).not.toHaveBeenCalled();
      expect(fake.calls.copyImageAt).not.toHaveBeenCalled();
      expect(fake.calls.print).not.toHaveBeenCalled();
      expect(fake.calls.inspectElement).not.toHaveBeenCalled();
      expect(fake.calls.focus).not.toHaveBeenCalled();
    }
  });
});

describe('build', () => {
  it('is null when the page or the window is gone', () => {
    const page = fakes();
    page.destroyPage();
    expect(buildPageMenu(page.contents, LINK, page.deps)).toBeNull();
    const window = fakes();
    window.destroyWindow();
    expect(buildPageMenu(window.contents, LINK, window.deps)).toBeNull();
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
  });

  it('builds no native menu until popup', () => {
    const fake = fakes();
    menuOf(fake, FIELD);
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
    expect(fake.calls.focus).not.toHaveBeenCalled();
  });
});

describe('popup: the native menu as before', () => {
  it('builds the same template, roles and labels, and pops up at the same place', () => {
    const fake = fakes();
    menuOf(fake, FIELD).popup();
    const template = lastTemplate().map((entry) =>
      entry.type === 'separator'
        ? '-'
        : {
            label: entry.label,
            enabled: entry.enabled,
            role: entry.role,
            accelerator: entry.accelerator,
            click: typeof entry.click,
          },
    );
    const role = (label: string, enabled: boolean, name: string) => ({
      label,
      enabled,
      role: name,
      accelerator: '',
      click: 'undefined',
    });
    expect(template).toEqual([
      expect.objectContaining({ label: expect.stringContaining('typed'), click: 'function' }),
      '-',
      role('Undo', true, 'undo'),
      role('Redo', false, 'redo'),
      '-',
      role('Cut', true, 'cut'),
      role('Copy', true, 'copy'),
      role('Paste', true, 'paste'),
      role('Paste as plain text', true, 'pasteAndMatchStyle'),
      role('Select all', true, 'selectAll'),
      '-',
      expect.objectContaining({ label: 'Inspect', click: 'function' }),
    ]);
    expect(electron.popup).toHaveBeenCalledWith({
      window: fake.deps.base,
      x: 110,
      y: 71,
      sourceType: 'mouse',
    });
  });

  it('doubles an ampersand in a label, as a menu reads it', () => {
    const fake = fakes();
    menuOf(fake, params({ selectionText: 'Tom & Jerry' })).popup();
    expect(lastTemplate()[1]?.label).toContain('Tom && Jerry');
  });

  it('gives the page focus first while the window is focused, and not otherwise', () => {
    const fake = fakes();
    menuOf(fake, FIELD).popup();
    expect(fake.calls.focus).toHaveBeenCalledOnce();
    const behind = fakes();
    behind.blurWindow();
    menuOf(behind, FIELD).popup();
    expect(behind.calls.focus).not.toHaveBeenCalled();
    expect(electron.popup).toHaveBeenCalledTimes(2);
  });

  it('pops nothing up for a page that went away after the build', () => {
    const fake = fakes();
    const menu = menuOf(fake, LINK);
    fake.destroyPage();
    menu.popup();
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
  });

  it('carries out a native item as before, and the clipboard items still copy for a person', () => {
    const fake = fakes();
    menuOf(fake, LINK).popup();
    const copy = lastTemplate().find((entry) => entry.label === 'Copy link address');
    copy?.click?.(undefined as never, undefined, undefined as never);
    expect(electron.writeText).toHaveBeenCalledWith('https://example.com/next');
  });

  it('passes the frame along when the click came from one', () => {
    const fake = fakes();
    const frame = { name: 'inner' };
    menuOf(fake, params({ frame } as unknown as Partial<ContextMenuParams>)).popup();
    expect(electron.popup).toHaveBeenCalledWith(expect.objectContaining({ frame }));
  });
});

describe('showPageMenu', () => {
  it('still pops the native menu up', () => {
    const fake = fakes();
    showPageMenu(fake.contents, LINK, fake.deps);
    expect(electron.buildFromTemplate).toHaveBeenCalledOnce();
    expect(electron.popup).toHaveBeenCalledOnce();
  });

  it('does nothing when the window is gone', () => {
    const fake = fakes();
    fake.destroyWindow();
    showPageMenu(fake.contents, LINK, fake.deps);
    expect(electron.buildFromTemplate).not.toHaveBeenCalled();
  });
});
