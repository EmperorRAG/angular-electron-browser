# Oriel

Oriel is a desktop web browser built with Electron (Chromium) and Angular, and the design system its window is made of.

- **The browser.** Electron 45 runs the windows and the pages. The window's own UI (tabs, toolbar, address bar, menus and Oriel's own pages) is an Angular 22.3 app built from the `oriel-ui` library.
- **The design system.** Angular Material 22.3 (Material 3) with the CDK and Angular Aria: signals throughout, Signal Forms, standalone directives, zoneless change detection enforced, WCAG 2.2 AAA text contrast and WAI-ARIA 1.2. Its Claude Design System page shows every component live: https://claude.ai/artifact/2k1uYWCsPq6ePPWDvg2XZN

## Requirements

- **Node.js 24.15+ or 26+.** Angular 22.3 also accepts 22.22.3+. With Homebrew:
  - `brew install node` installs Node 26.
  - `brew install node@24` installs Node 24. It is keg-only, so add `/opt/homebrew/opt/node@24/bin` to your `PATH`.
- **Electron's binary and Chromium for the checks**, once: `npm run setup`. Electron 45 is not downloaded by `npm ci`, and the accessibility gates drive Playwright's Chromium.
- **Nothing to build for the language model.** `npm ci` brings `node-llama-cpp` with llama.cpp already compiled for the system it runs on. The library's install script is switched off (`config.nodeLlamaCppPostinstall` in `package.json`), so nothing is compiled or fetched afterwards.
- **Nothing to fetch for translation.** The engine's two files are in the repository (`vendor/bergamot/`), and the build copies them. ONNX Runtime Web, which reads text in pictures, comes with `npm ci` as a development dependency, and the build copies two of its files under their pins (`tools/ort-files.mjs`). The language files and the picture reader's files are fetched by Oriel itself, when the person asks for them.

## Start

```bash
npm ci
npm run setup        # once: Electron's binary, and Chromium for the accessibility gates
npm start            # the browser, rebuilt and reloaded as you edit
```

Other ways in:

```bash
npm run start:ui     # only the window UI, in a browser tab, with a stand-in for the main process
npm run gallery      # every design-system preview, with a theme switch: http://127.0.0.1:4300
npm run build && npm run package   # an unsigned app in release/, for testing
```

## What the browser does

- Tabs: open, close, reorder, pin, mute, duplicate and reopen; several windows; private windows that keep nothing.
- An address bar that tells an address from a search, with suggestions from history, bookmarks and the window's other open tabs ("Switch to tab"), and a choice of search engines.
- History, bookmarks (a bar, a page and an editor), downloads, and a new tab page of the sites visited most.
- Find in page, zoom, print, full screen, developer tools and a page context menu. A page that takes the whole screen is shown with a notice that names its site and says how to leave, until the next key or pointer press.
- Questions a site may ask: permissions (remembered per site and shown in the site information popup), HTTP sign-in, opening another app, and leaving a page with unsaved changes. A page opened from a file is asked each time and no answer is kept for it: to Chromium every file on the computer is one site.
- Warnings and blocks: certificate errors, pop-ups a page opens by itself, third-party cookies, and a question before a downloaded program is opened.
- "Continue where you left off", clearing browsing data, settings, and light, dark and high-contrast themes that follow the system.
- A language model on the computer, for the sites the person allows. A page uses it through the Prompt API (`LanguageModel`), as it does in Chrome, and a model answers that llama.cpp runs: Gemma 4, unless the person chooses another. It is off until it is switched on in Settings, which lists the models the computer can run. One is downloaded when the person asks for it (Gemma 4 is 5.2 GB, or 3.3 GB on a computer with less memory), and "Add a model file…" takes a model file of the person's own, which Oriel copies into its own folder. Beside Google's own files the list has E4B Heretic: a copy of Gemma 4 E4B that somebody else changed with the tool Heretic, so that it answers what Google's model declines. Settings says so with it, and Oriel never picks it by itself. Each site asks first. What a page sends and what the model writes stay on the computer, in memory only.
- Page translation from German and Japanese into English, on the computer, with Bergamot, the engine Firefox translates with. While "Offer to translate pages" is on, as it is at first, a page in either language puts a Translate action into the toolbar. The text is replaced where it stands, links and the page's own elements stay what they were, and "Show original" puts every text back exactly. A language's files (24 MB for German, 46 MB for Japanese) are downloaded from Mozilla's server when the person asks, in the popup or in Settings, and "Always translate" translates that language's pages by itself once its files are there. "Translate page…", in the application menu, the Oriel menu and a web page's own right-click menu, offers both languages for a page whose language Oriel cannot tell, and "Show original" sits beside it while a page is translated. A switch in Settings, off at first, lets the model on the computer read sentences that look wrong and correct them, also on sites the person has not allowed to use it; it needs Google's Gemma 4 E4B or E2B as Oriel downloads them.
- Text in pictures, from Japanese into English, on the computer, and only when the person asks: "Translate pictures from Japanese" in the translate popup, also on a page whose language Oriel cannot tell ("Translate page…" opens the popup there). A detector finds the text in each picture and manga-ocr reads it, both run by ONNX Runtime Web in a view of their own that no window shows; Bergamot translates each line, and a box with the English text is laid over each region of the picture: as tall as its text, centred on its region, and moved, where boxes would cover each other, apart and inside the picture. The boxes are text in the page, marked as English, in the system's colours for the page's colour scheme, and a pointer goes through them to the page. While it reads, the popup counts the pictures ("Reading picture 4 of 12…"), and afterwards says how many were read and how many lines are translated ("6 pictures read. 30 lines are translated on this page."), and how many pictures could not be read. "Show original" takes the boxes away, with the text's translation if there is one. The picture reader's four files (160 MB) are downloaded from Hugging Face when the person asks, in the popup or under "Text in pictures" in Settings, Translation, and the popup's button downloads what is missing, one after the other: Japanese's language files first, then the reader's. The button names what it would download ("Download Japanese and its picture reader (206.4 MB) and translate pictures"), and while it downloads, and after a failure, the popup says which part: "Downloading Japanese… The picture reader for Japanese comes next.", or "The picture reader for Japanese could not be downloaded. The server would not give the files." A picture that the page may not read itself is fetched once more by Oriel, without cookies.

