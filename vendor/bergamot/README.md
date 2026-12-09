# Bergamot, as Firefox ships it

The translation engine that Oriel runs in its engine view (`oriel://engines/`). These two files are Mozilla's,
not Oriel's: they are kept here exactly as they were fetched and are never edited by hand. The build copies
them into `dist/engines/` as they are.

| File | What it is | Bytes | Pin |
| --- | --- | --- | --- |
| `bergamot-translator.js` | The script that starts the engine. It defines `loadBergamot(Module)` | 100,187 | git blob `4cc89e7b56dfa6d33e9b85deea3fdb9c8c11cffa` |
| `bergamot-translator.wasm` | The engine itself, WebAssembly | 4,960,506 | SHA-256 `f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926` |

## Where they came from (fetched on 9 December 2026)

- **The script:** `toolkit/components/translations/bergamot-translator/bergamot-translator.js` in
  `https://github.com/mozilla-firefox/firefox`, branch `main`. It names itself `v0.6.0+eea6e5a8`. Its upstream
  is `https://github.com/mozilla/translations`.
- **The binary:** Mozilla's Remote Settings, collection `translations-wasm-v2`, the record of
  `bergamot-translator` version `4.0` (release `v0.6.0`, revision `1de4a085d3a7afb625c51a60aabb5ad298e4059f`).
  It is served packed with zstd from
  `https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-wasm-v2/a76f9efe-b185-4a7f-9c3b-5f5d216d12e6.zst`:
  1,211,955 bytes, SHA-256 `327fcfc7b7e9d95f6fa0844ebf899cfc05469872ef02d3aef5783182839a6255`. The file here
  is that one unpacked.

The script and the binary are a pair. The record of version `3.0` has a binary of the same size and another
hash, and does not go with this script.

## Licence

Mozilla Public License 2.0. The licence texts, of Bergamot and of the parts built into it, are in this folder
and are listed by `tools/licences.mjs`, which pins the binary by its SHA-256.

## Taking a newer one

Fetch both files again, as a pair, check them against Mozilla's record, change the pins here and in the
places that check them, and run every gate: the engine's page drives this build the way Firefox's own worker
does.
