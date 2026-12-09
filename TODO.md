# Oriel: what is left for you

Written by Claude Code, last on 9 December 2026, with pull request #4. "I" is Claude and "you" are the owner. This file is your checklist. No build or gate reads it.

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
- **Pull request #4** (`feat/translation`) is a draft: page translation, a first version, as you asked for it on 9 December ("in a non-perfect manner which can be refined at a latter stage"), with the model's check in it ("Both, check off by default"). You approved its plan at 19:14.
  - German and Japanese pages translated into English on the computer, by Bergamot, the engine Firefox translates with, in a view of its own that no window shows. The text is replaced where it stands, and "Show original" puts it back.
  - The language files come from Mozilla's server, only when you ask for one, each pinned twice. "Always translate" uses files that are there and fetches nothing.
  - **Downloads of the language files from Mozilla's server fail in the real app**: the server answers HTTP 406 to Oriel's requests. Nothing works round it, and where the files come from is yours to decide (section 6, the first decision). Translation itself was shown working in the real app with Mozilla's files put in place by hand.
  - "Translate page…" and "Show original" in the View menu, in the Oriel menu and in a web page's own right-click menu.
  - Settings, Translation: "Offer to translate pages", the two languages, and "Check translations with the model on this computer", off at first: with it on, Gemma 4 E4B or E2B reads sentences that look wrong and may correct them.
  - Five changes to the browser's architecture, each with its sentences in `CLAUDE.md`. The pull request's description says what stands against each one's risk.
- **Nothing else is started.** Picture translation (E) waits with everything in section 5 until you ask.

## 1. Merge

- [x] **Pull request #2** is merged (9 December, with a merge commit).
- [x] **Pull request #3** is merged (9 December, with a merge commit).
- [ ] **Pull request #4**, page translation, with "Create a merge commit" as well. It is a draft: press "Ready for review" first. Before you merge it, look that the four required checks are green on it. `feat/translation` starts from `main` as it is (`f17eb54`), so there is nothing to take in.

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
- [ ] **New with pull request #4**, page translation. Until it is merged, run it from `feat/translation`.
  - **The download fails today** (section 6, the first decision). Until that is settled, put Mozilla's files from the hand-over folder in place, with Oriel closed:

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

## 3. With you at the Mac

Each needs about ten minutes with the screen unlocked. I ask in the chat when I am ready for one.

- [ ] **The end-to-end tests that need the keyboard's focus.** About twenty of them skip while the Mac is locked. CI's macOS job runs them on every pull request, so nothing is unchecked: this is the same run on your own Mac.
- [ ] **Decision 7, the check.** The AI host is started with `disclaim` on macOS, so that the system holds it to be a program of its own, which was allowed nothing. It stays only if a check holds: two packages, with the option and without it, each started from a read-only disk image with macOS's privacy log open, and nothing asked or refused for Oriel's helper. It may put a question of macOS on the screen, which is why you have to be there. If the check fails, the option goes out again.
- [ ] **The full-screen notice on macOS, by eye.** The tests hold what the notice does. Whether it follows the system's own animation into full screen without a flash, only a person can see.

## 4. Before a release

- [ ] **A screen-reader pass**, with VoiceOver on macOS and NVDA on Windows: the shell, Oriel's six pages, the questions (permission, sign-in, another app's link), the menus and the three error states. New since the last list: the full-screen notice (is its line said while the page has the keyboard?), the Licences page, the find bar's count, and the notice with "Dismiss". New with page translation: the Translate action and its popup; the words said once when a translation ends, fails or is put back ("Translated from German", "Translation stopped", "Showing the original"); whether speech takes up the `lang="en"` that a translated page carries; and Settings, Translation, with what it says when a language's files change. `design-system/accessibility.md` asks for one pass per release, and the automated gates cannot stand in for it.
- [ ] **What only a person can check.** No test of mine covers these:
  - Windows by hand. CI builds, tests and packages there, and nobody has used it.
  - A downloaded program opened on macOS shows the Gatekeeper question, and on Windows the "from the internet" warning. Oriel's mark for macOS has a test, and CI's Windows job now reads Windows's mark back from a downloaded file. I saw neither question.
  - Forced colours (a Windows contrast theme). The gates do not emulate them yet (section 5).
  - A real keyboard that is not a US one: new tab, close tab, Quit and Settings.