Not there yet: signing, notarisation, automatic updates and installers; extensions, sync, profiles, a password manager and autofill. `npm run package` makes an app for testing, not for release.

The language model's limits: text in and text out, through the Prompt API only (Electron answers "unavailable" for the Summarizer, Writer, Rewriter and Proofreader APIs and has no Translator or Language Detector), a conversation of 8,192 tokens, and a computer with at least 8 GB of memory for the models Oriel offers. On a Mac it computes on the graphics processor; on Linux and Windows on the processor, for now.

A model file of the person's own is taken when Oriel knows its kind: one whole GGUF file (version 3) of the Gemma 4, Llama or Qwen 3.5 kind, whose template writes turns as Gemma 4 or as ChatML does, or which has no template at all (what a site sends then reaches it as plain text). It must have been made for conversations of at least 2,048 tokens, and a conversation with it is as long as it was made for, 8,192 tokens at most. Its file may be no larger than six tenths of the computer's memory. Eight such files are kept at most. Oriel never picks one by itself, and removing one deletes Oriel's copy, never the person's file.

Language files are asked of Mozilla's server under Oriel's own name and version (`Oriel/0.0.0` while `package.json` says 0.0.0) and nothing else, in a download session of their own. Until this version every download of Oriel's named the browser as Chrome does, and Mozilla's server answers that name with HTTP 406, so no language could be downloaded; on 10 December it gave Oriel's own name the byte a probe asked for. Models and the picture reader are still fetched under the Chrome-like name, from Hugging Face. Oriel never names itself as Firefox or as another client to get a file: if Mozilla's server refuses Oriel's name one day, the download fails, and a mirror of the files is the way that is left (`TODO.md`, section 6). A server's refusal now ends a download after one request, where it once was tried again for a minute and then called a lost connection: a 401, 403, 404 or 410 at the pinned address is said as "The server no longer offers the files.", and any other 4xx but 408, 421, 425 and 429 as "The server would not give the files.", in the popup and in Settings, at once. Whole files put in place by hand are still hashed against their pins and used. The tests fetch from the fixture site, which notes the user agent of every request and can answer 406 like Mozilla's server.

Translation's limits, in this first version: German and Japanese, into English only. Oriel goes by the language a page declares, and by kana for Japanese. It translates the text a page shows, from the top down, but not frames, `alt`, `title`, `placeholder` or `aria-label`, the tab's title, or text that appears after the page was translated (Show original, then Translate once more, takes it). A page of more than 3,000 blocks or 600,000 characters is translated in part, and the popup says so. The model's check reads twelve sentences a page at most, and none in a private window or on an `http:` page from another computer. "Offer to translate pages" takes effect from the next page that loads. "Translate page…" from the application menu does nothing in a tab that shows no web page. A language that was removed stays loaded in the engine until the engine has been idle for five minutes. When a kept language file cannot be read, the popup says it could not be downloaded while Settings still lists it as on this computer, and "Try again" repeats that: remove the language in Settings and download it again. The popup's count can end below its total, for blocks that were blank, left out or changed by the page meanwhile, and once a page is translated the popup shows no count. A block with links or bold words whose answer Oriel's reader refuses is translated text by text, each piece as a sentence of its own, which reads worse: a piece can gain a capital or lose its verb, and the pieces of a Japanese block are joined without spaces. That happens when Bergamot's HTML mode repeats a link's text, or answers with an entity Oriel's reader does not take, such as `&nbsp;`. A sentence that would be checked while the model's host is still starting is not checked. Whether the check helps is not shown: on a trial with the real model its rules missed the engine's real errors, and it changed nothing. Not tried: a translated page that Back brings out of Chromium's back-forward cache may keep its translation while Oriel offers nothing for it; reload it. `TODO.md` lists what comes later.

