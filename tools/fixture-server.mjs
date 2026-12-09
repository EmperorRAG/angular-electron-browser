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
//                             `slow` serves every file at 4 KiB a second. Any other name is a 404
//   /packs/<run>/requests     the requests of that run as JSON, oldest first: [{"path": "de-en.model.zst",
//                             "range": "bytes=100-" or null}]
//   anything else             404, "Not found"
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { zstdCompressSync } from 'node:zlib';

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
  log.push({ path: name, range: request.headers.range ?? null });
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