- [ ] **For a signed release:** a signing identity and notarisation. Ask me for the rest once you have the identity: the engine's native files signed before the list of their hashes is written, the cookie-encryption fuse switched on, and someone who knows licences reading the notices. The Licences page shows every text that ships. Whether they are complete for a release (FFmpeg's LGPL in Electron, the NOTICE files of Apache packages, Gemma's terms) is not mine to say. New with page translation, what the helper who wrote Bergamot's notices could not establish: whether sse_mathfun and compiler-rt end up in the linked binary, whether any of Eigen's files under BSD or LGPL are compiled in, whether Emscripten's dlmalloc is linked (it is public domain, and there is no text for it), whether Emscripten's tag 3.1.8 is exactly what built the binary, and the language files' licence, MPL 2.0, which rests on the word of the README of `mozilla/translations`.

## 5. What I do next, and what waits

In this order. Nothing of it is dropped.

1. **When you ask for it:** page translation refined, from what its first version leaves (section 7), the plan's extra that did not fit first: `alt`, `title`, `placeholder` and `aria-label` translated, and put back by "Show original". (The other extra, "Translate page…" and "Show original" in the page's right-click menu, is in pull request #4.) Then E (text in pictures, Japanese first). Neither is started.
2. **Forced colours and a virtual screen reader in the gates:** the same labels on every system, emulated forced colours with checks on focus rings and edges, and transcripts of what a screen reader would say, committed and compared. A pull request of its own.
3. **The design-system page republished** from what `main` then holds. What changed in the library since the page was made: the permission prompt's sixth kind (`language-model`) and its icon, the icon `translate`, the find bar and the omnibox as Signal Forms controls, the suggestion kind `tab`, `OriNotice`, `OriOpensToChoose`, the bookmark bar's own overflow, and the fixes to the download item, the clear-data dialog, auto-select, the tab's menu and `oriBytes`.
4. **Pull request B, five known limits:** the first five rows of the table in section 7.
5. **On this Mac:** the model put into your profile (the commands of section 2, then one start), and the clean-up of section 8.
6. **A fix of #2's description**, when you ask: two of its sentences were out of date when #2 was merged. One says decision 12 "is settled in the next pull request", which #3 did not do (#4 settles it for the model's check alone). The other says "after the three of the plan of 9 December", and that plan was cut to one.
7. **A fix outside page translation**, found while it was built: the bookmark star's editor (`shell/toolbar-actions/bookmark-star/bookmark-star.ts`) keeps its state in a `linkedSignal` whose source is the whole tab, so any update of the tab, such as a page's title or its loading, may close the editor while it is open. The Translate popup had the same pattern and got a source of its own; the star wants the same, in a pull request of its own or with the next one.

## 6. Decisions

**Taken in pull request #2**, as I recommended and you allowed: 1, 2, 3, 4, 5, 9 and 10, and the MIT licence. Each is described in the pull request.

**Kept as they are:** the tests' model of 1.2 MB stays in the repository (6), and the numbers that pick a model stay (8): E4B from 13 GiB of memory, E2B from 7 GiB.

**Still open, and yours:**

- **Where the language files come from: Mozilla's server refuses Oriel's downloads.** Every download of a language through Oriel fails today. Mozilla's server answers HTTP 406 to Oriel's download session, which names the browser as Chrome does; a helper's probes of the same files got 206, the bytes asked for, with Firefox's user agent and with curl's. After 31 to 61 seconds Settings says "Download failed. The connection was lost.", which misleads: a 406 is tried again as a lost connection is, and then given up. No test can see it, since the tests fetch from the fixture site. The pins and the hash were proven with Mozilla's whole files put in place by hand (section 2). I did not work round it. Three ways:
  - **A mirror in your GitHub releases**, which I recommend: the six files as they are, the constant `MOZILLA` in `electron/main/translation/language-catalogue.ts` changes, and the pins stay. MPL 2.0 allows it. Your account, 70 MB up.
  - **A user agent of Oriel's own for these fetches.** Mozilla may refuse Chrome-like clients on purpose, and I found no terms of Mozilla's for other programs fetching from it.
  - **Leave it**, and translation works only with files put in place by hand.

  Whichever way, a 406 should get words of its own (section 7).
