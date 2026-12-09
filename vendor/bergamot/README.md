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

## The parts and their texts

What the binary is compiled from, as `inference/` of `mozilla/translations` at revision `1de4a085` builds it for
WebAssembly (its CMake files, and the source paths and type names the binary holds), and Emscripten's runtime in
the script. Each text is in `licences/`, taken on 9 December 2026 from the part's own repository at the commit
that revision pins. `translations` stands for `https://github.com/mozilla/translations` at `1de4a085d3a7`,
`marian` for its `inference/marian-fork/src/3rd_party`, and `emscripten` for
`https://github.com/emscripten-core/emscripten` at `3.1.8` (`3ff7eff373d3`), the version its build script names.

| Part | Licence | Its text, from |
| --- | --- | --- |
| Bergamot | MPL-2.0 | `translations`: `LICENSE` |
| Marian | MIT | `translations`: `inference/marian-fork/LICENSE.md` |
| SentencePiece | Apache-2.0 | `browsermt/sentencepiece` at `ae41b7740d70`: `LICENSE` |
| Protocol Buffers (lite) | BSD-3-Clause | `browsermt/sentencepiece` at `ae41b7740d70`: `third_party/protobuf-lite/LICENSE` |
| Abseil | Apache-2.0 | `browsermt/sentencepiece` at `ae41b7740d70`: `third_party/absl/LICENSE` |
| Darts-clone | BSD-3-Clause | `browsermt/sentencepiece` at `ae41b7740d70`: `third_party/darts_clone/LICENSE` |
| intgemm | MIT | `kpu/intgemm` at `f7401513da71`: `LICENSE` |
| ONNX.js | MIT | `browsermt/onnxjs` at `924924b08e95`: `LICENSE` |
| Eigen | MPL-2.0 | `abhi-agg/eigen-git-mirror` at `fff37f4ca039`: `COPYING.README`, `.MPL2`, `.BSD`, `.MINPACK` |
| yaml-cpp | MIT | `marian`: `yaml-cpp/LICENSE` |
| CLI11 | BSD-3-Clause | `marian`: `CLI/LICENSE` |
| spdlog | MIT | `marian`: `spdlog/LICENSE` |
| fmt | BSD-2-Clause | `marian`: the comment at the head of `spdlog/include/spdlog/fmt/bundled/format.h` |
| cnpy | MIT | `marian`: `cnpy/LICENSE` |
| PHF | MIT | `marian`: `phf/LICENSE` |
| Pathie | BSD-2-Clause | `marian`: `pathie-cpp/LICENSE` |
| half_float | BSD-3-Clause | `marian`: the comment at the head of `half_float/umHalf.h` |
| sse_mathfun | Zlib | `marian`: the comment at the head of `sse_mathfun.h` |
| Emscripten | MIT OR NCSA | `emscripten`: `LICENSE` |
| libc++ | Apache-2.0 WITH LLVM-exception | `emscripten`: `system/lib/libcxx/LICENSE.TXT` |
| libc++abi | Apache-2.0 WITH LLVM-exception | `emscripten`: `system/lib/libcxxabi/LICENSE.TXT` |
| compiler-rt | Apache-2.0 WITH LLVM-exception | `emscripten`: `system/lib/compiler-rt/LICENSE.TXT` |
| musl | MIT | `emscripten`: `system/lib/libc/musl/COPYRIGHT` |

The language files are not in this folder and not in the package: they are fetched from Mozilla when a person
asks, and are listed with their notice (`tools/notices/bergamot-language-files.txt`) under MPL-2.0. Whether
these notices are complete for a release is a person's check.

## Taking a newer one

Fetch both files again, as a pair, check them against Mozilla's record, change the pins here and in the
places that check them, and run every gate: the engine's page drives this build the way Firefox's own worker
does.
