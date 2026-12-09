/**
 * Electron's parts of the AI host, for `ai.ts`: the utility process, the hook that sends a session's pages to
 * it, what the browser itself knows about the page behind a call, and about the tab whose translated page is
 * to be checked.
 *
 * Thin on purpose. The rules are in `ai-policy.ts`, `ai-gate.ts` and `host-supervisor.ts`, and what the host
 * is started with in `host-options.ts`: none of them sees Electron. The end-to-end test is this file's test.
 */
import {
  type Session,
  utilityProcess,
  type UtilityProcess,
  webContents,
  type WebContents,
  webFrameMain,
} from 'electron';
import type { Caller } from '../../ai-host/protocol';
import { AI_HOST_PATH } from '../paths';
import type { TabOwner } from '../services';
import type { AiHostParts } from './ai';
import { hostStart } from './host-options';

export interface HostPartsDeps {
  /** Which tab a page belongs to. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
  /**
   * Start the host with the engine that answers by rule. Only an unpackaged Oriel may ask for it
   * (`app/services.ts`), and a host that runs from a packaged one takes no notice.
   */
  readonly scripted: boolean;
  /** The time between two questions to a host at work (`pingEveryOf` in `host-supervisor.ts`). */
  readonly pingEveryMs: number;
  /** The time the engine may take to read a model's file (`loadLimitOf` in `host-supervisor.ts`). */
  readonly loadLimitMs: number;
}

/**
 * The origin of the calling frame as Chromium holds it, or `undefined` unless that frame is in the page the tab
 * shows now. A frame of a page that was left (kept for Back) or is still being made ready is not.
 */
function frameOrigin(contents: WebContents, caller: Caller): unknown {
  try {
    const frame = webFrameMain.fromFrameToken(caller.renderProcessId, caller.frameToken);
    const top = frame?.top;
    const shown = contents.mainFrame;
    if (
      !frame ||
      frame.isDestroyed() ||
      !top ||
      top.processId !== shown.processId ||
      top.frameToken !== shown.frameToken
    ) {
      return undefined;
    }
    return frame.origin;
  } catch {
    // The frame went away while it was looked at.
    return undefined;
  }
}

export function createHostParts(deps: HostPartsDeps): AiHostParts<Session, UtilityProcess> {
  return {
    fork: () => {
      // What the host is started with is a safeguard of its own, decided where a test reads it.
      const { args, options } = hostStart({
        platform: process.platform,
        environment: process.env,
        program: process.execPath,
        scripted: deps.scripted,
      });
      return utilityProcess.fork(AI_HOST_PATH, args, options);
    },

    register: (session, process) => session.registerLocalAIHandler(process),

    pageOf(caller) {
      const contents = webContents.fromId(caller.webContentsId);
      const owner = contents && !contents.isDestroyed() ? deps.ownerOf(contents) : undefined;
      if (!contents || !owner) {
        return undefined;
      }
      return {
        profile: contents.session,
        tabId: owner.tabId,
        tabUrl: owner.url,
        frameOrigin: frameOrigin(contents, caller),
      };
    },

    tabOf(webContentsId) {
      try {
        const contents = webContents.fromId(webContentsId);
        const owner = contents && !contents.isDestroyed() ? deps.ownerOf(contents) : undefined;
        if (!contents || !owner) {
          return undefined;
        }
        return {
          profile: contents.session,
          tabId: owner.tabId,
          url: owner.url,
          // A private window's session is the one kind that is kept in memory alone (`sessions.ts`).
          private: !contents.session.isPersistent(),
        };
      } catch {
        // The page went away while it was looked at.
        return undefined;
      }
    },

    contentsOf: (session) =>
      webContents
        .getAllWebContents()
        .filter((contents) => !contents.isDestroyed() && contents.session === session)
        .map((contents) => contents.id),

    now: () => Date.now(),

    scripted: deps.scripted,

    pingEveryMs: deps.pingEveryMs,

    loadLimitMs: deps.loadLimitMs,

    after(ms, then) {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  };
}
