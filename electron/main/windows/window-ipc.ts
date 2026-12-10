import { app } from 'electron';
import type { CommandId, Snapshot } from '@oriel/contract';
import { clearBrowsingData } from '../browsing-data/clear-data';
import { allowAgainQuestion, handOverQuestion } from '../extensions/questions';
import { type InvokeHandlers, vouch } from '../ipc/register';
import { vouchWords } from '../ipc/vouch-words';
import type { Ask } from '../extensions/types';
import type { LoadAsk } from '../extensions/folder-types';
import type { AddAsk, ConfirmOpen, Services } from '../services';
import type { Pictures } from '../translation/pictures/types';
import type { Translation } from '../translation/types';
import { canChangeLanguages } from './languages-slice';
import { scaleInsets } from './layout';
import type { PageArea } from './page-area';
import type { OrielWindow } from './window';

export interface WindowHandlerDeps {
  readonly window: OrielWindow;
  readonly services: Services;
  readonly area: PageArea;
  readonly snapshot: () => Snapshot;
  readonly runCommand: (id: CommandId) => void;
  /** Asks, on this window, whether a downloaded file that can run programs is to be opened. */
  readonly confirmOpen: ConfirmOpen;
  /** Asks, on this window, for a model file to add, and whether the one that was picked is to be added. */
  readonly addAsk: AddAsk;
  /** Asks, on this window, for an extension's folder, whether to load it, and whether to remove one. */
  readonly loadAsk: LoadAsk;
  /** Asks the person a question about extensions, in a box of the system's on this window. */
  readonly ask: Ask;
  /** The window UI has drawn itself for this change of its view's size (`WindowState.viewChange`). */
  readonly onDrawn: (change: number) => void;
  /** The window UI draws over the page area, or has stopped. `modal`: what it shows has the keyboard. */
  readonly onOverlay: (open: boolean, modal: boolean) => void;
  readonly onUiReady: () => void;
}

/**
 * Whether "Translate pictures" in `from` would fetch files now (the class of `pictures:translate` hangs on it): the
 * language's files or the picture reader's are missing, neither is on its way already, and they may be fetched here.
 * A private window fetches nothing, and neither does a language or reader Oriel does not know.
 */
export function picturesWouldFetch(
  translation: Pick<Translation, 'languages' | 'writable'>,
  pictures: Pick<Pictures, 'readers' | 'writable'>,
  from: string,
  isPrivate: boolean,
): boolean {
  const pair = translation.languages.get().find((each) => each.from === from);
  const reader = pictures.readers.get().find((each) => each.from === from);
  if (isPrivate || !pair || !reader) {
    return false;
  }
  const here = (kind: string): boolean => kind === 'ready' || kind === 'downloading';
  const pairMissing = !here(pair.files.kind);
  const readerMissing = !here(reader.files.kind);
  return (
    (pairMissing || readerMissing) &&
    (!pairMissing || translation.writable) &&
    (!readerMissing || pictures.writable)
  );
}

/**
 * What each request of the window UI does. Every argument has already passed its guard (`contract/guards.ts`),
 * so a handler only has to decide what the request means in this window.
 */
