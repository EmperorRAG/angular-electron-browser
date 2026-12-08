# Oriel: what is left for you

Written by Claude Code on 8 December 2026, after pull request #1 was merged. "I" is Claude and "you" are the owner. This file is your own checklist: it is not committed, and no build or gate reads it. Delete it when it is empty.

## Where things stand

- Pull request #1 is merged into `main` (merge commit `7a0c731`, 8 December, 15:36). `main` now holds the browser and the on-device model.
- `feat/browser` is deleted on GitHub and here. This clone is on `main`, level with GitHub, and this file is the only thing in it that git does not know.
- The files of `main` are exactly the files every local gate and CI passed on (`6106f23`).

The sections are in order of urgency. Only section 1 protects something today.

## 1. Make CI gate `main` (five minutes)

Today nothing stops a pull request with a red check from being merged, or a push straight to `main`. I could not set this: the token I work with is refused (403).

Open https://github.com/EmperorRAG/angular-electron-browser/settings/rules (the repository's **Settings**, then **Rules** and **Rulesets** in the left sidebar). There: **New ruleset**, then **New branch ruleset**.

- [ ] **Ruleset name**: `main`. **Enforcement status**: `Active` (it starts as `Disabled`, and a disabled ruleset does nothing).
- [ ] **Target branches**: **Add a target**, then the default branch.
- [ ] Leave **Restrict deletions** and **Block force pushes** on. They are on in a new ruleset.
- [ ] Switch on **Require a pull request before merging**, with 0 required approvals: you cannot approve your own pull request.
- [ ] Switch on **Require status checks to pass**, and add these three checks by their exact names:
  - `Build, checks and unit tests`
  - `End to end (ubuntu-24.04)`
  - `End to end (macos-26)`
- [ ] Leave the bypass list empty, then **Create**.

Two checks to leave out, and one choice:

- `Mermaid Diagram Sync Assistant` comes from an app on your account, not from this repository's workflow.
- `End to end (windows, may fail)` reports without gating. It has passed in every run since the first. Making it gate takes a change to `.github/workflows/ci.yml` as well (its `continue-on-error: true` and the "may fail" in its name), and then its new name in the ruleset. Ask me for that change when you want it.
- "Require branches to be up to date before merging" is yours to choose. With one person working it changes little.

To see that it took: the next pull request shows "Required" beside the three checks.

- [ ] Optional, under **Settings**, **General**: "Automatically delete head branches", so that a merged branch goes by itself.

## 2. On pull request #1 (optional, still possible after the merge)

- [ ] Add the four pictures to the description. Each shows one surface in the four themes. This opens their folder in Finder, and from there you drag them into GitHub's editor:

  ```bash
  open ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/pictures
  ```

