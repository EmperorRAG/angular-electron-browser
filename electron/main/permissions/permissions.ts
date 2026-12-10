import type { Session, WebContents } from 'electron';
import type { OriPermissionKind, PermissionSetting, SitePermissionsState } from '@oriel/contract';
import type { JsonFile, Permissions, PromptQueue, TabOwner } from '../services';
import { createStore } from '../store';
import { permissionOrigin } from './origin';
import { isTrustworthyOrigin, planCheck, planRequest, refusedUnderControl } from './policy';
import {
  keepsAnswersFor,
  NO_SITE_PERMISSIONS,
  readSitePermissions,
  settingOf,
  withoutSite,
  withSetting,
} from './site-permissions';

export interface PermissionsDeps {
  readonly prompts: Pick<PromptQueue, 'ask'>;
  /** The profile's `permissions` document. `null`: nothing is kept on disk. */
  readonly file: JsonFile | null;
  /** A private profile: it remembers no answer, reads and writes no file, and its prompts do not offer to. */
  readonly private: boolean;
  /**
   * Whether an extension holds this tab, or controls the window that shows it (`Automation.controlled`). In such a
   * tab a kept `allow` is not used: the request asks the person again, and that answer is not kept; a check
   * answers no. The whole screen and the pointer lock are refused there, asked or checked. Absent: no tab is
   * under control.
   */
  readonly controlled?: (tabId: string) => boolean;
  /**
   * Told when a page under control was refused the whole screen by its request (`Automation.pageFullscreen`, which
   * puts it on the tab's refused list). A throw in it changes nothing: the request stays refused.
   */
  readonly screenRefused?: (tabId: string) => void;
}

type Owner = (contents: WebContents) => TabOwner | undefined;

/** Which frame of a page asked, as Electron tells it. */
interface Asker {
  readonly isMainFrame: boolean;
  /** The last address the frame loaded. Absent when no document asked. */
  readonly requestingUrl?: string;
}

/** What the request handler is told about a request, beyond its name, exactly as Electron hands it over. */
type RequestDetails = Parameters<
  NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>
>[3];

/**
 * The origins, as Chromium itself holds them, of the frames that can have asked: the page's top frame, or every
 * frame below it that is at the asking address. Empty when that cannot be told.
 */
function askingOrigins(contents: WebContents, asker: Asker): readonly unknown[] {
  try {
    const top = contents.mainFrame;
    if (asker.isMainFrame) {
      return [top.origin];
    }
    return top.framesInSubtree
      .filter((frame) => frame.parent !== null && frame.url === asker.requestingUrl)
      .map((frame) => frame.origin);
  } catch {
    // The page went away while it was asking.
    return [];
  }
}

/**
 * One profile's site permissions: what pages may use, the questions that decides, and the answers a person asked
 * to keep. The rules are in `policy.ts` and `site-permissions.ts`; this module asks, remembers and tells Electron.
 */
