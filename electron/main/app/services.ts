import type { WebContents } from 'electron';
import type { NoticeEvent } from '@oriel/contract';
import { createBookmarksStore } from '../bookmarks/bookmarks-store';
import { createDownloads } from '../downloads/downloads';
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
  const uiSession = createUiSession();
  let normal: Profile | undefined;
  let privateProfile: Profile | undefined;

  // A private profile is given no storage: what it learns is gone with its last window.
  function createProfile(isPrivate: boolean): Profile {
    const session = createBrowsingSession(isPrivate);
    watchCookiePolicy(session, settings);
    const downloads = createDownloads();
    downloads.watch(session);
    const permissions = createPermissions();
    permissions.watch(session, deps.ownerOf);
    return {
      private: isPrivate,
      session,
      history: isPrivate ? createNoHistory() : openHistory(storage),
      downloads,
      permissions,
      certificateExceptions: new Set(),
    };
  }

  return {
    settings,
    bookmarks,
    prompts,
    storage,
    uiSession,
    notify: deps.notify,
    openExternal: createExternalOpener({ prompts }),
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
}