- [ ] Post the notes as a comment: every review finding with what became of it, and the notes of the twelve spikes. They fit one comment (58,257 characters of GitHub's 65,536). This puts them on the clipboard:

  ```bash
  pbcopy < ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/pr1-notes.md
  ```

## 3. Try it

- [ ] **Run the browser.** `npm start` runs it from the sources and rebuilds as you edit. A packaged app made from these same files is already there: `open release/Oriel-darwin-arm64/Oriel.app`. Both use the same profile, `~/Library/Application Support/Oriel`, which does not exist yet: everything I ran used throwaway profiles.
- [ ] **Try the model without downloading 5.2 GB again.** The Gemma 4 E4B file I tested with is still on this Mac, and its SHA-256 is the pinned one. With Oriel closed, put it in place as a download that stopped 2 MiB before its end:

  ```bash
  mkdir -p ~/Library/Application\ Support/Oriel/oriel/models
  cp -c ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/models/gemma-4-E4B_q4_0-it.gguf \
        ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B_q4_0-it.gguf.part
  truncate -s 5152844128 ~/Library/Application\ Support/Oriel/oriel/models/gemma-4-E4B_q4_0-it.gguf.part
  ```

  Then start Oriel and open Settings (Cmd+,). Under "On-device AI" the model reads "Download stopped." Press **Continue**: Oriel fetches the last 2 MiB from Hugging Face and checks the whole file, which took under ten seconds here. Then switch on "Let sites use an AI model on this computer", open `https://chrome.dev/web-ai-demos/prompt-api-playground/` and press **Allow** when Oriel asks.

  Why cut it short: this is the route I tested. A whole file under the `.part` name is untried. The copy is a clone, so it takes no extra space on the disk.

- [ ] **Or delete the file** if you will not use it. This frees 5.2 GB:

  ```bash
  rm ~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/models/gemma-4-E4B_q4_0-it.gguf
  ```

- [ ] **Check the editor.** In VS Code, open `projects/browser/src/app/app.html` before any other file of the window UI, hover a binding and ask for a completion. Both should answer. If they do not: Command Palette, "Angular: Restart Angular Language server". I proved this against the language server itself, and only you can see it in the editor.

## 4. Before a release

- [ ] **A screen-reader pass**, with VoiceOver on macOS and NVDA on Windows: the shell, Oriel's five pages, the questions (permission, sign-in, another app's link), the menus and the three error states. `design-system/accessibility.md` asks for one per release, and the automated gates cannot stand in for it.
- [ ] **Republish the design-system page** (https://claude.ai/artifact/2k1uYWCsPq6ePPWDvg2XZN). Run `npm run bundle`, then give Claude the rebuilt files in `dist/design-system/` and the changed docs, as `README.md` describes. What changed in the library:
  - `OriPermissionKind` has a sixth member, `'language-model'`, with the text "Use the AI model on this computer" and the icon `neurology`.
  - A tab moved from the keyboard (Ctrl+Shift+PageUp or PageDown) keeps the focus.
  - `design-system/components/PermissionPrompt/README.md` still lists five kinds. It is copied from the page, so I left it: bring it up to date on the page.
- [ ] **What only a person can check.** No test of mine covers these:
  - Windows by hand. CI builds, tests and packages there, and nobody has used it.
  - A downloaded program opened on macOS shows the Gatekeeper question, and on Windows the "from the internet" warning. Oriel writes the mark for both; I did not see either question.
  - Forced colours (a Windows contrast theme).
  - The shortcuts on a real keyboard that is not a US one: new tab, close tab and Quit, and Settings (Cmd+,), which a Dvorak keyboard has on the W key.
- [ ] **For a signed release:** a signing identity and notarisation. Ask me for the rest once you have the identity: the engine's native files signed before the list of their hashes is written, the cookie-encryption fuse switched on, and a review of the third-party notices. Decision 4 belongs here too.

## 5. Twelve decisions

None blocks anything. The full text of each is in the description of pull request #1, under "Decisions for you".

1. **A notice when a page takes the full screen.** Oriel shows none yet. I would shrink the UI view to the notice's own rectangle and let the notice leave at the next key or pointer press. That is untried.
2. **Should main ask before a risky download opens?** Today only the window UI asks. I lean to a native dialog from main for risky file types.
3. **Signal Forms for the find field and the address field** (`OriFindBar`, `OriOmnibox`). I would do it with the next change to the library: it is your own rule, and it needs a republish.
4. **The placeholders:** the application id `dev.oriel.browser` and Electron's default icon. Both are yours to supply: an id under a domain you own, and an icon.
5. **A page opened from a file can have a permission remembered for every file on the computer.** I would ask every time for a local file and remember nothing. It is a few lines in `electron/main/permissions/permissions.ts`.
6. **The tests' model of 1.2 MB is in this public repository** (`e2e/fixtures/models/`). Its weights are MIT-licensed; the conversion's repository states no licence. I would keep it. Taking it out of the files is an ordinary pull request. Taking it out of the history now means rewriting `main`.
7. **`disclaim: true` for the AI host on a Mac**, so that native code gone wrong cannot use the camera or microphone you allowed Oriel. I would try it: one line in `electron/main/ai/host-options.ts`, then a test by hand with Oriel started from a folder macOS protects.
8. **Which computers get which model:** E4B from 13 GiB of memory, E2B from 7 GiB, none below, and 8,192 tokens of context. I would keep the numbers until someone tries a computer near either line. They are in `electron/main/ai/catalogue.ts`.
9. **A page that shows the licences, the library's build tools inside the package, and graphics cards on Linux and Windows.** I would make the licences page before a release. The other two wait, the graphics cards for the library's own fix (its issue 698).
10. **"Switch to this tab" among the address bar's suggestions.** With the next change to the library: it needs a new suggestion kind and a republish.
11. **On a Greek or a Hebrew keyboard, Cmd+Q (and on Hebrew Cmd+W) reach the page before Oriel.** Leave it, or let me try reading the keyboard's layout in the window UI. That is untried.
12. **A page can write six of Gemma 4's markers.** That is harmless today, and there is nothing to do now. It must be settled before the model is given a tool, or does something for Oriel itself. `CLAUDE.md` says so.

One more, which is not in the description: the repository is public and states no licence for Oriel's own code (`README.md` lists only those of the parts it uses). By default that lets nobody else use or copy it. If you mean it to be open source, it needs a `LICENSE` file.

## 6. Your own planned features

- [ ] **A model the person chooses.** It changes a rule of the architecture (only a model whose hash is pinned in the catalogue, or listed inside the package, is loaded), so plan it with me first. What I would hold to: the file dialog and the path stay in main, the file's header is read in TypeScript and held to known architectures before the engine sees it, and the person is warned. A model file is read by C++ outside the sandbox, which is the largest risk left.
- [ ] **The Heretic build.** Oriel needs no change for it: put the `.gguf` file, a `models.json`, and `LICENSE` and `NOTICE` in a folder, then `npm run package -- --models <folder>`. `tools/README.md` has the format under "Models that come with the package". Gemma's licence (Apache 2.0) lets you ship a changed model if you include the licence, say prominently that the files were changed (section 4), and use the name "Gemma" only to say where it came from (section 6).

## 7. Clean-up (all optional)

- [ ] `docker rmi mcr.microsoft.com/playwright:v1.65.2-noble` frees 3.63 GB. I kept the image on purpose: it is what a local Linux run of the end-to-end tests needs, and fetching it again takes long on your line. Its container is removed.
- [ ] The hand-over folder, `~/.claude/projects/-Users-mjb-Projects-angular-electron-browser/handover/`:
  - `pr1-description.md` is on GitHub now and can go.
  - `pr1-notes.md` and `pictures/` can go once you have posted them, or decided not to.
  - `helper-branches.bundle` (1.1 MB) holds the 25 helper branches I deleted here. Ten of them carry unfinished commits that exist nowhere else. Nothing in `main` needs it. To look inside: `git bundle list-heads <file>`.
  - `models/gemma-4-E4B_q4_0-it.gguf` (5.2 GB): section 3.
- [ ] `release/` (285 MB) and `dist/` (41 MB) are build output that git ignores. `npm run build` and `npm run package` make them again.

## 8. When you want more from me

- A change now starts on a new branch from `main` and ends in a pull request into `main`. That is where CI runs, and with section 1 done it is the only way in.
- [ ] Optional: let the `gh` login open and edit pull requests. Its fine-grained token lacks "Pull requests: Read and write" for this repository, so this time you opened the pull request and pasted my text. With the permission I open it and keep its description current.
- What I would take up first: decisions 5 and 7, which are small, then the Windows job as a gate. After those, the faults listed in the description of pull request #1 under "The design system" ("Found while building on it") and "Known limits".