export function createPermissions(deps: PermissionsDeps): Permissions {
  const remembers = !deps.private;
  const file = remembers ? deps.file : null;
  const store = createStore<SitePermissionsState>(
    file ? readSitePermissions(file.read()) : NO_SITE_PERMISSIONS,
  );
  /**
   * The questions that are open, by tab, origin, kind and whether the answer may be kept. Asking the same thing
   * again waits for the same answer; a question asked under control is never shared with one that offers to keep.
   */
  const open = new Map<string, Promise<PermissionSetting | null>>();

  /**
   * Whether an extension holds the tab, or controls the window that shows it. A question that cannot be answered
   * counts as yes: then nothing kept is used and nothing is kept, which is the careful side.
   */
  function held(tabId: string): boolean {
    try {
      return deps.controlled?.(tabId) === true;
    } catch {
      return true;
    }
  }

  function replace(next: SitePermissionsState): void {
    if (next !== store.get()) {
      store.set(next);
      file?.write(next);
    }
  }

  /**
   * Asks the person about one kind, and keeps the answer when they ask for that. The question offers that only
   * where an answer can be kept: not in a private profile, not for a page opened from a file, which is asked
   * each time, and not in a tab under control (`mayKeep` false), whose answers are for that one request.
   * `null`: the question was cancelled, which is a no that nobody keeps.
   */
  function ask(
    tabId: string,
    origin: string,
    permission: OriPermissionKind,
    mayKeep: boolean,
  ): Promise<PermissionSetting | null> {
    const keeps = remembers && keepsAnswersFor(origin) && mayKeep;
    const key = JSON.stringify([tabId, origin, permission, keeps]);
    const waiting = open.get(key);
    if (waiting) {
      return waiting;
    }
    const asked = deps.prompts
      .ask<'permission'>({ kind: 'permission', tabId, origin, permission, rememberable: keeps })
      .then((answer) => {
        if (answer === null) {
          return null;
        }
        const setting: PermissionSetting = answer.allow ? 'allow' : 'block';
        // A tab taken over while the question was open keeps nothing either, whatever the answer says.
        if (keeps && answer.remember && !held(tabId)) {
          replace(withSetting(store.get(), origin, permission, setting));
        }
        return setting;
      })
      .catch(() => null)
      .finally(() => open.delete(key));
    open.set(key, asked);
    return asked;
  }

  /**
   * Whether a page gets what it asked for. Every kind it asked for must be allowed, remembered or just now.
   * Electron's details are read in here, not by the handler: whatever they hold, a surprise ends as a refusal.
   */
  async function decide(
    contents: WebContents,
    owner: Owner,
    permission: string,
    details: RequestDetails,
  ): Promise<boolean> {
    const tab = owner(contents);
    const plan = planRequest({
      permission,
      mediaTypes: 'mediaTypes' in details ? details.mediaTypes : undefined,
      requestingUrl: details.requestingUrl,
      securityOrigin: 'securityOrigin' in details ? details.securityOrigin : undefined,
      tabUrl: tab?.url,
      frameOrigins: askingOrigins(contents, details),
    });
    // Under control the whole screen and the pointer lock are refused before anything else is weighed.
    if (tab && refusedUnderControl(permission) && held(tab.tabId)) {
      if (permission === 'fullscreen') {
        try {
          deps.screenRefused?.(tab.tabId);
        } catch {
          // Only the report is lost; the page is refused all the same.
        }
      }
      return false;
    }
    if (plan.action !== 'ask' || !tab) {
      return plan.action === 'allow';
    }
    const { origin, kinds } = plan;
    // In a tab under control a kept yes is not used and no answer is kept. Once under control, the whole
    // request stays so, even if the tab is given back while a question is open.
    let controlled = held(tab.tabId);
    // One remembered no settles it before anybody is asked about the rest.
    if (kinds.some((kind) => settingOf(store.get(), origin, kind) === 'block')) {
      return false;
    }
    for (const kind of kinds) {
      // Asked again before each question: the tab may have been taken over while an earlier one was open.
      controlled ||= held(tab.tabId);
      // Looked up again each time: an answer may have been kept while an earlier question was open.
      const remembered = settingOf(store.get(), origin, kind);
      if (remembered === 'allow' && !controlled) {
        continue;
      }
      const now = owner(contents);
      const stillThere = now?.tabId === tab.tabId && permissionOrigin(now.url) === origin;
      if (
        remembered === 'block' ||
        !stillThere ||
        (await ask(tab.tabId, origin, kind, !controlled)) !== 'allow'
      ) {
        return false;
      }
    }
    return true;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    watch(session, owner) {
      session.setPermissionRequestHandler((contents, permission, callback, details) => {
        // Electron throws when a request is answered twice, and a request that is never answered leaves the
        // page waiting for ever: whatever happens, it is answered exactly once.
        const answer = (granted: boolean): void => {
          try {
            callback(granted);
          } catch {
            // The request went away with its page.
          }
        };
        void decide(contents, owner, permission, details).then(answer, () => answer(false));
      });

      // A check is answered at once and never asks: yes only for what needs no question, and for a yes the
      // person asked to keep. So a check from a private window, or from a page opened from a file, never
      // passes for what a person decides: no answer is kept for either. Chromium also checks on behalf of no
      // page at all (a worker, a notification about to show); then the origin is all there is to go by. A page in
      // a tab under control gets no yes that was kept: its requests ask the person again.
      session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
        try {
          const tab = contents ? owner(contents) : undefined;
          if (tab && refusedUnderControl(permission) && held(tab.tabId)) {
            return false;
          }
          const plan = planCheck({
            permission,
            mediaType: details.mediaType,
            requestingOrigin,
            embeddingOrigin: details.embeddingOrigin,
            securityOrigin: details.securityOrigin,
            tabUrl: contents ? tab?.url : null,
            frameOrigins: contents ? askingOrigins(contents, details) : [],
          });
          return (
            plan.action === 'allow' ||
            (plan.action === 'remembered' &&
              !(tab && held(tab.tabId)) &&
              settingOf(store.get(), plan.origin, plan.kind) === 'allow')
          );
        } catch {
          return false;
        }
      });

      // Oriel has no screen picker. The request handler already refuses `display-capture`; this says no again
      // should a request for the screen, a window or a tab ever get this far.
      session.setDisplayMediaRequestHandler((_request, callback) => {
        try {
          callback(null);
        } catch {
          // The page that asked went away.
        }
      });
      // Oriel has no device chooser. The check handler already refuses HID, serial and USB before a page gets as
      // far as choosing; these say no again at every later step, so that no default of Electron's decides.
      // Bluetooth needs nothing here: with no `select-bluetooth-device` listener on a page Electron cancels every
      // request, and with no pairing handler it cancels every pairing that needs one.
      session.setDevicePermissionHandler(() => false);
      session.on('select-hid-device', (event, _details, callback) => {
        event.preventDefault();
        callback();
      });
      session.on('select-serial-port', (event, _ports, _contents, callback) => {
        event.preventDefault();
        callback('');
      });
      session.on('select-usb-device', (event, _details, callback) => {
        event.preventDefault();
        callback();
      });
      // A page's file picker was pointed at a place the system keeps to itself. Electron's documentation does
      // not say what happens when nobody answers, so this does: no.
      session.on('file-system-access-restricted', (_event, _details, callback) => callback('deny'));
    },
    request(tabId, origin, permission) {
      // Whoever may hold no permission is not asked about: there is nothing the person could say yes to.
      if (permissionOrigin(origin) !== origin || !isTrustworthyOrigin(origin)) {
        return Promise.resolve(null);
      }
      // In a tab under control the question offers nothing to keep, whatever was kept before.
      return ask(tabId, origin, permission, !held(tabId));
    },
    set({ origin, permission, setting }) {
      if (remembers) {
        replace(withSetting(store.get(), origin, permission, setting));
      }
    },
    clear(origin) {
      replace(withoutSite(store.get(), origin));
    },
  };
}
