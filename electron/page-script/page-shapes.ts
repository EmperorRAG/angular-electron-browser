/**
 * What the page script and the main process say to each other, and the limits both keep. The two share this
 * file, and it imports nothing: the script is built for a page, and main reads every answer through a guard of
 * its own (`electron/main/translation/page-answers.ts`), because a page can change what a script in it sees.
 */

/** The isolated world of a tab's main frame that the script runs in. */
export const PAGE_WORLD = 1999;

export const PAGE_LIMITS = {
  /** A call to the page may take this long. */
  callMs: 5_000,
  /** The language as the document declares it. */
  langLength: 35,
  /** The sample of shown text that the language is told from. */
  sampleLength: 2_000,
  /** What one `collect` gives at most. */
  unitsACall: 60,
  charsACall: 24_000,
  /** What one document gives at most: past that it is translated in part. */
  unitsADocument: 3_000,
  charsADocument: 600_000,
  /** A unit with more inline elements or more texts than this is given text by text. */
  elementsAUnit: 8,
  textsAUnit: 12,
  /** The texts of one unit together. A longer text is left as it is, and the page counts as read in part. */
  charsAUnit: 4_000,
} as const;

/** What `probe` says of a document. */
export interface Probe {
  /** The document had no script yet, and has taken this token. */
  readonly fresh: boolean;
  /** `<html lang>`, or else the content-language meta. */
  readonly lang: string;
  /** Shown text from the top of the page. */
  readonly sample: string;
}

/** A text node's text. Or a number: `n` opens inline element `n` of the unit, `-n` closes it. */
export type Part = string | number;

/** The texts between two block boundaries, in document order. */
export interface Unit {
  readonly id: number;
  readonly parts: readonly Part[];
}

export interface Collected {
  readonly units: readonly Unit[];
  /** The walk has reached the document's end, or its limit. */
  readonly done: boolean;
  /** The document is longer than Oriel reads. */
  readonly partial: boolean;
}

/** One text for each text of the unit, in its order. */
export interface Write {
  readonly id: number;
  readonly texts: readonly string[];
}

export interface Applied {
  /** Units written. */
  readonly written: number;
  /** Units the page had changed since they were read, which were left alone. */
  readonly lost: number;
}
