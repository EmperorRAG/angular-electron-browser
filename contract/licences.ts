/**
 * What the licences page shows (`oriel://licences`): everything Oriel is made of and ships with, and the licence
 * each part comes under. The build writes the list, the main process reads it as it would a stranger's file,
 * and hands it to the window UI in these shapes. Every text is plain text: the UI makes no markup from it.
 */

/** The groups of the list, in the order the page shows them. The page has the words for each. */
export const LICENCE_GROUPS = [
  /** Oriel's own code. */
  'oriel',
  /** What runs Oriel: Electron, and with it Chromium and Node.js. */
  'platform',
  /** What is built into the window UI: Angular, its Material components and what they bring. */
  'ui',
  /** The fonts and the icons. */
  'design',
  /** What runs the language model: llama.cpp, the library around it and the packages that library needs. */
  'engine',
  /** The language model itself, or the models that came with this Oriel. */
  'model',
  /**
   * What translates pages and the text in pictures: Bergamot, the parts it is built from and the language files
   * it is given, then ONNX Runtime and the picture readers' files.
   */
  'translation',
] as const;
export type LicenceGroupId = (typeof LICENCE_GROUPS)[number];

/** One part, as the list names it. */
export interface LicenceEntry {
  /** Names the part in `licences:text`. Unique in the list, and nothing the page shows. */
  readonly id: string;
  /** The part's name as its makers give it: `@angular/core`, `Electron`, `Roboto Flex`. */
  readonly name: string;
  /** `''` for a part that has none (a font, a model). */
  readonly version: string;
  /** The licence's name, an SPDX expression where the part gives one: `MIT`, `Apache-2.0`. */
  readonly licence: string;
}

export interface LicenceGroup {
  readonly id: LicenceGroupId;
  readonly entries: readonly LicenceEntry[];
}

/** The answer to `licences:list`. */
export interface LicenceList {
  /** In the order of `LICENCE_GROUPS`. A group with nothing in it is left out. */
  readonly groups: readonly LicenceGroup[];
  /** Chromium's own credits are there to be opened (`licences:credits`). */
  readonly credits: boolean;
}

/** The longest text `licences:text` answers with, in UTF-16 units. A longer one is not a licence of this list. */
export const MAX_LICENCE_TEXT_LENGTH = 512 * 1024;