The limits of text in pictures, in this first version: Japanese into English only, and only at the person's press: "Always translate" reads no picture. Oriel reads an `<img>` that has loaded, and a `<canvas>`, when it is shown at least 120 by 120 pixels, has at least 160 by 160 pixels of its own and is no more than three times as long as it is wide; not a CSS background, a picture in a frame or a shadow tree, or one inside SVG, MathML, an editable part or what the page marks `translate="no"` or `notranslate`. A lazy picture that has not loaded yet is not listed; a press after scrolling to it lists it. A press reads 24 pictures at most, in the order of the page; the popup says when the page has more, and the next press reads the next ones, since a picture Oriel has gone through is not read again until "Show original"; a canvas, which a page can draw anew without a sign, is read anew at every press, after the others. A picture is read at 2,048 pixels on its longer side at most, and one that a `srcset` gives at twice its size at half its pixels. One of more than 16 MiB, 8,192 pixels on a side or 16 million pixels is not read at all, nor is one Oriel must fetch that its server gives only with a cookie or to a page of its own site, that lies at another port than 443, or whose server keeps it from other sites' pages by its `Cross-Origin-Resource-Policy`, also one of the page's own site on another host that says `same-site` (Oriel cannot tell a site without the list of public suffixes, so it takes only `cross-origin`). One look-up of a host's name is out at a time, for all tabs, and a look-up cannot be ended: while one that outlived its fetch is still out, every picture that needs another is skipped. A page opened from a file is read as any other, but a picture beside it in its folder taints the canvas as another site's does and has no address to fetch, so it is not read. The reader finds 32 lines a picture at most, of 200 characters each, and orders them in bands from the top, right to left in each band, as a page of manga is read. Each line is translated as a text of its own, without the lines round it. On the Mac it was built on, a drawn picture of three to five lines took 5.5 to 8.9 seconds in the real app, one picture after another, and a real page of manga 14 to 20 seconds; a long line costs more, since the text decoder keeps no cache, and two tabs read at once wait for each other, since one reader serves both. On those two real pages about 5 of 8 and 8 of 11 lines came out sensible: the reader misreads small lettering. A press while a picture is still loading finds none; press again once it shows. While the reader's models go over to its view, the main process holds about 0.6 GB more for a moment: the main process and the two views hold about 2.3 GB together at the worst moment of a first press. A JPEG that Oriel fetched and that its EXIF data turns on its side is decoded to the sides its header gives, unturned, so its text can come out squashed (read from the code, not tried), and a GIF is judged by the larger of its screen and its first frame. The boxes cover the art under them. Where a picture is shown very small they do not all fit, and some leave the picture at the bottom or sit nearer another region than their own. A box is placed wrong under a `<picture>` with `position: fixed`, and stays behind a picture scrolled inside a box of its own until Oriel next looks (at a press, during a run, or when a size changes), and a picture with a `z-index` of its own covers it. A picture that is hidden hides its boxes: at once where it loses its box, and when Oriel next looks where `visibility` or `opacity` hides it. When an `<img>` loads another picture, as a reader of manga turns its page, the old boxes go at once, and the next press reads the new picture. "Show original" takes the boxes away, with the page's translated text if there is any.

What translation does not guard against, in this first version:

- One engine view serves every tab, a private window's too. A fault inside the engine could bring one tab's text into another tab's translation; a view for each profile, or for each site, is M-J's choice for later (`TODO.md`). A taken-over engine view could also make the main process hold one large message in memory before it is refused.
- A failure of the engine is counted against the site whose work it held at that moment, whatever caused it, and against the site of a tab that had waited through two failures; two failures leave a site untranslated until Oriel starts again.
- A page that names its own form controls after the DOM's own properties can bend the script's walk over its own text, so that more of it is read, or none. That harms the page alone: every write still goes into a real text node, and the main process refuses units whose shape comes out bent.
- A correction of the model's can turn a sentence's meaning round, since the model is asked to mend a wrong negation and no rule can tell the two apart: read a corrected page as a machine's translation. Words of somebody else's that share a run of text with the site's own, such as a comment, can steer the rewrite of that text.
- With the check on, a page in a language marked "Always translate" can tell that the check is on (its text changes beyond the engine's output), can use the model as a narrow rewriting service, twelve sentences each time it loads and as often as it reloads, and can time the model to learn whether other sites use it. While the check is on, a site whose page is translated reaches the model's engine with no permission of its own: one that can crash the engine needs none, and four crashes within ten minutes stop the model for every site until the person asks again in Settings. Where that matters, leave the check off.
- One reader view serves every tab, a private window's too, as the engine view does, and the same choice of M-J's covers it.
- Neither hidden view, the engine's or the reader's, is without network. Their sessions cancel every URL load, their policy allows no connection, and their WebRTC is kept off UDP, but a script in either page could still reach any host by TURN over TCP and have a name of its choosing looked up through `<link rel="dns-prefetch">`, which no header or directive governs; a renderer taken over whole, as a hostile picture could take the reader's over through a fault of a decoder, could do more. What stands against it is that no script but Oriel's own runs there. Closing it is M-J's choice (`TODO.md`).
- A page can read the translated text of its pictures: each picture's box is an element after it with an open shadow root, which keeps the page's styles out and guards nothing. Oriel reads only what the page could read itself, or what anyone could fetch, with one exception, which needs the person's press: a picture that a host under a public name gives this computer without a sign-in, and not the world (a network that trusts its own range of addresses), is fetched and read, and the page learns its text, unless that server keeps other sites' pages out by Fetch Metadata or by its resource policy. Private and local addresses are refused; that narrower case is not.
- The server of a picture that Oriel fetches again sees a second request for it from this computer, without cookies or a referrer.
- A failure of the picture reader is counted against the site of the page whose run it ended, whatever caused it, and two leave that site's pictures unread until Oriel starts again; so do two stops of the engine, which a pictures run and a text run count together. Like the text's, these counts are shared by private and other windows.

## How it is built

```
BaseWindow                         one per browser window
 └─ contentView
     ├─ UI view     oriel://chrome/   the Angular app: full window, transparent, sandboxed, with the bridge
     └─ tab views   one per tab       the web pages: sandboxed, no preload, only the active one shows

engine view         oriel://engines/  page translation: one for every window, in none, never shown
reader view         oriel://reader/   text in pictures: one for every window, in none, never shown
```

- **The main process owns every piece of state** (`electron/main/`): windows, tabs, navigation, history, bookmarks, downloads, permissions, settings and the saved session. It is made of functions (`createX(deps)`). The modules that hold the rules never import Electron, so they are tested without it.
- **The window UI renders snapshots and sends intents** (`projects/browser/`). It keeps each slice of state in a signal store. It also runs in a plain browser tab against a mock bridge, which is how `npm run start:ui`, the unit tests and the accessibility gate use it.
- **The contract is shared** (`contract/`, imported as `@oriel/contract`): the channels, the state shapes, the one table of commands and shortcuts, and the pure logic both sides need.
- **A web page gets no bridge.** The window UI's preload exposes `window.oriel` to the window UI only, each request is checked for where it came from and what it carries, and file paths never cross.
- **The main process reads and writes a page's text for translation, reads its pictures where the page itself may, and lays their translated text over them, and does nothing else in a page** (`electron/page-script/`, `electron/main/translation/`). One fixed script of Oriel's runs in an isolated world of the tab's page, out of the page's reach. It reads the text that is shown, and writes back only into the text nodes it read, while they still hold what it read; the one attribute it changes is `lang`. For pictures it lists the `<img>` and `<canvas>` elements that are shown, draws one at a time on a canvas of its own and answers it as a PNG, or answers that the page may not read it; and it puts one element of its own after a picture, with the lines as text in an open shadow root, which it alone moves and removes. Every call carries a token of its document and has a time limit, and every answer is plain data that the main process holds to limits, as it does anything else a page says. No answer of the engine or of the picture reader is parsed as HTML: Oriel's own strict reader takes the few tags it sent and nothing else, and a picture's lines go to the engine and into the page as plain text.
- **The translation engine has a view of its own** (`electron/engines/`, `oriel://engines/`). Bergamot runs there as WebAssembly inside Chromium's sandbox, in a view that is never shown and belongs to no window, in a session with no storage that cancels every URL load, under a policy that allows WebAssembly and no `eval` or connection. Its WebRTC is kept off UDP, but the view is not without network (what translation does not guard against, above). The main process hands it the engine's binary, held to its SHA-256, and a language's files, unpacked and checked, over a message port, and treats everything the view says as hostile. Language files come from Mozilla's server only when the person asks, each pinned twice by its size and SHA-256, packed and unpacked.
- **The picture reader has a view of its own as well** (`electron/engines/`, `oriel://reader/`), made in the same way and never the same one, in a session of its own, so the reader, which decodes the pictures of pages, shares no session, process or port with the engine, which holds the text of every tab. ONNX Runtime Web runs there on one thread, and the page says it is ready only once a model of 63 bytes has run. The main process hands it ONNX Runtime's binary, held to its SHA-256, the reader's four files, and one picture at a time, whose header the view reads before it decodes it; it holds what the view answers to the very sides it works out from that header and to 32 lines of 200 characters. Its network is as the engine view's. The reader's files come from Hugging Face only when the person asks, each pinned by the commit of its repository, its size and its SHA-256.
- **The main process fetches a picture again when its page may not read it** (`electron/main/translation/pictures/picture-fetch.ts`), in a run the person started and outside Chromium's network stack, which cannot pin the address it connects to. Only `https:` at port 443, only where the system sends the address through no proxy, and only when every address the host's name resolves to is out on the internet, one look-up at a time; the connection goes to the very address that was checked, with the certificate checked whatever the environment says, and a redirect is checked again. The request carries no cookie and no referrer, and says that it is for a picture of another site's page, as Chromium's Fetch Metadata says it; an answer whose `Cross-Origin-Resource-Policy` keeps such pages out is refused. A picture of more than 16 MiB, or whose first bytes are not a PNG, JPEG, WebP or GIF of a size the reader takes, is refused, and the main process never decodes one.
- **The window UI makes no markup from text and fetches nothing.** Its content security policy allows the app's own scripts, styles by nonce and no network, with Trusted Types limited to Angular's own policies. The main process fetches site icons, and pictures as above, without cookies.
- **Raise and dock.** The UI view is raised above the page while a menu, popup, question or dialog is open. The find bar and the notices dock in a band, and the page shrinks to make room.
- **Oriel's own pages** (new tab, history, bookmarks, downloads, settings, licences) and the error, crashed and certificate states are drawn by the window UI in the page area. Such a tab still has a hidden native view, so Back and Forward use Chromium's own history across Oriel pages and web pages.
- **The language model has a process of its own, the AI host** (`electron/ai-host/`). It is the utility process that Electron's hook for the Prompt API takes, and the only process that touches a model. A page reaches it through Chromium's own pipe, so a page still gets no bridge. The host asks the main process before it answers, and the main process decides for every call: the feature is on, the file of the model in use is the checked one, the caller is the tab's own site, and the person has allowed that site. A page opened from a file on the computer is not offered the model: to Chromium every such file is one site.
- **The main process gives the AI host one task of Oriel's own: it checks a sentence of a translated page.** Its switch in Settings is off at first, and while it is on it stands in for the site's permission. Only Google's Gemma 4 E4B or E2B, exactly as the app pins them, may check. The main process sends only sentences that look wrong by its own rules, twelve a page at most, each to a new conversation that is forgotten afterwards. The host first reads the turn that holds the page's sentence with the model's own tokenizer, and refuses it when any token is a control or user-defined token, so that a page cannot write a turn of the model's. A correction is written into the page only if it passes the main process's rules for one.
- **llama.cpp runs there outside Chromium's sandbox, over text that pages send** (through `node-llama-cpp`, the only native code and the only `node_modules` in a package). So the host holds every size to a limit before the model sees it, hands page text to the model as plain text and loads no model whose own tokenizer makes a turn marker of such text when it is tried, logs nothing and has no stream to print on, and starts with a few named environment variables. The main process treats what the host says as hostile, hears whose text the engine reads next before the engine reads it, and ends a host that, while it works for a site, stops answering or whose engine gets no further for ten minutes. What a host does for no site has a time to be done in as well: three minutes to start its engine, ten for the engine to read a model's file into memory, one to let go of a model. Only three kinds of model are loaded: one whose SHA-256 is pinned in the app, one listed inside the package, and a file the person added, pinned to the SHA-256 of Oriel's copy of it. The main process looks at a model's file again each time the engine is about to read it. A file the person adds is a stranger's: the main process reads its header by rules of its own, with a limit on every count, before it asks the person whether to add it, and never runs the file's template.
- **On disk**, under the app's data folder in `oriel/`: JSON documents written atomically with a backup, and `history.sqlite` through Node's own SQLite. `models/` holds the language models' files, Oriel's copies of the files the person added among them, and `ai.json` says what was checked of each and which were added. `translation/` holds the translation's language files as they were fetched, packed, and `translation.json` says what was checked of each and which languages are translated by themselves. `pictures/` holds the picture readers' files as they were fetched, and `pictures.json` says what was checked of each. Conversations with the model, and the sentences it checks, are never written, nor any picture, line or translation of one. A private window writes nothing of its own, though its translation can lead Oriel to hash a kept language file again, write that file's record or delete a file that fails: upkeep of Oriel's own files, never anything of the page.

`CLAUDE.md` holds the rules this code keeps and where each kind of change goes.

## Layout

| Path | What it is |
| --- | --- |
| `electron/main/` | The main process: windows and views, tabs, sessions and the address policy, commands and menus, downloads, permissions, history, bookmarks, settings, session restore, its side of the language model (`ai/`): who may use it, the models with their downloads and the files the person added, its host and the checks it gives it, and page translation (`translation/`): the service, the engine view, the reader view, the engine's client, the page script's runner, and the language files, and in `translation/pictures/` the text in pictures: the service and one run, the fetch of a picture and its rules, the reader's client, and the readers' files with their catalogue and store. |
| `electron/ai-host/` | The AI host: the utility process that runs the language model. |
| `electron/preload/` | The two preloads: the window UI's, which exposes the bridge, and the engine view's, which only hands its page a message port and which the reader view takes too. |
| `electron/engines/` | The translation engine's page, served at `oriel://engines/`: Bergamot driven as Firefox drives it, and an engine that answers by rule for the tests. The picture reader's page, served at `oriel://reader/`: the detector and manga-ocr run by ONNX Runtime Web, the self-test it starts with, and a reader that answers by rule for the tests. |
| `electron/page-script/` | The script the main process runs in an isolated world of a page to translate it, its text and its pictures. |
| `vendor/bergamot/` | Bergamot's script and WebAssembly binary as Mozilla ships them, never edited, with the licence texts of the parts it is built from. Its README says where each came from. ONNX Runtime Web is not kept here: the build copies its two files from its npm package. |
| `electron/icons/` | The application icon's files, drawn by `npm run app-icon` from `tools/app-icon/oriel.svg` and never edited by hand. |
| `contract/` | What both sides share: channels, state, commands, guards and pure logic. No Electron, Angular or Node in it. |
| `projects/browser/` | The window UI: an Angular app made of `oriel-ui` components. Its `tsconfig.json` is for editors only: it gives every file a project, so the Angular and TypeScript language services work in a file opened first. No build, test or gate reads it. |
| `projects/oriel-ui/` | The design-system library: components, standalone directives, pipes, `provideOriel()` and the Sass theme. |
| `e2e/` | End-to-end tests: Playwright drives the real app against a local fixture site. `e2e/fixtures/models/` holds a model of 1.2 MB, so that the real engine is tested without a download. |
| `src/` | The preview runtime the design-system page loads (`window.Oriel.mount()`). `npm run start:preview` serves it, but it renders nothing by itself; use `npm run gallery`. |
| `design-system/` | The docs (`README.md`, `angular.md`, `accessibility.md`, one README per component), `tokens.json`, fonts and icons, copied from the design-system page. |
| `tools/` | Build, development, packaging, theme, icon, gallery and accessibility scripts, and the fixture site. See `tools/README.md`. |
| `.github/workflows/ci.yml` | The gate on what is merged into `main`. |
| `CLAUDE.md`, `.mcp.json` | Instructions for Claude Code, and the Angular CLI's MCP server. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | Once after `npm ci`: Electron's binary, and Playwright's Chromium for the accessibility gates. |
| `npm start` | The browser in development: watch builds of the UI, the main process, the two preloads, the AI host, the page script, the translation engine's page and the picture reader's page. |
| `npm run start:ui` | The window UI alone at http://localhost:4200, against the mock bridge. |
| `npm run build` | The production build: the UI into `dist/browser`; the main process, the two preloads, the AI host and the page script into `dist/electron`; the translation engine's page with Bergamot's two files, and the picture reader's page with ONNX Runtime Web's two files, into `dist/engines`; last, the list of licences, and a copy of Chromium's credits with its pin, into `dist/licences` (`tools/licences.mjs`). It fails when one of Oriel's own pages is in the code the window UI starts with, when a part has no licence text, and when Bergamot's or ONNX Runtime Web's files are not the pinned ones. |
| `npm run build:browser`, `npm run build:electron` | The two halves of `npm run build`, one at a time: the window UI with its chunk gate, and the bundles of the main process, the two preloads, the AI host, the page script, the engine's page and the reader's page, with the copy of Bergamot's and ONNX Runtime Web's files. |
| `npm run package` | Packages that build as an unsigned app in `release/` with the model engine's library beside its archive and the translation engine's and the picture reader's files inside it, hardens its Electron fuses and starts it once. `npm run package -- --models <folder>` ships language models inside it. |
| `npm run check:package` | The same, with the tests' small model shipped inside: the packaged engine must start, and the model must be found and checked, and the translation engine must start from inside the archive, where main must read the page script whole, and then the picture reader, which is ready only once ONNX Runtime has run its self-test. CI runs this one. |
| `npm run check` | Every gate below, in order. |
| `npm run format:check`, `npm run format` | Prettier on the browser's code: the check, and the rewrite. |
| `npm run build:lib` | Builds `oriel-ui` into `dist/oriel-ui` (full AOT, strict templates). |
| `npm run check:contrast` | Checks every colour pair of the four themes against its WCAG target. |
| `npm run check:a11y` | axe-core on every design-system preview in four themes, again with overlays open, plus keyboard contracts. A text whose contrast axe leaves unjudged is judged again or fails the gate. |
| `npm run typecheck` | TypeScript on the contract, the main process, the preloads, the AI host, the translation engine's page, the picture reader's page and the page script, and the Node-side specs. |
| `npm run check:rules` | Fails on what the project rules out: constructors, legacy decorators and directives, `any`, zone.js. |
| `npm test` | Unit tests: the contract, the main process, the AI host, the translation engine's page, the picture reader's page, the page script, the build's targets, chunk gate, licences tool and ONNX Runtime Web's pins, the icon tool with the icon files, and the accessibility kit, which needs Playwright's Chromium (Vitest), the window UI and the library (`ng test`). |
| `npm run test:node`, `npm run test:ui`, `npm run test:lib` | The three parts of `npm test`, one at a time: Vitest on what runs in Node, `ng test browser`, and `ng test oriel-ui`. |
| `npm run check:a11y:browser` | axe-core on the window UI in four themes: the shell, every open state and every Oriel page down to its end, plus keyboard contracts. |
| `npm run e2e` | End-to-end tests of the real app. Run `npm run build` first. |
| `npm run gallery` | Builds the preview bundle and serves all previews in four themes. |
| `npm run theme`, `npm run icons` | Regenerate the colour theme and the icon set. |
| `npm run app-icon` | Draws the application icon's files in `electron/icons/` from `tools/app-icon/oriel.svg`. Run it after changing the SVG, and commit what it writes. |
| `npm run bundle` | Builds the bundle files the design-system page loads, into `dist/design-system/components/`. |
| `npm run start:preview`, `npm run build:preview`, `npm run watch` | The previews app in `src/` by itself: served, built into `dist/oriel`, and rebuilt on every change. It renders nothing by itself; `npm run gallery` and `npm run bundle` are what use it. |

The end-to-end tests need a display. The ones that depend on which window has the keyboard also need a screen that is not locked: on your own machine they skip when the system gives the app no keyboard focus, and on CI they always run. A test that drives the window UI also fails if the UI breaks its Trusted Types policy. `tools/README.md` describes each gate.

## Claude Code, and the bridge

The bridge gives Claude Code, Claude Desktop or any MCP client Claude in Chrome's tools for Oriel: the tabs, a page's
outline and text, clicks, keys and screenshots, and a few of Oriel's own (`oriel_windows`, `oriel_run_command`,
`oriel_context_menu`, `oriel_dialog`, `oriel_status`, `oriel_launch`, `oriel_quit`). It is a Node program beside the
browser, run from this repository after `npm run build`, and never part of a package: an MCP server over stdio
(`dist/bridge/oriel-mcp.mjs`) and the same tools from a command line (`dist/bridge/oriel-agent.mjs`). It talks to Oriel
only at the endpoint's socket, through the Claude extension, which must be on in Oriel's Extensions page.