- **7, `disclaim` for the AI host on a Mac.** In, on trial, until the check of section 3.
- **11, Greek and Hebrew keyboards.** A spike ended this one. Nothing tells Greek's key at Q from Programmer Dvorak's semicolon, and Chromium's layout map describes the first installed layout that types a to z, not the one in use. So the key matching stays as it is. What a person meets: on macOS nothing, since its Greek and Hebrew layouts type the Latin letter with Command. On Linux, Hebrew's Q and W reach their commands through the menu, and Greek's key at Q runs none. Windows is untried. Leave it, or tell me to look for another way.
- **12, six of Gemma 4's markers.** Settled in pull request #4 for the model's check of a translation, and for nothing else. Before the model sees a check, the host reads its turn with the model's own tokenizer and refuses it when any token is a control token or a user-defined one: that takes the six markers and every marker's own token. What that cannot see, a longer token of an ordinary kind that holds a marker's text, Gemma 4 E4B's vocabulary does not have: read on 9 December from the pinned file and from the source of the llama.cpp that `node-llama-cpp` 3.22.4 bundles, and tried on 40,022 texts. E2B's tokenizer is E4B's byte for byte, so the check takes both. That proof is of these two files under this one version of the library: after an upgrade of `node-llama-cpp` it is to be run again (its note and scripts: `spikes/d-translation/` in the hand-over folder, section 8), and any other model's vocabulary read before it may check. Still open, and to be settled for each before it is built: a tool for the model, its thinking, and any other work for Oriel (`CLAUDE.md`). What #3 did stands as well: the engine asks a model's own tokenizer before it answers with it, and the longer token that holds a marker and the text after it (`<|im_start|>user` and a line break) is read in the library's source, not tried.
- **Of decision 9, what was not built:** the engine library's build tools inside a package, and graphics cards on Linux and Windows. Both wait for the library's own fix (its issue 698).
- **The plan of page translation went ahead on my defaults**, as the plan said it would unless you changed them when you approved. Each can still be turned the other way:

  | Choice | My default, built | The other way |
  | --- | --- | --- |
  | What "automatic" means | Offered in the toolbar; translated by itself only in a language marked "Always translate" | Every page in a language that is on the computer |
  | Where language files come from | Mozilla's server, pinned, which refuses Oriel's downloads today (the first decision above) | A mirror in your GitHub releases, which MPL 2.0 allows: your account, 70 MB up |
  | The engine's files | In the repository, about 5 MB | Fetched by `npm run setup` under their pins |
  | The check in a private window | None | As in a normal window |
  | A correction on screen | Takes the first wording's place, and the popup counts | Corrected sentences are marked |
  | Working copies | Up to fifteen at once, outside the workspace, and one reload of the window at the end | Two at a time |
  | Oriel's windows on this Mac's screen | Short runs here, the long ones in containers | Everything in containers |
  | Leaving draft | The pull request stays a draft, and you mark it ready | I mark it ready after the last green run |

- **New, from pull request #4:**
  - One engine view for every tab, a private window's too. The security review found that a fault inside Bergamot's WebAssembly, or an engine that was taken over, could answer one tab's batch with another tab's text. A view for each profile (ordinary and private), or for each site, closes that, at the cost of one more engine, with its languages loaded, for each. Tell me which, or leave it.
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
| Signing, updates, installers, extensions, sync | Need you, or are out of scope |
| Translation reads no frame, no shadow tree, no `alt`, `title`, `placeholder` or `aria-label`, and not the tab's title | Page translation refined (section 5) |
| Text that appears after a page was translated stays as it was; Show original, then Translate once more, takes it | Watching the page, later |
| A page's language is what it declares, and Japanese is told by its kana; German and Japanese only, into English only | A detector (`eld`) and more languages, later |
| A page is translated from its top down, not what is on screen first; one engine view for every tab, on one thread | Later |
| Downloading a language from Mozilla's server fails (HTTP 406), and Settings says "The connection was lost.", which misleads | Yours to decide (section 6, the first decision); a 406 gets words of its own |
| A sentence whose links come back in another order is translated piece by piece, which reads worse | By design: Oriel moves no element |
| A block that goes text by text reads badly: each piece goes as a sentence of its own, so it can gain a capital or lose its verb, and the pieces of a Japanese block are joined without spaces. A block goes that way when Bergamot's HTML mode repeats a link's text | Page translation refined (section 5): the block's whole text once as plain text, or the pieces joined with spaces |
| No "never translate" list, and a corrected sentence is not marked | Later; the marking is yours to decide (section 6) |
| The application menu's "Show original" is always enabled; for a tab that is not translated it does nothing. The Oriel menu's row follows the tab | The application menu follows no tab's state today |
| "Show original" shows the page as not translated at once, and asks the page to put its text back three times, 300 ms apart; a run that fails asks the same. A page that answers none of them stays translated, and "Try again" then says "This page could not be translated." | Rare: a page whose script has stopped answering |
| The popup's count can end below its total: blocks that were blank, left out or changed by the page meanwhile are counted in the total alone. Once a page is translated the popup shows no count | Words of its own, later |
| One engine view serves every tab, a private window's too: a fault inside the engine could bring one tab's text into another tab's translation | Yours to decide (section 6) |
| A correction of the model's can turn a sentence's meaning round, and words of somebody else's that share a run of text with the site's own can steer its rewrite | Yours to decide (section 6) |
| A failure of the engine counts against the site whose work it held at that moment, whatever caused it, and against the site of a tab that waited through two failures | Later |
| A language that was removed stays loaded in the engine until the engine has been idle for five minutes | Later: main sends the engine's `drop` |
| "Offer to translate pages" takes effect from the next page that loads; "Translate page…" from the application menu does nothing in a tab without a web page | Later |
| A kept language file that cannot be read: the popup says it could not be downloaded, Settings says it is on this computer, and "Try again" repeats it | Remove it and download it again, once downloads work (section 6); words of their own later |
| With the check on, a page learns that it is on, can use the model as a narrow rewriting service (twelve sentences each time it loads), and reaches the model's engine without a permission of its own: four crashes in ten minutes stop the model for every site | By design while the switch is on, and it is off at first |
| Not tried: a translated page that Back brings out of the back-forward cache may keep its translation while Oriel offers nothing for it | Reload it; a test later |
| "This page is longer than Oriel reads" is said too when one block of more than 6,000 characters was left as it was | Words of its own, later |
| The model's check: only Gemma 4 E4B or E2B as the catalogue pins them; none in a private window or on an `http:` page from another computer; one sentence at a time, twelve a page at most, and a sentence the page changed meanwhile still takes one of the twelve | By design, in this version |
| A sentence that would be checked while the AI host is still starting is not checked: a check is asked only of a host that is ready, and is not asked again | Later |
| Whether the check helps is not shown. On a trial with the real E4B, the doubtful rules missed Bergamot's four real errors in 27 German sentences and sent correct ones, and the check changed nothing | Measuring it is a refinement |
| Tests with real language files ran on this Mac only; CI runs the real engine on files that are no model | By design: no test fetches from outside |

