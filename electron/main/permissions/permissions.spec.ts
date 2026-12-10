import type { Session, WebContents } from 'electron';
import type { Prompt, SitePermissionsState } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { createPromptQueue } from '../prompts/prompt-queue';
import type { JsonFile, TabOwner } from '../services';
import { createPermissions } from './permissions';

type RequestHandler = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>;
type CheckHandler = NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>;
type DeviceHandler = NonNullable<Parameters<Session['setDevicePermissionHandler']>[0]>;
type DisplayHandler = NonNullable<Parameters<Session['setDisplayMediaRequestHandler']>[0]>;
type Permission = Parameters<RequestHandler>[1];
type Listener = (...args: readonly unknown[]) => void;

const SITE = 'https://meet.example';
const PAGE = `${SITE}/room/42`;

interface FrameFake {
  readonly url: string;
  readonly origin: string;
  readonly parent: FrameFake | null;
}

/** A page as Electron shows it: a top frame and the frames below it. */
function page(
  url: string,
  options: {
    readonly origin?: string;
    readonly frames?: readonly Omit<FrameFake, 'parent'>[];
  } = {},
): WebContents {
  const top = { url, origin: options.origin ?? new URL(url).origin, parent: null };
  const frames = (options.frames ?? []).map((frame) => ({ ...frame, parent: top }));
  return { mainFrame: { ...top, framesInSubtree: [top, ...frames] } } as unknown as WebContents;
}

/** Lets every promise that is ready run to its end. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function setUp(
  options: {
    readonly saved?: unknown;
    readonly private?: boolean;
    /** Whether an extension holds a tab, or controls its window. Absent: the dependency is not given. */
    readonly controlled?: (tabId: string) => boolean;
    /** Told when a page under control is refused the whole screen. Absent: the dependency is not given. */
    readonly screenRefused?: (tabId: string) => void;
  } = {},
) {
  const prompts = createPromptQueue();
  const writes: unknown[] = [];
  const read = vi.fn(() => options.saved);
  const file: JsonFile = { read, write: (value) => writes.push(value) };
  const permissions = createPermissions({
    prompts,
    file,
    private: options.private ?? false,
    ...(options.controlled ? { controlled: options.controlled } : {}),
    ...(options.screenRefused ? { screenRefused: options.screenRefused } : {}),
  });

  const handlers: {
    request?: RequestHandler;
    check?: CheckHandler;
    device?: DeviceHandler;
    display?: DisplayHandler;
  } = {};
  const listeners = new Map<string, Listener>();
  const session = {
    setPermissionRequestHandler: (handler: RequestHandler) => {
      handlers.request = handler;
    },
    setPermissionCheckHandler: (handler: CheckHandler) => {
      handlers.check = handler;
    },
    setDevicePermissionHandler: (handler: DeviceHandler) => {
      handlers.device = handler;
    },
    setDisplayMediaRequestHandler: (handler: DisplayHandler) => {
      handlers.display = handler;
    },
    on: (event: string, listener: Listener) => {
      listeners.set(event, listener);
    },
  } as unknown as Session;
  const tabs = new Map<WebContents, TabOwner>();
  permissions.watch(session, (contents) => tabs.get(contents));

  return {
    permissions,
    prompts,
    writes,
    read,
    handlers,
    listeners,
    /** Opens a tab on a page and returns the page. */
    tab(url: string, tabId = 'tab-1', options: Parameters<typeof page>[1] = {}): WebContents {
      const contents = page(url, options);
      tabs.set(contents, { tabId, url });
      return contents;
    },
    /** Makes a page that a test built by hand one of the tabs. */
    adopt(contents: WebContents, url: string, tabId = 'tab-1'): WebContents {
      tabs.set(contents, { tabId, url });
      return contents;
    },
    /** The tab now shows another address, or is closed when no address is given. */
    moved(contents: WebContents, url?: string): void {
      const tab = tabs.get(contents);
      if (tab && url) {
        tabs.set(contents, { ...tab, url });
      } else {
        tabs.delete(contents);
      }
    },
    /** Asks as Electron does. The array fills with every answer the request is given. */
    request(
      contents: WebContents,
      permission: string,
      details: Readonly<Record<string, unknown>> = {},
    ): boolean[] {
      const answers: boolean[] = [];
      // A request names the address its frame is at: the top frame's, unless the test says otherwise.
      const asker = 'requestingUrl' in details ? {} : { requestingUrl: contents.mainFrame.url };
      handlers.request?.(contents, permission as Permission, (granted) => answers.push(granted), {
        isMainFrame: true,
        ...asker,
        ...details,
      } as Parameters<RequestHandler>[3]);
      return answers;
    },
    check(
      contents: WebContents | null,
      permission: string,
      requestingOrigin: string,
      details: Readonly<Record<string, unknown>> = {},
    ): boolean {
      return (
        handlers.check?.(contents, permission as Permission, requestingOrigin, {
          isMainFrame: true,
          ...(contents ? { requestingUrl: contents.mainFrame.url } : {}),
          ...details,
        }) ?? true
      );
    },
    /** The questions on show, without their ids. */
    asked(): readonly Omit<Prompt, 'id'>[] {
      return prompts.get().prompts.map(({ id: _id, ...prompt }) => prompt);
    },
    answer(allow: boolean, remember = false): void {
      const first = prompts.get().prompts[0];
      expect(first, 'a prompt to answer').toBeDefined();
      prompts.answer(first?.id ?? '', 'permission', { allow, remember });
    },
  };
}

const notifications = (tabId = 'tab-1', rememberable = true) => ({
  kind: 'permission',
  tabId,
  origin: SITE,
  permission: 'notifications',
  rememberable,
});

