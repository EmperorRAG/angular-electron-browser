/**
 * The menu for a right-click (or the menu key, or a long press) in a web page: a native menu, built from what was
 * clicked. What it offers is decided in `page-menu-items.ts`; this module hands that to Electron and carries out
 * what the person chooses.
 *
 * An agent's right-click gets no native menu: it is offered the same items as data (`PageMenu.offered`), without
 * the clipboard's, "Add to dictionary", "Inspect", the private window and printing, and chooses one by its index.
 */
import {
  type BaseWindow,
  clipboard,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import type { Settings, TabPictures, TranslationPhase } from '@oriel/contract';
import type { OfferedMenu } from '../automation/doors';
import type { Store } from '../store';
import { type PageMenuAction, pageMenuItems } from './page-menu-items';

export interface PageMenuDeps {
  /** The window the page is in: the menu opens over it. */
  readonly base: BaseWindow;
  /** Where the page's top left corner is in the window. `params.x` and `params.y` count from there. */
  readonly origin: { readonly x: number; readonly y: number };
  readonly settings: Store<Settings>;
  /** The page is in a private window. */
  readonly private: boolean;
  /** The tab shows a web page, not one the window UI draws in its place (`PageMenuFacts.webPage`). */
  readonly webPage: boolean;
  /** How far the tab's translation has got. */
  readonly translation: TranslationPhase;
  /** How far the translation of the text in the tab's pictures has got, and the lines it shows. */
  readonly pictures: Pick<TabPictures, 'phase' | 'lines'>;
  /**
   * Runs a command of the table as the application menu's row does: "Translate page…" has the window UI open its
   * popup, "Show original" puts the page's own text back and takes the text over its pictures away.
   */
  readonly runCommand: (id: 'page.translate' | 'page.showOriginal') => void;
  /** Opens an address in a new tab next to the page's own. */
  readonly openTab: (url: string, options: { readonly background: boolean }) => void;
  readonly openWindow: (url: string, options: { readonly private: boolean }) => void;
  /** Back, forward and reload are the tab's to carry out, as they are from the toolbar. */
  readonly back: () => void;
  readonly forward: () => void;
  readonly reload: () => void;
}

type MenuRole = NonNullable<MenuItemConstructorOptions['role']>;

/**
 * The clipboard and editing items are Electron's roles: the system carries them out in the page that has focus,
 * as it does in any text field (on macOS through the responder chain).
 */
const ROLES = {
  'selection.copy': 'copy',
  'edit.undo': 'undo',
  'edit.redo': 'redo',
  'edit.cut': 'cut',
  'edit.copy': 'copy',
  'edit.paste': 'paste',
  'edit.pasteAsText': 'pasteAndMatchStyle',
  'edit.selectAll': 'selectAll',
} as const satisfies Partial<Record<PageMenuAction, MenuRole>>;
type RoleAction = keyof typeof ROLES;

const isRoleAction = (id: PageMenuAction): id is RoleAction => Object.hasOwn(ROLES, id);

/**
 * A label as a menu shows it. Menus read `&` as the mark of an access key (`&&` is a plain one), and a label can
 * hold a page's text.
 */
const menuLabel = (label: string): string => label.replaceAll('&', '&&');

export interface PageMenu {
  /** What an agent is offered instead of the native menu (`OfferedMenu` of `doors.ts`). */
  readonly offered: OfferedMenu;
  /** Pops the native menu up, as `showPageMenu` always did. */
  popup(): void;
}

/**
 * What an agent is never offered: every item that copies, cuts or pastes (an agent never touches the clipboard),
 * "Add to dictionary" (it writes to the profile's own dictionary, which outlasts the run: a lasting change to the
 * person's profile is the person's), "Inspect", a private window, and printing, which leaves the browser.
 */
const NOT_OFFERED: ReadonlySet<PageMenuAction> = new Set<PageMenuAction>([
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
]);

/**
 * The three role items an offer keeps, carried out by the page's own methods: a page behind another has no native
 * focus for a role to act on.
 */
const PAGE_EDITS = {
  'edit.undo': (contents: WebContents) => contents.undo(),
  'edit.redo': (contents: WebContents) => contents.redo(),
  'edit.selectAll': (contents: WebContents) => contents.selectAll(),
} as const satisfies Partial<Record<RoleAction, (contents: WebContents) => void>>;

const isPageEdit = (id: PageMenuAction): id is keyof typeof PAGE_EDITS =>
  Object.hasOwn(PAGE_EDITS, id);

/**
 * The menu for one click in a page, built once: the native menu a person's click pops up, and the offer an agent's
 * click is given instead. `null` when the page or its window has gone.
 */
export function buildPageMenu(
  contents: WebContents,
  params: ContextMenuParams,
  deps: PageMenuDeps,
): PageMenu | null {
  if (contents.isDestroyed() || deps.base.isDestroyed()) {
    return null;
  }
  const history = contents.navigationHistory;
  const items = pageMenuItems({
    private: deps.private,
    webPage: deps.webPage,
    translation: deps.translation,
    pictures: deps.pictures,
    linkURL: params.linkURL,
    mediaType: params.mediaType,
    srcURL: params.srcURL,
    hasImageContents: params.hasImageContents,
    selectionText: params.selectionText,
    isEditable: params.isEditable,
    formControlType: params.formControlType,
    misspelledWord: params.misspelledWord,
    dictionarySuggestions: params.dictionarySuggestions,
    editFlags: params.editFlags,
    canGoBack: history.canGoBack(),
    canGoForward: history.canGoForward(),
    settings: deps.settings.get(),
  });

  /** Acts on the page, unless it has gone away while the menu was open. */
  const onPage =
    (act: (value: string) => void) =>
    (value: string): void => {
      if (!contents.isDestroyed()) {
        act(value);
      }
    };
  // Every address goes to the window's tabs, which check it once more before it loads.
  const actions: Record<Exclude<PageMenuAction, RoleAction>, (value: string) => void> = {
    'spelling.replace': onPage((word) => contents.replaceMisspelling(word)),
    'spelling.add': onPage((word) => contents.session.addWordToSpellCheckerDictionary(word)),
    'link.openTab': (url) => deps.openTab(url, { background: true }),
    'link.openWindow': (url) => deps.openWindow(url, { private: deps.private }),
    'link.openPrivateWindow': (url) => deps.openWindow(url, { private: true }),
    'link.copyAddress': (url) => clipboard.writeText(url),
    'image.openTab': (url) => deps.openTab(url, { background: true }),
    // Goes through the session's downloads, which choose where the file goes.
    'image.save': onPage((url) => contents.downloadURL(url)),
    'image.copy': onPage(() => contents.copyImageAt(params.x, params.y)),
    'image.copyAddress': (url) => clipboard.writeText(url),
    'selection.search': (url) => deps.openTab(url, { background: false }),
    'page.back': deps.back,
    'page.forward': deps.forward,
    'page.reload': deps.reload,
    'page.print': onPage(() => contents.print()),
    'page.translate': () => deps.runCommand('page.translate'),
    'page.showOriginal': () => deps.runCommand('page.showOriginal'),
    inspect: onPage(() => contents.inspectElement(params.x, params.y)),
  };

  const offeredItems = items
    .flatMap((entry) => (entry.kind === 'item' && !NOT_OFFERED.has(entry.id) ? [entry] : []))
    .map((entry, index) => ({ index, entry }));
  let chosen = false;
  const offered: OfferedMenu = {
    items: offeredItems.map(({ index, entry }) => ({
      index,
      id: entry.id,
      label: entry.label,
      enabled: entry.enabled,
    })),
    // Chosen from once. Choosing focuses nothing: the page's methods and the actions need no focus.
    choose(index) {
      const offer = Number.isInteger(index) ? offeredItems[index] : undefined;
      if (
        chosen ||
        offer === undefined ||
        !offer.entry.enabled ||
        contents.isDestroyed() ||
        deps.base.isDestroyed()
      ) {
        return false;
      }
      chosen = true;
      const { id, value = '' } = offer.entry;
      if (isPageEdit(id)) {
        PAGE_EDITS[id](contents);
      } else if (!isRoleAction(id)) {
        actions[id](value);
      }
      return true;
    },
  };

  const popup = (): void => {
    if (contents.isDestroyed() || deps.base.isDestroyed()) {
      return;
    }
    // No icons and no accelerators: the application menu shows the shortcuts. A role brings its own shortcut
    // (`Command+C` next to "Copy"), and an empty one is how Electron is told to show none.
    const template = items.map((entry): MenuItemConstructorOptions => {
      if (entry.kind === 'separator') {
        return { type: 'separator' };
      }
      const { id, label, enabled, value = '' } = entry;
      if (isRoleAction(id)) {
        return { label: menuLabel(label), enabled, role: ROLES[id], accelerator: '' };
      }
      return {
        label: menuLabel(label),
        enabled,
        // The window may have closed while the menu was open.
        click: () => {
          if (!deps.base.isDestroyed()) {
            actions[id](value);
          }
        },
      };
    });

    // The roles act on whatever has focus. A right-click gives the page focus as a left-click does; this holds
    // when the click came while the window's own controls had it. Never while the window is not focused: on
    // macOS that would bring the window, and Oriel, to the front.
    if (!contents.isFocused() && deps.base.isFocused()) {
      contents.focus();
    }
    // Chromium gives the place of the element for a menu opened from the keyboard, and of the pointer otherwise.
    Menu.buildFromTemplate(template).popup({
      window: deps.base,
      x: Math.round(deps.origin.x + params.x),
      y: Math.round(deps.origin.y + params.y),
      sourceType: params.menuSourceType,
      ...(params.frame ? { frame: params.frame } : {}),
    });
  };

  return { offered, popup };
}

/** Pops the native menu up for a person's click. */
export function showPageMenu(
  contents: WebContents,
  params: ContextMenuParams,
  deps: PageMenuDeps,
): void {
  buildPageMenu(contents, params, deps)?.popup();
}
