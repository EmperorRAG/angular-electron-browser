/**
 * The languages of the Translation section of the Settings page as they are drawn and said, from the `languages`
 * slice: what each row says, its button, the news a change of a row is, and the words of the question Remove
 * asks. Pure: the component draws what this returns.
 */
import type {
  InvokeChannel,
  LanguageFailure,
  LanguageFiles,
  LanguagePair,
  LanguagesState,
} from '@oriel/contract';
import type { ConfirmRequest } from '../../shared/confirm';
import type { Bytes } from './ai-view';

/** A language's name for people, from its code: `de` gives "German". */
export type LanguageName = (code: string) => string;

/** The requests about one language's files, which each name it by its code. */
export type LanguageChannel = Exclude<
  Extract<InvokeChannel, `languages:${string}`>,
  'languages:always'
>;

/**
 * Each button: its words, its name with the language's (the words alone are the same in every row), what it
 * asks the main process for, and what a notice says when the main process refuses. Remove asks first.
 */
export const LANGUAGE_ACTIONS = {
  download: {
    label: 'Download',
    name: (language: string) => `Download ${language}`,
    channel: 'languages:download',
    refused: () => 'The download did not start. Try again.',
  },
  cancel: {
    label: 'Cancel',
    name: (language: string) => `Cancel download of ${language}`,
    channel: 'languages:cancel',
    refused: () => 'The download did not stop. Try again.',
  },
  remove: {
    label: 'Remove',
    name: (language: string) => `Remove ${language}`,
    channel: 'languages:remove',
    refused: (language: string) => `${language} was not removed. Try again.`,
  },
} as const satisfies Readonly<
  Record<
    string,
    {
      readonly label: string;
      readonly name: (language: string) => string;
      readonly channel: LanguageChannel;
      readonly refused: (language: string) => string;
    }
  >
>;

export type LanguageActionId = keyof typeof LANGUAGE_ACTIONS;

/** What a private window says in place of the buttons. */
export const PRIVATE_NOTE = 'Languages cannot be changed from a private window.';
/** What another window says in place of the buttons: Oriel keeps nothing on disk in this run. */
export const UNSAVED_NOTE =
  'Languages cannot be changed now. Oriel cannot save files on this computer.';

/**
 * Why the languages cannot be changed from this window, in place of the buttons, or `null` where they can. The
 * main process says only whether they can (`canChange`); the window says whether it is a private one.
 */
export function lockedNote(canChange: boolean, isPrivate: boolean): string | null {
  if (canChange) {
    return null;
  }
  return isPrivate ? PRIVATE_NOTE : UNSAVED_NOTE;
}

/** "Always translate" for each language, by its code, as the main process holds it: the model of a form. */
export type AlwaysChoices = Readonly<Record<string, boolean>>;

export function alwaysChoices({ pairs }: LanguagesState): AlwaysChoices {
  return Object.fromEntries(pairs.map(({ from, always }) => [from, always]));
}

/** Two sets of choices that say the same for the same languages. */
export function sameChoices(a: AlwaysChoices, b: AlwaysChoices): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** Why a download failed, said after "Download failed", in the words of the on-device AI section. */
const FAILURES: Readonly<Record<LanguageFailure, string>> = {
  network: 'The connection was lost.',
  mismatch: 'The files that arrived were not the right ones, so they were deleted.',
  space: 'The disk has too little free space for the files.',
  disk: 'The files could not be saved.',
};

/** One language as the section shows it. */
export interface LanguageView {
  /** The language's code, which the requests name it by. */
  readonly from: string;
  /** "German". */
  readonly name: string;
  /** What Download fetches, as the Downloads page writes sizes: "24 MB". */
  readonly size: string;
  /** Where its files stand, in a few words: "On this computer". */
  readonly state: string;
  /** Why a download failed, in a sentence, or `null`. */
  readonly reason: string | null;
  /**
   * The row's button: one, or none where languages cannot be changed. A button that does something else is
   * another button, so that focus moves to it and it is announced.
   */
  readonly actions: readonly LanguageActionId[];
  /** "Always translate" is set for it in the main process. */
  readonly always: boolean;
}

