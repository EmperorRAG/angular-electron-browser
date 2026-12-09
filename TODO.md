# Oriel: what is left for you

Written by Claude Code, last on 9 December 2026, with pull request #3. "I" is Claude and "you" are the owner. This file is your checklist. No build or gate reads it.

## Where things stand

- **Pull request #1** is merged (8 December): the browser and the on-device model.
- **Pull request #2** (`feat/todo-round`) holds the round this file listed on 8 December, except its section 6. Once it is merged, `main` has all of it:
  - Seven of the twelve decisions, built: the notice when a page takes the whole screen (1), the main process asks before a risky download opens (2), Signal Forms for the find field and the address field (3), the application id `io.github.emperorrag.oriel` and Oriel's own icon (4), a page opened from a file is asked every time (5), the Licences page (9) and "Switch to tab" (10). Decision 7 is in on trial (section 3).
  - The MIT licence for Oriel's own code.
  - The Windows job gates: "End to end (windows-2025)".
  - The nine faults of the library, each fixed in the library, with the app's way round it deleted.
  - The accessibility gates judge every text's contrast, also under Material's own boxes and below the fold of a page. Until now they passed over more than a third of the window UI's texts without a word (`tools/README.md`, "Contrast that axe leaves unjudged").
- **GitHub** is set as section 1 of the old list asked. The ruleset `main` is active: a pull request and four checks are required (`Build, checks and unit tests`, `End to end (ubuntu-24.04)`, `End to end (macos-26)`, `End to end (windows-2025)`), and force pushes and deletions are blocked. Merged branches are deleted by themselves. Pull request #1 has its pictures and its notes.
- **Pull request #3** (`feat/model-choice`, "C" in the plan of 9 December) holds the first part of that plan, which is what section 6 of this file's first list asked for:
  - A choice of model in Settings, On-device AI: "Chosen by Oriel", or any model the computer has room for, each with its own Download and Remove.
  - "Add a model file…": a GGUF file of your own. Oriel reads its header by rules of its own, asks you, copies the file and pins the copy.
  - E4B Heretic: igorls's changed copy of Gemma 4 E4B, an entry that nobody gets unasked.
  - The engine asks each model's own tokenizer about its turn markers before it answers with the model.
  - A start, a load and an unload of the model each have a time to be done in, and Remove waits until the engine has let go of the file.
- **Nothing else is started.** On 9 December you cut that day's plan to pull request C alone. Page translation (D) and picture translation (E) are planned, and wait with everything in section 5 until you ask.

## 1. Merge

- [ ] **Pull request #2**, with "Create a merge commit": the branch holds three merges of helper branches, which "Rebase and merge" would take apart.
- [ ] Then **pull request #3**, the same way. Until #2 is merged it shows #2's commits as well. Tell me when #2 is merged: `feat/model-choice` then takes `main` in.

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
- [ ] **New with pull request #3**, in Settings under "On-device AI". Until #3 is merged, run it from `feat/model-choice`.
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

## 3. With you at the Mac

Each needs about ten minutes with the screen unlocked. I ask in the chat when I am ready for one.

- [ ] **The end-to-end tests that need the keyboard's focus.** About twenty of them skip while the Mac is locked. CI's macOS job runs them on every pull request, so nothing is unchecked: this is the same run on your own Mac.
- [ ] **Decision 7, the check.** The AI host is started with `disclaim` on macOS, so that the system holds it to be a program of its own, which was allowed nothing. It stays only if a check holds: two packages, with the option and without it, each started from a read-only disk image with macOS's privacy log open, and nothing asked or refused for Oriel's helper. It may put a question of macOS on the screen, which is why you have to be there. If the check fails, the option goes out again.
- [ ] **The full-screen notice on macOS, by eye.** The tests hold what the notice does. Whether it follows the system's own animation into full screen without a flash, only a person can see.

## 4. Before a release

- [ ] **A screen-reader pass**, with VoiceOver on macOS and NVDA on Windows: the shell, Oriel's six pages, the questions (permission, sign-in, another app's link), the menus and the three error states. New since the last list: the full-screen notice (is its line said while the page has the keyboard?), the Licences page, the find bar's count, and the notice with "Dismiss". `design-system/accessibility.md` asks for one pass per release, and the automated gates cannot stand in for it.
- [ ] **What only a person can check.** No test of mine covers these:
  - Windows by hand. CI builds, tests and packages there, and nobody has used it.
  - A downloaded program opened on macOS shows the Gatekeeper question, and on Windows the "from the internet" warning. Oriel's mark for macOS has a test, and CI's Windows job now reads Windows's mark back from a downloaded file. I saw neither question.
  - Forced colours (a Windows contrast theme). The gates do not emulate them yet (section 5).
  - A real keyboard that is not a US one: new tab, close tab, Quit and Settings.