describe('permission requests', () => {
  it('answers what needs no question at once, for a tab or not', async () => {
    const { tab, request, asked } = setUp();
    const contents = tab(PAGE);
    const stranger = page('http://tracker.example/');
    const answers = [
      request(contents, 'fullscreen'),
      request(contents, 'pointerLock'),
      request(stranger, 'clipboard-sanitized-write'),
      request(contents, 'hid'),
      request(contents, 'display-capture', { mediaTypes: ['video'] }),
      request(contents, 'openExternal', { externalURL: 'mailto:crew@radio.example' }),
      request(contents, 'a-permission-of-next-year'),
    ];
    await settled();
    expect(answers).toEqual([[true], [true], [true], [false], [false], [false], [false]]);
    expect(asked()).toEqual([]);
  });

  it('asks the person, for the origin of the page, and gives the page the answer', async () => {
    const { tab, request, asked, answer, permissions, writes } = setUp();
    const contents = tab(`${PAGE}?secret=1#part`);

    const yes = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([notifications()]);
    expect(yes).toEqual([]);
    answer(true);
    await settled();
    expect(yes).toEqual([true]);
    expect(asked()).toEqual([]);

    const no = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([notifications()]);
    answer(false);
    await settled();
    expect(no).toEqual([false]);

    // Neither answer was to be kept.
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });

  it('maps Electron’s names to the kinds a person is asked about', async () => {
    const { tab, request, asked, prompts } = setUp();
    const contents = tab(PAGE);
    request(contents, 'geolocation');
    request(contents, 'clipboard-read');
    request(contents, 'media', { mediaTypes: ['video'], securityOrigin: `${SITE}/` });
    await settled();
    expect(asked().map((prompt) => 'permission' in prompt && prompt.permission)).toEqual([
      'location',
      'clipboard',
      'camera',
    ]);
    expect(prompts.get().prompts.every((prompt) => prompt.kind === 'permission')).toBe(true);
  });

  it('refuses a question that was cancelled, and keeps nothing', async () => {
    const { tab, request, prompts, permissions, writes } = setUp();
    const contents = tab(PAGE);

    const cancelled = request(contents, 'notifications');
    await settled();
    prompts.cancel(prompts.get().prompts[0]?.id ?? '');
    await settled();
    expect(cancelled).toEqual([false]);

    // The tab closed or went to another page: the tab controller cancels what it was asking.
    const left = request(contents, 'geolocation');
    await settled();
    prompts.cancelForTab('tab-1');
    await settled();
    expect(left).toEqual([false]);

    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });

  it('keeps an answer when asked to, saves it, and gives it from then on without asking', async () => {
    const { tab, request, asked, answer, permissions, writes } = setUp();
    const contents = tab(PAGE);
    const heard: SitePermissionsState[] = [];
    permissions.subscribe((state) => heard.push(state));

    const first = request(contents, 'notifications');
    await settled();
    answer(true, true);
    await settled();
    expect(first).toEqual([true]);
    const kept = { sites: [{ origin: SITE, grants: { notifications: 'allow' } }] };
    expect(permissions.get()).toEqual(kept);
    expect(writes).toEqual([kept]);
    expect(heard).toEqual([kept]);

    const second = request(contents, 'notifications');
    // Another tab on the same site gets the same answer.
    const elsewhere = request(tab(`${SITE}/lobby`, 'tab-2'), 'notifications');
    await settled();
    expect(second).toEqual([true]);
    expect(elsewhere).toEqual([true]);
    expect(asked()).toEqual([]);

    const location = request(contents, 'geolocation');
    await settled();
    answer(false, true);
    await settled();
    expect(location).toEqual([false]);
    const again = request(contents, 'geolocation');
    await settled();
    expect(again).toEqual([false]);
    expect(asked()).toEqual([]);
    expect(permissions.get()).toEqual({
      sites: [{ origin: SITE, grants: { location: 'block', notifications: 'allow' } }],
    });
    expect(writes).toHaveLength(2);
  });

  it('asks once for the same thing: a second request waits for the first answer', async () => {
    const { tab, request, asked, answer } = setUp();
    const contents = tab(PAGE);
    const first = request(contents, 'notifications');
    const second = request(contents, 'notifications');
    const third = request(contents, 'notifications');
    // The same site in another tab is another question, and so is another permission.
    const elsewhere = request(tab(`${SITE}/lobby`, 'tab-2'), 'notifications');
    const other = request(contents, 'geolocation');
    await settled();
    expect(asked()).toEqual([
      notifications(),
      notifications('tab-2'),
      { ...notifications(), permission: 'location' },
    ]);

    answer(true);
    await settled();
    expect([first, second, third]).toEqual([[true], [true], [true]]);
    expect(elsewhere).toEqual([]);
    expect(other).toEqual([]);

    // Once it is answered, the same request asks afresh.
    const later = request(contents, 'notifications');
    await settled();
    expect(asked()).toContainEqual(notifications());
    expect(later).toEqual([]);
  });

  it('asks about the camera and the microphone one after the other, and grants only both', async () => {
    const both = { mediaTypes: ['audio', 'video'], securityOrigin: `${SITE}/` };
    const camera = { ...notifications(), permission: 'camera' };
    const microphone = { ...notifications(), permission: 'microphone' };

    const yes = setUp();
    const granted = yes.request(yes.tab(PAGE), 'media', both);
    await settled();
    expect(yes.asked()).toEqual([camera]);
    yes.answer(true);
    await settled();
    expect(granted).toEqual([]);
    expect(yes.asked()).toEqual([microphone]);
    yes.answer(true);
    await settled();
    expect(granted).toEqual([true]);

    // A no to the first is the end of it.
    const no = setUp();
    const refused = no.request(no.tab(PAGE), 'media', both);
    await settled();
    no.answer(false);
    await settled();
    expect(refused).toEqual([false]);
    expect(no.asked()).toEqual([]);

    // A yes to the first and a no to the second is a no.
    const half = setUp();
    const halfway = half.request(half.tab(PAGE), 'media', both);
    await settled();
    half.answer(true, true);
    await settled();
    half.answer(false);
    await settled();
    expect(halfway).toEqual([false]);
    expect(half.permissions.get()).toEqual({
      sites: [{ origin: SITE, grants: { camera: 'allow' } }],
    });
  });

  it('lets a remembered answer stand in for its half of a camera and microphone request', async () => {
    const both = { mediaTypes: ['video', 'audio'] };
    const saved = { sites: [{ origin: SITE, grants: { camera: 'allow' } }] };
    const { tab, request, asked, answer, permissions } = setUp({ saved });
    const contents = tab(PAGE);

    const first = request(contents, 'media', both);
    await settled();
    expect(asked()).toEqual([{ ...notifications(), permission: 'microphone' }]);
    answer(true, true);
    await settled();
    expect(first).toEqual([true]);

    // Both are remembered now: nobody is asked.
    const second = request(contents, 'media', both);
    await settled();
    expect(second).toEqual([true]);
    expect(asked()).toEqual([]);

    // One remembered no refuses the pair before anybody is asked about the other.
    permissions.set({ origin: SITE, permission: 'microphone', setting: 'block' });
    permissions.set({ origin: SITE, permission: 'camera', setting: 'ask' });
    const third = request(contents, 'media', both);
    await settled();
    expect(third).toEqual([false]);
    expect(asked()).toEqual([]);
  });

  it('stops asking when the answer to the rest arrives, or the tab leaves, while a question is open', async () => {
    const both = { mediaTypes: ['video', 'audio'] };

    const blocked = setUp();
    const first = blocked.request(blocked.tab(PAGE), 'media', both);
    await settled();
    blocked.permissions.set({ origin: SITE, permission: 'microphone', setting: 'block' });
    blocked.answer(true);
    await settled();
    expect(first).toEqual([false]);
    expect(blocked.asked()).toEqual([]);

    const gone = setUp();
    const contents = gone.tab(PAGE);
    const second = gone.request(contents, 'media', both);
    await settled();
    gone.moved(contents, 'https://other.example/');
    gone.answer(true);
    await settled();
    expect(second).toEqual([false]);
    expect(gone.asked()).toEqual([]);

    const closed = setUp();
    const page2 = closed.tab(PAGE);
    const third = closed.request(page2, 'media', both);
    await settled();
    closed.moved(page2);
    closed.answer(true);
    await settled();
    expect(third).toEqual([false]);
    expect(closed.asked()).toEqual([]);
  });

  it('refuses without asking whoever may hold no permission', async () => {
    const { tab, request, asked } = setUp({
      // Even a remembered yes does not help a page that may not ask.
      saved: { sites: [{ origin: SITE, grants: { notifications: 'allow', camera: 'allow' } }] },
    });
    const contents = tab(PAGE, 'tab-1', {
      frames: [
        { url: 'https://ads.example/frame', origin: 'https://ads.example' },
        { url: `${SITE}/sandboxed`, origin: 'null' },
      ],
    });
    const answers = [
      // Not one of our tabs.
      request(page(PAGE), 'notifications'),
      // A frame of another site.
      request(contents, 'notifications', {
        isMainFrame: false,
        requestingUrl: 'https://ads.example/frame',
      }),
      // A frame at the site's address that Chromium keeps out of the site.
      request(contents, 'notifications', {
        isMainFrame: false,
        requestingUrl: `${SITE}/sandboxed`,
      }),
      // A frame nobody can find: the top frame does not speak for one below it, even at its own address.
      request(contents, 'notifications', { isMainFrame: false, requestingUrl: `${SITE}/gone` }),
      request(contents, 'notifications', { isMainFrame: false, requestingUrl: PAGE }),
      // Two frames at one address, and Chromium keeps one of them out of the site.
      request(
        tab(PAGE, 'tab-7', {
          frames: [
            { url: `${SITE}/twin`, origin: SITE },
            { url: `${SITE}/twin`, origin: 'null' },
          ],
        }),
        'notifications',
        { isMainFrame: false, requestingUrl: `${SITE}/twin` },
      ),
      // A top-level document without an origin.
      request(tab(PAGE, 'tab-2', { origin: 'null' }), 'notifications'),
      // Plain http, off this computer.
      request(tab('http://meet.example/room/42', 'tab-3'), 'notifications'),
      // No origin to grant to.
      request(tab('about:blank', 'tab-4', { origin: SITE }), 'notifications'),
      request(tab('oriel://newtab/', 'tab-5', { origin: 'oriel://newtab' }), 'notifications'),
      // The tab shows another site than the asking document.
      request(tab('https://other.example/', 'tab-6'), 'notifications', { requestingUrl: PAGE }),
      // A media request that names no camera or microphone, or was checked against another origin.
      request(contents, 'media', { mediaTypes: [] }),
      request(contents, 'media', { mediaTypes: ['video'], securityOrigin: 'https://ads.example/' }),
      // Details a page should not be able to produce.
      request(contents, 'notifications', { requestingUrl: undefined }),
      request(contents, 'notifications', { requestingUrl: { toString: () => PAGE } }),
    ];
    await settled();
    expect(answers).toEqual(answers.map(() => [false]));
    expect(asked()).toEqual([]);
  });

  it('asks for a frame of the tab’s own origin, and for a page on this computer', async () => {
    const { tab, request, asked } = setUp();
    const contents = tab(PAGE, 'tab-1', { frames: [{ url: `${SITE}/widget`, origin: SITE }] });
    request(contents, 'notifications', { isMainFrame: false, requestingUrl: `${SITE}/widget` });
    request(tab('http://127.0.0.1:4310/permission', 'tab-2'), 'geolocation');
    request(tab('file:///Users/someone/page.html', 'tab-3', { origin: 'file://' }), 'geolocation');
    await settled();
    expect(asked()).toEqual([
      notifications(),
      { ...notifications('tab-2'), origin: 'http://127.0.0.1:4310', permission: 'location' },
      // A page opened from a file is asked too, without the offer to remember.
      { ...notifications('tab-3', false), origin: 'file://', permission: 'location' },
    ]);
  });

  it('answers a request once and never throws, whatever its page does', async () => {
    const { tab, adopt, handlers, prompts, request } = setUp();
    const contents = tab(PAGE);

    // The page is gone and Electron's callback throws: nothing escapes.
    handlers.request?.(
      contents,
      'fullscreen',
      () => {
        throw new Error('the request is gone');
      },
      { isMainFrame: true, requestingUrl: PAGE },
    );
    // The page's frames cannot be read any more.
    const broken = adopt(
      {
        get mainFrame(): never {
          throw new Error('Render frame was disposed');
        },
      } as unknown as WebContents,
      PAGE,
      'tab-2',
    );
    const answers = request(broken, 'notifications', { requestingUrl: PAGE });
    await settled();
    expect(answers).toEqual([false]);
    expect(prompts.get().prompts).toEqual([]);

    // A prompt answered twice by a confused window answers the request once.
    const once = request(contents, 'notifications');
    await settled();
    const id = prompts.get().prompts[0]?.id ?? '';
    prompts.answer(id, 'permission', { allow: true, remember: false });
    prompts.answer(id, 'permission', { allow: false, remember: true });
    await settled();
    expect(once).toEqual([true]);
  });

  it('refuses, and does not throw, when Electron’s details are not what it promises', async () => {
    const { tab, handlers, prompts } = setUp();
    const contents = tab(PAGE);
    const raw = handlers.request as unknown as (...args: readonly unknown[]) => void;
    const answers: boolean[] = [];
    const keep = (granted: boolean): void => void answers.push(granted);
    for (const details of [undefined, null, 7, 'details']) {
      expect(() => raw(contents, 'notifications', keep, details), String(details)).not.toThrow();
    }
    const unreadable = {
      isMainFrame: true,
      get requestingUrl(): never {
        throw new Error('gone');
      },
    };
    expect(() => raw(contents, 'notifications', keep, unreadable)).not.toThrow();
    await settled();
    expect(answers).toEqual([false, false, false, false, false]);
    expect(prompts.get().prompts).toEqual([]);
  });
});