/** How much of the language's files has arrived, in whole per cent: 100 only once all of it has. */
export function percentOf(received: number, size: number): number {
  return size > 0 ? Math.min(100, Math.max(0, Math.floor((received / size) * 100))) : 0;
}

/** Where a language's files stand, in a few words. */
function stateOf(files: LanguageFiles, size: number): string {
  switch (files.kind) {
    case 'absent':
      return 'Not downloaded';
    case 'downloading':
      return `Downloading, ${percentOf(files.receivedBytes, size)}%`;
    case 'ready':
      return 'On this computer';
    case 'failed':
      return 'Download failed';
  }
}

/** The button a language's files call for. */
function actionOf(files: LanguageFiles): LanguageActionId {
  switch (files.kind) {
    case 'absent':
    case 'failed':
      return 'download';
    case 'downloading':
      return 'cancel';
    case 'ready':
      return 'remove';
  }
}

/** One language as the section shows it. `canChange`: this window may fetch, remove and change "always". */
export function languageView(
  pair: LanguagePair,
  canChange: boolean,
  name: LanguageName,
  bytes: Bytes,
): LanguageView {
  const { files } = pair;
  return {
    from: pair.from,
    name: name(pair.from),
    size: bytes(pair.sizeBytes),
    state: stateOf(files, pair.sizeBytes),
    reason: files.kind === 'failed' ? FAILURES[files.reason] : null,
    actions: canChange ? [actionOf(files)] : [],
    always: pair.always,
  };
}

/** Every language of the slice, in the main process's order. */
export function languagesView(
  { pairs, canChange }: LanguagesState,
  name: LanguageName,
  bytes: Bytes,
): readonly LanguageView[] {
  return pairs.map((pair) => languageView(pair, canChange, name, bytes));
}

/** Where a language's files stand, as a word or two: a change of it is news. A download that moves on is not. */
function phaseOf(files: LanguageFiles): string {
  return files.kind === 'failed' ? `failed ${files.reason}` : files.kind;
}

/** The languages and where the files of each stand: two slices that say the same are one moment. */
export function languagesPhase({ pairs }: LanguagesState): string {
  return pairs.map(({ from, files }) => `${from} ${phaseOf(files)}`).join('|');
}

/** The news of a language whose files went from `was` to `now`. */
function changeNews(language: string, was: LanguageFiles, now: LanguageFiles): string {
  if (phaseOf(was) === phaseOf(now)) {
    return '';
  }
  switch (now.kind) {
    case 'downloading':
      return `Downloading ${language}`;
    case 'ready':
      return `${language} is on this computer`;
    case 'failed':
      return `Download of ${language} failed. ${FAILURES[now.reason]}`;
    case 'absent':
      if (was.kind === 'downloading') {
        return `Download of ${language} stopped`;
      }
      return was.kind === 'ready' ? `${language} removed from this computer` : '';
  }
}

/** Ends a piece of news as a sentence, to stand among others. */
const sentence = (news: string): string => (news.endsWith('.') ? news : `${news}.`);

/**
 * What to say when the languages go from `before` to `now`, once, politely: a download that started, stopped,
 * failed (and why) or finished, and files that were removed. Never how far a download has got: that is on the
 * page, and said at every change it would drown everything else.
 */
export function languagesNews(
  before: LanguagesState,
  now: LanguagesState,
  name: LanguageName,
): string {
  const earlier = new Map(before.pairs.map(({ from, files }) => [from, files]));
  const said = now.pairs
    .map(({ from, files }) => {
      const was = earlier.get(from);
      return was ? changeNews(name(from), was, files) : '';
    })
    .filter(Boolean);
  return said.length > 1 ? said.map(sentence).join(' ') : (said[0] ?? '');
}

/** The question Remove asks: what it deletes, and how much. */
export function removeQuestion({ name, size }: LanguageView): ConfirmRequest {
  return {
    title: `Remove ${name}?`,
    message: `This deletes the files for translating from ${name} (${size}) from this computer. You can download them again.`,
    confirm: 'Remove',
    destructive: true,
  };
}

/** What a notice says when the main process did not change "Always translate". */
export const alwaysRefused = (language: string): string =>
  `“Always translate ${language}” was not changed. Try again.`;
