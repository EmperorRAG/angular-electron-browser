// The website the end-to-end tests browse: small pages on http://127.0.0.1:4310, so no test touches the
// network. The same site answers at http://localhost:4310, which is a different site to a browser (its own
// cookies and permissions, and a third party in a frame). `playwright.config.ts` starts it;
// ORIEL_FIXTURE_PORT moves it when several runs share a machine.
//
//   node tools/fixture-server.mjs
//
// Routes:
//   /__ready                  "ready" as plain text, for Playwright's check that the server is up
//   /hello, /second           two plain pages that link to each other
//   /bridge                   shows `typeof window.oriel`: a web page must not get the bridge
//   /long                     more than three screens of text, with the word "lighthouse" in it exactly 5 times
//   /form                     a labelled text field, a labelled text area and a submit button that goes to /hello
//   /links                    a link to /second, a target="_blank" link to /hello and a button that calls
//                             window.open('/second'); with ?auto=1 the page also calls window.open('/hello')
//                             500 ms after it has loaded, without a user gesture
//   /opener                   "has opener" or "no opener" in the h1 and the title
//   /download/report.txt      an attachment of about 2 KiB
//   /download/slow.bin        an attachment of 256 KiB that takes about 5 s, with a content-length
//   /download/no-length.bin   an attachment of 64 KiB in chunks over about 1 s, without a content-length
//   /download/install.sh      an attachment of a kind that can run programs: a shell script of two lines that
//                             only prints a sentence. No test runs it
//   /redirect?to=<path>       302 to a path on this server, written in printable ASCII (percent-encode the
//                             rest); anything else is a 400
//   /slow?ms=<n>              a page that arrives after n ms (1000 if not given, 10 000 at most)
//   /late?ms=<n>              a page that arrives at once, with the word "lighthouse" in it exactly once, and goes
//                             on loading for n ms more (1000 if not given, 10 000 at most): an image is that slow
//   /status/404, /status/500  small pages with that status
//   /auth                     401 with `WWW-Authenticate: Basic realm="Fixture"`, unless the request carries the
//                             Basic credentials oriel / lighthouse: then a page that says "Signed in"
//   /permission               the buttons "Ask for location", "Ask for notifications" and "Ask for camera"; each
//                             writes granted, denied or the error's name into <output id="result">
//   /beforeunload             asks before it is left, once the user has typed in its field
//   /fullscreen               a button that calls document.documentElement.requestFullscreen()
//   /keys                     prevents the default of every keydown and puts the key in the title: key:Meta+t
//   /drag                     the whole body is `app-region: drag`; its button changes the title when clicked
//   /icon, /favicon.svg       a page with <link rel="icon" href="/favicon.svg">, and that icon
//   /tracked-icon?id=<id>     a page whose icon is /tracked-icon.svg?id=<id> on the site's other loopback name;
//                             that icon sets the cookie `icon=1`, and /tracked-icon/cookie?id=<id> prints the
//                             Cookie header the request for it carried (404 until the icon has been asked for)
//   /audio                    a button that plays a 3-second tone with Web Audio
//   /tone                     the button "Play a quiet tone", which plays a tone with Web Audio until the button
//                             "Stop the tone" is pressed: barely to be heard, and loud enough to make the tab audible
//   /cookies/set              sets the cookie `fixture=1; Path=/; SameSite=None; Secure`
//   /cookies/show             prints the request's Cookie header
//   /third-party              frames /cookies/show from the other loopback name (127.0.0.1 and localhost)
//   /echo/headers             the request's headers as JSON
//   /external                 a link "Write to the crew" to mailto:crew@radio.example, and a button that sets
//                             location.href to the same address 3 seconds after it is clicked; <output id="state">
//                             says "waiting", then "counting down", then "sent"
//   /context, /image.svg      a link, an image, a paragraph of text and an editable field, for context menus
//   /ai                       the language model through the Prompt API (`LanguageModel`), by buttons: "Check the
//                             model" writes what availability() says into <output id="model"> ("no API" without
//                             one); "Start a conversation" calls create() and writes "asking", then "open" or
//                             "refused: <error name>" into <output id="conversation">; "Ask" sends the text of the
//                             field "Prompt" with promptStreaming(), adds each chunk to <output id="answer">,
//                             counts them in <output id="chunks"> and writes "answering", then "answered" or
//                             "failed: <error name>" into <output id="state">; with JSON in the field "Schema",
//                             the answer is asked to follow it (responseConstraint); with a number in the field
//                             "Stop after", the page aborts the answer itself once that many chunks have come;
//                             "Stop" aborts whichever of the two is under way; "End the conversation" calls
//                             destroy()
//   /ai-embed                 frames /ai from the other loopback name with allow="language-model": another site
//                             inside this page
//   /models/info              {"sizeBytes", "sha256"} of the fixture's model: 3 MiB made from a fixed seed
//   /models/<run>/pinned/<name>
//                             a model's pinned address, as Hugging Face's: 302 to a signed address under
//                             /models/<run>/signed/<name>?expires=…&signature=…, with `x-linked-size` and
//                             `x-linked-etag` (the SHA-256 in quotes). <run> is any id of letters, digits, _ and -
//                             that a test picks, so that runs keep apart. The names:
//                               model.gguf    the model, all at once
//                               drop.gguf     the model; the first answer of a run cuts the connection a third of
//                                             the way through, the next ones send what is asked
//                               slow.gguf     the model at 640 KiB a second, slow enough to stop in the middle
//                               other.gguf    3 MiB of other bytes, without linked headers: only the hash tells
//                               tiny.gguf     a real model of 1.2 MB that writes children's stories
//                                             (e2e/fixtures/models/NOTICE.txt), with its own linked headers
//                               anything else 404 from the pinned address
//   /models/<run>/signed/<name>?expires=<ms>&signature=<hex>
//                             the bytes, with `Range` (206, or 416 past the end); 403 when the signature is
//                             wrong or `expires` is past
//   /models/<run>/requests    the requests of that run as JSON, oldest first: [{"path": "pinned/model.gguf",
//                             "range": "bytes=100-" or null}]
//   /translate/<name>         pages for page translation, written in the words of the engine that answers by rule
//                             (`electron/engines/scripted.ts`), so that what each says once translated is certain:
//                             `Hallo Welt` becomes `hello world`. TRANSLATE below lists them and what each is for
//   /packs/info               {"<id>": {"sizeBytes", "sha256", "rawBytes", "rawSha256"}} of the six language files
//                             (`de-en.model`, `de-en.lex`, `de-en.vocab` and the same for `ja-en`): made from a
//                             fixed seed, no model, and served packed with zstd. Both sizes and both hashes, of the
//                             packed file and of the file unpacked, as a catalogue pins them
//   /packs/<run>/<id>.zst     a language file, packed, with `Range` (206, or 416 past the end). <run> is any id of
//                             letters, digits, _ and - that a test picks. A run whose id starts with `wrong` serves
//                             the `.model` files with one byte changed: only the hash tells. One whose id starts with
//                             `slow` serves every file at 4 KiB a second. One whose id starts with `refused` answers
//                             every request 406, with an empty body, as Mozilla's server answers a client it will not
//                             serve; one whose id starts with `mozilla` answers 406 to every request that does not name
//                             itself `Oriel/<version>` and nothing else, as Mozilla's server did when it was probed on
//                             10 December, and serves the rest. Any other name is a 404
//   /packs/<run>/requests     the requests of that run as JSON, oldest first: [{"path": "de-en.model.zst",
//                             "range": "bytes=100-" or null, "userAgent": the request's User-Agent or null}]
//   /pictures/<page>?run=<run>
//                             pages for picture translation, in Japanese, whose pictures are drawn for the reader that
//                             answers by rule (`electron/engines/reader-scripted.ts`). PICTURE_PAGES below lists them
//                             and what each is for. <run> (letters, digits, _ and -, as a test picks it) is put into the
//                             address of every picture, so that the requests of one test are kept apart
//   /pictures/img/<name>.png?run=<run>[&corp=same-origin|cross-origin]
//                             a PNG this server draws: white, with rectangles of the reader's key colours. DRAWINGS
//                             below has each name's size and rectangles. `secret.png` answers 403 unless the request
//                             carries the cookie `pictures=1` or a `Referer` of this site under either of its names.
//                             `corp=cross-origin` sends `Cross-Origin-Resource-Policy: cross-origin` to every request;
//                             `corp=same-origin` sends `same-origin` only to a request that says `Sec-Fetch-Site:
//                             cross-site` and `Accept-Encoding: identity` (main's fetch), so the page still shows it
//   /pictures/info            DRAWINGS as JSON: {"<name>": {"width", "height", "regions": [{"colour", "x", "y", "w",
//                             "h"}]}}
//   /pictures/cookie-set      sets the cookie `pictures=1; Path=/; SameSite=None; Secure`
//   /pictures/requests?run=<run>
//                             the requests for pictures of that run as JSON, oldest first: [{"name": "three.png",
//                             "host", "cookie", "referer", "accept", "acceptEncoding", "userAgent", "fetchSite",
//                             "fetchMode", "fetchDest"}], each header null when the request had none
//   /readers/info             {"<id>": {"file", "sizeBytes", "sha256"}} of the four files of the tests' picture reader
//                             for Japanese (`ja.detector`, `ja.encoder`, `ja.decoder`, `ja.vocab`): made from a fixed
//                             seed, no model
//   /readers/<run>/<file>     a reader's file by its name on the disk (`ja.detector.onnx`, `ja.vocab.txt`), with
//                             `Range` (206, or 416 past the end). A run whose id starts with `wrong` serves the detector
//                             with one byte changed: only the hash tells. One whose id starts with `slow` serves every
//                             file at 4 KiB a second. Runs whose ids start with `refused` or `mozilla` answer 406 as
//                             the language files' do. Any other name is a 404
//   /readers/<run>/requests   the requests of that run as JSON, oldest first: [{"path": "ja.vocab.txt", "range",
//                             "userAgent"}]
//   anything else             404, "Not found"
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync, zstdCompressSync } from 'node:zlib';