export function createWindowHandlers(deps: WindowHandlerDeps): InvokeHandlers {
  const { window, services, area } = deps;
  const { tabs, profile } = window;
  const { bookmarks, settings, translation, pictures } = services;
  // Every window's questions share one queue. A window answers the ones of its own tabs and no others.
  const prompts = services.prompts.within((tabId) => tabs.has(tabId));
  /**
   * Runs `change` of the languages' files, or of the picture readers', only where this window may change them:
   * not in a private one.
   */
  const languages = (change: () => void): void => {
    if (canChangeLanguages(translation, profile.private)) {
      change();
    }
  };

  /**
   * The address a request of the window's interface loads, when the window may load it: while an extension controls
   * the window, only one of Oriel's own pages or a site that extension may use (`OrielWindow.mayOpen`). A request
   * without an address opens the new tab page, which is Oriel's.
   */
  const mayOpen = <T extends string | undefined>(channel: string, url: T): T => {
    if (url !== undefined && !window.mayOpen(url)) {
      throw new Error(
        `${channel}: refused, the extension that controls this window may not use that site`,
      );
    }
    return url;
  };

  /** Runs a request about extensions, which a private window refuses: it changes no extension. */
  const notPrivate = <T>(channel: string, run: () => T): T => {
    if (profile.private) {
      throw new Error(`${channel}: refused, a private window changes no extension`);
    }
    return run();
  };

  return {
    'state:get': deps.snapshot,
    'ui:ready': deps.onUiReady,
    'app:info': () => ({
      name: app.getName(),
      version: app.getVersion(),
      chromium: process.versions.chrome,
      electron: process.versions.electron,
    }),

    'layout:insets': (insets) =>
      area.setInsets(scaleInsets(insets, window.ui.webContents.getZoomFactor())),
    'layout:overlay': ({ open, modal }) => {
      deps.onOverlay(open, open && modal === true);
      return { backdrop: null };
    },
    'layout:drawn': ({ change }) => deps.onDrawn(change),
    'focus:page': () => {
      tabs.focusPage();
    },

    // A window an extension controls loads no address it may not use (a bookmark, a link on one of Oriel's pages).
    'tab:new': (request) =>
      tabs.open(mayOpen('tab:new', request?.url), {
        background: request?.background,
        afterId: request?.afterId,
      }),
    // Closing the window's last tab closes the window: while an extension controls it, the gate classes and words
    // that request as the command "Close window" (`closesWindow` in `register.ts`), whoever pressed.
    'tab:close': ({ id }) => tabs.close(id),
    'tab:activate': ({ id }) => tabs.activate(id),
    'tab:move': (move) => tabs.move(move),
    'tab:pin': ({ id, pinned }) => tabs.pin(id, pinned),
    'tab:mute': ({ id, muted }) => tabs.mute(id, muted),
    'tab:duplicate': ({ id }) => tabs.duplicate(id),
    'tab:reopen': () => tabs.reopen(),

    // Typed only when the address bar says so: a link on one of Oriel's pages, a bookmark and a tile ask
    // for an address the same way, and the history must not count them as typed.
    'nav:go': ({ id, url, typed }) =>
      tabs.navigate(id, mayOpen('nav:go', url), { typed: typed === true }),
    'nav:back': ({ id }) => tabs.back(id),
    'nav:forward': ({ id }) => tabs.forward(id),
    'nav:reload': ({ id }) => tabs.reload(id),
    'nav:stop': ({ id }) => tabs.stop(id),
    'nav:proceed': ({ id, failedUrl }) => tabs.proceed(id, failedUrl),

    'find:open': ({ id }) => tabs.openFind(id),
    'find:query': ({ id, query }) => tabs.queryFind(id, query),
    'find:step': ({ id, forward }) => tabs.stepFind(id, forward),
    'find:close': ({ id }) => tabs.closeFind(id),

    'popup:open': ({ id }) => tabs.openBlockedPopup(id),

    // One service translates the tabs of every window, and one the text in their pictures. A window asks them
    // for its own tabs and no others.
    'translation:translate': ({ id, from }) => {
      if (tabs.has(id)) {
        translation.translate(id, from);
      }
    },
    // "Show original" puts the page back as it was: its own text, and its pictures without Oriel's text over them.
    'translation:show-original': ({ id }) => {
      if (tabs.has(id)) {
        translation.showOriginal(id);
        pictures.showOriginal(id);
      }
    },
    // `free` in the table, but a press that would fetch files is vouched for while an extension controls the
    // window: the person says yes in a box of the system's (`vouch`). A press that fetches nothing is free.
    'pictures:translate': async ({ id, from }) => {
      if (!tabs.has(id)) {
        return;
      }
      if (
        picturesWouldFetch(translation, pictures, from, profile.private) &&
        !(await vouch(window.gate, vouchWords('pictures:translate', { id, from })))
      ) {
        throw new Error('pictures:translate: cancelled, the person did not say yes');
      }
      pictures.translate(id, from);
    },

    'bookmarks:add': (bookmark) => required(bookmarks.add(bookmark), 'bookmarks:add'),
    'bookmarks:add-folder': (folder) =>
      required(bookmarks.addFolder(folder), 'bookmarks:add-folder'),
    // The store answers `false` for a change it could not make. The UI must hear that: it would otherwise
    // tell the person that a bookmark removed in another window had been saved, moved or removed just now.
    'bookmarks:update': (change) => made(bookmarks.update(change), 'bookmarks:update'),
    'bookmarks:move': (move) => made(bookmarks.move(move), 'bookmarks:move'),
    'bookmarks:remove': ({ id }) => made(bookmarks.remove(id), 'bookmarks:remove'),
    'bookmarks:undo-remove': ({ id }) => bookmarks.undoRemove(id),

    'downloads:pause': ({ id }) => profile.downloads.pause(id),
    'downloads:resume': ({ id }) => profile.downloads.resume(id),
    'downloads:cancel': ({ id }) => profile.downloads.cancel(id),
    'downloads:retry': ({ id }) => profile.downloads.retry(id),
    // The file is named by the list's entry and by nothing the UI sends. Whether a file that can run programs
    // is opened is asked here, in the main process: the UI's own question, if it has one, counts for nothing.
    'downloads:open': ({ id }) => profile.downloads.open(id, deps.confirmOpen),
    'downloads:show': ({ id }) => profile.downloads.show(id),
    'downloads:remove': ({ id }) => profile.downloads.remove(id),
    'downloads:clear': () => profile.downloads.clear(),

    'prompt:permission': ({ id, allow, remember }) => {
      prompts.answer(id, 'permission', { allow, remember });
    },
    'prompt:sign-in': ({ id, username, password }) => {
      prompts.answer(id, 'signIn', { username, password });
    },
    'prompt:external': ({ id, allow }) => {
      prompts.answer(id, 'external', { allow });
    },
    'prompt:cancel': ({ id }) => prompts.cancel(id),

    'permissions:set': (change) => profile.permissions.set(change),
    'permissions:clear': (request) => profile.permissions.clear(request?.origin),
    'site:clear-data': ({ origin }) => profile.session.clearStorageData({ origin }),

    'settings:set': (patch) => settings.set(patch),
    'settings:reset': () => settings.reset(),

    'history:query': async (query) => {
      const page = await profile.history.query(query);
      // A visit shows the icon of its site as it is now; the history keeps none of its own.
      return {
        ...page,
        entries: page.entries.map((entry) => ({
          ...entry,
          favicon: entry.favicon ?? profile.favicons.ofPage(entry.url),
        })),
      };
    },
    'history:remove': ({ ids }) => profile.history.remove(ids),
    'history:index': async () =>
      // As for a visit: the icon of the site as it is now.
      (await profile.history.index()).map((entry) => ({
        ...entry,
        favicon: profile.favicons.ofPage(entry.url),
      })),

    'data:clear': (request) => clearBrowsingData(request, profile),

    'ai:download': ({ id }) => services.ai.download(id),
    'ai:cancel': ({ id }) => services.ai.cancel(id),
    'ai:remove': ({ id }) => services.ai.remove(id),
    'ai:restart': ({ id }) => services.ai.restart(id),
    // The window UI names no file and is told of none: the person picks one in the system's own dialog, and
    // the UI hears only what became of it. Where `AiState.canAdd` says no, this rejects.
    'ai:add-file': () => services.ai.addFile(deps.addAsk),

    // A private window fetches, removes and marks nothing: there these do nothing (`LanguagesState.canChange`).
    'languages:download': ({ from }) => languages(() => translation.download(from)),
    'languages:cancel': ({ from }) => languages(() => translation.cancel(from)),
    'languages:remove': ({ from }) => languages(() => translation.remove(from)),
    'languages:always': ({ from, always }) => languages(() => translation.setAlways(from, always)),
    // The picture readers' files likewise: a private window fetches and removes none.
    'readers:download': ({ from }) => languages(() => pictures.download(from)),
    'readers:cancel': ({ from }) => languages(() => pictures.cancel(from)),
    'readers:remove': ({ from }) => languages(() => pictures.remove(from)),

    'licences:list': () => services.licences.list(),
    'licences:text': ({ id }) => services.licences.text(id),
    // The address is the main process's own: the UI names none, and is told only whether a tab has the credits.
    'licences:credits': () => {
      const url = services.licences.creditsUrl();
      if (url === null) {
        return false;
      }
      // The page that asks is the one on show: the credits open right after it.
      tabs.open(url, { afterId: tabs.activeId() ?? undefined });
      return true;
    },

    'command:run': ({ id }) => deps.runCommand(id),

    // Every grant is a question in a box of the system's, which the service puts through `ask`. Extensions never
    // see a private window, and none is changed from one. Whether an extension controls this window is checked
    // before a handler runs (`registerInvokeHandlers`).
    'extensions:enable': ({ id, on }) =>
      notPrivate('extensions:enable', () => services.extensions.enable(id, on, deps.ask)),
    'extensions:switch': ({ id, name, on }) =>
      notPrivate('extensions:switch', () => services.extensions.setSwitch(id, name, on, deps.ask)),
    'extensions:forget-sites': ({ id }) =>
      notPrivate('extensions:forget-sites', () => services.extensions.forgetSites(id)),
    'extensions:restart': ({ id }) =>
      notPrivate('extensions:restart', () => services.extensions.restart(id)),
    'extensions:command': ({ id, command }) =>
      notPrivate('extensions:command', () => services.extensions.command(id, command)),
    // A private window changes no extension; a window an extension controls never gets here (`person-only`).
    'extensions:load': () =>
      notPrivate('extensions:load', () => services.extensions.load(deps.loadAsk)),
    'extensions:remove': ({ id }) =>
      notPrivate('extensions:remove', () => services.extensions.remove(id, deps.loadAsk)),

    // Stop asks nothing and is never refused: it only narrows what extensions may do.
    'control:stop': (request) => services.automation.stop(request?.extensionId),
    // A window hands over and takes back its own tabs, and no others.
    'control:take-back': ({ tabId }) => {
      if (tabs.has(tabId)) {
        services.automation.takeBack(tabId);
      }
    },
    // The person's alone (`person-only`: refused while an extension controls the window), and asked once more in a
    // box of the system's: only a yes hands the tab over. A private window is never handed to an extension.
    'control:hand-over': async ({ tabId, extensionId }) => {
      if (profile.private) {
        throw new Error(
          'control:hand-over: refused, a private window is never handed to an extension',
        );
      }
      const tab = tabs.state().tabs.find((each) => each.id === tabId);
      if (!tab || !tabs.has(tabId)) {
        return;
      }
      if (!services.extensions.holds(extensionId, 'automation')) {
        throw new Error('control:hand-over: refused, the extension may not control tabs');
      }
      const answer = await deps.ask(
        handOverQuestion(services.extensions.name(extensionId), tab.title),
      );
      if (answer?.yes === true) {
        services.automation.handOver(tabId, extensionId);
      }
    },
    // The person's alone, and asked in a box of the system's: only a yes lets a stopped extension go on.
    'control:allow-again': async ({ extensionId }) => {
      if (profile.private) {
        throw new Error('control:allow-again: refused, a private window changes no extension');
      }
      const answer = await deps.ask(allowAgainQuestion(services.extensions.name(extensionId)));
      if (answer?.yes === true) {
        services.automation.allowAgain(extensionId);
      }
    },
  };
}

/** A request that names something missing is answered with an error the UI can show. */
function required<T>(value: T | null, channel: string): T {
  if (value === null) {
    throw new Error(`${channel}: there is no such folder`);
  }
  return value;
}

/** A change that could not be made is answered with an error, never with silence. */
function made(change: boolean, channel: string): void {
  if (!change) {
    throw new Error(`${channel}: there is no such bookmark or folder`);
  }
}
