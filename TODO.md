# Oriel: what is left for you

Written by Claude Code, last on 10 December 2026, with pull requests #6 and #7. "I" is Claude and "you" are the owner. This file is your checklist. No build or gate reads it.

## Where things stand

- **Pull request #1** is merged (8 December): the browser and the on-device model.
- **Pull request #2** is merged (9 December): the round this file listed on 8 December, except its section 6. `main` has all of it:
  - Seven of the twelve decisions, built: the notice when a page takes the whole screen (1), the main process asks before a risky download opens (2), Signal Forms for the find field and the address field (3), the application id `io.github.emperorrag.oriel` and Oriel's own icon (4), a page opened from a file is asked every time (5), the Licences page (9) and "Switch to tab" (10). Decision 7 is in on trial (section 3).
  - The MIT licence for Oriel's own code.
  - The Windows job gates: "End to end (windows-2025)".
  - The nine faults of the library, each fixed in the library, with the app's way round it deleted.
  - The accessibility gates judge every text's contrast, also under Material's own boxes and below the fold of a page. Until now they passed over more than a third of the window UI's texts without a word (`tools/README.md`, "Contrast that axe leaves unjudged").
- **GitHub** is set as section 1 of the old list asked. The ruleset `main` is active: a pull request and four checks are required (`Build, checks and unit tests`, `End to end (ubuntu-24.04)`, `End to end (macos-26)`, `End to end (windows-2025)`), and force pushes and deletions are blocked. Merged branches are deleted by themselves. Pull request #1 has its pictures and its notes.
- **Pull request #3** is merged (9 December, 16:48, `f17eb54`): "C" in the plan of 9 December, which is what section 6 of this file's first list asked for:
  - A choice of model in Settings, On-device AI: "Chosen by Oriel", or any model the computer has room for, each with its own Download and Remove.
  - "Add a model file…": a GGUF file of your own. Oriel reads its header by rules of its own, asks you, copies the file and pins the copy.
  - E4B Heretic: igorls's changed copy of Gemma 4 E4B, an entry that nobody gets unasked.
  - The engine asks each model's own tokenizer about its turn markers before it answers with the model.
  - A start, a load and an unload of the model each have a time to be done in, and Remove waits until the engine has let go of the file.
- **Pull request #4** is merged (9 December, `fdd2128`): page translation, a first version, as you asked for it on 9 December ("in a non-perfect manner which can be refined at a latter stage"), with the model's check in it ("Both, check off by default"). You approved its plan at 19:14.
  - German and Japanese pages translated into English on the computer, by Bergamot, the engine Firefox translates with, in a view of its own that no window shows. The text is replaced where it stands, and "Show original" puts it back.
  - The language files come from Mozilla's server, only when you ask for one, each pinned twice. "Always translate" uses files that are there and fetches nothing.
  - Downloads of the language files from Mozilla's server failed in the real app: the server answered HTTP 406 to Oriel's requests, which named the browser as Chrome does. Pull request #6 mends that, as you chose on 10 December. Translation itself was shown working in the real app with Mozilla's files put in place by hand.
  - "Translate page…" and "Show original" in the View menu, in the Oriel menu and in a web page's own right-click menu.
  - Settings, Translation: "Offer to translate pages", the two languages, and "Check translations with the model on this computer", off at first: with it on, Gemma 4 E4B or E2B reads sentences that look wrong and may correct them.
  - Five changes to the browser's architecture, each with its sentences in `CLAUDE.md`. The pull request's description says what stands against each one's risk.
- **Pull request #5** is merged (10 December, `0ca85b7`): text in pictures, a first version, as the plan you approved on 10 December at 01:09 describes it.
  - In the translate popup, "Translate pictures from Japanese" reads the pictures of the page on the computer and lays the English text over each region of text, as text in the page. "Show original" takes it away. Japanese only, into English, only at your press, 24 pictures a press.
  - A detector finds the text and manga-ocr reads it, run by ONNX Runtime Web in a second hidden view, the reader view; Bergamot translates the lines. ONNX Runtime Web's two files are copied by the build from its npm package, under pins.
  - The picture reader's four files (160.5 MB) come from Hugging Face, only when you ask, in the popup or in Settings, Translation, "Text in pictures", each pinned by the commit of its repository, its size and its SHA-256.
  - A picture that its page may not read itself is fetched once more by the main process, outside Chromium's network stack, without cookies or a referrer, from public addresses only.
  - Japanese's language files had to be put in place by hand for it (section 2), since the 406 of pull request #4 stood until #6.
  - Five changes to the browser's architecture, each with its sentences in `CLAUDE.md`. The pull request's description says what stands against each one's risk.
- **Pull request #6** (`fix/downloads`): the downloads mended, from the plan you approved on 10 December ("Pull request A, the downloads"). It is a draft: CI's four required checks were green on it on 10 December at 13:13 UTC, and it waits for you to mark it ready and merge it. Its description still says that CI had not run.
  - Language files are asked of Mozilla's server under Oriel's own name and version (`Oriel/0.0.0` while `package.json` says 0.0.0), and nothing else, in a download session of their own, as you chose ("Oriel's own user agent to Mozilla", no mirror). Models and picture readers keep the name Chrome sends, in their own session. Oriel never names itself as Firefox or as another client.
  - Mozilla's server answers that name. A probe on 10 December at 11:03 UTC, one byte of the pinned `de-en.vocab` from a scratch script on Oriel's Electron, got 206 as `Oriel/0.0.0` and 406 as Chrome. Its report is in the hand-over folder (`extensions/spikes/probe-mozilla.md`).
  - A server's refusal is believed after one request: a 4xx other than 408, 421, 425 and 429 ends a download at once, as `gone` for 401, 403, 404 and 410 at the pinned address and as `refused` otherwise, where it once was tried again for a minute and then called a lost connection. The popup and Settings say `refused` as "The server would not give the files.", and a language's `gone` keeps its own words, "The server no longer offers the files.".
  - The popup's button for pictures names what it would download, and says which part it downloads and which failed: "Download Japanese (45.9 MB) and translate pictures" when only the language is missing, "Download Japanese and its picture reader (206.4 MB) and translate pictures" when both are, then "Downloading Japanese… The picture reader for Japanese comes next.", and a failure such as "Japanese could not be downloaded. The server would not give the files." Before, the button spoke of the picture reader also when only Japanese was missing, which is why the reader looked as if it could not be fetched: its four files were in your profile all along.
  - The fixture site notes the user agent of every request and has a run that answers 406, so that a test holds that language files are asked for as `Oriel/…` and readers as Chrome, and that a refusal is said within seconds.
