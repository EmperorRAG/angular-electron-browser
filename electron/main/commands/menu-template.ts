/**
 * The application menu, as plain data, built from the command table: every command is in it once, with the
 * shortcut the table gives it. Pure: `app-menu.ts` turns this into Electron's menu.
 *
 * The menu is also what makes shortcuts work. A shortcut that is not reserved goes to the page first; if the page
 * leaves it alone, the menu item with that accelerator carries it out. So a command's other shortcuts (`F5` next
 * to `Mod+R`) sit in the menu as items that are not shown.
 */
import { type CommandId, commandKeys, commandSpec, type OrielPlatform } from '@oriel/contract';
import { toAccelerator } from './accelerator';

/** What the operating system or Electron carries out itself: text editing, the app, its windows. */
export type MenuRole =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'pasteAndMatchStyle'
  | 'delete'
  | 'selectAll'
  | 'about'
  | 'services'
  | 'hide'
  | 'hideOthers'
  | 'unhide'
  | 'minimize'
  | 'zoom'
  | 'front';

export type MenuEntry =
  | {
      readonly kind: 'command';
      readonly id: CommandId;
      readonly label: string;
      /** In Electron's spelling, or `null` when the command has no shortcut on this platform. */
      readonly accelerator: string | null;
      /** A tick mark: the thing the command switches is on. */
      readonly checked?: boolean;
      /** Not shown: it is here for its accelerator only. */
      readonly hidden?: true;
    }
  | { readonly kind: 'role'; readonly role: MenuRole }
  | { readonly kind: 'separator' };

export interface MenuGroup {
  readonly label: string;
  /** The menu macOS treats specially: it adds the open windows to `window`. */
  readonly role?: 'window';
  readonly entries: readonly MenuEntry[];
}

export interface MenuState {
  /** The app's name, for the first menu on macOS. */
  readonly appName: string;
  readonly bookmarksBarShown: boolean;
}

const SEPARATOR: MenuEntry = { kind: 'separator' };
const role = (name: MenuRole): MenuEntry => ({ kind: 'role', role: name });

/** The application menu for a platform. macOS has the app's own menu first and a Window menu last. */
export function menuGroups(platform: OrielPlatform, state: MenuState): readonly MenuGroup[] {
  const mac = platform === 'mac';

  /** A command's item, followed by one unseen item for each further shortcut it has. */
  const command = (
    id: CommandId,
    options: { readonly checked?: boolean; readonly label?: string } = {},
  ): MenuEntry[] => {
    const [first, ...others] = commandKeys(id, platform).split(' ').filter(Boolean);
    const label = options.label ?? commandSpec(id).label;
    return [
      {
        kind: 'command',
        id,
        label,
        accelerator: first ? toAccelerator(first) : null,
        ...(options.checked === undefined ? {} : { checked: options.checked }),
      },
      ...others.map((keys): MenuEntry => ({
        kind: 'command',
        id,
        label,
        accelerator: toAccelerator(keys),
        hidden: true,
      })),
    ];
  };
  /**
   * The way out of the browser, named as each system names it. It is a command of the table like the others,
   * and reserved there: a page that keeps every key still cannot keep this one. Windows gives it no shortcut.
   */
  const quit = (): MenuEntry[] =>
    command('app.quit', {
      label: mac ? `Quit ${state.appName}` : platform === 'windows' ? 'Exit' : 'Quit',
    });
  /** Items that are in the menu only so that their shortcut works when no page and no part of the UI has focus. */
  const unseen = (...ids: readonly CommandId[]): MenuEntry[] =>
    ids.flatMap((id) => command(id).map((entry) => ({ ...entry, hidden: true as const })));

  const groups: MenuGroup[] = [
    {
      label: 'File',
      entries: [
        ...command('tab.new'),
        ...command('window.new'),
        ...command('window.newPrivate'),
        ...command('address.focus'),
        SEPARATOR,
        ...command('tab.reopen'),
        SEPARATOR,
        ...command('tab.close'),
        ...command('window.close'),
        SEPARATOR,
        ...command('page.print'),
        ...(mac ? [] : [SEPARATOR, ...command('open.settings'), SEPARATOR, ...quit()]),
      ],
    },
    {
      label: 'Edit',
      entries: [
        role('undo'),
        role('redo'),
        SEPARATOR,
        role('cut'),
        role('copy'),
        role('paste'),
        role('pasteAndMatchStyle'),
        role('delete'),
        role('selectAll'),
        SEPARATOR,
        ...command('find.open'),
        ...command('find.next'),
        ...command('find.previous'),
      ],
    },
    {
      label: 'View',
      entries: [
        ...command('nav.reload'),
        ...command('nav.reloadHard'),
        ...command('nav.stop'),
        SEPARATOR,
        ...command('zoom.in'),
        ...command('zoom.out'),
        ...command('zoom.reset'),
        SEPARATOR,
        ...command('page.translate'),
        ...command('page.showOriginal'),
        SEPARATOR,
        ...command('view.fullscreen'),
        ...command('bookmarks.toggleBar', { checked: state.bookmarksBarShown }),
        SEPARATOR,
        ...command('open.downloads'),
        ...command('open.extensions'),
        ...command('view.devtools'),
        ...unseen('pane.next', 'pane.previous', 'menu.open'),
        // macOS shows it in the app's own menu; elsewhere it is here for its shortcut.
        ...(mac ? [] : unseen('control.stop')),
      ],
    },
    {
      label: 'History',
      entries: [
        ...command('nav.back'),
        ...command('nav.forward'),
        ...command('nav.home'),
        SEPARATOR,
        ...command('open.history'),
        ...command('data.clear'),
      ],
    },
    {
      label: 'Bookmarks',
      entries: [...command('bookmarks.add'), ...command('open.bookmarks')],
    },
    {
      label: 'Tab',
      entries: [
        ...command('tab.next'),
        ...command('tab.previous'),
        ...command('tab.duplicate'),
        ...unseen(
          'tab.select1',
          'tab.select2',
          'tab.select3',
          'tab.select4',
          'tab.select5',
          'tab.select6',
          'tab.select7',
          'tab.select8',
          'tab.selectLast',
        ),
      ],
    },
  ];

  if (!mac) {
    return groups;
  }
  return [
    {
      label: state.appName,
      entries: [
        role('about'),
        SEPARATOR,
        ...command('open.settings'),
        SEPARATOR,
        ...command('control.stop'),
        SEPARATOR,
        role('services'),
        SEPARATOR,
        role('hide'),
        role('hideOthers'),
        role('unhide'),
        SEPARATOR,
        ...quit(),
      ],
    },
    ...groups,
    {
      label: 'Window',
      role: 'window',
      entries: [role('minimize'), role('zoom'), SEPARATOR, role('front')],
    },
  ];
}
