import { app, type Session, shell, type WebContents } from 'electron';
import { totalmem } from 'node:os';
import path from 'node:path';
import type { NoticeEvent } from '@oriel/contract';
import { createAi } from '../ai/ai';
import { createBookmarksStore } from '../bookmarks/bookmarks-store';
import { createDownloads } from '../downloads/downloads';
import { existingFolder, fileExists, freeBytes, markAsDownloaded } from '../downloads/files';
import { createFavicons, type Favicons } from '../favicons/favicons';
import { createNoHistory } from '../history/history-store';
import { openHistory } from '../history/open-history';
import { createPermissions } from '../permissions/permissions';
import { createExternalOpener } from '../prompts/external';
import { createPromptQueue } from '../prompts/prompt-queue';
import type { Profile, Services, Storage, TabOwner } from '../services';
import { watchCookiePolicy } from '../sessions/cookie-policy';
import { createBrowsingSession, createUiSession } from '../sessions/sessions';
import { createSettingsStore } from '../settings/settings-store';

export interface ServicesDeps {
  /** Where everything that outlives a run is kept. */
  readonly storage: Storage;
  /** Which tab a page belongs to. The windows know; they are made after the services. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
  /** Tells the person something. With `isPrivate`, only in a window of that profile. */
  readonly notify: (notice: NoticeEvent, isPrivate?: boolean) => void;
}

/**
 * Asks for a site's icon. A page names the address, and the main process asks for it: no page is behind the
 * request, so the network would take it for the browser's own and send the site's cookies along, whatever the
 * person chose about third-party cookies. An icon needs none. It is asked for without cookies and without a
 * saved sign-in, and what it tries to set is not kept.
 */
function fetchIcon(session: Session, url: string, signal: AbortSignal): Promise<Response> {
  return session.fetch(url, { signal, credentials: 'omit' });
}

/** Call once, after the app is ready. */
export function createServices(deps: ServicesDeps): Services {
  const { storage } = deps;
  const settingsFile = storage.file('settings');
  const settings = createSettingsStore({
    saved: settingsFile.read(),
    save: (value) => settingsFile.write(value),
  });
  const bookmarksFile = storage.file('bookmarks');
  const bookmarks = createBookmarksStore({
    saved: bookmarksFile.read(),
    save: (items) => bookmarksFile.write(items),
  });
  const prompts = createPromptQueue();
  const ai = createAi({ totalMemory: totalmem() });
  let normal: Profile | undefined;
  let privateProfile: Profile | undefined;
  // An icon's key says nothing of the profile it was fetched in: look where it can be.
  const uiSession = createUiSession(
    async (key) => (await favicons.read(key)) ?? (await privateProfile?.favicons.read(key)) ?? null,
  );
  // The normal profile's icons exist before the profile does: the bookmarks of any window show them.
  const favicons: Favicons = createFavicons({
    request: (url, signal) => fetchIcon(services.profile(false).session, url, signal),
    folder: storage.folder === null ? null : path.join(storage.folder, 'favicons'),
    sites: storage.file('favicon-sites'),
  });

  // A private profile is given no storage: what it learns is gone with its last window.
  function createProfile(isPrivate: boolean): Profile {
    const session = createBrowsingSession(isPrivate);
    watchCookiePolicy(session, settings);
    const downloads = createDownloads({
      folder: () => existingFolder(app.getPath('downloads')),
      openPath: (file) => shell.openPath(file),
      showItemInFolder: (file) => shell.showItemInFolder(file),
      exists: fileExists,
      freeBytes,
      // A private window's files are marked too. The mark holds no address, and nothing else is recorded.
      mark: (file) => markAsDownloaded(file, app.getName()),
      // News of a download names its file: it is told in a window of the profile that downloaded it.
      notify: (notice) => deps.notify(notice, isPrivate),
      file: isPrivate ? null : storage.file('downloads'),
    });
    downloads.watch(session);
    const permissions = createPermissions({
      prompts,
      file: isPrivate ? null : storage.file('permissions'),
      private: isPrivate,
    });
    permissions.watch(session, deps.ownerOf);
    return {
      private: isPrivate,
      session,
      history: isPrivate ? createNoHistory() : openHistory(storage),
      downloads,
      permissions,
      favicons: isPrivate
        ? createFavicons({
            request: (url, signal) => fetchIcon(session, url, signal),
            folder: null,
          })
        : favicons,
      certificateExceptions: new Set(),
    };
  }

  const services: Services = {
    settings,
    bookmarks,
    prompts,
    ai,
    favicons,
    storage,
    uiSession,
    notify: deps.notify,
    openExternal: createExternalOpener({ prompts, notify: deps.notify }),
    profile(isPrivate) {
      if (isPrivate) {
        privateProfile ??= createProfile(true);
        return privateProfile;
      }
      normal ??= createProfile(false);
      return normal;
    },
    endPrivateBrowsing() {
      const ended = privateProfile;
      privateProfile = undefined;
      if (ended) {
        // A download that went on would write its file with no window left to show it, or to stop it.
        for (const download of ended.downloads.get().items) {
          if (download.state === 'in-progress' || download.state === 'paused') {
            ended.downloads.cancel(download.id);
          }
        }
        ended.history.close();
        void ended.session.clearStorageData().catch(() => undefined);
        void ended.session.clearCache().catch(() => undefined);
      }
    },
    close() {
      // Closing the database folds its log into the one file, which is all that is left behind.
      normal?.history.close();
      privateProfile?.history.close();
    },
  };
  return services;
}