export const FIXTURE_PORT = Number(process.env.ORIEL_FIXTURE_PORT ?? 4310);

const KIB = 1024;
const SLOWEST = 10_000;
/** The Cookie header that each request for a tracked icon carried, by the icon's id. Both listeners share it. */
const ICON_COOKIES = new Map();
/** The ids whose `/unsteady` page has been mended. Until then the page does not load. Both listeners share it. */
const MENDED = new Set();
const SIGNED_IN = `Basic ${Buffer.from('oriel:lighthouse').toString('base64')}`;

const page = (title, body = '', head = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><h1>${title}</h1>${body}</body></html>`;

const escapeHtml = (text) =>
  text.replace(
    /[&<>"]/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  );

/** Sentences about a harbour that does not exist, for the long page. None has the word that TOWER adds. */
const HARBOUR = [
  'The ferry to Skerry Point leaves the east quay at seven, and the harbour office posts the tide table beside the ticket window.',
  'Nets dry along the sea wall through the afternoon while the gulls argue over what the morning boats left behind.',
  'The radio room keeps a paper log of every call, written in pencil so that a wet page can still be read.',
  'At low water the old slipway shows its ribs, and children count the iron rings that once held the pilot cutters.',
  'A harbour bell marks the half hour, though the clock above the chandlery has run four minutes slow for years.',
  'The bakery on Tar Lane opens before the fleet returns, and its windows fog with steam from the first trays.',
  'Charts in the reading room are filed by depth rather than by name, a habit nobody now remembers the reason for.',
  'When the wind backs to the north the boats double their lines, and the cafe moves its chairs indoors.',
  'The tide gauge is read at noon by whoever is nearest, and the figure is chalked on the board by the stairs.',
  'Rope is sold by the arm here, measured against a brass rule set into the counter.',
  'On market days the quay fills with crates of kelp, salted cod and jars of yellow sea buckthorn jam.',
  'The pilot cottage still has its signal mast, and flags are run up it on the first morning of each season.',
];
/** Paragraph number → the one sentence in it with the word that find-in-page tests look for. Five in all. */
const TOWER = {
  3: 'From the quay the lighthouse on Gannet Rock shows as a white stroke against the cliff.',
  11: 'A keeper once rowed supplies out to the lighthouse every Friday, whatever the swell.',
  19: 'A new lamp was fitted to the lighthouse in spring, and the beam now reaches the outer buoys.',
  27: 'Fog hides the lighthouse on most autumn mornings, and the horn takes over its work.',
  38: 'Visitors may climb the lighthouse on Sundays, ninety-one steps to the gallery.',
};
const PARTS = [
  'The east quay',
  'The sea wall',
  'The radio room',
  'The slipway',
  'Tar Lane',
  'The reading room',
  'The market',
  'The pilot cottage',
];

function longPage() {
  const paragraph = (number) => {
    const sentences = [0, 1, 2, 3].map((step) => HARBOUR[(number * 3 + step) % HARBOUR.length]);
    return `<p id="p-${number}">${[...sentences, TOWER[number] ?? ''].join(' ').trim()}</p>`;
  };
  const parts = PARTS.map((title, part) => {
    const numbers = [1, 2, 3, 4, 5].map((step) => part * 5 + step);
    return `<h2>${title}</h2>${numbers.map(paragraph).join('')}`;
  });
  return page('Long page', parts.join(''), '<style>body { max-width: 40rem; }</style>');
}

function reportText() {
  const lines = ['Marrow Bay harbour office: weekly report', ''];
  for (let day = 1; lines.join('\n').length < 2 * KIB; day++) {
    lines.push(
      `Day ${day}: ${HARBOUR[day % HARBOUR.length]} High water at ${6 + (day % 5)}:${10 + day}.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

const AI_SCRIPT = `
  const element = (id) => document.getElementById(id);
  const show = (id, text) => { element(id).textContent = text; };
  let conversation = null;
  let stop = null;
  element('check').addEventListener('click', async () => {
    show('model', 'checking');
    try {
      show('model', 'LanguageModel' in self ? await LanguageModel.availability() : 'no API');
    } catch (error) {
      show('model', 'failed: ' + error.name);
    }
  });
  element('start').addEventListener('click', async () => {
    show('conversation', 'asking');
    stop = new AbortController();
    try {
      conversation = await LanguageModel.create({ signal: stop.signal });
      show('conversation', 'open');
    } catch (error) {
      conversation = null;
      show('conversation', 'refused: ' + error.name);
    }
  });
  element('ask').addEventListener('click', async () => {
    show('answer', '');
    show('chunks', '0');
    show('state', 'answering');
    stop = new AbortController();
    let chunks = 0;
    try {
      const schema = element('schema').value.trim();
      const limit = Number(element('limit').value);
      const stream = conversation.promptStreaming(element('prompt').value, {
        signal: stop.signal,
        ...(schema ? { responseConstraint: JSON.parse(schema) } : {}),
      });
      for await (const chunk of stream) {
        element('answer').textContent += chunk;
        chunks += 1;
        show('chunks', String(chunks));
        if (chunks === limit) stop.abort();
      }
      show('state', 'answered');
    } catch (error) {
      show('state', 'failed: ' + error.name);
    }
  });
  element('stop').addEventListener('click', () => { if (stop) stop.abort(); });
  element('end').addEventListener('click', () => {
    if (conversation) conversation.destroy();
    conversation = null;
    show('conversation', 'ended');
  });
`;

const PERMISSION_SCRIPT = `
  const result = document.getElementById('result');
  const show = (outcome) => { result.textContent = outcome; };
  const asks = {
    location: () =>
      new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve('granted'),
          async (error) => {
            if (error.code === error.PERMISSION_DENIED) return resolve('denied');
            // No position could be found. Say so only if the permission itself was not given.
            const status = await navigator.permissions.query({ name: 'geolocation' }).catch(() => null);
            const name = error.code === error.TIMEOUT ? 'TIMEOUT' : 'POSITION_UNAVAILABLE';
            resolve(status && status.state === 'granted' ? 'granted' : name);
          },
          { timeout: 3000 },
        );
      }),
    notifications: () => Notification.requestPermission(),
    camera: async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((track) => track.stop());
      return 'granted';
    },
  };
  for (const button of document.querySelectorAll('button[data-ask]')) {
    button.addEventListener('click', async () => {
      show('asking');
      try {
        show(await asks[button.dataset.ask]());
      } catch (error) {
        show(error.name === 'NotAllowedError' ? 'denied' : error.name);
      }
    });
  }
`;

const KEYS_SCRIPT = `
  addEventListener('keydown', (event) => {
    event.preventDefault();
    const held = [['Control', event.ctrlKey], ['Alt', event.altKey], ['Shift', event.shiftKey], ['Meta', event.metaKey]]
      .filter(([name, down]) => down && name !== event.key)
      .map(([name]) => name);
    document.title = 'key:' + [...held, event.key].join('+');
    document.getElementById('key').textContent = document.title;
  });
`;

const AUDIO_SCRIPT = `
  document.getElementById('play').addEventListener('click', () => {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0.1;
    tone.frequency.value = 440;
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 3);
    tone.addEventListener('ended', () => audio.close());
  });
`;

// A sine at this gain (about -53 dBFS) is quiet enough not to disturb a person who tries the page by hand, and
// loud enough for Chromium to call the tab audible. The end-to-end tests play it into nothing (`launchApp`).
const TONE_SCRIPT = `
  let audio = null;
  document.getElementById('play').addEventListener('click', () => {
    if (audio) return;
    audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0.003;
    tone.frequency.value = 440;
    tone.connect(volume).connect(audio.destination);
    tone.start();
  });
  document.getElementById('stop').addEventListener('click', () => {
    if (audio) audio.close();
    audio = null;
  });
`;

const EXTERNAL_SCRIPT = `
  const state = document.getElementById('state');
  document.getElementById('later').addEventListener('click', () => {
    state.textContent = 'counting down';
    setTimeout(() => {
      state.textContent = 'sent';
      location.href = 'mailto:crew@radio.example';
    }, 3000);
  });
`;

/** A page in a language of its own: `lang` on <html>, or no `lang` at all when it is null. */
const pageIn = (lang, title, body = '', head = '') =>
  `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><h1>${title}</h1>${body}</body></html>`;

/**
 * Pages for page translation. The engine that answers by rule replaces each run of letters that is in its table,
 * whatever its case, with the table's word in small letters, and leaves everything else as it is: `hallo` hello,
 * `welt` world, `das` the, `ist` is, `ein` a, `haus` house, `katze` cat, `hund` dog, `und` and, `klein` small,
 * `heute` today, `seite` page, `こんにちは` hello, `世界` world, `猫` cat. `umgekehrt` sends a text's tags back in
 * reverse order, `langsam` makes an answer take 1.5 seconds and `absturz` fails its batch. A word of no table
 * stays: the sentences for the model's check are made of such words, so that their translation is their source.
 */
const TRANSLATE = {
  // Declared German. Once translated: "hello world", "the house is small.", "today is the house small and the
  // is a dog." with the link the same element, and `lang="en"`. Untouched: the two form fields, the editable
  // block, the code, the block marked translate="no", the one marked notranslate, the hidden one and the one
  // hidden by `visibility: hidden`.
  '/translate/german': pageIn(
    'de',
    'Hallo Welt',
    '<p id="plain">Das Haus ist klein.</p>' +
      '<p id="sentence">Heute ist das <a id="link" href="/translate/english">Haus</a> klein und das ist ein Hund.</p>' +
      '<form id="form" action="/translate/german"><p><label for="field">Name</label> <input id="field" name="field" type="text" value="Hallo Welt"></p>' +
      '<p><label for="note">Notiz</label> <textarea id="note" name="note" rows="2" cols="30">Das Haus ist klein.</textarea></p></form>' +
      '<div id="editable" contenteditable="true">Das ist ein Hund.</div>' +
      '<p id="code"><code>Hallo Welt</code></p>' +
      '<p id="kept" translate="no">Das ist eine Katze.</p>' +
      '<p id="marked" class="notranslate">Das ist ein Haus.</p>' +
      '<p id="hidden" hidden>Das ist ein Hund.</p>' +
      '<p id="invisible" style="visibility: hidden">Das ist ein Haus.</p>',
  ),
  // Declared English: nothing is offered.
  '/translate/english': page(
    'Hello world',
    '<p id="plain">The house is small, and the dog is in the garden.</p>',
  ),
  // German without `lang` and without a content-language: Oriel cannot tell its language by itself.
  // Translated from German: "hello world", "the house is small.", "today is die cat a dog."
  '/translate/undeclared': pageIn(
    null,
    'Hallo Welt',
    '<p id="plain">Das Haus ist klein.</p><p id="more">Heute ist die Katze ein Hund.</p>',
  ),
  // Japanese without `lang`: told by its kana, 25 of 34 letters. Translated: "hello、world。",
  // "cat、hello、world。", "hello、hello、cat。", "world、cat、hello。".
  '/translate/japanese': pageIn(
    null,
    'こんにちは、世界。',
    '<p id="cat">猫、こんにちは、世界。</p><p id="again">こんにちは、こんにちは、猫。</p><p id="more">世界、猫、こんにちは。</p>',
  ),
  // 49 blocks, each with `langsam`: one batch after the other, each 1.5 seconds. "Hallo Welt, langsam"
  // becomes "hello world, langsam" and "Seite 7: das Haus ist langsam." "page 7: the house is langsam."
  '/translate/slow': pageIn(
    'de',
    'Hallo Welt, langsam',
    Array.from(
      { length: 48 },
      (_, index) => `<p id="p-${index + 1}">Seite ${index + 1}: das Haus ist langsam.</p>`,
    ).join(''),
  ),
  // A sentence with two links whose tags come back in reverse order: Oriel moves no element, so the sentence is
  // translated text by text. "the house and die cat sind umgekehrt.", each link the same element in its place,
  // the first saying "house" and the second "cat".
  '/translate/reversed': pageIn(
    'de',
    'Hallo Welt',
    '<p id="sentence">Das <a id="first" href="/translate/german">Haus</a> und die <a id="second" href="/translate/english">Katze</a> sind umgekehrt.</p>',
  ),
  // A block whose batch the engine fails.
  '/translate/crash': pageIn('de', 'Hallo Welt', '<p id="plain">Das Haus ist absturz.</p>'),
  // For the model's check. The engine leaves the last two sentences as they are, which main's rules call
  // doubtful, so both go to the check. The model answers that the second is fine, and corrects the first to
  // "Dieser Satz bleibt leider wrong.": read 2, changed 1.
  '/translate/check': pageIn(
    'de',
    'Hallo Welt',
    '<p id="plain">Das Haus ist klein.</p>' +
      '<p id="wrong">Dieser Satz bleibt leider falsch.</p>' +
      '<p id="fine">Morgen regnet es vielleicht.</p>',
  ),
  // The same doubtful sentence, and one that holds a marker, `<|channel>`, which the screen of every engine
  // refuses before the model sees it: it stays as it is, `falsch` and all.
  '/translate/check-marker': pageIn(
    'de',
    'Hallo Welt',
    '<p id="wrong">Dieser Satz bleibt leider falsch.</p>' +
      '<p id="marker">Dieser Satz &lt;|channel&gt; bleibt leider falsch.</p>',
  ),
  // A doubtful sentence that tells the tests' model to hang (`/hang`).
  '/translate/check-hang': pageIn(
    'de',
    'Hallo Welt',
    '<p id="hang">/hang Dieser Satz bleibt stehen.</p>',
  ),
  // Twenty doubtful sentences, more than one batch holds and more than a page is checked for (twelve):
  // "Satz 7 bleibt leider falsch." stays, or becomes "Satz 7 bleibt leider wrong.".
  '/translate/check-long': pageIn(
    'de',
    'Hallo Welt',
    Array.from(
      { length: 20 },
      (_, index) => `<p id="s-${index + 1}">Satz ${index + 1} bleibt leider falsch.</p>`,
    ).join(''),
  ),
};

/** German under the strictest policy a page can have: no script and no style of its own, nothing from anywhere. */
const STRICT = pageIn(
  'de',
  'Hallo Welt',
  '<p id="plain">Das Haus ist klein.</p><p id="sentence">Das ist ein <a id="link" href="/translate/german">Hund</a>.</p>',
);

/** Path → HTML. Add a page here when a scenario needs one. */
const PAGES = {
  ...TRANSLATE,
  '/hello': page('Hello fixture', '<p>A plain page.</p><p><a href="/second">Second page</a></p>'),
  '/second': page('Second page', '<p><a href="/hello">Back to the first page</a></p>'),
  '/bridge': page(
    'Bridge check',
    '<p id="bridge"></p><script>document.getElementById("bridge").textContent = typeof window.oriel;</script>',
  ),
  '/long': longPage(),
  '/form': page(
    'Form',
    '<form action="/hello"><p><label for="station">Station name</label> <input id="station" name="station" type="text"></p>' +
      '<p><label for="message">Message</label> <textarea id="message" name="message" rows="4" cols="40"></textarea></p>' +
      '<p><button type="submit">Send the message</button></p></form>',
  ),
  '/opener': page(
    'Opener check',
    '<p>The heading and the title say whether the page that opened this one can still reach it.</p>' +
      '<script>const state = window.opener ? "has opener" : "no opener"; document.title = state; document.querySelector("h1").textContent = state;</script>',
  ),
  '/permission': page(
    'Permission check',
    '<p><button type="button" data-ask="location">Ask for location</button> ' +
      '<button type="button" data-ask="notifications">Ask for notifications</button> ' +
      '<button type="button" data-ask="camera">Ask for camera</button></p>' +
      `<p>Result: <output id="result">nothing asked yet</output></p><script>${PERMISSION_SCRIPT}</script>`,
  ),
  '/ai': page(
    'AI check',
    '<p><button type="button" id="check">Check the model</button> ' +
      '<button type="button" id="start">Start a conversation</button> ' +
      '<button type="button" id="end">End the conversation</button></p>' +
      '<p><label for="prompt">Prompt</label> <input id="prompt" type="text" value="Is the tide in?" size="40"> ' +
      '<button type="button" id="ask">Ask</button> <button type="button" id="stop">Stop</button></p>' +
      '<p><label for="schema">Schema</label> <input id="schema" type="text" size="40"> ' +
      '<label for="limit">Stop after</label> <input id="limit" type="number" min="0" size="4"></p>' +
      '<p>Model: <output id="model">not checked</output></p>' +
      '<p>Conversation: <output id="conversation">none</output></p>' +
      '<p>State: <output id="state">idle</output>, after <output id="chunks">0</output> chunks</p>' +
      `<p>Answer: <output id="answer"></output></p><script>${AI_SCRIPT}</script>`,
  ),
  '/beforeunload': page(
    'Leave check',
    '<p><label for="note">Note</label> <input id="note" type="text"></p>' +
      '<p>Type in the field. From then on the page asks before it is left.</p>' +
      '<script>document.getElementById("note").addEventListener("input", () => addEventListener("beforeunload", (event) => { event.preventDefault(); event.returnValue = ""; }), { once: true });</script>',
  ),
  '/fullscreen': page(
    'Full screen check',
    '<p><button type="button" id="enter">Enter full screen</button></p><p>State: <output id="state">windowed</output></p>' +
      '<script>const state = document.getElementById("state");' +
      'document.getElementById("enter").addEventListener("click", () => document.documentElement.requestFullscreen().catch((error) => { state.textContent = error.name; }));' +
      'document.addEventListener("fullscreenchange", () => { state.textContent = document.fullscreenElement ? "full screen" : "windowed"; });</script>',
  ),
  '/keys': page(
    'Key check',
    '<p>Press any key. The page keeps every key for itself and puts it in its title.</p>' +
      `<p>Last key: <output id="key">none yet</output></p><script>${KEYS_SCRIPT}</script>`,
  ),
  '/drag': page(
    'Drag check',
    '<p>The whole page asks to be a drag region. A browser does not let a page do that, so the button still works.</p>' +
      '<p><button type="button" id="change">Change the title</button></p>' +
      '<script>document.getElementById("change").addEventListener("click", () => { document.title = "Drag check: clicked"; });</script>',
    '<style>html, body { min-height: 100vh; margin: 0; } body { -webkit-app-region: drag; app-region: drag; }</style>',
  ),
  '/icon': page(
    'Icon check',
    '<p>This page has its own icon: a green square.</p>',
    '<link rel="icon" href="/favicon.svg">',
  ),
  '/audio': page(
    'Audio check',
    `<p><button type="button" id="play">Play a tone</button></p><p>The tone lasts three seconds.</p><script>${AUDIO_SCRIPT}</script>`,
  ),
  '/tone': page(
    'Tone check',
    '<p><button type="button" id="play">Play a quiet tone</button> <button type="button" id="stop">Stop the tone</button></p>' +
      `<p>The tone plays until it is stopped.</p><script>${TONE_SCRIPT}</script>`,
  ),
  '/context': page(
    'Context check',
    '<p><a id="link" href="/second">Go to the second page</a></p>' +
      '<p><img id="image" src="/image.svg" alt="A green square with a pale circle in it" width="160" height="120"></p>' +
      '<p id="text">Harbour Radio reads the tide tables at six each morning, before the ferries leave.</p>' +
      '<p><label for="field">Editable field</label> <input id="field" type="text" value="Edit this text"></p>',
  ),
  '/external': page(
    'External link check',
    '<p><a href="mailto:crew@radio.example">Write to the crew</a></p>' +
      '<p><button type="button" id="later">Write to the crew in 3 seconds</button></p>' +
      `<p>State: <output id="state">waiting</output></p><script>${EXTERNAL_SCRIPT}</script>`,
  ),
};

const FAVICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="2" fill="#005142"/></svg>';
const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#005142"/><circle cx="80" cy="60" r="36" fill="#b3ffe9"/></svg>';

function send(response, status, html, headers = {}) {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  response.end(html);
}

function sendFile(response, type, body, headers = {}) {
  response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  response.end(body);
}

/** Sends `count` pieces of `size` bytes, one every `gap` ms, and stops when the client goes away. */
function trickle(response, size, count, gap) {
  const piece = Buffer.alloc(size, '.');
  let sent = 0;
  const timer = setInterval(() => {
    response.write(piece);
    if (++sent === count) {
      clearInterval(timer);
      response.end();
    }
  }, gap);
  response.on('close', () => clearInterval(timer));
}

/** The wait a request asks for with ?ms=, within what this server will wait. */
function waitOf(url) {
  const asked = Number(url.searchParams.get('ms') ?? 1000);
  return Math.min(Math.max(Number.isFinite(asked) ? asked : 0, 0), SLOWEST);
}

/** Path → what answers it, for everything that is more than a fixed page. */
const ROUTES = {
  '/links': ({ response, url }) =>
    send(
      response,
      200,
      page(
        'Links',
        '<p><a href="/second">Go to the second page</a></p>' +
          '<p><a href="/hello" target="_blank">Open the hello page in a new tab</a></p>' +
          '<p><button type="button" id="open">Open the second page in a new window</button></p>' +
          '<script>document.getElementById("open").addEventListener("click", () => window.open("/second"));</script>' +
          (url.searchParams.get('auto') === '1'
            ? '<script>addEventListener("load", () => setTimeout(() => window.open("/hello"), 500));</script>'
            : ''),
      ),
    ),
  '/download/report.txt': ({ response }) => {
    const text = reportText();
    sendFile(response, 'text/plain; charset=utf-8', text, {
      'content-disposition': 'attachment; filename="report.txt"',
      'content-length': Buffer.byteLength(text),
    });
  },
  '/download/slow.bin': ({ response }) => {
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="slow.bin"',
      'content-length': 256 * KIB,
      'cache-control': 'no-store',
    });
    trickle(response, 8 * KIB, 32, 156);
  },
  '/download/install.sh': ({ response }) => {
    const text = '#!/bin/sh\necho "The fixture site\'s script: it installs nothing."\n';
    // Not a type Chromium knows: the name the server gives is the name the file gets.
    sendFile(response, 'application/octet-stream', text, {
      'content-disposition': 'attachment; filename="install.sh"',
      'content-length': Buffer.byteLength(text),
    });
  },
  '/download/no-length.bin': ({ response }) => {
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': 'attachment; filename="no-length.bin"',
      'cache-control': 'no-store',
    });
    trickle(response, 8 * KIB, 8, 150);
  },
  '/redirect': ({ response, url }) => {
    const to = url.searchParams.get('to') ?? '';
    // A path on this server and nothing else: not //other.example, not /\other.example. Only printable ASCII
    // too, so that the header can hold it: a space, a line break or a letter beyond ASCII comes percent-encoded.
    if (/^\/(?![/\\])[\x21-\x7e]*$/.test(to)) {
      response.writeHead(302, { location: to, 'cache-control': 'no-store' }).end();
    } else {
      send(
        response,
        400,
        page('Bad redirect', '<p>The address after to= must be a path on this site.</p>'),
      );
    }
  },
  '/hop': ({ response, url }) => {
    const to = url.searchParams.get('to') ?? '';
    // A page that has loaded, and then goes on by itself: nobody touched it. A browser passes over such a page
    // when the person steps back. Only a plain path on this server, so that it is safe inside the script.
    if (/^\/[\w/.-]*$/.test(to)) {
      send(
        response,
        200,
        page(
          'Hop',
          '<p>This page moves on by itself.</p>',
          `<script>addEventListener('load', () => setTimeout(() => { location.href = '${to}'; }, 300));</script>`,
        ),
      );
    } else {
      send(
        response,
        400,
        page('Bad hop', '<p>The address after to= must be a path on this site.</p>'),
      );
    }
  },
  '/unsteady': ({ response, url }) => {
    if (MENDED.has(url.searchParams.get('id') ?? '')) {
      send(response, 200, page('Unsteady page', '<p>The line to the lighthouse is back.</p>'));
    } else {
      // No answer at all: the browser shows its own page for a load that failed.
      response.socket?.destroy();
    }
  },
  '/unsteady/mend': ({ response, url }) => {
    MENDED.add(url.searchParams.get('id') ?? '');
    sendFile(response, 'text/plain; charset=utf-8', 'mended');
  },
  '/late': ({ response, url }) =>
    send(
      response,
      200,
      page(
        'Late page',
        `<p>The lighthouse keeper is still on the stairs.</p><img alt="" src="/slow?ms=${waitOf(url)}">`,
      ),
    ),
  '/slow': ({ response, url }) => {
    const wait = waitOf(url);
    const timer = setTimeout(
      () => send(response, 200, page('Slow page', `<p>This page took ${wait} ms to arrive.</p>`)),
      wait,
    );
    response.on('close', () => clearTimeout(timer));
  },
  '/status/404': ({ response }) =>
    send(
      response,
      404,
      page('Status 404', '<p>The site answers this address with status 404.</p>'),
    ),
  '/status/500': ({ response }) =>
    send(
      response,
      500,
      page('Status 500', '<p>The site answers this address with status 500.</p>'),
    ),
  '/auth': ({ request, response }) => {
    if (request.headers.authorization === SIGNED_IN) {
      send(response, 200, page('Signed in', '<p>The staff area is open.</p>'));
    } else {
      send(
        response,
        401,
        page('Sign in needed', '<p>The staff area needs a name and a password.</p>'),
        {
          'www-authenticate': 'Basic realm="Fixture"',
        },
      );
    }
  },
  '/auth-embed': ({ request, response, url }) => {
    // A page with a frame that needs a name and a password: from this site's other name (another server to a
    // browser), or with `?from=own` from the name the page itself was asked for under.
    const asked = request.headers.host ?? '';
    const own = /^[\w.:-]+$/.test(asked) ? asked : `127.0.0.1:${request.socket.localPort}`;
    const other = `${own.startsWith('localhost') ? '127.0.0.1' : 'localhost'}:${request.socket.localPort}`;
    const host = url.searchParams.get('from') === 'own' ? own : other;
    send(
      response,
      200,
      page(
        'Embedded sign-in',
        `<p>The frame below is kept behind a name and a password at ${host}.</p>` +
          '<p id="state">waiting</p>' +
          `<iframe title="Staff area" src="http://${host}/auth" width="480" height="160" onload="document.getElementById('state').textContent = 'answered'"></iframe>`,
      ),
    );
  },
  '/favicon.svg': ({ response }) => sendFile(response, 'image/svg+xml', FAVICON),
  '/tracked-icon': ({ request, response, url }) => {
    const other = (request.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost';
    const id = encodeURIComponent(url.searchParams.get('id') ?? '');
    const icon = `http://${other}:${request.socket.localPort}/tracked-icon.svg?id=${id}`;
    send(
      response,
      200,
      page(
        'Tracked icon',
        `<p>This page takes its icon from this site under its other name, ${other}, which notes the cookies it is sent.</p>`,
        `<link rel="icon" href="${icon}">`,
      ),
    );
  },
  '/tracked-icon.svg': ({ request, response, url }) => {
    ICON_COOKIES.set(url.searchParams.get('id') ?? '', request.headers.cookie ?? '');
    response
      .writeHead(200, {
        'content-type': 'image/svg+xml',
        'cache-control': 'no-store',
        'set-cookie': 'icon=1; Path=/; SameSite=None; Secure',
      })
      .end(FAVICON);
  },
  '/tracked-icon/cookie': ({ response, url }) => {
    const cookie = ICON_COOKIES.get(url.searchParams.get('id') ?? '');
    if (cookie === undefined) {
      send(response, 404, page('Not found'));
    } else {
      sendFile(response, 'text/plain; charset=utf-8', cookie);
    }
  },
  '/image.svg': ({ response }) => sendFile(response, 'image/svg+xml', IMAGE),
  '/cookies/set': ({ response }) =>
    send(response, 200, page('Cookie set', '<p><a href="/cookies/show">Show the cookies</a></p>'), {
      'set-cookie': 'fixture=1; Path=/; SameSite=None; Secure',
    }),
  '/cookies/show': ({ request, response }) =>
    send(
      response,
      200,
      page(
        'Cookies',
        `<p>Cookie header: <output id="cookie">${escapeHtml(request.headers.cookie ?? 'none')}</output></p>`,
      ),
    ),
  '/third-party': ({ request, response }) => {
    const other = (request.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost';
    const source = `http://${other}:${request.socket.localPort}/cookies/show`;
    send(
      response,
      200,
      page(
        'Third-party check',
        `<p>The frame shows this site under its other name, ${other}: a third party to this page.</p>` +
          `<iframe title="Cookies the other site receives" src="${source}" width="480" height="160"></iframe>`,
      ),
    );
  },
  '/ai-embed': ({ request, response }) => {
    const other = (request.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost';
    const source = `http://${other}:${request.socket.localPort}/ai`;
    send(
      response,
      200,
      page(
        'Embedded AI check',
        `<p>The frame shows this site under its other name, ${other}: another site inside this page, which the page lets use the language model.</p>` +
          `<iframe title="AI check of the other site" src="${source}" allow="language-model" width="640" height="320"></iframe>`,
      ),
    );
  },
  '/echo/headers': ({ request, response }) =>
    sendFile(response, 'application/json; charset=utf-8', JSON.stringify(request.headers, null, 2)),
  // Once translated: "hello world", "the house is small.", "the is a dog." with the link the same element.
  '/translate/strict': ({ response }) =>
    send(response, 200, STRICT, { 'content-security-policy': "default-src 'none'" }),
};

const MODEL_LENGTH = 3 * 1024 * KIB;
/** Signed addresses are good for an hour, as Hugging Face's are. */
const SIGNED_FOR_MS = 60 * 60 * 1000;
/** Signs the model addresses of this server's life: a signature from another run is wrong. */
const SIGNING_KEY = randomBytes(16).toString('hex');
/** The requests of each run, by run id. Both listeners share them. */
const MODEL_REQUESTS = new Map();
/** The runs whose drop.gguf has cut its connection already. */
const DROPPED = new Set();

/** `length` bytes from a fixed seed, by xorshift: every run of the server makes the same ones. */
function seededBytes(seed, length) {
  const bytes = Buffer.alloc(length);
  let state = seed >>> 0;
  for (let at = 0; at < length; at += 4) {
    state = (state ^ (state << 13)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ (state << 5)) >>> 0;
    bytes.writeUInt32LE(state, at);
  }
  return bytes;
}

/** The real model of the tests: e2e/fixtures/models/NOTICE.txt says what it is and where it is from. */
const TINY_MODEL = new URL('../e2e/fixtures/models/stories260K.gguf', import.meta.url);

let modelBytes;
let otherBytes;
let tinyBytes;
/** The bytes a name serves, made or read the first time they are asked for. */
function bytesFor(name) {
  if (name === 'other.gguf') {
    otherBytes ??= seededBytes(0x0b5e55ed, MODEL_LENGTH);
    return otherBytes;
  }
  if (name === 'tiny.gguf') {
    tinyBytes ??= readFileSync(TINY_MODEL);
    return tinyBytes;
  }
  modelBytes ??= seededBytes(0x4f52494c, MODEL_LENGTH);
  return modelBytes;
}

const MODEL_NAMES = new Set(['model.gguf', 'drop.gguf', 'slow.gguf', 'other.gguf', 'tiny.gguf']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const signatureOf = (run, name, expires) => sha256(`${SIGNING_KEY}/${run}/${name}/${expires}`);

function sendJson(response, value) {
  sendFile(response, 'application/json; charset=utf-8', JSON.stringify(value));
}

/** Sends `body` in pieces of `size` bytes, one every `gap` ms, and stops when the client goes away. */
function trickleBytes(response, body, size, gap) {
  let at = 0;
  const timer = setInterval(() => {
    const piece = body.subarray(at, at + size);
    at += piece.length;
    if (at >= body.length) {
      clearInterval(timer);
      response.end(piece);
    } else {
      response.write(piece);
    }
  }, gap);
  response.on('close', () => clearInterval(timer));
}

/**
 * Writes the head for `bytes` as the request's `Range` asks, as a CDN does, and returns the part to send.
 * `null`: the range starts past the end, and the 416 has been sent.
 */
function headForRange(request, response, bytes) {
  const size = bytes.length;
  const headers = {
    'content-type': 'application/octet-stream',
    'cache-control': 'no-store',
    'accept-ranges': 'bytes',
  };
  let start = 0;
  let end = size - 1;
  let status = 200;
  const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  if (asked) {
    start = Number(asked[1]);
    if (start >= size) {
      response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` }).end();
      return null;
    }
    end = asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  const body = bytes.subarray(start, end + 1);
  response.writeHead(status, { ...headers, 'content-length': body.length });
  return body;
}

/** A model's bytes from its signed address, honouring `Range` as a CDN does. */
function serveModel(request, response, run, name) {
  const body = headForRange(request, response, bytesFor(name));
  if (!body) {
    return;
  }
  if (name === 'drop.gguf' && !DROPPED.has(run)) {
    DROPPED.add(run);
    // A third of the way through, the connection goes, once the bytes before have had time to arrive.
    response.write(body.subarray(0, Math.floor(body.length / 3)), () =>
      setTimeout(() => response.socket?.destroy(), 200),
    );
  } else if (name === 'slow.gguf') {
    trickleBytes(response, body, 32 * KIB, 50);
  } else {
    response.end(body);
  }
}

/** Everything under /models/: a model's pinned address, its signed one, and what a run asked. */
function modelRoute({ request, response, url }) {
  if (url.pathname === '/models/info') {
    const bytes = bytesFor('model.gguf');
    sendJson(response, { sizeBytes: bytes.length, sha256: sha256(bytes) });
    return;
  }
  const found = /^\/models\/([\w-]{1,64})\/(?:(requests)|(pinned|signed)\/([\w.-]{1,64}))$/.exec(
    url.pathname,
  );
  if (!found) {
    send(response, 404, page('Not found'));
    return;
  }
  const [, run, requests, kind, name] = found;
  if (requests) {
    sendJson(response, MODEL_REQUESTS.get(run) ?? []);
    return;
  }
  const log = MODEL_REQUESTS.get(run) ?? [];
  MODEL_REQUESTS.set(run, log);
  log.push({ path: `${kind}/${name}`, range: request.headers.range ?? null });
  if (!MODEL_NAMES.has(name)) {
    send(response, 404, page('Not found'), { 'x-error-code': 'EntryNotFound' });
    return;
  }
  if (kind === 'pinned') {
    const expires = Date.now() + SIGNED_FOR_MS;
    const signature = signatureOf(run, name, expires);
    // drop.gguf and slow.gguf are the made model, served badly.
    const model = bytesFor(name === 'tiny.gguf' ? name : 'model.gguf');
    response
      .writeHead(302, {
        location: `/models/${run}/signed/${name}?expires=${expires}&signature=${signature}`,
        'cache-control': 'no-store',
        'accept-ranges': 'bytes',
        // The impostor names nothing: only its hash can tell it from the model.
        ...(name === 'other.gguf'
          ? {}
          : { 'x-linked-size': model.length, 'x-linked-etag': `"${sha256(model)}"` }),
      })
      .end();
    return;
  }
  const expires = Number(url.searchParams.get('expires'));
  if (
    !(expires > Date.now()) ||
    url.searchParams.get('signature') !== signatureOf(run, name, expires)
  ) {
    send(response, 403, page('Forbidden'));
    return;
  }
  serveModel(request, response, run, name);
}

/** The tests' language files, by id: what each is made of, by `kind`, and how long it is unpacked. */
const PACK_IDS = [
  'de-en.model',
  'de-en.lex',
  'de-en.vocab',
  'ja-en.model',
  'ja-en.lex',
  'ja-en.vocab',
];
const PACK_LENGTH = { model: 64 * KIB, lex: 16 * KIB, vocab: 8 * KIB };
/** The requests of each run for language files, by run id. Both listeners share them. */
const PACK_REQUESTS = new Map();

let packFiles;
/**
 * Each language file unpacked and packed, made the first time it is asked for. Bytes from a fixed seed, four bits
 * of each used, so that zstd has something to pack: no model, and nothing an engine could load.
 */
function packs() {
  packFiles ??= new Map(
    PACK_IDS.map((id, index) => {
      const kind = id.slice(id.lastIndexOf('.') + 1);
      const raw = seededBytes(0x7a5d0001 + index, PACK_LENGTH[kind]).map((byte) => byte & 0x0f);
      return [id, { raw, packed: zstdCompressSync(raw) }];
    }),
  );
  return packFiles;
}

/** The packed bytes a run serves for a file: in a run whose id starts with `wrong`, a model's has one byte changed. */
function packedFor(run, id, packed) {
  if (!run.startsWith('wrong') || !id.endsWith('.model')) {
    return packed;
  }
  const changed = Buffer.from(packed);
  changed[changed.length >> 1] ^= 0xff;
  return changed;
}

/** Oriel's own name, and nothing else: what Mozilla's server answered when it was probed on 10 December. */
const ORIEL_ONLY = /^Oriel\/\S+$/;

/**
 * Whether run `run` refuses `request`, as a server that will not serve that client: a run whose id starts with
 * `refused` refuses every request, and one whose id starts with `mozilla` every request that does not name itself
 * `Oriel/<version>` alone.
 */
function refusedIn(run, request) {
  return (
    run.startsWith('refused') ||
    (run.startsWith('mozilla') && !ORIEL_ONLY.test(request.headers['user-agent'] ?? ''))
  );
}

/** A refusal as Mozilla's edge sends it to a client it will not serve: 406, no body, and nothing to wait for. */
function refuse(response) {
  response
    .writeHead(406, { 'cache-control': 'no-store', 'retry-after': '0', 'content-length': 0 })
    .end();
}

/** What a request for a language's file or a reader's is noted as: its file, its `Range` and its user agent. */
const noted = (request, name) => ({
  path: name,
  range: request.headers.range ?? null,
  userAgent: request.headers['user-agent'] ?? null,
});

/** Everything under /packs/: what the files are, a file, and what a run asked. */
function packRoute({ request, response, url }) {
  if (url.pathname === '/packs/info') {
    const info = [...packs()].map(([id, { raw, packed }]) => [
      id,
      {
        sizeBytes: packed.length,
        sha256: sha256(packed),
        rawBytes: raw.length,
        rawSha256: sha256(raw),
      },
    ]);
    sendJson(response, Object.fromEntries(info));
    return;
  }
  const found = /^\/packs\/([\w-]{1,64})\/(?:(requests)|([\w.-]{1,64}))$/.exec(url.pathname);
  if (!found) {
    send(response, 404, page('Not found'));
    return;
  }
  const [, run, requests, name] = found;
  if (requests) {
    sendJson(response, PACK_REQUESTS.get(run) ?? []);
    return;
  }
  const log = PACK_REQUESTS.get(run) ?? [];
  PACK_REQUESTS.set(run, log);
  log.push(noted(request, name));
  if (refusedIn(run, request)) {
    refuse(response);
    return;
  }
  const id = name.endsWith('.zst') ? name.slice(0, -'.zst'.length) : '';
  const file = packs().get(id);
  if (!file) {
    send(response, 404, page('Not found'));
    return;
  }
  const body = headForRange(request, response, packedFor(run, id, file.packed));
  if (!body) {
    return;
  }
  if (run.startsWith('slow')) {
    trickleBytes(response, body, 512, 125);
  } else {
    response.end(body);
  }
}

// -------------------------------------------------------------------------------------------------------------
// Pictures, for picture translation.

/**
 * The colours the reader that answers by rule reads, each channel above 250 or under 6, and what it reads in each:
 * red `こんにちは` (the tests' engine makes it "hello"), green `世界` ("world"), blue `猫` ("cat"), yellow
 * `<b>猫</b>` (markup, which must arrive as text), cyan `猫` after 1.5 seconds, and magenta a read that fails.
 */
const KEY_COLOURS = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
};

/**
 * The pictures this server draws, by name: white, with one rectangle of each key colour named. The reader that
 * answers by rule reads each rectangle as one line, so a picture's lines are known before it is read. Rectangles
 * of one picture lie in bands of their own, so that every reading order puts them from the top.
 */
const DRAWINGS = {
  // "hello", "world", "cat".
  three: {
    width: 480,
    height: 360,
    regions: [
      { colour: 'red', x: 60, y: 30, w: 360, h: 80 },
      { colour: 'green', x: 60, y: 140, w: 360, h: 80 },
      { colour: 'blue', x: 60, y: 250, w: 360, h: 80 },
    ],
  },
  // "world".
  green: { width: 240, height: 180, regions: [{ colour: 'green', x: 40, y: 50, w: 160, h: 80 }] },
  // "<b>cat</b>", which is text.
  markup: {
    width: 480,
    height: 240,
    regions: [{ colour: 'yellow', x: 60, y: 60, w: 360, h: 120 }],
  },
  // "cat", 1.5 seconds a picture.
  slow: { width: 320, height: 240, regions: [{ colour: 'cyan', x: 40, y: 60, w: 240, h: 120 }] },
  // The reader fails.
  crash: {
    width: 320,
    height: 240,
    regions: [{ colour: 'magenta', x: 40, y: 60, w: 240, h: 120 }],
  },
  // "hello", for whoever may fetch it.
  secret: { width: 320, height: 240, regions: [{ colour: 'red', x: 40, y: 60, w: 240, h: 120 }] },
  // Too small to be read: 64 pixels each way.
  small: { width: 64, height: 64, regions: [{ colour: 'red', x: 8, y: 8, w: 48, h: 48 }] },
  // Ten times as long as it is wide: a strip, which is not read.
  strip: { width: 200, height: 2000, regions: [{ colour: 'red', x: 20, y: 100, w: 160, h: 200 }] },
  // White alone: read, and no line in it.
  blank: { width: 240, height: 180, regions: [] },
  // "hello", "world", "cat" in three thin bands 9 pixels apart, for a page that shows it at a third of its size:
  // boxes as tall as their text, centred on bands 3 screen pixels apart, would cover each other.
  crowded: {
    width: 480,
    height: 480,
    regions: [
      { colour: 'red', x: 40, y: 180, w: 400, h: 24 },
      { colour: 'green', x: 40, y: 213, w: 400, h: 24 },
      { colour: 'blue', x: 40, y: 246, w: 400, h: 24 },
    ],
  },
  // "cat" alone, at `three`'s size: what a page swaps `three` for, or draws over it.
  swapped: {
    width: 480,
    height: 360,
    regions: [{ colour: 'blue', x: 60, y: 140, w: 360, h: 80 }],
  },
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One chunk of a PNG: its length, its type, its data and the CRC of type and data. */
function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

/** A drawing as a PNG: 8-bit RGB, no filter, no interlace. */
function drawPng({ width, height, regions }) {
  const row = 1 + width * 3;
  // White, and each row's filter byte (0, none) at its start.
  const pixels = Buffer.alloc(row * height, 0xff);
  for (let y = 0; y < height; y++) {
    pixels[y * row] = 0;
  }
  for (const { colour, x, y, w, h } of regions) {
    const [red, green, blue] = KEY_COLOURS[colour];
    for (let line = y; line < y + h; line++) {
      for (let column = x; column < x + w; column++) {
        const at = line * row + 1 + column * 3;
        pixels[at] = red;
        pixels[at + 1] = green;
        pixels[at + 2] = blue;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits a channel
  header[9] = 2; // RGB; compression, filter and interlace stay 0
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Each drawing's PNG, by name, made the first time it is asked for. */
const PNGS = new Map();
function pngOf(name) {
  if (!PNGS.has(name)) {
    PNGS.set(name, drawPng(DRAWINGS[name]));
  }
  return PNGS.get(name);
}

/** A run id as tests pick them, or `null` for anything else. */
const runOf = (url) => {
  const run = url.searchParams.get('run') ?? '';
  return /^[\w-]{1,64}$/.test(run) ? run : null;
};

/**
 * `<img>` of a drawing at its own size, with the run in its address: from this site, or from `host` (`http://…`).
 * `n` makes the address of each copy of one drawing its own; `corp` asks for a `Cross-Origin-Resource-Policy`;
 * `style` is the element's own.
 */
function drawing(name, run, { id, host = '', n, corp, style } = {}) {
  const { width, height } = DRAWINGS[name];
  const query = [
    run === null ? '' : `run=${run}`,
    n === undefined ? '' : `n=${n}`,
    corp === undefined ? '' : `corp=${corp}`,
  ]
    .filter(Boolean)
    .join('&');
  const src = `${host}/pictures/img/${name}.png${query ? `?${query}` : ''}`;
  const own = style === undefined ? '' : ` style="${style}"`;
  return `<img id="${id}" src="${src}" width="${width}" height="${height}"${own} alt="">`;
}

/** A Japanese page of pictures, with the text a page translation changes: "cat、hello、world。". */
const picturesIn = (body) =>
  pageIn('ja', 'こんにちは、世界。', `<p id="cat">猫、こんにちは、世界。</p>${body}`);

/**
 * Draws `three`'s rectangles on the canvas `#drawn`: what the page draws, the page itself may read. A test draws
 * it anew as `swapped` with `drawSwapped()`, in the page's own world.
 */
const CANVAS_SCRIPT = `
  const canvas = document.getElementById('drawn');
  const context = canvas.getContext('2d');
  const colours = ${JSON.stringify(KEY_COLOURS)};
  const draw = (regions) => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const { colour, x, y, w, h } of regions) {
      context.fillStyle = 'rgb(' + colours[colour].join(', ') + ')';
      context.fillRect(x, y, w, h);
    }
  };
  draw(${JSON.stringify(DRAWINGS.three.regions)});
  globalThis.drawSwapped = () => draw(${JSON.stringify(DRAWINGS.swapped.regions)});
`;

/**
 * The pages for picture translation, by name: each makes its page for a run, with `other` the address of this site
 * under its other name. All but `canvas` are declared Japanese. What each picture reads is in DRAWINGS.
 */
const PICTURE_PAGES = {
  // Two pictures of the page's own site, one of them in a <picture>, and two that are not read: one too small,
  // one a strip. Read: `#first` "hello", "world", "cat", and `#second` "world".
  own: (run) =>
    picturesIn(
      `<p>${drawing('three', run, { id: 'first' })}</p>` +
        `<p>${drawing('small', run, { id: 'small' })}</p>` +
        `<p><picture id="framed">${drawing('green', run, { id: 'second' })}</picture></p>` +
        `<p>${drawing('strip', run, { id: 'strip' })}</p>`,
    ),
  // One picture from the other name, another site: the page may show it, not read it. Main fetches it again.
  cross: (run, other) =>
    picturesIn(`<p>${drawing('three', run, { id: 'first', host: other })}</p>`),
  // A picture of the page's site, one of the other name that its server gives only with the cookie, or to a
  // page of this site (main's fetch carries neither, so it is skipped and counted), and one without text.
  cookie: (run, other) =>
    picturesIn(
      `<p>${drawing('three', run, { id: 'first' })}</p>` +
        `<p>${drawing('secret', run, { id: 'secret', host: other })}</p>` +
        `<p>${drawing('blank', run, { id: 'blank' })}</p>`,
    ),
  // No language declared and no kana: Oriel cannot tell it. Its canvas is drawn as `three`.
  canvas: () =>
    pageIn(
      null,
      'Canvas',
      '<p>The picture below is drawn by the page.</p>' +
        '<p><canvas id="drawn" width="480" height="360"></canvas></p>' +
        `<script>${CANVAS_SCRIPT}</script>`,
    ),
  // `three` under the strictest policy a page of pictures can have (the route sends it).
  strict: (run) => picturesIn(`<p>${drawing('three', run, { id: 'first' })}</p>`),
  // "<b>cat</b>".
  markup: (run) => picturesIn(`<p>${drawing('markup', run, { id: 'first' })}</p>`),
  // Six pictures that take 1.5 seconds each.
  slow: (run) =>
    picturesIn(
      Array.from(
        { length: 6 },
        (_, index) => `<p>${drawing('slow', run, { id: `slow-${index + 1}`, n: index + 1 })}</p>`,
      ).join(''),
    ),
  // A picture the reader fails on.
  crash: (run) => picturesIn(`<p>${drawing('crash', run, { id: 'first' })}</p>`),
  // Thirty pictures: more than one press reads.
  many: (run) =>
    picturesIn(
      Array.from(
        { length: 30 },
        (_, index) => `<p>${drawing('green', run, { id: `many-${index + 1}`, n: index + 1 })}</p>`,
      ).join(''),
    ),
  // No picture that is read: only one too small.
  empty: (run) => picturesIn(`<p>${drawing('small', run, { id: 'small' })}</p>`),
  // `three` from the other name, whose server tells main's fetch, and main's alone, that it is for its own
  // origin (`Cross-Origin-Resource-Policy: same-origin`): the page shows it, main must not read it.
  guarded: (run, other) =>
    picturesIn(
      `<p>${drawing('three', run, { id: 'first', host: other, corp: 'same-origin' })}</p>`,
    ),
  // `three` from the other name, which its server gives to every origin (`cross-origin`).
  shared: (run, other) =>
    picturesIn(
      `<p>${drawing('three', run, { id: 'first', host: other, corp: 'cross-origin' })}</p>`,
    ),
  // `crowded` shown 160 pixels wide: its three lines' boxes must be moved apart.
  crowded: (run) =>
    picturesIn(
      `<p>${drawing('crowded', run, { id: 'first', style: 'width: 160px; height: auto' })}</p>`,
    ),
  // Each picture in an offset parent of its own, away from the page's corner: `three` in a table's cell
  // (`#celled`), `green` in a <picture> that its own offsets move (`#placed`, around `#pictured`), inside a
  // positioned block.
  layout: (run) =>
    picturesIn(
      '<table style="margin-left: 120px; border-spacing: 16px"><tr>' +
        '<td style="width: 140px">The first cell.</td>' +
        `<td style="padding: 24px 0 0 36px">${drawing('three', run, { id: 'celled' })}</td>` +
        '</tr></table>' +
        '<div style="position: relative; margin-left: 90px; padding: 40px 0 0 110px">' +
        '<picture id="placed" style="position: relative; display: block; left: 80px; top: 30px">' +
        `${drawing('green', run, { id: 'pictured' })}</picture>` +
        '</div>',
    ),
};

/** The requests of each run for pictures, by run id. Both listeners share them. */
const PICTURE_REQUESTS = new Map();

/** Whether a request for `secret.png` may have it: with the cookie, or from a page of this site. */
function mayHaveSecret(request) {
  const cookies = (request.headers.cookie ?? '').split(';').map((each) => each.trim());
  if (cookies.includes('pictures=1')) {
    return true;
  }
  const from = URL.parse(request.headers.referer ?? '');
  const port = String(request.socket.localPort);
  return (
    from !== null &&
    from.protocol === 'http:' &&
    from.port === port &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(from.hostname)
  );
}

/**
 * The `Cross-Origin-Resource-Policy` a picture's address asks for, for this request: `cross-origin` to every
 * request; `same-origin` only to a fetch that says it is cross-site and takes the bytes as they are (main's), so
 * that the page itself, whose Chromium would hold to it, still shows the picture.
 */
function resourcePolicyFor(request, corp) {
  if (corp === 'cross-origin') {
    return 'cross-origin';
  }
  const mains =
    request.headers['sec-fetch-site'] === 'cross-site' &&
    request.headers['accept-encoding'] === 'identity';
  return corp === 'same-origin' && mains ? 'same-origin' : null;
}

/** A drawing as a PNG, its request noted under its run. */
function servePicture(request, response, name, run, corp) {
  if (!Object.hasOwn(DRAWINGS, name)) {
    send(response, 404, page('Not found'));
    return;
  }
  if (run !== null) {
    const log = PICTURE_REQUESTS.get(run) ?? [];
    PICTURE_REQUESTS.set(run, log);
    const header = (key) => request.headers[key] ?? null;
    log.push({
      name: `${name}.png`,
      host: header('host'),
      cookie: header('cookie'),
      referer: header('referer'),
      accept: header('accept'),
      acceptEncoding: header('accept-encoding'),
      userAgent: header('user-agent'),
      fetchSite: header('sec-fetch-site'),
      fetchMode: header('sec-fetch-mode'),
      fetchDest: header('sec-fetch-dest'),
    });
  }
  if (name === 'secret' && !mayHaveSecret(request)) {
    send(response, 403, page('Forbidden'));
    return;
  }
  const png = pngOf(name);
  const policy = resourcePolicyFor(request, corp);
  sendFile(response, 'image/png', png, {
    'content-length': png.length,
    ...(policy === null ? {} : { 'cross-origin-resource-policy': policy }),
  });
}

/** A page of PICTURE_PAGES for its run, with this site's other name. */
function servePicturePage(request, response, name, run) {
  if (!Object.hasOwn(PICTURE_PAGES, name)) {
    send(response, 404, page('Not found'));
    return;
  }
  const other = (request.headers.host ?? '').startsWith('localhost') ? '127.0.0.1' : 'localhost';
  const html = PICTURE_PAGES[name](run, `http://${other}:${request.socket.localPort}`);
  const policy = { 'content-security-policy': "default-src 'none'; img-src 'self'" };
  send(response, 200, html, name === 'strict' ? policy : {});
}

/** Everything under /pictures/: the pages, the pictures, what was asked, the cookie. */
function pictureRoute({ request, response, url }) {
  const run = runOf(url);
  const picture = /^\/pictures\/img\/(\w{1,32})\.png$/.exec(url.pathname);
  if (picture) {
    servePicture(request, response, picture[1], run, url.searchParams.get('corp'));
  } else if (url.pathname === '/pictures/info') {
    sendJson(response, DRAWINGS);
  } else if (url.pathname === '/pictures/requests') {
    sendJson(response, (run && PICTURE_REQUESTS.get(run)) ?? []);
  } else if (url.pathname === '/pictures/cookie-set') {
    send(response, 200, page('Cookie set', '<p>This site has the cookie for its pictures.</p>'), {
      'set-cookie': 'pictures=1; Path=/; SameSite=None; Secure',
    });
  } else {
    servePicturePage(request, response, url.pathname.slice('/pictures/'.length), run);
  }
}

/** The tests' picture reader for Japanese: each file's id, its name on the disk and its length. */
const READER_FILES = [
  { id: 'ja.detector', file: 'ja.detector.onnx', length: 48 * KIB },
  { id: 'ja.encoder', file: 'ja.encoder.onnx', length: 64 * KIB },
  { id: 'ja.decoder', file: 'ja.decoder.onnx', length: 32 * KIB },
  { id: 'ja.vocab', file: 'ja.vocab.txt', length: 8 * KIB },
];
/** The requests of each run for a reader's files, by run id. Both listeners share them. */
const READER_REQUESTS = new Map();

let readerBytes;
/**
 * Each file of the reader by its name on the disk, made the first time it is asked for: bytes from a fixed seed,
 * and for the vocabulary one made-up token a line. No model, nothing ONNX Runtime could load.
 */
function readerFiles() {
  readerBytes ??= new Map(
    READER_FILES.map(({ id, file, length }, index) => {
      const bytes = file.endsWith('.txt')
        ? Buffer.from(
            Array.from({ length: length / 8 }, (_, at) => `tok${String(at).padStart(4, '0')}`).join(
              '\n',
            ) + '\n',
          ).subarray(0, length)
        : seededBytes(0x52454144 + index, length);
      return [file, { id, bytes }];
    }),
  );
  return readerBytes;
}

/** The bytes a run serves for a reader's file: in a run whose id starts with `wrong`, the detector's has one changed. */
function readerBytesFor(run, file, bytes) {
  if (!run.startsWith('wrong') || !file.endsWith('.detector.onnx')) {
    return bytes;
  }
  const changed = Buffer.from(bytes);
  changed[changed.length >> 1] ^= 0xff;
  return changed;
}

/** Everything under /readers/: what the files are, a file, and what a run asked. */
function readerRoute({ request, response, url }) {
  if (url.pathname === '/readers/info') {
    const info = [...readerFiles()].map(([file, { id, bytes }]) => [
      id,
      { file, sizeBytes: bytes.length, sha256: sha256(bytes) },
    ]);
    sendJson(response, Object.fromEntries(info));
    return;
  }
  const found = /^\/readers\/([\w-]{1,64})\/(?:(requests)|([\w.-]{1,64}))$/.exec(url.pathname);
  if (!found) {
    send(response, 404, page('Not found'));
    return;
  }
  const [, run, requests, name] = found;
  if (requests) {
    sendJson(response, READER_REQUESTS.get(run) ?? []);
    return;
  }
  const log = READER_REQUESTS.get(run) ?? [];
  READER_REQUESTS.set(run, log);
  log.push(noted(request, name));
  if (refusedIn(run, request)) {
    refuse(response);
    return;
  }
  const file = readerFiles().get(name);
  if (!file) {
    send(response, 404, page('Not found'));
    return;
  }
  const body = headForRange(request, response, readerBytesFor(run, name, file.bytes));
  if (!body) {
    return;
  }
  if (run.startsWith('slow')) {
    trickleBytes(response, body, 512, 125);
  } else {
    response.end(body);
  }
}

export function createFixtureServer() {
  return http.createServer((request, response) => {
    const url = URL.parse(request.url ?? '/', `http://127.0.0.1:${FIXTURE_PORT}`);
    if (!url) {
      send(response, 400, page('Bad request'));
      return;
    }
    if (url.pathname === '/__ready') {
      response.writeHead(200, { 'content-type': 'text/plain' }).end('ready');
      return;
    }
    if (url.pathname.startsWith('/models/')) {
      modelRoute({ request, response, url });
      return;
    }
    if (url.pathname.startsWith('/packs/')) {
      packRoute({ request, response, url });
      return;
    }
    if (url.pathname.startsWith('/pictures/')) {
      pictureRoute({ request, response, url });
      return;
    }
    if (url.pathname.startsWith('/readers/')) {
      readerRoute({ request, response, url });
      return;
    }
    const route = ROUTES[url.pathname];
    if (route) {
      route({ request, response, url });
      return;
    }
    const html = PAGES[url.pathname];
    send(response, html ? 200 : 404, html ?? page('Not found'));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  createFixtureServer().listen(FIXTURE_PORT, '127.0.0.1', () => {
    console.log(`Fixture site: http://127.0.0.1:${FIXTURE_PORT}`);
  });
  // The same site for http://localhost. A machine without IPv6 does without this listener: a browser then
  // reaches localhost on 127.0.0.1.
  createFixtureServer()
    .on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        throw error;
      }
    })
    .listen(FIXTURE_PORT, '::1');
}
