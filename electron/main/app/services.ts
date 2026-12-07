import { app, shell, type WebContents } from 'electron';
import path from 'node:path';
import type { NoticeEvent } from '@oriel/contract';
import { createBookmarksStore } from '../bookmarks/bookmarks-store';
import { createDownloads } from '../downloads/downloads';
import { fileExists, freeBytes } from '../downloads/files';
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
  readonly notify: (notice: NoticeEvent) => void;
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
  let normal: Profile | undefined;
  let privateProfile: Profile | undefined;
  // An icon's key says nothing of the profile it was fetched in: look where it can be.
  const uiSession = createUiSession(
    async (key) => (await favicons.read(key)) ?? (await privateProfile?.favicons.read(key)) ?? null,
  );
  // The normal profile's icons exist before the profile does: the bookmarks of any window show them.
  const favicons: Favicons = createFavicons({
    request: (url, signal) => services.profile(false).session.fetch(url, { signal }),
    folder: storage.folder === null ? null : path.join(storage.folder, 'favicons'),
    sites: storage.file('favicon-sites'),
  });

  // A private profile is given no storage: what it learns is gone with its last window.
  function createProfile(isPrivate: boolean): Profile {
    const session = createBrowsingSession(isPrivate);
    watchCookiePolicy(session, settings);
    const downloads = createDownloads({
      folder: () => app.getPath('downloads'),
      openPath: (file) => shell.openPath(file),
      showItemInFolder: (file) => shell.showItemInFolder(file),
      exists: fileExists,
      freeBytes,
      notify: deps.notify,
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
        ? createFavicons({ request: (url, signal) => session.fetch(url, { signal }), folder: null })
        : favicons,
      certificateExceptions: new Set(),
    };
  }

  const services: Services = {
    settings,
    bookmarks,
    prompts,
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
        ended.history.close();
        void ended.session.clearStorageData().catch(() => undefined);
        void ended.session.clearCache().catch(() => undefined);
      }
    },
  };
  return services;
}
