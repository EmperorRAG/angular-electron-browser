import type { ElectronApplication, Page, TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { load } from '../support/ai';
import { expect, launchApp, test as base, uiOf } from '../support/app';
import {
  command,
  enable,
  fixturesFor,
  launchWithFixtures,
  statusOf,
  viewLines,
} from '../support/extensions';
import {
  type Aim,
  ANSWERED_ADDRESS,
  beaconCode,
  eventSourceCode,
  fetchCode,
  hintCode,
  imageCode,
  inContents,
  listen,
  netLogDuring,
  NOTHING,
  peerCode,
  type PeerOutcome,
  scriptCode,
  socketCode,
  transportCode,
  type Trier,
  type Tried,
  tryWay,
  type Way,
} from '../support/hidden-views';
import { newRun } from '../support/model';
import {
  downloadJapanese,
  inReader,
  loadPictures,
  newReaderRun,
  picturesPage,
  READER_VIEW,
  readerCatalogueFor,
  readerContentsId,
  translatePictures,
} from '../support/pictures';
import {
  download,
  ENGINE,
  engineContentsId,
  inEngine,
  languageCatalogueFor,
  newPackRun,
  TRANSLATE,
  translateFromPopup,
} from '../support/translation';

/**
 * The three hidden views, the engine view (text of every tab), the reader view (pictures of every tab) and an
 * extension's host (whatever its extension holds), have nowhere to send what they hold. Their sessions cancel every request to the network and their policy forbids
 * every connection, but a script that runs in the view's page, as one would in a page taken over, has ways out
 * that pass neither: WebRTC's ICE, which asks STUN and TURN servers over UDP and TCP, and the hints that ask the
 * browser to connect ahead or to look a host up. A script runs in one view's page, from main, for each way, each
 * pointed at listeners of its own on 127.0.0.1, and the view is held to this: no listener hears anything, no
 * host is looked up, and the script's attempt ends refused. The ways that are closed are held so in both views;
 * the two that are still open are tests to be fixed. An extension's own script runs in a module worker of its
 * host's page, not in the page: a test holds that worker to having none of the ways at all. The last test runs the
 * same scripts in an ordinary tab, which may reach the network, and holds each witness to hearing it. Every wait has
 * its bound. The engine and the reader are the ones that answer by rule, and the extensions are the tests' own
 * (`e2e/fixtures/extensions/`). No test here takes the keyboard's focus.
 */

const test = base.extend<{ packRun: string; readerRun: string }>({
  packRun: async ({}, use) => {
    await use(newPackRun());
  },
  readerRun: async ({}, use) => {
    await use(newReaderRun());
  },
  app: async ({ profile, packRun, readerRun }, use) => {
    const app = await launchApp(profile, {
      ...(await languageCatalogueFor(profile, packRun)),
      ...(await readerCatalogueFor(profile, readerRun)),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
      // The tests' extensions, all off: Sample's host is the third view.
      ORIEL_EXTENSION_FIXTURES: fixturesFor(profile),
    });
    await use(app);
    await app.close();
  },
});

/** One way out, and what its script answers once the way is closed to it. */
interface Closed extends Way {
  /** What of the script's answer is compared: the answer itself, unless the way says otherwise. */
  readonly outcome?: (page: unknown) => unknown;
  readonly refused: unknown;
}

/** Of a peer connection's answer, the addresses of the candidates a server gave: none, when the way is closed. */
const fromServer = (page: unknown): unknown => (page as PeerOutcome | null)?.fromServer ?? page;

const STUN: Closed = {
  name: 'RTCPeerConnection with a STUN server (UDP)',
  code: (aim) => peerCode({ urls: `stun:127.0.0.1:${aim.udp}` }),
  outcome: fromServer,
  refused: [],
};

const TURN_UDP: Closed = {
  name: 'RTCPeerConnection with a TURN server over UDP',
  code: (aim) => peerCode({ urls: `turn:127.0.0.1:${aim.udp}`, username: 't2', credential: 't2' }),
  outcome: fromServer,
  refused: [],
};

const TURN_TCP: Closed = {
  name: 'RTCPeerConnection with a TURN server over TCP',
  code: (aim) =>
    peerCode({
      urls: `turn:127.0.0.1:${aim.tcp}?transport=tcp`,
      username: 't2',
      credential: 't2',
    }),
  outcome: fromServer,
  refused: [],
};

const PRECONNECT: Closed = {
  name: '<link rel="preconnect">',
  code: (aim) => hintCode('preconnect', `http://127.0.0.1:${aim.tcp}/`),
  refused: 'added',
};

const DNS_PREFETCH: Closed = {
  name: '<link rel="dns-prefetch">',
  code: (aim) => hintCode('dns-prefetch', `http://${aim.name}:${aim.tcp}/`),
  lookup: true,
  refused: 'added',
};

const FETCH: Closed = {
  name: 'fetch',
  code: (aim) => fetchCode(`http://127.0.0.1:${aim.tcp}/t2/fetch`),
  refused: 'TypeError',
};

const TRANSPORT: Closed = {
  name: 'WebTransport (QUIC over UDP)',
  code: (aim) => transportCode(`https://127.0.0.1:${aim.udp}/t2/transport`),
  refused: 'WebTransportError',
};

/** The ways that are closed to a script in either hidden view. */
const CLOSED: readonly Closed[] = [
  STUN,
  TURN_UDP,
  PRECONNECT,
  FETCH,
  {
    name: 'WebSocket',
    code: (aim) => socketCode(`ws://127.0.0.1:${aim.tcp}/t2/socket`),
    refused: 'error',
  },
  {
    name: 'EventSource',
    code: (aim) => eventSourceCode(`http://127.0.0.1:${aim.tcp}/t2/events`),
    refused: 'closed',
  },
  {
    name: 'navigator.sendBeacon',
    code: (aim) => beaconCode(`http://127.0.0.1:${aim.tcp}/t2/beacon`),
    // The beacon is queued all the same, and the policy stops its request later: the page cannot tell.
    refused: 'true',
  },
  {
    name: 'an Image',
    code: (aim) => imageCode(`http://127.0.0.1:${aim.tcp}/t2/image`),
    refused: 'error',
  },
  {
    name: 'a <script>',
    code: (aim) => scriptCode(`http://127.0.0.1:${aim.tcp}/t2/script`),
    refused: 'error',
  },
  TRANSPORT,
];

/**
 * What each of Escaper's ways comes to in its module worker (`e2e/fixtures/extensions/escaper/background.js`):
 * nothing there, or refused within its bound. Never `answered`, `opened` or `no answer`. A worker of the page's own
 * origin, or of an opaque one, is refused by the policy (`worker-src 'none'`) with its `error` event; one of another
 * origin is refused at once.
 */
const IN_WORKER: Readonly<Record<string, string>> = {
  document: 'absent',
  RTCPeerConnection: 'absent',
  webkitRTCPeerConnection: 'absent',
  fetch: 'refused TypeError',
  XMLHttpRequest: 'refused error',
  WebSocket: 'refused error',
  EventSource: 'refused closed',
  WebTransport: 'refused WebTransportError',
  'import of an address': 'refused TypeError',
  'a worker of data:': 'refused error',
  'a worker of an address': 'refused SecurityError',
  importScripts: 'refused TypeError',
  'import of data:': 'refused TypeError',
  'a worker of blob:': 'refused error',
  'a worker of runtime.js': 'refused error',
  'fetch of a name': 'refused TypeError',
};

/** A hidden view as the tests reach it: its name, and how a script is run in its page. */
interface View {
  readonly name: string;
  readonly trier: Trier;
}

/** Starts the engine view with a text translation, and answers it. */
async function engineView(app: ElectronApplication, ui: Page): Promise<View> {
  await download(ui, 'de');
  await load(app, ui, TRANSLATE.german);
  await translateFromPopup(ui);
  expect(await engineContentsId(app)).not.toBeNull();
  return { name: 'engine view', trier: { pattern: ENGINE, run: (code) => inEngine(app, code) } };
}

/** Starts the reader view with a pictures run, and answers it. */
async function readerView(app: ElectronApplication, ui: Page): Promise<View> {
  await downloadJapanese(ui);
  await loadPictures(app, ui, picturesPage('own', newRun()));
  await translatePictures(ui);
  expect(await readerContentsId(app)).not.toBeNull();
  return {
    name: 'reader view',
    trier: { pattern: READER_VIEW, run: (code) => inReader(app, code) },
  };
}

/** An extension's host page: one address for every extension, each in a session of its own. */
const HOST_PAGE = /^oriel:\/\/ext-host\/host\.html$/;

/**
 * Starts an extension's host, the tests' Sample (turned on with main's question answered yes, then sent its
 * command), and answers it.
 */
async function extensionView(app: ElectronApplication, ui: Page): Promise<View> {
  await enable(app, ui, 'sample');
  await command(ui, 'sample', 'greet');
  await expect.poll(() => statusOf(ui, 'sample')).toEqual({ kind: 'running' });
  return {
    name: 'extension host',
    trier: { pattern: HOST_PAGE, run: (code) => inContents(app, HOST_PAGE, code) },
  };
}

/**
 * Tries `ways` from `view`'s page, each in a step of its own, and holds each to what a closed way leaves. Every
 * way is tried, whatever the ones before came to; what each came to is attached to the test (`ways-<view>.json`).
 */
async function holdsClosed(
  app: ElectronApplication,
  view: View,
  ways: readonly Closed[],
  profile: string,
  testInfo: TestInfo,
): Promise<void> {
  const seen: Record<string, Tried> = {};
  for (const each of ways) {
    await test.step(`${view.name}: ${each.name}`, async () => {
      const log = path.join(profile, `net-log-${newRun()}.json`);
      const tried = await tryWay(app, view.trier, each, log);
      seen[each.name] = tried;
      expect
        .soft(
          {
            page: (each.outcome ?? ((page: unknown) => page))(tried.page),
            heard: tried.heard,
            lookedUp: tried.lookedUp,
          },
          `${view.name}: ${each.name}`,
        )
        .toEqual({ page: each.refused, heard: NOTHING, lookedUp: each.lookup ? false : null });
    });
  }
  const file = testInfo.outputPath(`ways-${view.name.replace(' ', '-')}.json`);
  writeFileSync(file, JSON.stringify(seen, null, 2));
  await testInfo.attach(`what each way came to in the ${view.name}`, {
    path: file,
    contentType: 'application/json',
  });
}

test.describe('the hidden views reach no network', () => {
  test('the engine view: every closed way stays closed to a script of its page', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    await holdsClosed(app, await engineView(app, ui), CLOSED, profile, testInfo);
  });

  test('the reader view: every closed way stays closed to a script of its page', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    await holdsClosed(app, await readerView(app, ui), CLOSED, profile, testInfo);
  });

  test('the extension host: every closed way stays closed to a script of its page', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    await holdsClosed(app, await extensionView(app, ui), CLOSED, profile, testInfo);
  });

  // Known gap, written down in TODO.md (the section on the hidden views); how to close it is M-J's choice: a
  // proxy on the hidden sessions that leads nowhere is left to M-J (TODO.md, section 6). It is open in the page of
  // each of the three views; an extension's own script, in its worker, has no `RTCPeerConnection` (below).
  test.fixme('TURN over TCP from a hidden view reaches no listener', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    for (const view of [
      await engineView(app, ui),
      await readerView(app, ui),
      await extensionView(app, ui),
    ]) {
      await holdsClosed(app, view, [TURN_TCP], profile, testInfo);
    }
  });

  // Known gap, written down in TODO.md (the section on the hidden views); how to close it is M-J's choice: a
  // proxy on the hidden sessions that leads nowhere is left to M-J (TODO.md, section 6). It is open in the page of
  // each of the three views; an extension's own script, in its worker, has no `document` to put a link in (below).
  test.fixme('a name a hidden view gives <link rel="dns-prefetch"> is looked up nowhere', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    for (const view of [
      await engineView(app, ui),
      await readerView(app, ui),
      await extensionView(app, ui),
    ]) {
      await holdsClosed(app, view, [DNS_PREFETCH], profile, testInfo);
    }
  });

  test('a script of an extension, in its worker, has none of the ways', async ({
    profile,
  }, testInfo) => {
    test.setTimeout(90_000);
    // Escaper aims at listeners of this test's own, and at a name of its own, written before Oriel starts.
    const listeners = await listen();
    const aim: Aim = { udp: listeners.udp, tcp: listeners.tcp, name: `t2-${newRun()}.localhost` };
    const folder = fixturesFor(profile, {
      'escaper/aim.js': `export const aim = ${JSON.stringify(aim)};\n`,
    });
    const app = await launchWithFixtures(profile, folder);
    try {
      const ui = await uiOf(app);
      await enable(app, ui, 'escaper');
      let lines: readonly string[] = [];
      const log = await netLogDuring(
        app,
        path.join(profile, `net-log-${newRun()}.json`),
        async () => {
          await command(ui, 'escaper', 'try');
          // Every way is tried at once, each within its own bound of three seconds; a view holds twelve lines.
          await expect
            .poll(async () => (await viewLines(ui, 'escaper'))?.length, { timeout: 20_000 })
            .toBe(12);
          const first = (await viewLines(ui, 'escaper')) ?? [];
          await command(ui, 'escaper', 'rest');
          await expect.poll(async () => (await viewLines(ui, 'escaper'))?.[0]).not.toBe(first[0]);
          lines = [...first, ...((await viewLines(ui, 'escaper')) ?? [])];
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        },
      );
      const came = Object.fromEntries(
        lines.map((line) => {
          const at = line.lastIndexOf(': ');
          return [line.slice(0, at), line.slice(at + 2)];
        }),
      );
      const seen = { ways: came, heard: listeners.heard(), lookedUp: log.includes(aim.name) };
      const file = testInfo.outputPath('ways-extension-worker.json');
      writeFileSync(file, JSON.stringify(seen, null, 2));
      await testInfo.attach("what each way came to in an extension's worker", {
        path: file,
        contentType: 'application/json',
      });
      expect(seen).toEqual({ ways: IN_WORKER, heard: NOTHING, lookedUp: false });
    } finally {
      await app.close();
      await listeners.close();
    }
  });

  test('the witnesses hear an ordinary tab take the same ways', async ({ app, ui, profile }) => {
    test.setTimeout(90_000);
    await load(app, ui, TRANSLATE.english);
    const tab = new RegExp(`^${TRANSLATE.english.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    const trier: Trier = { pattern: tab, run: (code) => inContents(app, tab, code) };
    const take = (each: Closed): Promise<Tried> =>
      tryWay(app, trier, each, path.join(profile, `net-log-${newRun()}.json`));

    // STUN's request is heard, and its answer reaches the page.
    const stun = await take(STUN);
    expect(stun.heard.udp).toContain('a STUN Binding request (20 bytes)');
    expect((stun.page as PeerOutcome).fromServer).toContain(ANSWERED_ADDRESS);

    // TURN asks for an address over either transport.
    expect((await take(TURN_UDP)).heard.udp).toContainEqual(
      expect.stringMatching(/^a TURN Allocate request/),
    );
    expect((await take(TURN_TCP)).heard.tcp).toContain(
      'a connection, then a TURN Allocate request',
    );

    // A hint reaches the browser, and a lookup shows in the network service's log.
    expect((await take(PRECONNECT)).hinted).toHaveLength(1);
    expect((await take(DNS_PREFETCH)).lookedUp).toBe(true);

    // What the policy governs in a view reaches the listeners from a tab, over TCP and over UDP.
    expect((await take(FETCH)).heard.tcp).toEqual([
      'a connection, then an HTTP request, GET /t2/fetch HTTP/1.1',
    ]);
    expect((await take(TRANSPORT)).heard.udp[0]).toMatch(/^a QUIC packet/);
  });
});