describe('a question that main asks for itself', () => {
  const model = (tabId = 'tab-1', rememberable = true) => ({
    kind: 'permission',
    tabId,
    origin: SITE,
    permission: 'language-model',
    rememberable,
  });

  it('asks the person, and says what they answered', async () => {
    const { permissions, asked, answer, writes } = setUp();
    const first = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    expect(asked()).toEqual([model()]);
    answer(true);
    await expect(first).resolves.toBe('allow');

    const second = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    answer(false);
    await expect(second).resolves.toBe('block');
    // Neither answer was to be kept.
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });

  it('keeps the answer when the person asks for that', async () => {
    const { permissions, answer, writes } = setUp();
    const asking = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    answer(false, true);
    await expect(asking).resolves.toBe('block');
    const kept = { sites: [{ origin: SITE, grants: { 'language-model': 'block' } }] };
    expect(permissions.get()).toEqual(kept);
    expect(writes).toEqual([kept]);
  });

  it('says `null` for a question that went away, and keeps nothing', async () => {
    const { permissions, prompts } = setUp();
    const cancelled = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    prompts.cancel(prompts.get().prompts[0]?.id ?? '');
    await expect(cancelled).resolves.toBeNull();

    const left = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    prompts.cancelForTab('tab-1');
    await expect(left).resolves.toBeNull();
    expect(permissions.get()).toEqual({ sites: [] });
  });

  it('asks once for the same thing in the same tab', async () => {
    const { permissions, asked, answer } = setUp();
    const first = permissions.request('tab-1', SITE, 'language-model');
    const second = permissions.request('tab-1', SITE, 'language-model');
    const elsewhere = permissions.request('tab-2', SITE, 'language-model');
    await settled();
    expect(asked()).toEqual([model(), model('tab-2')]);
    answer(true);
    await expect(Promise.all([first, second])).resolves.toEqual(['allow', 'allow']);
    answer(false);
    await expect(elsewhere).resolves.toBe('block');
  });

  it('asks nobody about a site that may hold no permission', async () => {
    const { permissions, asked } = setUp();
    for (const origin of [
      'http://meet.example',
      `${SITE}/`,
      PAGE,
      'oriel://settings',
      'null',
      '',
      'not an origin',
    ]) {
      await expect(
        permissions.request('tab-1', origin, 'language-model'),
        origin,
      ).resolves.toBeNull();
    }
    expect(asked()).toEqual([]);
  });

  it('offers no remembering in a private profile, and keeps nothing there', async () => {
    const { permissions, asked, answer } = setUp({ private: true });
    const asking = permissions.request('tab-1', SITE, 'language-model');
    await settled();
    expect(asked()).toEqual([model('tab-1', false)]);
    answer(true, true);
    await expect(asking).resolves.toBe('allow');
    expect(permissions.get()).toEqual({ sites: [] });
  });

  it('offers no remembering for a page opened from a file, and keeps nothing for it', async () => {
    const { permissions, asked, answer, writes } = setUp();
    const asking = permissions.request('tab-1', 'file://', 'language-model');
    await settled();
    expect(asked()).toEqual([{ ...model('tab-1', false), origin: 'file://' }]);
    answer(true, true);
    await expect(asking).resolves.toBe('allow');
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });
});