- **Pull request #7** (`feat/extensions`): extensions, with the Claude extension built in, from the same plan ("Pull request B"). It holds #6's commits, so it is merged after #6. It is a draft, for you to mark ready once CI's four required checks are green on its last commit: its first two rounds, on 10 December, were red (tests that assumed things about CI's runners, and two pictures an extension took too early on a slow Mac), and each was mended.
  - An Extensions page (`oriel://extensions/`, in the Oriel menu and the View menu). One extension is built into Oriel: Claude, off until you turn it on, "Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic." It asks for three permissions: its own tabs and the tabs you hand it, asking first for each site; two switches you turn on yourself, "Use every site without asking" and "Let it control Oriel’s own window"; and programs on this computer that you let connect.
  - Each running extension has a hidden view of its own, made as the engine's and the reader's are, whose page starts the extension's script in a module worker. The script reaches the main process only through Oriel's table of operations, each held to what you granted.
  - Automation through Chromium's debugger, by fixed lists of methods: a band says which extension controls the tab or the window, with Stop; "Stop extensions’ control" (Shift+Escape) stops every one at once; the toolbar's Extensions popup hands a tab over ("Let Claude use this tab") and lets a stopped extension go on ("Let Claude continue"). What changes the extensions themselves only you can do, and what a person's yes guards (Settings, a site's permissions, clearing data, opening a download) asks you first, whoever pressed.
  - The endpoint, a socket that only you may reach, with a token in the profile and a question before a program connects, and the bridge beside the browser (`bridge/`): an MCP server and a command line with Claude in Chrome's tools for Oriel. `.mcp.json` names it as the server `oriel` for Claude Code in this repository, and `README.md`, "Connecting Claude", says how to connect Claude Desktop and what the token does not stop.
  - Cut, and left to you: answering a page's own dialogs. Under an extension's control an `alert` or a `confirm` stays open for you to answer: the extension's calls in that tab are answered `dialog` meanwhile, and the dialog is listed among what was refused it. A `prompt` gives Oriel no event in Electron 45, so it is not seen at all.
  - Part C, other people's extensions loaded from a folder, is in #7 too: "Load from folder…" on the Extensions page, a question of main's before Oriel keeps a copy of the folder's files under pins, Remove on the extension's row, and the permission `storage`, one document of its own for each extension. A folder's extension may not wear a built-in's name, button title or icon, nor name Oriel, and what was said of the code an id held (its sites for the run, a program's "Don't ask again", its data unless the new one gives the same name and author) does not pass to the next code under that id. `README.md`, "Extensions from a folder", says what a folder must hold and what this does not stop.
  - New changes to the browser's architecture, each with its sentences in `CLAUDE.md`: the host views, automation, the endpoint, the bridge, and who may ask for what (`contract/person-only.ts`).
- **Nothing else is started.** Everything in section 5 waits until you ask.

## 1. Merge

- [x] **Pull request #2** is merged (9 December, with a merge commit).
- [x] **Pull request #3** is merged (9 December, with a merge commit).
- [x] **Pull request #4** is merged (9 December, with a merge commit).
- [x] **Pull request #5** is merged (10 December, with a merge commit).
- [ ] **Pull request #6**, the downloads, with "Create a merge commit" as well. If it is a draft, press "Ready for review" first. Before you merge it, look that the four required checks are green on it. `fix/downloads` starts from `main` as it is (`0ca85b7`), so there is nothing to take in. Merge it before #7, whose branch holds its commits.
- [ ] **Pull request #7**, extensions, after #6 and with "Create a merge commit" too. Press "Ready for review" first, and look that the four required checks are green on it. Once #6 is in, GitHub lists #7's own commits alone.

## 2. Try it

- [ ] **Reload this VS Code window once** (Command Palette, "Developer: Reload Window"). That clears the stale label "Initializing Angular language features": the language server itself is healthy. Then open `projects/browser/src/app/app.html`, hover a binding and ask for a completion. Both should answer. Tell me if the label comes back.
- [ ] **Run the browser.** `npm start` runs it from the sources. For a packaged app: `npm run build`, `npm run package`, then `open release/Oriel-darwin-arm64/Oriel.app`. Both use the profile `~/Library/Application Support/Oriel`.
- [ ] **What is new to look at:**
  - A page in full screen (a video's own full-screen button): the notice names the site and goes at your next press.
  - Settings, About Oriel, "Licences": the list, each part's text, and Chromium's credits in a tab.
  - Type the name of a site that is open in another tab: "Switch to tab" is among the suggestions.
  - Download a `.sh` file and open it from the downloads popup: a dialog of macOS's own asks first.
  - Open a saved page from disk that asks for the camera: the question has no "Remember".
  - The icon, in the Dock and in a package.
- [ ] **Try the model without downloading 5.2 GB again.** The Gemma 4 E4B file I tested with is still on this Mac, and its SHA-256 is the pinned one. With Oriel closed, put it in place as a download that stopped 2 MiB before its end:

  ```bash
  mkdir -p ~/Library/Application\ Support/Oriel/oriel/models
  cp -c ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/models/gemma-4-E4B_q4_0-it.gguf \
        ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B_q4_0-it.gguf.part
  truncate -s 5152844128 ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B_q4_0-it.gguf.part
  ```

  Then start Oriel and open Settings (Cmd+,). Under "On-device AI" the model reads "Download stopped." Press **Continue**: Oriel fetches the last 2 MiB from Hugging Face and checks the whole file. Then switch on "Let sites use an AI model on this computer", open `https://chrome.dev/web-ai-demos/prompt-api-playground/` and press **Allow** when Oriel asks. The copy is a clone, so it takes no extra space on the disk.
- [ ] **New with pull request #3**, in Settings under "On-device AI".
  - The choice "Model": "Chosen by Oriel" first, then every model this Mac has room for, each with its maker, licence, size and state.
  - "Add a model file…": pick a `.gguf` file. Oriel says what it found in the file and asks before it copies anything. A file that is no model Oriel runs is refused, with the reason.
  - **E4B Heretic without downloading 5.2 GB.** igorls's file is on this Mac too, and its SHA-256 is the pinned one. With Oriel closed:

    ```bash
    mkdir -p ~/Library/Application\ Support/Oriel/oriel/models
    cp -c ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/models/heretic-igorls/gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf \
          ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf.part
    truncate -s 5152842048 ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf.part
    ```

    In Settings, "E4B Heretic" then reads "Download stopped." Press **Continue**, and choose it once it is ready. I ran this on 9 December in a profile of its own: the last 2 MiB came from igorls's repository, the whole file hashed to its pin, the model answered, and Remove deleted the file.
- [ ] **New with pull request #4**, page translation.
  - The download failed before pull request #6, with "The connection was lost." after a minute. From #6 on, Download fetches the files from Mozilla's server under Oriel's own name. To skip the download, or if Mozilla's server refuses Oriel one day (Settings then says "The server would not give the files." after one request), put Mozilla's files from the hand-over folder in place, with Oriel closed:

    ```bash
    mkdir -p ~/Library/Application\ Support/Oriel/oriel/translation
    cp -c ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/translation/*/*.zst \
          ~/Library/Application\ Support/Oriel/oriel/translation/
    ```

    At the next start Oriel hashes them against their pins, and Settings, Translation reads "On this computer" for both languages.
  - Open a page in German or Japanese. A Translate action comes into the toolbar, and its popup says "This page is in German." The first time it offers "Download German (24 MB) and translate" (Japanese is 46 MB), then "Translate", and "Always translate German".
  - While it works, the popup counts the blocks it has written ("Translating…" and so many of so many) and offers "Show original". Once it is done it says "Translated from German."
  - On a page whose language Oriel cannot tell, "Translate page…" in the View menu, in the Oriel menu or in the page's right-click menu opens the same popup with "Translate from German" and "Translate from Japanese". While a page is translated, its right-click menu also has "Show original".
  - Settings, Translation: "Offer to translate pages", the two languages with their size, their state, Download, Cancel or Remove, and "Always translate" for each; and "Check translations with the model on this computer", off. With it on, and Gemma 4 E4B or E2B in use under On-device AI, the popup also says how many sentences the model read and how many it changed.
- [ ] **New with pull request #5**, text in pictures.
  - The lines in pictures are translated by the same engine, so Japanese's language files are needed too. Before pull request #6 they had to be put in place by hand (the commands above for pull request #4 copy both languages'); from #6 on, the popup's button downloads them.
  - Settings, Translation, "Text in pictures": the picture reader for Japanese, 160.5 MB, with Download, Cancel or Remove; a screen reader reads its row's heading as "Japanese, picture reader". Its download comes from Hugging Face, not from Mozilla's server, and each file is checked against its pin. The popup's button downloads what is missing too, one after the other: the language's files first, then the reader's. Its bar and "Cancel download" follow the one that is downloading now, and a failure says which: "Japanese could not be downloaded." or "The picture reader for Japanese could not be downloaded."
  - Open a page with Japanese text in its pictures, such as a page of manga, open the translate popup (the Translate action, or "Translate page…" where Oriel cannot tell the page's language) and press "Translate pictures from Japanese". While it reads, the popup counts ("Reading picture 4 of 12…"); then it says how many pictures were read and how many lines are translated ("6 pictures read. 30 lines are translated on this page."), and how many pictures could not be read. Each region of text gets a box with its English text, as tall as its text and centred on its region, moved apart from its neighbours inside the picture, and a pointer goes through the boxes to the page. A press that finds nothing new says "Oriel found no more pictures to read." with the count of lines on the page. "Show original" takes them away.
  - A page of more than 24 pictures: the popup says that the page has more, and the next press reads the next ones.
  - A picture from another site than the page's is fetched once more by Oriel, without cookies: one that its site gives only to a signed-in visitor, or only to its own pages, is counted among those that could not be read.
  - In a private window, the files that are there are used and nothing is fetched or removed.
- [ ] **New with pull request #6**, the downloads. Until it is merged, run it from `fix/downloads`.
  - In Settings, Translation, remove Japanese if it is there, then press Download: its three files (45.9 MB) come from Mozilla's server under Oriel's own name and are checked against their pins.
  - On a page with Japanese text in its pictures, with the language missing and the reader there, the popup's button reads "Download Japanese (45.9 MB) and translate pictures"; with both missing, "Download Japanese and its picture reader (206.4 MB) and translate pictures", then "Downloading Japanese…" with "The picture reader for Japanese comes next.", and then "Downloading the picture reader for Japanese…".
  - A failure names its part and its reason, such as "Japanese could not be downloaded. The server would not give the files." A private window without the files says "Pictures in Japanese cannot be read here: {what} is not on this computer. A private window downloads nothing.", where {what} names the part that is missing.
- [ ] **New with pull request #7**, extensions. Until it is merged, run it from `feat/extensions`, after `npm run build`.
  1. Open the Oriel menu, then "Extensions". Claude is there, "Built into Oriel", and off.
  2. Turn it on. Oriel asks "Turn on “Claude”?" and lists what it may do. Its status then reads "On. It starts when it is needed."
  3. Turn on each switch: "Use every site without asking" asks "Let “Claude” use every site without asking?", and "Let it control Oriel’s own window" asks "Let “Claude” control Oriel’s own window?". Turn them off again: narrowing asks nothing.
  4. Connect a program to your own Oriel, with it running and Claude on: from this repository, `node dist/bridge/oriel-agent.mjs tabs_context_mcp --profile default`. Oriel asks "Let a program use the Claude extension?"; with "Don’t ask again until Oriel quits" ticked, it asks no more until you quit.
  5. Connect Claude Code: start a new session in this repository and allow the server `oriel` when Claude Code asks. Its tools are `mcp__oriel__…`; by default they talk to an Oriel the bridge starts itself (`oriel_launch`), on a throwaway profile. Ask it to open a site in that Oriel and to describe the page.
  6. Hand a tab over: in your own Oriel, the toolbar's Extensions button, then "Let Claude use this tab". Oriel asks "Let Claude use this tab?"; then a band above the page says "You let Claude use this tab.", and Take back gives it back.
  7. Stop: while Claude controls a tab, press Stop in the band, or Shift+Escape anywhere. The Extensions popup then says "Claude was stopped.", and "Let Claude continue" asks "Let Claude continue?" before it may go on.
  8. For the developer: `node dist/bridge/oriel-agent.mjs launch` starts a development Oriel behind your windows; `node dist/bridge/oriel-agent.mjs tabs_create_mcp '{"url":"https://example.com/"}'` opens a tab and says its number; `node dist/bridge/oriel-agent.mjs computer '{"action":"screenshot","tabId":<number>}'` writes a picture of it to a file and prints the file's path; and `node dist/bridge/oriel-agent.mjs quit` ends that Oriel.
- [ ] **Load an extension from a folder** (part C). On the Extensions page press "Load from folder…", pick `e2e/fixtures/loadable/notes` in this repository and answer Load: "Notes" is listed off, "Loaded from a folder". Turn it on, press its button in the toolbar's popup ("Add a note") a few times, quit, start again and press once more: the count goes on. Then press Remove on its row.

## 3. With you at the Mac

Each needs about ten minutes with the screen unlocked. I ask in the chat when I am ready for one.

- [ ] **The end-to-end tests that need the keyboard's focus.** About twenty of them skip while the Mac is locked. CI's macOS job runs them on every pull request, so nothing is unchecked: this is the same run on your own Mac.
- [ ] **Decision 7, the check.** The AI host is started with `disclaim` on macOS, so that the system holds it to be a program of its own, which was allowed nothing. It stays only if a check holds: two packages, with the option and without it, each started from a read-only disk image with macOS's privacy log open, and nothing asked or refused for Oriel's helper. It may put a question of macOS on the screen, which is why you have to be there. If the check fails, the option goes out again.
- [ ] **The full-screen notice on macOS, by eye.** The tests hold what the notice does. Whether it follows the system's own animation into full screen without a flash, only a person can see.
- [ ] **A real Claude Code session against Oriel**, from pull request #7. No helper ran one: the bridge's tests drive its MCP server and its command line by script, and its tools carry Claude in Chrome's names, but no Claude has yet used them. Steps 4 and 5 of section 2 are that trial; tell me what Claude got wrong or could not do.
- [ ] **Claude Desktop**, with the configuration in `README.md` ("Connecting Claude"), against your own Oriel: the program's question, then a few tools. Not tried by anyone.
- [ ] **A screenshot while the screen is locked.** A picture of Oriel's own window answered "busy" for a few seconds after a change of its layout behind a locked screen, when the helpers tried it; how long a picture of a tab or of the window takes, locked and unlocked, was never measured.

## 4. Before a release

- [ ] **A screen-reader pass**, with VoiceOver on macOS and NVDA on Windows: the shell, Oriel's six pages, the questions (permission, sign-in, another app's link), the menus and the three error states. New since the last list: the full-screen notice (is its line said while the page has the keyboard?), the Licences page, the find bar's count, and the notice with "Dismiss". New with page translation: the Translate action and its popup; the words said once when a translation ends, fails or is put back ("Translated from German", "Translation stopped", "Showing the original"); whether speech takes up the `lang="en"` that a translated page carries; and Settings, Translation, with what it says when a language's files change. New with text in pictures: the boxes over a picture, each picture's lines in a group named "Translated text of this picture" and marked English, right after the picture (are they read there, and once?), the popup's part for pictures with its count, and "Text in pictures" in Settings. New with extensions: the Extensions page with its switches and status lines, the band above the page (are its words said when it appears?), the toolbar's Extensions popup, and the questions of Oriel's that a system's box asks. `design-system/accessibility.md` asks for one pass per release, and the automated gates cannot stand in for it.
- [ ] **What only a person can check.** No test of mine covers these:
  - Windows by hand. CI builds, tests and packages there, and nobody has used it.
  - The endpoint on Windows. There it is a named pipe with a random name, and the bridge's checks of a file's owner and mode do not apply; CI's Windows runner is to try it through the endpoint's end-to-end test once that test has run there, and nobody has connected a program to it by hand.
  - A downloaded program opened on macOS shows the Gatekeeper question, and on Windows the "from the internet" warning. Oriel's mark for macOS has a test, and CI's Windows job now reads Windows's mark back from a downloaded file. I saw neither question.
  - Forced colours (a Windows contrast theme). The gates do not emulate them yet (section 5).
  - A real keyboard that is not a US one: new tab, close tab, Quit and Settings.
- [ ] **The extension's name.** It is "Claude", as you called it, with a description that says it is part of Oriel and not a product of Anthropic. Before a release, whether a name with "Claude" in it may ship is a trademark question (section 6).
- [ ] **For a signed release:** a signing identity and notarisation. Ask me for the rest once you have the identity: the engine's native files signed before the list of their hashes is written, the cookie-encryption fuse switched on, and someone who knows licences reading the notices. The Licences page shows every text that ships. Whether they are complete for a release (FFmpeg's LGPL in Electron, the NOTICE files of Apache packages, Gemma's terms) is not mine to say. New with page translation, what the helper who wrote Bergamot's notices could not establish: whether sse_mathfun and compiler-rt end up in the linked binary, whether any of Eigen's files under BSD or LGPL are compiled in, whether Emscripten's dlmalloc is linked (it is public domain, and there is no text for it), whether Emscripten's tag 3.1.8 is exactly what built the binary, and the language files' licence, MPL 2.0, which rests on the word of the README of `mozilla/translations`. New with text in pictures: the picture reader's weights (section 6), and ONNX Runtime's `ThirdPartyNotices.txt`, which covers all of ONNX Runtime, more than the WebAssembly build that ships.

## 5. What I do next, and what waits

In this order. Nothing of it is dropped.

1. **When you ask for it:** page translation refined, from what its first version leaves (section 7), the plan's extra that did not fit first: `alt`, `title`, `placeholder` and `aria-label` translated, and put back by "Show original". (The other extra, "Translate page…" and "Show original" in the page's right-click menu, is in pull request #4.) E, text in pictures, is pull request #5; what its first version leaves is in section 7 too. Neither refinement is started.
2. **Forced colours and a virtual screen reader in the gates:** the same labels on every system, emulated forced colours with checks on focus rings and edges, and transcripts of what a screen reader would say, committed and compared. A pull request of its own.
3. **The design-system page republished** from what `main` then holds. What changed in the library since the page was made: the permission prompt's sixth kind (`language-model`) and its icon, the icon `translate`, the find bar and the omnibox as Signal Forms controls, the suggestion kind `tab`, `OriNotice`, `OriOpensToChoose`, the bookmark bar's own overflow, and the fixes to the download item, the clear-data dialog, auto-select, the tab's menu and `oriBytes`.
4. **Pull request B, five known limits:** the first five rows of the table in section 7.
5. **On this Mac:** the model put into your profile (the commands of section 2, then one start), and the clean-up of section 8.
6. **A fix of #2's description**, when you ask: two of its sentences were out of date when #2 was merged. One says decision 12 "is settled in the next pull request", which #3 did not do (#4 settles it for the model's check alone). The other says "after the three of the plan of 9 December", and that plan was cut to one.
7. **A fix outside page translation**, found while it was built: the bookmark star's editor (`shell/toolbar-actions/bookmark-star/bookmark-star.ts`) keeps its state in a `linkedSignal` whose source is the whole tab, so any update of the tab, such as a page's title or its loading, may close the editor while it is open. The Translate popup had the same pattern and got a source of its own; the star wants the same, in a pull request of its own or with the next one.
8. **Answering a page's dialogs for an extension**, cut from pull request #7 after the build's first spike: an extension sees that a dialog is open and what it says, and never answers it (`dialog` in the API reads it). The protocol cannot answer one in Electron 45: the spike found that `Page.handleJavaScriptDialog` always says that no dialog is showing, since Electron's own handling of a page's dialogs does not take Chromium's hook for it, so putting that method on the page's list would answer nothing. Answering them needs another way that nobody has tried, through Electron's own handling of dialogs or in a later Electron, and, when you ask, tests that a page cannot answer its own dialog through it.

## 6. Decisions

**Taken in pull request #2**, as I recommended and you allowed: 1, 2, 3, 4, 5, 9 and 10, and the MIT licence. Each is described in the pull request.

**Kept as they are:** the tests' model of 1.2 MB stays in the repository (6), and the numbers that pick a model stay (8): E4B from 13 GiB of memory, E2B from 7 GiB.

**Taken in pull request #6:** where the language files come from. Mozilla's server answered HTTP 406 to Oriel's download session, which named the browser as Chrome does, so every download of a language failed, and after 31 to 61 seconds Settings said "The connection was lost.". You chose on 10 December "Oriel's own user agent to Mozilla", and no mirror. Language files are now asked for as `Oriel/<version>` and nothing else, in a session of their own; models and picture readers keep the Chrome-like name. Mozilla's server answered that name with 206 when it was probed on 10 December (and still 406 to Chrome's), so no mirror is made and no GitHub release. A refusal now gets words of its own after one request: "The server would not give the files." Two things stay with it:

- **`Oriel/0.0.0`** is what Oriel says while `package.json` says 0.0.0 (my default). A version in `package.json` changes it; build metadata after a `+` is never sent.
- **If Mozilla's server refuses Oriel's name one day**, the download fails at once with those words. Oriel never names itself as Firefox or as another client. A mirror in your GitHub releases is then the way left: the six files as they are, the constant `MOZILLA` in `electron/main/translation/language-catalogue.ts` changes, and the pins stay. MPL 2.0 allows it. I found no terms of Mozilla's for other programs fetching from its server.

**Still open, and yours:**

- **7, `disclaim` for the AI host on a Mac.** In, on trial, until the check of section 3.
- **11, Greek and Hebrew keyboards.** A spike ended this one. Nothing tells Greek's key at Q from Programmer Dvorak's semicolon, and Chromium's layout map describes the first installed layout that types a to z, not the one in use. So the key matching stays as it is. What a person meets: on macOS nothing, since its Greek and Hebrew layouts type the Latin letter with Command. On Linux, Hebrew's Q and W reach their commands through the menu, and Greek's key at Q runs none. Windows is untried. Leave it, or tell me to look for another way.
- **12, six of Gemma 4's markers.** Settled in pull request #4 for the model's check of a translation, and for nothing else. Before the model sees a check, the host reads its turn with the model's own tokenizer and refuses it when any token is a control token or a user-defined one: that takes the six markers and every marker's own token. What that cannot see, a longer token of an ordinary kind that holds a marker's text, Gemma 4 E4B's vocabulary does not have: read on 9 December from the pinned file and from the source of the llama.cpp that `node-llama-cpp` 3.22.4 bundles, and tried on 40,022 texts. E2B's tokenizer is E4B's byte for byte, so the check takes both. That proof is of these two files under this one version of the library: after an upgrade of `node-llama-cpp` it is to be run again (its note and scripts: `spikes/d-translation/` in the hand-over folder, section 8), and any other model's vocabulary read before it may check. Still open, and to be settled for each before it is built: a tool for the model, its thinking, and any other work for Oriel (`CLAUDE.md`). What #3 did stands as well: the engine asks a model's own tokenizer before it answers with it, and the longer token that holds a marker and the text after it (`<|im_start|>user` and a line break) is read in the library's source, not tried.
- **Of decision 9, what was not built:** the engine library's build tools inside a package, and graphics cards on Linux and Windows. Both wait for the library's own fix (its issue 698).
- **The plan of page translation went ahead on my defaults**, as the plan said it would unless you changed them when you approved. Each can still be turned the other way:

  | Choice | My default, built | The other way |
  | --- | --- | --- |
  | What "automatic" means | Offered in the toolbar; translated by itself only in a language marked "Always translate" | Every page in a language that is on the computer |
  | Where language files come from | Mozilla's server, pinned, asked under Oriel's own name since pull request #6 (above) | A mirror in your GitHub releases, which MPL 2.0 allows: your account, 70 MB up |
  | The engine's files | In the repository, about 5 MB | Fetched by `npm run setup` under their pins |
  | The check in a private window | None | As in a normal window |
  | A correction on screen | Takes the first wording's place, and the popup counts | Corrected sentences are marked |
  | Working copies | Up to fifteen at once, outside the workspace, and one reload of the window at the end | Two at a time |
  | Oriel's windows on this Mac's screen | Short runs here, the long ones in containers | Everything in containers |
  | Leaving draft | The pull request stays a draft, and you mark it ready | I mark it ready after the last green run |

- **New, from pull request #7:**
  - **The plan of extensions went ahead on my defaults**, as it said it would unless you changed them when you approved. Each can still be turned the other way:

    | Choice | My default, built | The other way |
    | --- | --- | --- |
    | The extension's name | "Claude", as you called it, with a description that says it is part of Oriel and not a product of Anthropic | A name without "Claude": one line of its manifest. The red team's way, for the trademark |
    | What needs your yes in a real profile, whoever pressed | Settings, a site's permissions, clearing data, removing history, downloads of models and languages, a download's opening and the rest of `vouched` and `leaves` in `contract/person-only.ts` | Fewer (only an extension's grants), or the red team's stricter way (no presses in Oriel's own window in a packaged Oriel, only named actions): each a change of that one table |
    | The grants in `extensions.json` | Not sealed: a program with your rights has other ways in (`README.md`, "What the token does not stop") | Sealed with the system's keychain, which makes macOS ask for it in a development build |
    | Loading an extension from a folder (part C) | In every Oriel, behind its question | Only in an unpackaged Oriel |
    | The key for "Stop extensions’ control" | Shift+Escape, taken before any page sees it | Another key you name |
    | `Oriel/0.0.0` | As under "Taken in pull request #6" above | A version in `package.json` |
    | Hidden views | One for each running extension, while the engine's and the reader's one view serves every tab (below) | One view for every extension, which would share a process between them |
    | Who ran the build | Fable at three gates, Opus helpers for the rest | You switch the session to Opus after approving, and no Fable is spent |
    | Who opens the pull requests | An Opus helper, through the Chrome on this Mac | You, from the links |

  - **Extensions loaded from a folder (part C) leave you these:**
    - An id, a name and an author are what the folder says. A folder that copies both the name and the author of a loaded extension is, to Oriel, a new version of it and keeps its data; only signatures would tell them apart, and the plan has none.
    - The question and the toolbar do not set a stranger's words apart, and a load refused for its looks says only "Its manifest.json is not one Oriel reads.". Words that name a folder's extension as such in every box, or say that a replace by another name deletes the data, would be new words of yours.
    - Turning an extension off keeps the sites it was allowed for that run; only a replace, Remove and "Forget them" end them. Say if turning off should end them too.
    - Data that a removal could not delete stays on disk until an extension of that id is loaded again, which deletes it first: no sweep lists the documents of ids no record names.
    - The Oriel menu is taller than a window of 1280 by 840 and scrolls there, so "Settings" is below its fold: a shorter menu, or another size for the windows the bridge starts, is a choice of design.

- **New, from pull request #5:**
  - **The licence of the picture reader's weights.** The cards of the three repositories that Oriel fetches the reader from all declare the Apache License 2.0. But manga-ocr-base, as its configuration says, started from two other models: its picture encoder from DeiT (`facebook/deit-base-patch16-224`, whose card declares Apache 2.0), and its text decoder, with the vocabulary that Oriel fetches, from a Japanese BERT (`cl-tohoku/bert-base-japanese-char-v2`, now `tohoku-nlp/bert-base-japanese-char-v2`), whose card declares CC BY-SA 4.0. Its card names Manga109-s as the data it was trained on, whose terms nobody looked at, and the repositories' own `LICENSE` or `NOTICE` files, if they have any, were not fetched. Oriel ships none of these files: it fetches them when the person asks. Its notice (`tools/notices/picture-reader-ja.txt`, on the Licences page) names each file and where it comes from, says what manga-ocr-base started from and was trained on, and gives the licence the cards declare; it says nothing of its own about which terms bind the weights. Whether that is enough is yours to decide, or a lawyer's: leave it, add CC BY-SA's words to the notice, or offer another reader.
  - **The hidden views can still reach the network.** The security review of #5 found it, and it holds for the engine view since #4, for the reader view, and since #7 for each extension's host view. All their sessions cancel every URL load (`http`, `https`, `ws`, `wss`) in the browser process, and all their pages are under a policy that allows no connection, but WebRTC and the renderer's hints pass neither. Their WebRTC is kept off UDP (`setWebRTCIPHandlingPolicy('disable_non_proxied_udp')`) and their pages are served with `X-DNS-Prefetch-Control: off`, so a script in a page sends no STUN or TURN packet over UDP. Still open, tried in a hidden view of a helper's with Chromium 156: a script in the page can reach any host and port by TURN over TCP, with a few bytes in a user name of its own, and can have a name of its choosing looked up through `<link rel="dns-prefetch">`, which no header or directive governs. A renderer taken over whole, by a hostile picture that a fault of a decoder lets in, can do more, as read in Chromium's design and not tried: UDP and TCP sockets through WebRTC's interface, look-ups through the hints', and very likely WebTransport. Chromium 156 does not know the policy directive `webrtc 'block'`, and taking the network offline by emulation stopped nothing. What stands against it today is that no script but Oriel's own runs in any of those pages. An extension's own script runs in a module worker of its host page, which has no document and no WebRTC, so neither open way is there for it; the worker's policy allows it no connection and no other script, and the end-to-end test of the worker tries each way it could have, every one refused. `e2e/specs/hidden-views.spec.ts` tries every way a script in each of the three pages has, against a control in an ordinary tab that must hear each; the two open ways are `test.fixme` tests there, over all three kinds of view, which hold what will be true once they are closed, so whichever way you choose makes them plain tests. Three ways to close it, none built and none tried:
    - **A proxy on the hidden sessions that leads nowhere**, so that what WebRTC still sends over TCP fails there. It touches the hidden views alone. Whether it stops the hints' look-ups is not known.
    - **A switch of Chromium's, given at the start**, which reaches the tabs too.
    - **A Chromium built without WebRTC and the hints**, which means an Electron built for Oriel.
  - **The plan of text in pictures went ahead on my defaults**, as it said it would unless you changed them when you approved:

    | Choice | My default, built | The other way |
    | --- | --- | --- |
    | Pictures the page may not read itself | Fetched again by the main process, outside Chromium's stack, without cookies, from public addresses only, after your press; the one leak in `CLAUDE.md` stays | Never fetched: only pictures of the page's own site are read |
    | A referrer on that fetch | None: a picture whose host answers only to a referrer is skipped | The page's origin, where the page is `https:` on a public host |
    | Which reader | manga-ocr as onnx-community converted it, 117 MB of its 160.5 MB; it read 17 of 17 drawn lines right, so the 2025 reader was not fetched | Both measured: 140 MB more to download |
    | Working copies | Eighteen at once, outside the workspace | Two at a time |
    | Leaving draft | The pull request stays a draft, and you mark it ready | I mark it ready after the last green run |

- **New, from pull request #4:**
  - One engine view for every tab, a private window's too. The security review found that a fault inside Bergamot's WebAssembly, or an engine that was taken over, could answer one tab's batch with another tab's text. A view for each profile (ordinary and private), or for each site, closes that, at the cost of one more engine, with its languages loaded, for each. Tell me which, or leave it. Since pull request #5 the reader view is made the same way, one for every tab, and the same choice covers it: there a fault could put one tab's lines over another tab's picture, and each more view holds the reader's models in memory again.
  - A correction that turns a negation round. The model is asked to mend a wrong negation, so today a correction may say the opposite of the first translation. A rule that refuses every correction that adds or drops a negation word would keep the model from such mistakes and from mending them. Tell me if you want it.
  - Japanese into English 3.1. Mozilla's records list it beside 3.0, and Oriel pins 3.0, whose files were fetched and hashed on 9 December. A newer version is a new pin, written after its files are fetched and hashed. Tell me if you want it.
- **New, from pull request #3:**
  - Three more ways of writing turns. A file whose template is Gemma 2 or 3's, Llama 3's or Mistral's is refused today: Oriel names those and writes none of them. To write one I need the header of a real file of its kind, about 48 MB of downloads for the three. Tell me if you want them.
  - E4B Heretic's smaller sibling, for computers that get E2B. Not built: one more entry in the catalogue, made the same way, if you want it.
  - The record of an added file is not sealed. Whoever can write `ai.json` can change a file's pin, and such a program can already do more than that. Sealing it with the system's key store was the plan's other way.
- **New, from the round of pull request #2:**
  - Scroll positions and what was typed into forms, kept across a restart. It would write what people typed to disk, passwords included.
  - Location. Electron needs a Google API key for it, which Oriel cannot ship.
  - Ctrl+6 on an AZERTY keyboard. Closing that gap costs zoom-out on the same key.
  - Whether CI should also run the real VoiceOver and NVDA, as a report. It is possible, and unreliable.
  - Contrast under Material's state layers. Every text has 7:1 or more on its surface at rest. While a button or a button toggle is hovered, focused or pressed, the layer over it takes some labels as low as 5.4:1, which still passes AA (4.5:1). I wrote that down as not claimed for AAA (`design-system/accessibility.md`), and changed only the muted text that fell short under a layer (a menu item's shortcut hint, the address on a pressed tile of the New tab page). The other ways: stronger colour pairs (about 8.7:1 at rest holds 7:1 under a layer), which changes the look of filled and tonal buttons, or no layer where the focus ring already shows the state.

## 7. Known limits

| Limit | What becomes of it |
| --- | --- |
| Closing a window, or quitting, does not ask a page that has unsaved work | Pull request B |
| Nothing asks before running downloads are lost at a quit, or with the last private window | Pull request B |
| A page's own reload, and its own steps through its history, are recorded as visits again | Pull request B |
| A page's own `blob:` link opens the new tab page | Pull request B |
| Under `npm run start:ui` the mock reports Linux on every system | Pull request B |
| On Windows, a fetched model that was removed is there again at the next start, when the browser was quit before the engine had let go of the file | A quit waits for nobody: Remove once more |
| A model file whose template is Gemma 2 or 3's, Llama 3's or Mistral's is refused | Yours to decide (section 6) |
| A ChatML model that thinks aloud writes its thoughts into its answers | A way of writing turns of its own, later |
| A model that the engine refuses, for its markers or because it cannot read the file, reads "stopped working" like any other | Words of its own, later |
| An added file whose copy is gone or was changed can only be removed, and added again | By design: Oriel keeps no way back to your file |
| Adding a file on a Mac's disk that cannot clone copies it whole without a count of the bytes | macOS's `cp` says nothing while it works |
| A file picked from a disk that stops answering (a network share) holds up every later hash and every later add, until Oriel is started again | A line of its own for copies and a time limit for the look, later |
| An added file's copy is deleted at its next check on a computer with less memory than the one it was added on | By design: its header is judged again, by this computer |
| A host that ignores the request to end stays until Oriel quits, and a removal then waits twelve minutes | Only a taken-over host does that |
| Scroll positions and form contents after a restore; location; Ctrl+6 on AZERTY | Yours to decide (section 6) |
| A chooser for client certificates; dragging a page's link; folders inside folders in the bookmark bar; tabs of other windows as suggestions | Features of their own |
| Clearing site data by time range; `Notification.permission`; the wording of `alert` and `confirm` | Electron's limits |
| Site icons that need cookies | By design: icons are fetched without credentials |
| One answer of the model at a time; the processor only on Linux and Windows; only the Prompt API | The model's memory; the library's open fix; Electron |
| Signing, updates, installers, sync | Need you, or are out of scope |
| Translation reads no frame, no shadow tree, no `alt`, `title`, `placeholder` or `aria-label`, and not the tab's title | Page translation refined (section 5) |
| Text that appears after a page was translated stays as it was; Show original, then Translate once more, takes it | Watching the page, later |
| A page's language is what it declares, and Japanese is told by its kana; German and Japanese only, into English only | A detector (`eld`) and more languages, later |
| A page is translated from its top down, not what is on screen first; one engine view for every tab, on one thread | Later |
| A sentence whose links come back in another order is translated piece by piece, which reads worse | By design: Oriel moves no element |
| A block that goes text by text reads badly: each piece goes as a sentence of its own, so it can gain a capital or lose its verb, and the pieces of a Japanese block are joined without spaces. A block goes that way when Bergamot's HTML mode repeats a link's text | Page translation refined (section 5): the block's whole text once as plain text, or the pieces joined with spaces |
| No "never translate" list, and a corrected sentence is not marked | Later; the marking is yours to decide (section 6) |
| The application menu's "Show original" is always enabled; for a tab that is not translated it does nothing. The Oriel menu's row follows the tab | The application menu follows no tab's state today |
| "Show original" shows the page as not translated at once, and asks the page to put its text back three times, 300 ms apart; a run that fails asks the same. A page that answers none of them stays translated, and "Try again" then says "This page could not be translated." | Rare: a page whose script has stopped answering |
| The popup's count can end below its total: blocks that were blank, left out or changed by the page meanwhile are counted in the total alone. Once a page is translated the popup shows no count | Words of its own, later |
| One engine view serves every tab, a private window's too: a fault inside the engine could bring one tab's text into another tab's translation | Yours to decide (section 6) |
| A correction of the model's can turn a sentence's meaning round, and words of somebody else's that share a run of text with the site's own can steer its rewrite | Yours to decide (section 6) |
| A failure of the engine counts against the site whose work it held at that moment, whatever caused it, and against the site of a tab that waited through two failures | Later |
| The counts of a site's stops are kept for this run of Oriel and shared by private and other windows: the engine's, which a text run and a pictures run add to together, and the reader's. A site stopped twice in a private window is left alone in the others too | Later |
| A language that was removed stays loaded in the engine until the engine has been idle for five minutes | Later: main sends the engine's `drop` |
| "Offer to translate pages" takes effect from the next page that loads; "Translate page…" from the application menu does nothing in a tab without a web page | Later |
| A kept language file that cannot be read: the popup says it could not be downloaded, Settings says it is on this computer, and "Try again" repeats it | Remove it and download it again; words of their own later |
| With the check on, a page learns that it is on, can use the model as a narrow rewriting service (twelve sentences each time it loads), and reaches the model's engine without a permission of its own: four crashes in ten minutes stop the model for every site | By design while the switch is on, and it is off at first |
| Not tried: a translated page that Back brings out of the back-forward cache may keep its translation while Oriel offers nothing for it | Reload it; a test later |
| "This page is longer than Oriel reads" is said too when one block of more than 6,000 characters was left as it was | Words of its own, later |
| The model's check: only Gemma 4 E4B or E2B as the catalogue pins them; none in a private window or on an `http:` page from another computer; one sentence at a time, twelve a page at most, and a sentence the page changed meanwhile still takes one of the twelve | By design, in this version |
| A sentence that would be checked while the AI host is still starting is not checked: a check is asked only of a host that is ready, and is not asked again | Later |
| Whether the check helps is not shown. On a trial with the real E4B, the doubtful rules missed Bergamot's four real errors in 27 German sentences and sent correct ones, and the check changed nothing | Measuring it is a refinement |
| Tests with real language files ran on this Mac only; CI runs the real engine on files that are no model | By design: no test fetches from outside |
| CI's first run of pull request #4 was red on macOS at the package's smoke start, `oriel:smoke:translation-failed view` after 39 s, not in its tests. The cause is not proven: it did not fail again here, also with every core busy. The smoke start then ran translation last, with longer limits and the view's error and every step's time on stderr, and the second run was green (the view opened in 216 ms) | Pull request #5 puts each step's time into the failure's line itself, for the engine and the reader, and gives the start three minutes: a next failure says where it stopped |
| Text in pictures: Japanese only, into English; only at your press, never by "Always translate"; 24 pictures a press, and the next press reads the next ones | Later: other languages' readers, and pictures read by themselves |
| Not read: CSS backgrounds, SVG, video, pictures in frames and shadow trees, pictures shown smaller than 120 pixels or with fewer than 160 of their own, strips more than three times as long as wide, a lazy picture not loaded yet, a canvas the page may not read, a picture from another site that is not PNG, JPEG, WebP or GIF (AVIF among them), that lies at another port than 443, whose server keeps other sites' pages out by its `Cross-Origin-Resource-Policy`, or that only a sign-in or a referrer unlocks. A picture of the page's own site on another host (which the page may not read) served with `Cross-Origin-Resource-Policy: same-site` is skipped too: main says `cross-site` on every hop and takes no policy but `cross-origin`, since it cannot tell a site without the list of public suffixes. A page opened from a file is read as any other, but a picture of its folder taints the canvas as another site's does and has no address to fetch | Some by design; a lazy picture is read at a press after scrolling to it |
| Another site's pictures are skipped where the system sends their address through a proxy: the fetch goes round none. It asks the ordinary profile's session about the proxy, also for a private window's tab | Later |
| Speed: one thread, and a text decoder that keeps no cache, so a long line costs more. In the real app on this Mac a drawn picture of three to five lines took 5.5 to 8.9 s, and two real pages of manga 14.2 s and about 20 s (one of 11 bubbles); two tabs at once share the one reader, so four pictures each were done in 48.5 s and 57.2 s. A line of 96 tokens is estimated at about 5 s, and a picture of 32 such lines at about 200 s, under the four minutes a picture has. No test times a real page | Threads and a decoder with a cache are the first refinement; threads need a wider policy for the reader's page |
| The reader's threshold (0.5) and its reading order (bands from the top, right to left) were set on drawn pictures, where it read 17 of 17 lines right, and each line is translated alone, without the lines round it. On two real pages of manga from Wikimedia Commons, tried once in the real app, about 5 of 8 and 8 of 11 lines came out sensible: the reader misreads small lettering (`百` as `白`, so `百科事典娘` came out "Hakushina jiten musume"). No test measures real pages | A larger or newer reader may mend it; the plan's reader of 2025 was not fetched |
| A press while a picture is still loading finds none, and the popup says "Oriel found no pictures to read on this page. If some are still loading, press again." Seen on Wikimedia Commons, which sets the picture's address after the page's `load` | Press again once it shows, as the popup says. Later: the script says that pictures are still loading, and a run waits for them |
| Main's memory rises by about 0.6 GB while the reader's models go over the port (0.20 to 0.79 GB on this Mac), on top of the reader view's 0.93 GB at its peak and the engine view's 0.54 GB: about 2.3 GB at the worst moment of a first press | Later: the files sent in parts |
| The boxes: plain, in the system's colours for the page's colour scheme, one for each region, as tall as its text and moved apart inside the picture. They still cover the art under them and the neighbouring bubbles' Japanese. Where a picture is shown very small (tried in Chromium at 300 pixels wide, with twelve lines laid out as on a real page of manga) they do not all fit: some leave the picture at the bottom, or sit nearer another region than their own, and a container that clips the picture would cut those (not tried). A host is placed wrong under a `position: fixed` `<picture>`, and stays behind a picture scrolled inside a scroller that is not the host's block, until the next call or change. A picture with a `z-index` of its own covers its boxes | Later |
| A picture that a `srcset` gives at twice its size is read at half its pixels; a JPEG that Oriel fetched and that its EXIF data turns on its side is decoded to the sides its header gives, unturned, so it can come out squashed (read from the code, not tried); a GIF is judged by the larger of its screen and its first frame | Later |
| "Show original" forgets which pictures were gone through, so the next press reads them all again | By design in this version |
| A run that fails takes every box of the page away, also those of pictures already read; "N pictures read" counts a picture without text as read | By design in this version |
| The reader's files stay loaded in the reader view until it has been idle for five minutes: the client sends no `drop` | Later, as for the engine's languages |
| One reader view serves every tab, a private window's too; a failure of the reader counts against the site of the page whose run it ended, whatever caused it | Yours to decide (section 6); later |
| The bound on a listed picture's own sides, 65,536 pixels, is main's alone (`LISTED_SIDE` in `page-answers.ts`): main leaves a larger one out of the list, but the script does not know it | Later: into `PICTURE_LIMITS`, so that the script applies it too |
| One look-up of a picture's host is out at a time, for all tabs, since a look-up cannot be ended: while one that outlived its fetch's 20 seconds is still out, every other fetch that needs one answers `network` at once, and its picture is skipped and counted | Later: a resolver that can be stopped, which reads neither the hosts file nor a VPN's own name servers, is yours to choose |
| The picture reader's real models were tried on this Mac only; CI starts ONNX Runtime with its self-test model and stops it at files that are no model | By design: no test fetches from outside |
| The hidden views, the engine's, the reader's and each extension's host view, can still reach the network: a script in the page by TURN over TCP and by the look-up of a name through `<link rel="dns-prefetch">`, a renderer taken over whole by more. Their WebRTC is kept off UDP. `e2e/specs/hidden-views.spec.ts` holds the two open ways as `test.fixme` | Yours to decide (section 6) |
| No Chrome extensions: Oriel's extensions are the ones built into it and those the person loads from a folder | Chrome's are out of scope |
| An extension adds no script or style to pages, has no pages of its own, no network for its own script, no key bindings for its commands, and no list of every tab; there is no store, no update and no signature | By design in this version |
| Of Claude in Chrome's tools, the bridge has no `find` (it needs a model), no uploads, no recordings and no batches | Later |
| By pointer an agent cannot work a `<select>` or a colour popup (it uses `form_input`), the inside of a frame of another site (it can still press its place by coordinate), or a native menu or dialog | By design in this version |
| A page's own dialogs are never answered by an extension: they stay for you, and calls in that tab answer `dialog` meanwhile; a `prompt` gives no event and is not seen | Section 5, when you ask |
| An agent downloads nothing in a tab it controls in your own profile: the download is refused, and a notice tells you to take the tab back and press the link yourself | By design |
| No mark on the tab strip for a tab an extension controls: the band and the Extensions button say it | Later |
| The bridge starts no packaged Oriel, and is not in a package: it runs from the repository and needs Node | By design in this version |
| The grants in `extensions.json` are not sealed: a program with your rights can change them while Oriel is not running | Yours to decide (section 6) |
| The endpoint's named pipe on Windows is to be tried on CI only, and nobody has connected a program to it by hand | Section 4 |
| A picture of Oriel's own window can answer "busy" for a few seconds after a change of its layout while the screen is locked | Section 3 |
| Extensions loaded from a folder: no signatures, no updates, no store; the pins of a copy are not sealed, so a program with your rights can change a copy and its record together while Oriel is closed; a loaded extension that holds `automation` can still be steered by a page's text inside the sites you allowed it | By design in this version |

## 8. Clean-up (all optional)

- [ ] `docker rmi mcr.microsoft.com/playwright:v1.65.2-noble` frees 3.63 GB. I keep the image while this work goes on: a local Linux run of the tests needs it, and fetching it again takes hours on your line. Its containers (`oriel-linux-e2e`, and `oriel-linux-e2e-2` if one was made) are mine, and I remove them at the end. I keep its volume (`oriel-linux-cache`) with the image: it holds the downloads a run needs.
- [ ] The hand-over folder, `~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/`:
  - `pr-d-description.md` is pull request #4's description as it is on GitHub, and can go.
  - `pictures/` (164 MB) is pull request #5's: the picture reader's files as they were fetched, each as pinned (`models/`, with the small detector that was measured beside the large one), the cards and configurations of their repositories (`cards/`), ONNX Runtime's two licence texts at `v1.31.1` (`notices/`), the build's ledger (`ledger.md`) and the pull request's description (`description.md`; `description-first.md` was the first push's). Nothing in the repository needs them, and #5 is merged, so they can go once you have tried #6: its trial as a person copies the reader's files from there.
  - `helper-branches.bundle` (1.1 MB) holds the 25 helper branches of the first build. Ten of them carry unfinished commits that exist nowhere else. Nothing in `main` needs it.
  - `models/gemma-4-E4B_q4_0-it.gguf` (5.2 GB): section 2. `models/heretic-igorls/` holds the Heretic build for pull request C (5.15 GB).
  - `translation/` (169 MB): the German and the Japanese language files as they were fetched from Mozilla's server on 9 December, with `fetch.log`. They are the quickest way to try translation without a download (section 2), and the way back if Mozilla's server refuses Oriel's name one day (section 6).
  - `spikes/`: the notes and scripts of the spikes of pull request C (`c-model-choice.md`, `scripts/`), and of #4 in `spikes/d-translation/` (87 files, 1.5 MB): C0's reading of the vocabulary (`c0-vocabulary.md`) and its run with the real Gemma (`c0-real-gemma.md`), the spikes' notes (`e1-spikes.md`, `e2-spikes.md`, `p2-spikes.md`), the run with the real language files (`e1-real-run.md`), the broken-once table (`broken-once-table.md`), the end-to-end findings (`t-end-to-end-findings.md`), the three reviews (`reviews/`), the scripts (`scripts/`, with a folder each for C0, E1, E2, P1 and P2), the ledger of that evening (`orchestrator-findings.md`, `orchestrator-numbers.md`), and CI's logs of the package's smoke start with the scripts and logs of the attempt to make it fail here (`ci-smoke-start/`). Keep `c0-vocabulary.md` and `scripts/c0/`: an upgrade of `node-llama-cpp` needs them (`tools/README.md`).
  - `extensions/` is the build of 10 December for pull requests #6 and #7: the interfaces (`interfaces.md`), the helpers' briefs and reviews, the spikes' reports (`spikes/`, with the probe of Mozilla's server, `probe-mozilla.md`), the planners' reports and the run's ledger. Nothing in the repository needs it; keep it until both are merged.
- [ ] `release/` and `dist/` are build output that git ignores. `npm run build` and `npm run package` make them again.

## 9. When you want more from me

- A change starts on a new branch from `main` and ends in a pull request into `main`. That is where CI runs, and the only way in.
- I open and edit pull requests through the Chrome on this Mac, where you are signed in to GitHub, when you allow it for a task: the `gh` login may read and push, and may not open or edit a pull request. To change that, give its fine-grained token "Pull requests: Read and write" for this repository.