## 8. Clean-up (all optional)

- [ ] `docker rmi mcr.microsoft.com/playwright:v1.65.2-noble` frees 3.63 GB. I keep the image while this work goes on: a local Linux run of the tests needs it, and fetching it again takes hours on your line. Its containers (`oriel-linux-e2e`, and `oriel-linux-e2e-2` if one was made) are mine, and I remove them at the end. I keep its volume (`oriel-linux-cache`) with the image: it holds the downloads a run needs.
- [ ] The hand-over folder, `~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/`:
  - `pr1-description.md`, `pr1-notes.md` and `pictures/` are on GitHub now and can go.
  - `helper-branches.bundle` (1.1 MB) holds the 25 helper branches of the first build. Ten of them carry unfinished commits that exist nowhere else. Nothing in `main` needs it.
  - `models/gemma-4-E4B_q4_0-it.gguf` (5.2 GB): section 2. `models/heretic-igorls/` holds the Heretic build for pull request C (5.15 GB).
  - `translation/` (169 MB): the German and the Japanese language files as they were fetched from Mozilla's server on 9 December, with `fetch.log`. Keep them while Mozilla's server refuses Oriel's downloads (section 6): they are how to try translation now (section 2).
  - `spikes/`: the notes and scripts of the spikes of pull request C (`c-model-choice.md`, `scripts/`), and of #4 in `spikes/d-translation/` (56 files, 692 KB): C0's reading of the vocabulary (`c0-vocabulary.md`) and its run with the real Gemma (`c0-real-gemma.md`), the spikes' notes (`e1-spikes.md`, `e2-spikes.md`, `p2-spikes.md`), the run with the real language files (`e1-real-run.md`), the broken-once table (`broken-once-table.md`), the end-to-end findings (`t-end-to-end-findings.md`), the three reviews (`reviews/`) and the scripts (`scripts/`, with a folder each for C0, E1, E2, P1 and P2). Keep `c0-vocabulary.md` and `scripts/c0/`: an upgrade of `node-llama-cpp` needs them (`tools/README.md`).
- [ ] `release/` and `dist/` are build output that git ignores. `npm run build` and `npm run package` make them again.

## 9. When you want more from me

- A change starts on a new branch from `main` and ends in a pull request into `main`. That is where CI runs, and the only way in.
- I open and edit pull requests through the Chrome on this Mac, where you are signed in to GitHub, when you allow it for a task: the `gh` login may read and push, and may not open or edit a pull request. To change that, give its fine-grained token "Pull requests: Read and write" for this repository.
