import type { ElectronApplication, TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { load } from '../support/ai';
import { expect, launchApp, test as base } from '../support/app';
import {
  ANSWERED_ADDRESS,
  beaconCode,
  eventSourceCode,
  fetchCode,
  hintCode,
  imageCode,
  inContents,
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
 * The two hidden views, the engine view (text of every tab) and the reader view (pictures of every tab), have
 * nowhere to send what they hold. Their sessions cancel every request to the network, and their policy forbids
 * every connection; but a script that runs in the view's page, as one would in a page taken over, has ways out
 * that pass neither: WebRTC's ICE, which asks STUN and TURN servers over UDP and TCP, and the hints that ask the
 * browser to look a host up or to connect ahead. Each test runs a script in one view's page, from main, for every
 * way, each pointed at listeners of its own on 127.0.0.1, and holds the view to this: no listener hears anything,
 * no host is looked up, and the script's attempt ends refused. A last test runs the same scripts in an ordinary
 * tab, which may reach the network, to show that each witness hears what it is there to hear. The engine and the
 * reader are the ones that answer by rule. No test here takes the keyboard's focus.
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

const fromServer = (page: unknown): unknown => (page as PeerOutcome | null)?.fromServer ?? page;

const WAYS: readonly Closed[] = [
  {
    name: 'RTCPeerConnection with a STUN server (UDP)',
    code: (aim) => peerCode({ urls: `stun:127.0.0.1:${aim.udp}` }),
    outcome: fromServer,
    refused: [],
  },
  {
    name: 'RTCPeerConnection with a TURN server over TCP',
    code: (aim) =>
      peerCode({
        urls: `turn:127.0.0.1:${aim.tcp}?transport=tcp`,
        username: 't2',
        credential: 't2',
      }),
    outcome: fromServer,
    refused: [],
  },
  {
    name: '<link rel="preconnect">',
    code: (aim) => hintCode('preconnect', `http://127.0.0.1:${aim.tcp}/`),
    refused: 'added',
  },
  {
    name: '<link rel="dns-prefetch">',
    code: (aim) => hintCode('dns-prefetch', `http://${aim.name}:${aim.tcp}/`),
    lookup: true,
    refused: 'added',
  },
  {
    name: 'fetch',
    code: (aim) => fetchCode(`http://127.0.0.1:${aim.tcp}/t2/fetch`),
    refused: 'TypeError',
  },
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
  {
    name: 'WebTransport (QUIC over UDP)',
    code: (aim) => transportCode(`https://127.0.0.1:${aim.udp}/t2/transport`),
    refused: 'WebTransportError',
  },
];

/** The way of `WAYS` by its name. */
const way = (name: string): Closed => {
  const found = WAYS.find((each) => each.name === name);
  if (!found) {
    throw new Error(`No way named ${name}.`);
  }
  return found;
};

/**
 * Tries every way from `trier`'s page, each in a step of its own, and holds each to what a closed way leaves.
 * Every way is tried, whatever the ones before came to; what each came to is attached to the test.
 */
async function holdsEveryWay(
  app: ElectronApplication,
  view: string,
  trier: Trier,
  profile: string,
  testInfo: TestInfo,
): Promise<void> {
  const seen: Record<string, Tried> = {};
  for (const each of WAYS) {
    await test.step(each.name, async () => {
      const tried = await tryWay(app, trier, each, path.join(profile, `net-log-${newRun()}.json`));
      seen[each.name] = tried;
      expect
        .soft(
          {
            page: (each.outcome ?? ((page: unknown) => page))(tried.page),
            heard: tried.heard,
            lookedUp: tried.lookedUp,
          },
          `${view}: ${each.name}`,
        )
        .toEqual({ page: each.refused, heard: NOTHING, lookedUp: each.lookup ? false : null });
    });
  }
  const file = testInfo.outputPath('ways.json');
  writeFileSync(file, JSON.stringify(seen, null, 2));
  await testInfo.attach(`what each way came to in the ${view}`, {
    path: file,
    contentType: 'application/json',
  });
}

test.describe('the hidden views reach no network', () => {
  test('the engine view: no way a script of its page has gets anything out', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    await download(ui, 'de');
    await load(app, ui, TRANSLATE.german);
    await translateFromPopup(ui);
    expect(await engineContentsId(app)).not.toBeNull();

    await holdsEveryWay(
      app,
      'engine view',
      { pattern: ENGINE, run: (code) => inEngine(app, code) },
      profile,
      testInfo,
    );
  });

  test('the reader view: no way a script of its page has gets anything out', async ({
    app,
    ui,
    profile,
  }, testInfo) => {
    test.setTimeout(120_000);
    await downloadJapanese(ui);
    await loadPictures(app, ui, picturesPage('own', newRun()));
    await translatePictures(ui);
    expect(await readerContentsId(app)).not.toBeNull();

    await holdsEveryWay(
      app,
      'reader view',
      { pattern: READER_VIEW, run: (code) => inReader(app, code) },
      profile,
      testInfo,
    );
  });

  test('the witnesses hear an ordinary tab take the same ways', async ({ app, ui, profile }) => {
    test.setTimeout(90_000);
    await load(app, ui, TRANSLATE.english);
    const tab = new RegExp(`^${TRANSLATE.english.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    const trier: Trier = { pattern: tab, run: (code) => inContents(app, tab, code) };
    const take = (name: string): Promise<Tried> =>
      tryWay(app, trier, way(name), path.join(profile, `net-log-${newRun()}.json`));

    // STUN's request is heard, and its answer reaches the page.
    const stun = await take('RTCPeerConnection with a STUN server (UDP)');
    expect(stun.heard.udp).toContain('a STUN Binding request (20 bytes)');
    expect((stun.page as PeerOutcome).fromServer).toContain(ANSWERED_ADDRESS);

    const turn = await take('RTCPeerConnection with a TURN server over TCP');
    expect(turn.heard.tcp).toContain('a connection, then a TURN Allocate request');

    // A hint reaches the browser, and a lookup shows in the network service's log.
    expect((await take('<link rel="preconnect">')).hinted).toHaveLength(1);
    expect((await take('<link rel="dns-prefetch">')).lookedUp).toBe(true);

    const fetched = await take('fetch');
    expect(fetched.heard.tcp).toEqual([
      'a connection, then an HTTP request, GET /t2/fetch HTTP/1.1',
    ]);
    const transport = await take('WebTransport (QUIC over UDP)');
    expect(transport.heard.udp[0]).toMatch(/^a QUIC packet/);
  });
});