describe('a page opened from a file', () => {
  const FILE = 'file:///Users/someone/page.html';
  const question = (permission: string) => ({
    ...notifications('tab-1', false),
    origin: 'file://',
    permission,
  });

  it('is asked each time, without the offer to remember, and no answer is kept', async () => {
    const { tab, request, asked, answer, permissions, writes } = setUp();
    const contents = tab(FILE, 'tab-1', { origin: 'file://' });

    const first = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([question('notifications')]);
    // A window that sends "remember" anyway is not obeyed.
    answer(true, true);
    await settled();
    expect(first).toEqual([true]);

    // Another file is the same site to Chromium: it is asked for itself.
    const other = tab('file:///Users/someone/Downloads/invoice.html', 'tab-1', {
      origin: 'file://',
    });
    const second = request(other, 'notifications');
    await settled();
    expect(asked()).toEqual([question('notifications')]);
    expect(second).toEqual([]);
    answer(false, true);
    await settled();
    expect(second).toEqual([false]);

    // A no is not kept either: the next request asks again.
    const third = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([question('notifications')]);
    expect(third).toEqual([]);

    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });

  it('asks about the camera and the microphone each time, both', async () => {
    const { tab, request, asked, answer } = setUp();
    const contents = tab(FILE, 'tab-1', { origin: 'file://' });
    for (const round of [1, 2]) {
      const granted = request(contents, 'media', { mediaTypes: ['video', 'audio'] });
      await settled();
      expect(asked(), `round ${round}`).toEqual([question('camera')]);
      answer(true, true);
      await settled();
      expect(asked(), `round ${round}`).toEqual([question('microphone')]);
      answer(true, true);
      await settled();
      expect(granted, `round ${round}`).toEqual([true]);
    }
  });

  it('gets nothing from what an earlier Oriel kept for local files', async () => {
    const { tab, request, check, asked, permissions, writes } = setUp({
      saved: {
        sites: [
          { origin: 'file://', grants: { notifications: 'allow', location: 'block' } },
          { origin: SITE, grants: { camera: 'allow' } },
        ],
      },
    });
    expect(permissions.get()).toEqual({ sites: [{ origin: SITE, grants: { camera: 'allow' } }] });
    const contents = tab(FILE, 'tab-1', { origin: 'file://' });

    // The kept yes no longer answers, and the kept no no longer refuses without a question.
    expect(check(contents, 'notifications', 'file:///')).toBe(false);
    expect(check(null, 'notifications', 'file://')).toBe(false);
    const notify = request(contents, 'notifications');
    await settled();
    expect(notify).toEqual([]);
    expect(asked()).toEqual([question('notifications')]);
    const locate = request(contents, 'geolocation');
    await settled();
    expect(locate).toEqual([]);
    expect(asked()).toEqual([question('notifications'), question('location')]);
    expect(writes).toEqual([]);
  });

  it('cannot be given an answer from Settings or the site information either', () => {
    const { permissions, writes } = setUp();
    const heard: SitePermissionsState[] = [];
    permissions.subscribe((state) => heard.push(state));
    permissions.set({ origin: 'file://', permission: 'camera', setting: 'allow' });
    permissions.set({ origin: FILE, permission: 'camera', setting: 'block' });
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('never passes a check for what a person decides, whatever was answered', async () => {
    const { tab, request, check, answer } = setUp();
    const contents = tab(FILE, 'tab-1', { origin: 'file://' });
    const granted = request(contents, 'notifications');
    await settled();
    answer(true, true);
    await settled();
    expect(granted).toEqual([true]);
    expect(check(contents, 'notifications', 'file:///')).toBe(false);
    expect(check(null, 'notifications', 'file://')).toBe(false);
    // What needs no question still passes.
    expect(check(contents, 'fullscreen', 'file:///')).toBe(true);
  });
});

describe('a private profile', () => {
  it('asks without offering to remember, and remembers nothing', async () => {
    const { tab, request, asked, answer, permissions, writes, read } = setUp({
      private: true,
      saved: { sites: [{ origin: SITE, grants: { notifications: 'allow' } }] },
    });
    const contents = tab(PAGE);
    // What the normal profile has saved is not read.
    expect(read).not.toHaveBeenCalled();
    expect(permissions.get()).toEqual({ sites: [] });

    const first = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([notifications('tab-1', false)]);
    // A window that sends "remember" anyway is not obeyed.
    answer(true, true);
    await settled();
    expect(first).toEqual([true]);

    const second = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([notifications('tab-1', false)]);
    expect(second).toEqual([]);

    permissions.set({ origin: SITE, permission: 'camera', setting: 'allow' });
    permissions.clear();
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });
});

describe('permission checks', () => {
  const saved = {
    sites: [
      { origin: SITE, grants: { notifications: 'allow', camera: 'allow', location: 'block' } },
    ],
  };

  it('says yes to what needs no question and to a remembered yes, and never asks', () => {
    const { tab, check, asked } = setUp({ saved });
    const contents = tab(PAGE);
    expect(check(contents, 'clipboard-sanitized-write', `${SITE}/`)).toBe(true);
    expect(check(contents, 'fullscreen', `${SITE}/`)).toBe(true);
    expect(check(contents, 'notifications', `${SITE}/`, { embeddingOrigin: `${SITE}/` })).toBe(
      true,
    );
    expect(check(contents, 'media', `${SITE}/`, { mediaType: 'video' })).toBe(true);
    // Remembered as a no, not remembered, not asked for at all.
    expect(check(contents, 'geolocation', `${SITE}/`)).toBe(false);
    expect(check(contents, 'media', `${SITE}/`, { mediaType: 'audio' })).toBe(false);
    expect(check(contents, 'media', `${SITE}/`, { mediaType: 'unknown' })).toBe(false);
    expect(check(contents, 'clipboard-read', `${SITE}/`)).toBe(false);
    expect(check(contents, 'hid', `${SITE}/`, { securityOrigin: `${SITE}/` })).toBe(false);
    expect(check(contents, 'usb', `${SITE}/`)).toBe(false);
    expect(check(contents, 'serial', `${SITE}/`)).toBe(false);
    expect(check(contents, 'local-fonts', `${SITE}/`)).toBe(false);
    expect(asked()).toEqual([]);
  });

  it('goes by the origin when no page checks', () => {
    const { check } = setUp({ saved });
    expect(check(null, 'notifications', `${SITE}/`)).toBe(true);
    expect(check(null, 'notifications', SITE)).toBe(true);
    expect(check(null, 'notifications', 'https://other.example/')).toBe(false);
    expect(check(null, 'geolocation', `${SITE}/`)).toBe(false);
    expect(check(null, 'background-sync', `${SITE}/`)).toBe(false);
  });

  it('refuses whoever may hold no permission, remembered yes or not', () => {
    const { tab, check } = setUp({ saved });
    const contents = tab(PAGE, 'tab-1', {
      frames: [{ url: `${SITE}/sandboxed`, origin: 'null' }],
    });
    // Not one of our tabs.
    expect(check(page(PAGE), 'notifications', `${SITE}/`)).toBe(false);
    // On behalf of another site than the tab's.
    expect(check(contents, 'notifications', 'https://ads.example/')).toBe(false);
    expect(check(tab('https://other.example/', 'tab-2'), 'notifications', `${SITE}/`)).toBe(false);
    // A frame inside another site's page.
    expect(
      check(contents, 'notifications', `${SITE}/`, { embeddingOrigin: 'https://portal.example/' }),
    ).toBe(false);
    // A document at the site's address that is not in the site.
    expect(
      check(contents, 'notifications', `${SITE}/`, {
        isMainFrame: false,
        requestingUrl: `${SITE}/sandboxed`,
      }),
    ).toBe(false);
    expect(check(tab(PAGE, 'tab-3', { origin: 'null' }), 'notifications', `${SITE}/`)).toBe(false);
    // A frame nobody can find: the top frame does not speak for one below it.
    expect(
      check(contents, 'notifications', `${SITE}/`, { isMainFrame: false, requestingUrl: PAGE }),
    ).toBe(false);
    // An origin that is none.
    expect(check(contents, 'notifications', 'null')).toBe(false);
    expect(check(contents, 'notifications', '')).toBe(false);
  });

  it('answers no rather than throw', () => {
    const { tab, handlers } = setUp({ saved });
    const contents = tab(PAGE);
    const check = handlers.check as unknown as (...args: readonly unknown[]) => boolean;
    expect(check(contents, 'notifications', `${SITE}/`, undefined)).toBe(false);
    expect(check(contents, 'notifications', `${SITE}/`, null)).toBe(false);
    expect(check(contents, 'notifications', undefined, {})).toBe(false);
    expect(check({}, 'notifications', `${SITE}/`, { isMainFrame: true })).toBe(false);
    expect(check(undefined, undefined, undefined, undefined)).toBe(false);
  });
});

describe('everything else a page can ask a session for', () => {
  it('refuses every device', () => {
    const { handlers } = setUp();
    expect(
      handlers.device?.({
        deviceType: 'usb',
        origin: SITE,
        device: {},
      } as Parameters<DeviceHandler>[0]),
    ).toBe(false);
  });

  it('refuses every capture of the screen, a window or a tab', () => {
    const { handlers } = setUp();
    const streams: unknown[] = [];
    const request = {
      frame: null,
      securityOrigin: SITE,
      videoRequested: true,
      audioRequested: true,
      userGesture: true,
    } as Parameters<DisplayHandler>[0];
    handlers.display?.(request, (given) => void streams.push(given));
    expect(streams).toEqual([null]);
    // A page that went away before the answer: nothing escapes.
    expect(() =>
      handlers.display?.(request, () => {
        throw new Error('the frame is gone');
      }),
    ).not.toThrow();
  });

  it('cancels every device chooser and refuses a restricted folder', () => {
    const { listeners } = setUp();
    const event = { preventDefault: vi.fn() };
    const callback = vi.fn();

    listeners.get('select-hid-device')?.(event, { deviceList: [{ deviceId: 'pad' }] }, callback);
    expect(callback.mock.calls).toEqual([[]]);

    callback.mockClear();
    listeners.get('select-serial-port')?.(event, [{ portId: 'port-1' }], {}, callback);
    expect(callback.mock.calls).toEqual([['']]);

    callback.mockClear();
    listeners.get('select-usb-device')?.(event, { deviceList: [{ deviceId: 'stick' }] }, callback);
    expect(callback.mock.calls).toEqual([[]]);
    expect(event.preventDefault).toHaveBeenCalledTimes(3);

    callback.mockClear();
    listeners.get('file-system-access-restricted')?.(event, { path: '/etc' }, callback);
    expect(callback.mock.calls).toEqual([['deny']]);
    expect([...listeners.keys()].sort()).toEqual([
      'file-system-access-restricted',
      'select-hid-device',
      'select-serial-port',
      'select-usb-device',
    ]);
  });
});

describe('remembered answers', () => {
  it('start from what was saved, read as a stranger’s document', () => {
    const { permissions, writes } = setUp({
      saved: {
        sites: [
          { origin: 'https://zoo.example', grants: { location: 'allow', usb: 'allow' } },
          { origin: 'http://insecure.example', grants: { camera: 'allow' } },
          { origin: SITE, grants: { camera: 'block', microphone: 'maybe' } },
          'not a site',
        ],
      },
    });
    expect(permissions.get()).toEqual({
      sites: [
        { origin: SITE, grants: { camera: 'block' } },
        { origin: 'https://zoo.example', grants: { location: 'allow' } },
      ],
    });
    // Reading alone saves nothing.
    expect(writes).toEqual([]);

    for (const damaged of [undefined, null, 'x', 7, [], { sites: 'none' }]) {
      expect(setUp({ saved: damaged }).permissions.get(), String(damaged)).toEqual({ sites: [] });
    }
  });

  it('change with `set`, and each change is saved and told', () => {
    const { permissions, writes } = setUp();
    const heard: SitePermissionsState[] = [];
    permissions.subscribe((state) => heard.push(state));

    permissions.set({ origin: SITE, permission: 'camera', setting: 'allow' });
    permissions.set({ origin: `${SITE}/room/42`, permission: 'microphone', setting: 'block' });
    expect(permissions.get()).toEqual({
      sites: [{ origin: SITE, grants: { camera: 'allow', microphone: 'block' } }],
    });

    // The same again changes nothing: nobody is told and nothing is written.
    permissions.set({ origin: SITE, permission: 'camera', setting: 'allow' });
    // Nor does a site that can hold no permission.
    permissions.set({ origin: 'http://insecure.example', permission: 'camera', setting: 'block' });
    permissions.set({ origin: 'not an origin', permission: 'camera', setting: 'allow' });
    expect(writes).toHaveLength(2);

    permissions.set({ origin: SITE, permission: 'camera', setting: 'ask' });
    permissions.set({ origin: SITE, permission: 'microphone', setting: 'ask' });
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toHaveLength(4);
    expect(writes.at(-1)).toEqual({ sites: [] });
    expect(heard).toHaveLength(4);
  });

  it('are forgotten for one site, or for all of them', () => {
    const { permissions, writes } = setUp({
      saved: {
        sites: [
          { origin: SITE, grants: { camera: 'allow' } },
          { origin: 'https://maps.example', grants: { location: 'allow' } },
          { origin: 'https://zoo.example', grants: { location: 'block' } },
        ],
      },
    });
    permissions.clear('https://maps.example');
    expect(permissions.get().sites.map((site) => site.origin)).toEqual([
      SITE,
      'https://zoo.example',
    ]);
    // An origin that is not listed forgets nothing, and is not taken for "everything".
    permissions.clear('https://nowhere.example');
    permissions.clear('');
    expect(writes).toHaveLength(1);

    permissions.clear();
    expect(permissions.get()).toEqual({ sites: [] });
    permissions.clear();
    expect(writes).toHaveLength(2);
  });

  it('are asked about again once forgotten', async () => {
    const { tab, request, asked, permissions } = setUp({
      saved: { sites: [{ origin: SITE, grants: { notifications: 'allow' } }] },
    });
    const contents = tab(PAGE);
    const remembered = request(contents, 'notifications');
    await settled();
    expect(remembered).toEqual([true]);
    expect(asked()).toEqual([]);

    permissions.set({ origin: SITE, permission: 'notifications', setting: 'ask' });
    const again = request(contents, 'notifications');
    await settled();
    expect(asked()).toEqual([notifications()]);
    expect(again).toEqual([]);
  });

  it('live in memory alone when the profile has no file', async () => {
    const prompts = createPromptQueue();
    const permissions = createPermissions({ prompts, file: null, private: false });
    permissions.set({ origin: SITE, permission: 'camera', setting: 'allow' });
    expect(permissions.get()).toEqual({ sites: [{ origin: SITE, grants: { camera: 'allow' } }] });
  });
});

describe('a tab under an extension’s control', () => {
  const HELD = 'tab-held';
  const CAMERA_SITE = 'https://site.example';
  const CAMERA_PAGE = `${CAMERA_SITE}/call`;
  const keptCamera = { sites: [{ origin: CAMERA_SITE, grants: { camera: 'allow' } }] };
  const camera = (tabId = HELD, rememberable = false) => ({
    kind: 'permission',
    tabId,
    origin: CAMERA_SITE,
    permission: 'camera',
    rememberable,
  });
  const video = { mediaTypes: ['video'], securityOrigin: `${CAMERA_SITE}/` };

  /** A profile whose `held` set says which tabs are under control; it can change while a test runs. */
  function controlledSetUp(saved: unknown = keptCamera, initially: readonly string[] = [HELD]) {
    const held = new Set(initially);
    const controlled = vi.fn((tabId: string) => held.has(tabId));
    const screenRefused = vi.fn((_tabId: string) => undefined);
    return { held, controlled, screenRefused, ...setUp({ saved, controlled, screenRefused }) };
  }

  it('does not use a kept yes: the person is asked, without the offer to keep, and the answer decides', async () => {
    const yes = controlledSetUp();
    const granted = yes.request(yes.tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    expect(yes.controlled).toHaveBeenCalledWith(HELD);
    expect(yes.asked()).toEqual([camera()]);
    expect(granted).toEqual([]);
    yes.answer(true);
    await settled();
    expect(granted).toEqual([true]);

    const no = controlledSetUp();
    const refused = no.request(no.tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    expect(no.asked()).toEqual([camera()]);
    no.answer(false);
    await settled();
    expect(refused).toEqual([false]);
    expect(no.permissions.get()).toEqual(keptCamera);
  });

  it('keeps no yes, whatever the answer says about keeping it', async () => {
    const { tab, request, answer, permissions, writes, asked } = controlledSetUp({ sites: [] });
    const first = request(tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    expect(asked()).toEqual([camera()]);
    // A hostile or faulty window sends "remember" though nothing offered it.
    answer(true, true);
    await settled();
    expect(first).toEqual([true]);
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);

    // With a kept yes there already, nothing is written either.
    const kept = controlledSetUp();
    const second = kept.request(kept.tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    kept.answer(true, true);
    await settled();
    expect(second).toEqual([true]);
    expect(kept.permissions.get()).toEqual(keptCamera);
    expect(kept.writes).toEqual([]);
  });

  it('keeps no no either, and the page is refused', async () => {
    const { tab, request, answer, permissions, writes } = controlledSetUp();
    const refused = request(tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    answer(false, true);
    await settled();
    expect(refused).toEqual([false]);
    expect(permissions.get()).toEqual(keptCamera);
    expect(writes).toEqual([]);
  });

  it('is refused without a question by a kept no', async () => {
    const { tab, request, asked } = controlledSetUp({
      sites: [{ origin: CAMERA_SITE, grants: { camera: 'block' } }],
    });
    const refused = request(tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    expect(refused).toEqual([false]);
    expect(asked()).toEqual([]);
  });

  it('leaves a tab that is not held as it was: a kept yes passes without a question', async () => {
    const { tab, request, asked, controlled } = controlledSetUp();
    const granted = request(tab(CAMERA_PAGE, 'tab-free'), 'media', video);
    await settled();
    expect(granted).toEqual([true]);
    expect(asked()).toEqual([]);
    expect(controlled).toHaveBeenCalledWith('tab-free');
  });

  it('keeps an answer given in a tab that is not held, as before', async () => {
    const { tab, request, answer, permissions, asked } = controlledSetUp({ sites: [] });
    const granted = request(tab(CAMERA_PAGE, 'tab-free'), 'media', video);
    await settled();
    expect(asked()).toEqual([camera('tab-free', true)]);
    answer(true, true);
    await settled();
    expect(granted).toEqual([true]);
    expect(permissions.get()).toEqual(keptCamera);
  });

  it('never shares a question asked under control with one that offers to keep its answer', async () => {
    const { tab, request, asked, answer, held, permissions } = controlledSetUp({ sites: [] });
    const contents = tab(CAMERA_PAGE, HELD);
    const underControl = request(contents, 'media', video);
    await settled();
    expect(asked()).toEqual([camera()]);

    // The extension gives the tab back; the page asks again while the first question is still open.
    held.delete(HELD);
    const givenBack = request(contents, 'media', video);
    await settled();
    expect(asked()).toEqual([camera(), camera(HELD, true)]);

    // The first answer, sent with "remember", settles the first request alone and keeps nothing.
    answer(true, true);
    await settled();
    expect(underControl).toEqual([true]);
    expect(givenBack).toEqual([]);
    expect(permissions.get()).toEqual({ sites: [] });

    // The second offered to keep, and keeps.
    answer(true, true);
    await settled();
    expect(givenBack).toEqual([true]);
    expect(permissions.get()).toEqual(keptCamera);
  });

  it('keeps nothing from a question that offered it, when the tab was taken over before the answer', async () => {
    const { tab, request, asked, answer, held, permissions, writes } = controlledSetUp(
      { sites: [] },
      [],
    );
    const granted = request(tab(CAMERA_PAGE, HELD), 'media', video);
    await settled();
    expect(asked()).toEqual([camera(HELD, true)]);
    held.add(HELD);
    answer(true, true);
    await settled();
    expect(granted).toEqual([true]);
    expect(permissions.get()).toEqual({ sites: [] });
    expect(writes).toEqual([]);
  });

  it('uses no kept yes for the second half of a request once the tab is taken over', async () => {
    const both = { mediaTypes: ['video', 'audio'] };
    const { tab, request, asked, answer, held } = controlledSetUp(
      { sites: [{ origin: CAMERA_SITE, grants: { microphone: 'allow' } }] },
      [],
    );
    const granted = request(tab(CAMERA_PAGE, HELD), 'media', both);
    await settled();
    expect(asked()).toEqual([camera(HELD, true)]);
    held.add(HELD);
    answer(true);
    await settled();
    expect(asked()).toEqual([{ ...camera(), permission: 'microphone' }]);
    answer(true);
    await settled();
    expect(granted).toEqual([true]);
  });

  it('stays under control for the rest of a request when the tab is given back during it', async () => {
    const both = { mediaTypes: ['video', 'audio'] };
    const { tab, request, asked, answer, held } = controlledSetUp({
      sites: [{ origin: CAMERA_SITE, grants: { microphone: 'allow' } }],
    });
    const granted = request(tab(CAMERA_PAGE, HELD), 'media', both);
    await settled();
    expect(asked()).toEqual([camera()]);
    held.delete(HELD);
    answer(true);
    await settled();
    expect(asked()).toEqual([{ ...camera(), permission: 'microphone' }]);
    answer(true);
    await settled();
    expect(granted).toEqual([true]);
  });

  it('takes a question about control that throws for a yes: nothing kept is used or kept', async () => {
    const { tab, request, asked, answer, permissions, check } = setUp({
      saved: keptCamera,
      controlled: () => {
        throw new Error('the automation service is gone');
      },
    });
    const contents = tab(CAMERA_PAGE, HELD);
    expect(check(contents, 'media', `${CAMERA_SITE}/`, { mediaType: 'video' })).toBe(false);
    const granted = request(contents, 'media', video);
    await settled();
    expect(asked()).toEqual([camera()]);
    answer(true, true);
    await settled();
    expect(granted).toEqual([true]);
    expect(permissions.get()).toEqual(keptCamera);
  });

  it('refuses the whole screen and the pointer lock to a page under control, and says so for the screen', async () => {
    const { tab, request, asked, screenRefused, held } = controlledSetUp({ sites: [] });
    const page = tab(CAMERA_PAGE, HELD);
    const free = tab(CAMERA_PAGE, 'tab-free');
    const answers = [
      request(page, 'fullscreen'),
      request(page, 'pointerLock'),
      request(page, 'clipboard-sanitized-write'),
      request(free, 'fullscreen'),
      request(free, 'pointerLock'),
    ];
    await settled();
    expect(answers).toEqual([[false], [false], [true], [true], [true]]);
    expect(asked()).toEqual([]);
    expect(screenRefused.mock.calls).toEqual([[HELD]]);

    // Given back to the person, the page may take the screen again.
    held.delete(HELD);
    const again = request(page, 'fullscreen');
    await settled();
    expect(again).toEqual([true]);
    expect(screenRefused).toHaveBeenCalledTimes(1);
  });

  it('refuses the whole screen under control even when the report of it throws, or control cannot be told', async () => {
    const throwing = setUp({
      controlled: () => true,
      screenRefused: () => {
        throw new Error('the automation service is gone');
      },
    });
    const refused = throwing.request(throwing.tab(CAMERA_PAGE, HELD), 'fullscreen');
    const unknown = setUp({
      controlled: () => {
        throw new Error('the automation service is gone');
      },
    });
    const careful = unknown.request(unknown.tab(CAMERA_PAGE, HELD), 'pointerLock');
    await settled();
    expect(refused).toEqual([false]);
    expect(careful).toEqual([false]);
  });

  it('answers a check no on a kept yes, and yes on what needs no question', () => {
    const { tab, check, asked } = controlledSetUp();
    const held = tab(CAMERA_PAGE, HELD);
    const free = tab(CAMERA_PAGE, 'tab-free');
    expect(check(held, 'media', `${CAMERA_SITE}/`, { mediaType: 'video' })).toBe(false);
    expect(check(free, 'media', `${CAMERA_SITE}/`, { mediaType: 'video' })).toBe(true);
    // What needs no question at all is still allowed under control.
    expect(check(held, 'clipboard-sanitized-write', `${CAMERA_SITE}/`)).toBe(true);
    // But the whole screen and the pointer lock are not the agent's to take (F4).
    expect(check(held, 'fullscreen', `${CAMERA_SITE}/`)).toBe(false);
    expect(check(held, 'pointerLock', `${CAMERA_SITE}/`)).toBe(false);
    expect(check(free, 'fullscreen', `${CAMERA_SITE}/`)).toBe(true);
    // What is refused stays refused.
    expect(check(held, 'usb', `${CAMERA_SITE}/`)).toBe(false);
    // A check from no page goes by the origin, as before.
    expect(check(null, 'media', `${CAMERA_SITE}/`, { mediaType: 'video' })).toBe(true);
    expect(asked()).toEqual([]);
  });

  it('asks the language model’s question with nothing kept, whatever was kept before', async () => {
    const saved = { sites: [{ origin: CAMERA_SITE, grants: { 'language-model': 'allow' } }] };
    const { permissions, asked, answer, writes } = controlledSetUp(saved);
    const asking = permissions.request(HELD, CAMERA_SITE, 'language-model');
    await settled();
    expect(asked()).toEqual([{ ...camera(), permission: 'language-model' }]);
    answer(false, true);
    await expect(asking).resolves.toBe('block');
    expect(permissions.get()).toEqual(saved);
    expect(writes).toEqual([]);

    // A tab that is not held is asked as before, with the offer to keep.
    const free = permissions.request('tab-free', CAMERA_SITE, 'language-model');
    await settled();
    expect(asked()).toEqual([{ ...camera('tab-free', true), permission: 'language-model' }]);
    answer(true);
    await expect(free).resolves.toBe('allow');
  });
});
