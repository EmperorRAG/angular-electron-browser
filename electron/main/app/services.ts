import type { WebContents } from 'electron';
import type { NoticeEvent } from '@oriel/contract';
import { createBookmarksStore } from '../bookmarks/bookmarks-store';
import { createDownloads } from '../downloads/downloads';
import { createMemoryHistory, createNoHistory } from '../history/history-store';
import { createPermissions } from '../permissions/permissions';
import { createPromptQueue } from '../prompts/prompt-queue';
import type { Profile, Services, TabOwner } from '../services';
import { createBrowsingSession, createUiSession } from '../sessions/sessions';
import { createSettingsStore } from '../settings/settings-store';

export interface ServicesDeps {
  /** Which tab a page belongs to. The windows know; they are made after the services. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
  readonly notify: (notice: NoticeEvent) => void;
}

/** Call once, after the app is ready. */
export function createServices(deps: ServicesDeps): Services {
  const settings = createSettingsStore();
  const bookmarks = createBookmarksStore();
  const prompts = createPromptQueue();
  const uiSession = createUiSession();
  let normal: Profile | undefined;
  let privateProfile: Profile | undefined;

  function createProfile(isPrivate: boolean): Profile {
    const session = createBrowsingSession(isPrivate);
    const downloads = createDownloads();
    downloads.watch(session);
    const permissions = createPermissions();
    permissions.watch(session, deps.ownerOf);
    return {
      private: isPrivate,
      session,
      history: isPrivate ? createNoHistory() : createMemoryHistory(),
      downloads,
      permissions,
      certificateExceptions: new Set(),
    };
  }

  return {
    settings,
    bookmarks,
    prompts,
    uiSession,
    notify: deps.notify,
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
