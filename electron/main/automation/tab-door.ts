/**
 * The `TabDoor` the tab controller makes for one tab of a window that is not private and hands the automation
 * service alone (plan A.7). It holds the tab's view door and functions of the controller's, and exposes nothing
 * of the tab beyond `TabDoor`: no web contents, no view, no `Tab`.
 *
 * - `navigate` goes only to `http:` and `https:`, without a user name or password, and through the controller's
 *   own navigation, which the one address policy judges as it judges a person's.
 * - `isolated` runs one of Oriel's fixed scripts in `AUTOMATION_WORLD`, never `PAGE_WORLD`, and only while the
 *   document is the one it began in.
 * - `fit` gives a page not on show the page area's size, and with the protocol attached the metrics override,
 *   which the door clears when the tab comes on show and before its protocol door detaches (AM-3).
 *
 * Pure: types only, and no `electron`.
 */
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type { TabContent } from '@oriel/contract';
import type { PageMethod, ProtocolDoor, TabDoor, ViewDoor } from './doors';

/**
 * The isolated world of a tab's main frame in which automation's fixed scripts run (`TabDoor.isolated`): not the
 * page's own world (0), and not `PAGE_WORLD` (1999), the translation's. The page's scripts reach neither.
 */
export const AUTOMATION_WORLD = 2077;

/** How long the metrics override and its undoing may take (AM-3). */
export const OVERRIDE_MS = 1_000;

export interface TabDoorDeps {
  /** The tab's view door; its `marks` stay with the controller. */
  readonly view: ViewDoor<PageMethod>;
  readonly tabId: string;
  readonly windowId: string;
  /** `Tab.documents`: counts the documents the tab has left. */
  readonly documents: () => number;
  /** The tab's contents are gone. */
  readonly gone: () => boolean;
  readonly shows: () => TabContent['kind'];
  readonly url: () => string;
  readonly title: () => string;
  /** The tab's page is the one on show in its window. */
  readonly onShow: () => boolean;
  /** The page area's `fit(view)`: bounds and one visible moment for a view not on show. */
  readonly fit: () => void;
  /** The controller's own navigation, judged by the address policy as a person's is. */
  readonly navigate: (url: string) => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly reload: () => void;
  readonly activate: () => void;
  /** Closes the tab without the page's leave question. */
  readonly close: () => void;
  readonly leaveFullscreen: () => void;
  /** `executeJavaScriptInIsolatedWorld(world, [{ code }])` of the tab's main frame. */
  readonly runIsolated: (world: number, code: string) => Promise<unknown>;
  /** Calls `listener` each time the controller puts the tab on show; answers its unsubscribe. */
  readonly whenShown: (listener: () => void) => () => void;
}

/**
 * `true`: an address automation may send a tab to. Only `http:` and `https:`, without a user name or password,
 * and at most `AUTOMATION_LIMITS.url` characters: never `file:`, `oriel:`, `view-source:`, `javascript:`, `data:`,
 * `blob:` or `devtools:`.
 */
export function isAutomationUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > AUTOMATION_LIMITS.url || !URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  return (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

export function createTabDoor(deps: TabDoorDeps): TabDoor {
  const view = deps.view;
  const inner = view.protocol;
  /** The metrics override is set on the page (`fit`), and owed its undoing. */
  let overridden = false;

  const clearOverride = (): void => {
    if (!overridden) {
      return;
    }
    overridden = false;
    if (inner.attached) {
      // Best effort: the session's end clears it too.
      inner.send('Emulation.clearDeviceMetricsOverride', {}, OVERRIDE_MS).catch(() => undefined);
    }
  };

  deps.whenShown(clearOverride);
  inner.onDetached(() => {
    // Chromium drops a session's overrides with the session.
    overridden = false;
  });

  /** The view's protocol door, whose `detach` first clears the metrics override. */
  const protocol: ProtocolDoor<PageMethod> = {
    get attached() {
      return inner.attached;
    },
    attach: () => inner.attach(),
    detach() {
      clearOverride();
      inner.detach();
    },
    send: (method, params, ms) => inner.send(method, params, ms),
    onEvent: (listener) => inner.onEvent(listener),
    onDetached: (listener) => inner.onDetached(listener),
  };

  return {
    protocol,
    size: () => view.size(),
    zoom: () => view.zoom(),
    capture: () => view.capture(),
    input: (event) => view.input(event),
    tabId: deps.tabId,
    windowId: deps.windowId,
    document: () => deps.documents(),
    shows: () => deps.shows(),
    url: () => deps.url(),
    title: () => deps.title(),
    onShow: () => deps.onShow(),
    async fit() {
      if (deps.gone() || deps.onShow()) {
        // The page on show has the page area's size already.
        return;
      }
      deps.fit();
      // Without the override a hidden tab lays out at no size, and takes no press and no key (S3).
      const size = view.size();
      if (!inner.attached || size === null) {
        return;
      }
      overridden = true;
      try {
        await inner.send(
          'Emulation.setDeviceMetricsOverride',
          { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: false },
          OVERRIDE_MS,
        );
      } catch {
        // The capture or the press that follows finds the page still without its size, and says so.
      }
    },
    navigate(url) {
      if (!isAutomationUrl(url)) {
        throw new TypeError('Automation goes only to http: and https: addresses.');
      }
      deps.navigate(url);
    },
    back: () => deps.back(),
    forward: () => deps.forward(),
    reload: () => deps.reload(),
    activate: () => deps.activate(),
    // Without the page's leave question. Only the automation service calls it (U7), and only for a tab the
    // extension opened itself.
    close: () => deps.close(),
    leaveFullscreen: () => deps.leaveFullscreen(),
    async isolated(code) {
      // The document the call begins in. Electron runs the script only once a loading page has stopped, so it
      // may run in a later document: the answer is taken only if the tab still holds this one. (`TabDoor` gives
      // no way to name the caller's own document; the interfaces' keeper has the defect.)
      const at = deps.documents();
      if (deps.gone()) {
        throw new Error('The page has gone.');
      }
      // Oriel's fixed script as it is given: nothing is added to it.
      const result = await deps.runIsolated(AUTOMATION_WORLD, code);
      if (deps.gone() || deps.documents() !== at) {
        throw new Error('The page has gone.');
      }
      return result;
    },
  };
}