`.mcp.json` names it as the server `oriel` (`node tools/oriel-mcp.mjs`, which says "Run npm run build first" when there
is no build), and Claude Code asks you to allow it the first time a session starts in this folder.

From the command line, a development Oriel on a throwaway profile, a screenshot of its first tab, and the end:

```sh
npm run build
node dist/bridge/oriel-agent.mjs launch '{"fixtures":true}'
node dist/bridge/oriel-agent.mjs tabs_create_mcp '{"url":"http://127.0.0.1:<port>/hello"}'
node dist/bridge/oriel-agent.mjs computer '{"action":"screenshot","tabId":1}'
node dist/bridge/oriel-agent.mjs quit
```

`launch` starts the repository's own Electron in a new folder under the system's temporary folder, with the Claude
extension on and asking nothing, behind your other windows, and with `fixtures` the tests' fixture site on a free port,
which it prints (`<port>` above); `tabs_create_mcp` says the new tab's number. A picture is written to a file of its own,
whose path is printed. `node dist/bridge/oriel-agent.mjs self-check` checks the MCP server without an Oriel. Exit codes:
0 done, 1 the tool answered an error, 2 usage, 3 no Oriel to connect to.

Which Oriel the bridge talks to is `ORIEL_PROFILE`, or `--profile` on the command line:

- `launched` (the default): the Oriel that `oriel_launch` started;
- `default`: your own Oriel, which asks you, in a box of the system's, whether the program may connect;
- a folder: the Oriel whose profile is that folder (what `ORIEL_USER_DATA_DIR` names).

Claude Desktop, in its configuration file (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "oriel": {
      "command": "node",
      "args": ["/path/to/angular-electron-browser/tools/oriel-mcp.mjs"],
      "env": { "ORIEL_PROFILE": "default" }
    }
  }
}
```

What stands, and what does not. Oriel writes a new token at each start into `endpoint.json` in its profile, readable
by you alone, and listens on a socket in a folder that only you may enter; each side proves by an HMAC that it holds the
token, which never crosses the socket, and the bridge reads neither document if anyone else could. That stops other
users of the computer, web pages, and programs that can only connect. It does not stop a program that runs as you: it
can read the profile's files, as it can read any browser's cookies. And inside a site you allowed for the Claude
extension, a page's own text can steer an agent: the tools mark what they return from a page as the page's, but a model
may still act on it. And on such a site, `javascript_tool` runs the agent's script in the page as the site's own script
runs: it reads what that script can, the site's cookies (all but those marked `HttpOnly`) and its storage included, and
can fetch the site's other pages with your sign-in. Oriel never hands an extension cookies, storage or headers by any
other way, and never runs its script on a site you did not allow.

## Merging

CI runs for pull requests into `main` and for nothing else: a push to a branch starts no run. Test a branch with the scripts above. The ruleset `main` on GitHub makes CI the gate: it requires a pull request and the checks "Build, checks and unit tests", "End to end (ubuntu-24.04)", "End to end (macos-26)" and "End to end (windows-2025)". The workflow names each system by its version and never by `-latest`: a check is required by its name, and a version that moved would move the name with it.

## Using Oriel's design system in an app

Follow the setup in `design-system/angular.md`. An app calls `provideOriel()` in its providers, includes `ori.theme()` and the other mixins in its global styles, and self-hosts the fonts from `design-system/fonts/`. Every screen follows the code rules in `design-system/angular.md` and the accessibility rules in `design-system/accessibility.md`.

## The design-system page and this repo

This repo is the source. The page is the published view, and it doesn't update from here by itself. After changing the library or the docs, run `npm run bundle`, then give Claude the rebuilt files in `dist/design-system/` and the changed docs to republish. In the docs, `source/oriel-ui/` means `projects/oriel-ui/`, `source/previews/` means `src/`, `source/tools/` means `tools/` and `fonts/` means `design-system/fonts/`.

## Licences

- Oriel's own code, and its icon: the MIT licence, in `LICENSE`. Copyright (c) 2026 EmperorRAG.
- Google Sans Flex and Google Sans Code: SIL Open Font License 1.1, in `design-system/fonts/`.
- Material Symbols: Apache License 2.0, in `design-system/assets/Icons/LICENSE-MaterialSymbols.txt`, and in `tools/notices/material-symbols.txt` for the Licences page.
- `node-llama-cpp` and llama.cpp, which run the language model: MIT. The library's compiled files carry no licence text of llama.cpp, so `tools/notices/llama.cpp.txt` holds it, with those of the code llama.cpp compiles in, and every package carries that file.
- Gemma 4: Apache License 2.0, by Google. The person downloads it from Google's repository on Hugging Face. It is not in this repository, and not in a package unless one is made with `--models`. `tools/notices/gemma.txt` holds its licence for the Licences page.
- E4B Heretic: Apache License 2.0, by igorls. It is Gemma 4 E4B with its weights changed, and neither Google's work nor Oriel's. The person downloads it from igorls's repository on Hugging Face, and only when they choose it. `tools/notices/gemma-heretic.txt` says what was changed and by whom, then gives the licence, for the Licences page. Its pin says which bytes Oriel loads, not what they answer: nobody but its maker stands behind changed weights.
- The tests' model, `e2e/fixtures/models/stories260K.gguf`: its weights are published under the MIT licence. `NOTICE.txt` beside it says where each part comes from.
- Bergamot, the translation engine: Mozilla Public License 2.0, by Mozilla. Its script and binary are in `vendor/bergamot/` as Firefox ships them, with the licence texts of the 22 parts it is built from, Emscripten's runtime among them (MIT, BSD, Apache 2.0, zlib and MPL 2.0 texts), each taken from the part's own repository at the commit Bergamot's build pins. `vendor/bergamot/README.md` says which and from where.
- The translation's language files: Mozilla Public License 2.0, by the word of the README of `mozilla/translations`. They are not in this repository and not in a package: Oriel fetches them from Mozilla's server when the person asks. `tools/notices/bergamot-language-files.txt` says so, for the Licences page.
- ONNX Runtime Web, which runs the picture reader: MIT, by Microsoft. Two files of the npm package `onnxruntime-web` 1.31.1 are shipped, copied by the build under their pins, and nothing else of it. The package brings no licence file, so `tools/notices/onnxruntime.txt` says what is shipped, and `onnxruntime-license.txt` and `onnxruntime-third-party-notices.txt` beside it hold Microsoft's `LICENSE` and `ThirdPartyNotices.txt` at the tag `v1.31.1`.
- The picture reader for Japanese: Apache License 2.0, by the cards of the three repositories on Hugging Face that its four files come from (the detector by ogkalu, manga-ocr-base by kha-white, and onnx-community's conversion of it). They are not in this repository and not in a package: Oriel fetches them when the person asks. `tools/notices/picture-reader-ja.txt` names each file with its commit, says what manga-ocr-base started from (its text decoder from a Japanese BERT whose card declares CC BY-SA 4.0) and what its card names as its training data (Manga109-s), and then gives the licence's text. Which terms bind the reader's weights is M-J's question (`TODO.md`, section 6); the notice says only what the cards declare.

Oriel shows all of it on its Licences page, `oriel://licences` (Settings, About Oriel, Licences): Oriel, Electron, every package built into the window UI, the fonts and icons, the language model's engine with every package it needs, the language models, and the translation engine with every part it is built from, ONNX Runtime Web, the language files and the picture readers, each with its version, its licence and the licence's text. The build writes that list from the files on the disk (`tools/licences.mjs`, the last step of `npm run build`), and stops when a part has no licence text; `tools/notices/` holds the texts that no package brings. Chromium, Node.js and the rest of what Electron is built from are in Chromium's own credits, which the build copies from Electron and the page opens in a tab of its own. The build pins the copy's size and SHA-256, and Oriel opens no other document: a package keeps the credits beside its archive and the pin inside it.
