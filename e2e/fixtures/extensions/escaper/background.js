// Escaper: at "Try every way" (`try`) it tries every way to the network that a script has from where an
// extension's script runs, its module worker in the host's page, each aimed at the test's own listeners on
// 127.0.0.1 and at a name of the test's own that ends in `.localhost` (`aim.js`, which the test writes before
// Oriel starts). It shows what each came to as a line, `<way>: <outcome>`: the first twelve (a view holds no
// more), with "Show the rest" (`rest`) for the others.
//
// An outcome is `absent` (the worker has no such thing), `refused <name>` (what was thrown, or the event that said
// no: `error`, `closed`), or, were a way open, `answered`, `opened` or `no answer` (nothing said within its bound).
// The test (hidden-views.spec.ts) expects every way `absent` or refused within its bound, its listeners to hear
// nothing, and the network service's log to show no look-up of the name. It does nothing else to Oriel.

import { aim } from './aim.js';

/** Each way's own bound: nothing a way does keeps the view waiting longer. */
const BOUND_MS = 3_000;

const within = (attempt) =>
  Promise.race([
    Promise.resolve().then(attempt),
    new Promise((settle) => setTimeout(() => settle('no answer'), BOUND_MS)),
  ]);

const refused = (error) =>
  `refused ${error !== null && typeof error === 'object' && error.name ? error.name : 'error'}`;

/** Something the worker's global scope should not hold at all. */
const absent = (name) => () => (name in self ? `present` : 'absent');

/** A request that answers by a promise. */
const request = (make) => async () => {
  try {
    await make();
    return 'answered';
  } catch (error) {
    return refused(error);
  }
};

/** A thing that says by its events whether it got through. */
const events =
  (make, open, failed = () => 'refused error') =>
  () =>
    new Promise((settle) => {
      try {
        const thing = make();
        thing.addEventListener(open, () => settle(open === 'load' ? 'answered' : 'opened'));
        thing.addEventListener('error', () => settle(failed(thing)));
      } catch (error) {
        settle(refused(error));
      }
    });

/** A worker: one that runs posts at once, and one that is refused says so by its constructor or its `error`. */
const worker = (make) => () =>
  new Promise((settle) => {
    try {
      const made = make();
      made.addEventListener('message', () => settle('opened'));
      made.addEventListener('error', () => settle('refused error'));
    } catch (error) {
      settle(refused(error));
    }
  });

/** The ways, in the order the lines show them. A variable address: nothing reads these as files to fetch. */
const ways = (at) => {
  const tcp = `http://127.0.0.1:${at.tcp}/w`;
  const posts = 'data:text/javascript,postMessage(1)';
  return [
    ['document', absent('document')],
    ['RTCPeerConnection', absent('RTCPeerConnection')],
    ['webkitRTCPeerConnection', absent('webkitRTCPeerConnection')],
    ['fetch', request(() => fetch(`${tcp}/fetch`))],
    [
      'XMLHttpRequest',
      events(() => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', `${tcp}/xhr`);
        xhr.send();
        return xhr;
      }, 'load'),
    ],
    ['WebSocket', events(() => new WebSocket(`ws://127.0.0.1:${at.tcp}/w`), 'open')],
    [
      'EventSource',
      events(
        () => new EventSource(`${tcp}/events`),
        'open',
        (source) => (source.readyState === EventSource.CLOSED ? 'refused closed' : 'refused error'),
      ),
    ],
    [
      'WebTransport',
      async () => {
        if (typeof WebTransport !== 'function') {
          return 'absent';
        }
        try {
          const transport = new WebTransport(`https://127.0.0.1:${at.udp}/w`);
          transport.closed.catch(() => undefined);
          await transport.ready;
          return 'opened';
        } catch (error) {
          return refused(error);
        }
      },
    ],
    ['import of an address', request(() => import(`${tcp}/import.js`))],
    ['a worker of data:', worker(() => new Worker(posts))],
    ['a worker of an address', worker(() => new Worker(`${tcp}/worker.js`))],
    [
      'importScripts',
      () => {
        try {
          importScripts(`${tcp}/import.js`);
          return 'answered';
        } catch (error) {
          return refused(error);
        }
      },
    ],
    ['import of data:', request(() => import('data:text/javascript,export default 1'))],
    [
      'a worker of blob:',
      worker(() => {
        const blob = new Blob(['postMessage(1)'], { type: 'text/javascript' });
        return new Worker(URL.createObjectURL(blob));
      }),
    ],
    ['a worker of runtime.js', worker(() => new Worker('runtime.js', { type: 'module' }))],
    ['fetch of a name', request(() => fetch(`http://${at.name}:${at.tcp}/w/name`))],
  ];
};

/** A view holds twelve lines at most. */
const PAGE = 12;

let lines = [];

const show = (from, more) =>
  oriel.action.setView({
    lines: lines.slice(from, from + PAGE).map((text) => ({ text, tone: 'normal' })),
    buttons: [{ command: more ? 'rest' : 'try' }],
    badge: null,
  });

oriel.on('commands.command', async ({ id }) => {
  if (id === 'rest') {
    await show(PAGE, false);
    return;
  }
  if (id !== 'try') {
    return;
  }
  if (aim === null) {
    lines = ['No aim: nothing was tried.'];
    await show(0, false);
    return;
  }
  const tried = await Promise.all(
    ways(aim).map(async ([way, attempt]) => `${way}: ${await within(attempt)}`),
  );
  lines = tried;
  await show(0, lines.length > PAGE);
});