- [ ] **For a signed release:** a signing identity and notarisation. Ask me for the rest once you have the identity: the engine's native files signed before the list of their hashes is written, the cookie-encryption fuse switched on, and someone who knows licences reading the notices. The Licences page shows every text that ships. Whether they are complete for a release (FFmpeg's LGPL in Electron, the NOTICE files of Apache packages, Gemma's terms) is not mine to say.

## 5. What I do next, and what waits

In this order. Nothing of it is dropped.

1. **The rest of the plan of 9 December, when you ask for it:** D (page translation by a translation engine, with the model checking doubtful sentences), then E (text in pictures, Japanese first). Neither is started.
2. **Forced colours and a virtual screen reader in the gates:** the same labels on every system, emulated forced colours with checks on focus rings and edges, and transcripts of what a screen reader would say, committed and compared. A pull request of its own.
3. **The design-system page republished** from what `main` then holds. What changed in the library since the page was made: the permission prompt's sixth kind (`language-model`) and its icon, the find bar and the omnibox as Signal Forms controls, the suggestion kind `tab`, `OriNotice`, `OriOpensToChoose`, the bookmark bar's own overflow, and the fixes to the download item, the clear-data dialog, auto-select, the tab's menu and `oriBytes`.
4. **Pull request B, five known limits:** the first five rows of the table in section 7.
5. **On this Mac:** the model put into your profile (the commands of section 2, then one start), and the clean-up of section 8.

## 6. Decisions

**Taken in pull request #2**, as I recommended and you allowed: 1, 2, 3, 4, 5, 9 and 10, and the MIT licence. Each is described in the pull request.

**Kept as they are:** the tests' model of 1.2 MB stays in the repository (6), and the numbers that pick a model stay (8): E4B from 13 GiB of memory, E2B from 7 GiB.

**Still open, and yours:**

- **7, `disclaim` for the AI host on a Mac.** In, on trial, until the check of section 3.
- **11, Greek and Hebrew keyboards.** A spike ended this one. Nothing tells Greek's key at Q from Programmer Dvorak's semicolon, and Chromium's layout map describes the first installed layout that types a to z, not the one in use. So the key matching stays as it is. What a person meets: on macOS nothing, since its Greek and Hebrew layouts type the Latin letter with Command. On Linux, Hebrew's Q and W reach their commands through the menu, and Greek's key at Q runs none. Windows is untried. Leave it, or tell me to look for another way.
- **12, six of Gemma 4's markers.** Open, and not settled in pull request #3: the plan settled them for the check of a translation, which went with D. What #3 did instead: the engine asks a model's own tokenizer before it answers with it, and loads no model whose turn markers are not control tokens, or whose tokenizer makes a marker of text that spells one. That look is a trial of a few spellings and no proof, and the six markers are as they were. The security review of #3 found one more gap of the kind: a vocabulary with a longer token that holds a marker and the text after it (`<|im_start|>user` and a line break) passes both looks. That is read in the library's source, not tried. Neither crosses a line while a page writes every role of its own conversation and the model is given no tool. Both are to be settled before the model does something for Oriel itself (`CLAUDE.md`), so before D.
- **Of decision 9, what was not built:** the engine library's build tools inside a package, and graphics cards on Linux and Windows. Both wait for the library's own fix (its issue 698).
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

## 8. Clean-up (all optional)

- [ ] `docker rmi mcr.microsoft.com/playwright:v1.65.2-noble` frees 3.63 GB. I keep the image while this work goes on: a local Linux run of the tests needs it, and fetching it again takes hours on your line. Its container (`oriel-linux-e2e`) and its volume (`oriel-linux-cache`) are mine, and I remove them at the end.
- [ ] The hand-over folder, `~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/`:
  - `pr1-description.md`, `pr1-notes.md` and `pictures/` are on GitHub now and can go.
  - `helper-branches.bundle` (1.1 MB) holds the 25 helper branches of the first build. Ten of them carry unfinished commits that exist nowhere else. Nothing in `main` needs it.
  - `models/gemma-4-E4B_q4_0-it.gguf` (5.2 GB): section 2. `models/heretic-igorls/` holds the Heretic build for pull request C (5.15 GB).
- [ ] `release/` and `dist/` are build output that git ignores. `npm run build` and `npm run package` make them again.

## 9. When you want more from me

- A change starts on a new branch from `main` and ends in a pull request into `main`. That is where CI runs, and the only way in.
- I open and edit pull requests through the Chrome on this Mac, where you are signed in to GitHub, when you allow it for a task: the `gh` login may read and push, and may not open or edit a pull request. To change that, give its fine-grained token "Pull requests: Read and write" for this repository.
