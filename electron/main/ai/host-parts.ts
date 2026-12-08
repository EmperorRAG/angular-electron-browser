/**
 * Electron's parts of the AI host, for `ai.ts`: the utility process, the hook that sends a session's pages to
 * it, and what the browser itself knows about the page behind a call.
 *
 * Thin on purpose. The rules are in `ai-policy.ts`, `ai-gate.ts` and `host-supervisor.ts`, which never see
 * Electron; the end-to-end test is this file's test.
 */
import {
  type Session,
  utilityProcess,
  type UtilityProcess,
  webContents,
  type WebContents,
  webFrameMain,
} from 'electron';
import path from 'node:path';
import { type Caller, SCRIPTED_ENGINE_ARGUMENT } from '../../ai-host/protocol';
import { AI_HOST_PATH } from '../paths';
import type { TabOwner } from '../services';
import type { AiHostParts } from './ai';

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
}

/** The variables the host is started with, by platform: where temporary files go, and what Windows cannot do without. */
const KEPT: readonly string[] =
  process.platform === 'win32' ? ['SystemRoot', 'windir', 'TEMP', 'TMP'] : ['TMPDIR'];

/**
 * The host's environment: a few variables by name. The host runs native code over text that pages send, and has
 * no use for whatever else the browser was started with: tokens, a proxy's password, the paths of a shell.
 * It is never empty, because Electron hands a process that is given an empty environment the browser's whole one.
 */
function hostEnvironment(): Record<string, string> {
  const environment: Record<string, string> = { ORIEL_AI_HOST: '1' };
  for (const name of KEPT) {
    const value = process.env[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  return environment;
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
    fork: () =>
      utilityProcess.fork(AI_HOST_PATH, deps.scripted ? [SCRIPTED_ENGINE_ARGUMENT] : [], {
        serviceName: 'Oriel AI',
        env: hostEnvironment(),
        // Beside Oriel's own program, wherever Oriel was started from. Windows looks for a library that native
        // code names without a folder in the working folder too, and that folder may be a download's.
        cwd: path.dirname(process.execPath),
        // The host has nowhere to print. It prints nothing of its own, but the engine's library and the runtime
        // do when something fails, and what they print may quote a page. (To read it while working on the
        // host, let the last of these be 'inherit' for the time.)
        stdio: ['ignore', 'ignore', 'ignore'],
      }),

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

    contentsOf: (session) =>
      webContents
        .getAllWebContents()
        .filter((contents) => !contents.isDestroyed() && contents.session === session)
        .map((contents) => contents.id),

    now: () => Date.now(),

    pingEveryMs: deps.pingEveryMs,

    after(ms, then) {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    },
  };
}
