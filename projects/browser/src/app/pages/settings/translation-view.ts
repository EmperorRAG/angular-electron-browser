/**
 * The Translation section of the Settings page as it is drawn and said, from the `languages` slice: its two
 * lists, the languages and the picture readers ("Text in pictures"), what each row says, its button, the news a
 * change of a row is, and the words of the question Remove asks. Pure: the component draws what this returns.
 */
import type {
  InvokeChannel,
  LanguageFailure,
  LanguageFiles,
  LanguagePair,
  LanguagesState,
  PictureReader,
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

/** The requests about the files of one language's picture reader, which each name the language by its code. */
export type ReaderChannel = Extract<InvokeChannel, `readers:${string}`>;

/**
 * A button about a set of files: its words, its name with the language's (the words alone are the same in every
 * row), what it asks the main process for, and what a notice says when the main process refuses.
 */
export interface FilesAction<Channel extends InvokeChannel = LanguageChannel | ReaderChannel> {
  readonly label: string;
  readonly name: (language: string) => string;
  readonly channel: Channel;
  readonly refused: (language: string) => string;
}

/** The buttons about the languages' files. Remove asks first. */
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
} as const satisfies Readonly<Record<string, FilesAction<LanguageChannel>>>;

/** Which button a row of either list shows: the same three in both. */
export type LanguageActionId = keyof typeof LANGUAGE_ACTIONS;

/**
 * The buttons about the picture readers' files: the languages' words, named for the language's picture reader,
 * so that a button of this list is not taken for the language's own. Remove asks first.
 */
export const READER_ACTIONS = {
  download: {
    label: 'Download',
    name: (language: string) => `Download the picture reader for ${language}`,
    channel: 'readers:download',
    refused: () => 'The download did not start. Try again.',
  },
  cancel: {
    label: 'Cancel',
    name: (language: string) => `Cancel download of the picture reader for ${language}`,
    channel: 'readers:cancel',
    refused: () => 'The download did not stop. Try again.',
  },
  remove: {
    label: 'Remove',
    name: (language: string) => `Remove the picture reader for ${language}`,
    channel: 'readers:remove',
    refused: (language: string) => `The picture reader for ${language} was not removed. Try again.`,
  },
} as const satisfies Readonly<Record<LanguageActionId, FilesAction<ReaderChannel>>>;

/** Either list's buttons. */
export type FilesActions = Readonly<Record<LanguageActionId, FilesAction>>;

/** What a private window says in place of the buttons. */
export const PRIVATE_NOTE = 'Languages cannot be changed from a private window.';
/** What another window says in place of the buttons: Oriel keeps nothing on disk in this run. */
export const UNSAVED_NOTE =
  'Languages cannot be changed now. Oriel cannot save files on this computer.';

/** What the list of picture readers is for, under its name. */
export const READERS_HINT =
  'Oriel reads text in pictures with models on this computer. It needs the language’s own files as well.';

/**
 * Why the languages cannot be changed from this window, in place of their buttons, or `null` where they can. The
 * main process says only whether they can (`canChange`); the window says whether it is a private one. It is said
 * once, for both lists: the picture readers are fetched and removed by the same rule.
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
  refused: 'The server would not give the files.',
  gone: 'The server no longer offers the files.',
  mismatch: 'The files that arrived were not the right ones, so they were deleted.',
  space: 'The disk has too little free space for the files.',
  disk: 'The files could not be saved.',
};

/** What a language's files and its picture reader's have in common: the language, the size, where they stand. */
type Files = Pick<PictureReader, 'from' | 'sizeBytes' | 'files'>;

/** One row of either list as the section shows it: a language's files, or its picture reader's. */
export interface FilesView {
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
}

/** One language as the section shows it. */
export interface LanguageView extends FilesView {
  /** "Always translate" is set for it in the main process. */
  readonly always: boolean;
}

/** One language's picture reader as the section shows it, under the language's name. */
export type ReaderView = FilesView;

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

/** One row of either list. `canChange`: this window may fetch and remove files. */
function filesView(entry: Files, canChange: boolean, name: LanguageName, bytes: Bytes): FilesView {
  const { files } = entry;
  return {
    from: entry.from,
    name: name(entry.from),
    size: bytes(entry.sizeBytes),
    state: stateOf(files, entry.sizeBytes),
    reason: files.kind === 'failed' ? FAILURES[files.reason] : null,
    actions: canChange ? [actionOf(files)] : [],
  };
}

/** One language as the section shows it. `canChange`: this window may fetch, remove and change "always". */
export function languageView(
  pair: LanguagePair,
  canChange: boolean,
  name: LanguageName,
  bytes: Bytes,
): LanguageView {
  return { ...filesView(pair, canChange, name, bytes), always: pair.always };
}

/** Every language of the slice, in the main process's order. */
export function languagesView(
  { pairs, canChange }: LanguagesState,
  name: LanguageName,
  bytes: Bytes,
): readonly LanguageView[] {
  return pairs.map((pair) => languageView(pair, canChange, name, bytes));
}

/**
 * One language's picture reader as the section shows it: in the languages' words, since its files are fetched
 * and kept as theirs are. `canChange`: this window may fetch and remove them.
 */
export function readerView(
  reader: PictureReader,
  canChange: boolean,
  name: LanguageName,
  bytes: Bytes,
): ReaderView {
  return filesView(reader, canChange, name, bytes);
}

/** Every picture reader of the slice, in the main process's order. */
export function readersView(
  { readers, canChange }: LanguagesState,
  name: LanguageName,
  bytes: Bytes,
): readonly ReaderView[] {
  return readers.map((reader) => readerView(reader, canChange, name, bytes));
}

/** Where a language's files stand, as a word or two: a change of it is news. A download that moves on is not. */
function phaseOf(files: LanguageFiles): string {
  return files.kind === 'failed' ? `failed ${files.reason}` : files.kind;
}

/** The rows of a list and where the files of each stand. */
function phasesOf(entries: readonly Files[]): string {
  return entries.map(({ from, files }) => `${from} ${phaseOf(files)}`).join('|');
}

/** The languages and where the files of each stand: two slices that say the same are one moment. */
export function languagesPhase({ pairs }: LanguagesState): string {
  return phasesOf(pairs);
}

/** The picture readers and where the files of each stand: two slices that say the same are one moment. */
export function readersPhase({ readers }: LanguagesState): string {
  return phasesOf(readers);
}

/** What is said when one row's files change, as headlines; a failure is followed by why. */
interface NewsWords {
  readonly downloading: string;
  readonly ready: string;
  readonly failed: string;
  readonly stopped: string;
  readonly removed: string;
}

/** The news of a language's files. */
const languageNews = (language: string): NewsWords => ({
  downloading: `Downloading ${language}`,
  ready: `${language} is on this computer`,
  failed: `Download of ${language} failed.`,
  stopped: `Download of ${language} stopped`,
  removed: `${language} removed from this computer`,
});

/** The news of a language's picture reader. */
const readerNews = (language: string): NewsWords => ({
  downloading: `Downloading the picture reader for ${language}`,
  ready: `The picture reader for ${language} is on this computer`,
  failed: `Download of the picture reader for ${language} failed.`,
  stopped: `Download of the picture reader for ${language} stopped`,
  removed: `The picture reader for ${language} was removed from this computer`,
});

/** The news of a row whose files went from `was` to `now`. */
function changeNews(words: NewsWords, was: LanguageFiles, now: LanguageFiles): string {
  if (phaseOf(was) === phaseOf(now)) {
    return '';
  }
  switch (now.kind) {
    case 'downloading':
      return words.downloading;
    case 'ready':
      return words.ready;
    case 'failed':
      return `${words.failed} ${FAILURES[now.reason]}`;
    case 'absent':
      if (was.kind === 'downloading') {
        return words.stopped;
      }
      return was.kind === 'ready' ? words.removed : '';
  }
}

/** Ends a piece of news as a sentence, to stand among others. */
const sentence = (news: string): string => (news.endsWith('.') ? news : `${news}.`);

/** What to say when the rows of a list go from `before` to `now`: each change once, as sentences if several. */
function listNews(
  before: readonly Files[],
  now: readonly Files[],
  words: (from: string) => NewsWords,
): string {
  const earlier = new Map(before.map(({ from, files }) => [from, files]));
  const said = now
    .map(({ from, files }) => {
      const was = earlier.get(from);
      return was ? changeNews(words(from), was, files) : '';
    })
    .filter(Boolean);
  return said.length > 1 ? said.map(sentence).join(' ') : (said[0] ?? '');
}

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
  return listNews(before.pairs, now.pairs, (from) => languageNews(name(from)));
}

/** What to say when the picture readers go from `before` to `now`: as the languages, each named as a reader. */
export function readersNews(
  before: LanguagesState,
  now: LanguagesState,
  name: LanguageName,
): string {
  return listNews(before.readers, now.readers, (from) => readerNews(name(from)));
}

/** The question Remove asks about a language: what it deletes, and how much. */
export function removeQuestion({ name, size }: LanguageView): ConfirmRequest {
  return {
    title: `Remove ${name}?`,
    message: `This deletes the files for translating from ${name} (${size}) from this computer. You can download them again.`,
    confirm: 'Remove',
    destructive: true,
  };
}

/** The question Remove asks about a picture reader: what it deletes, and how much. */
export function readerRemoveQuestion({ name, size }: ReaderView): ConfirmRequest {
  return {
    title: `Remove the picture reader for ${name}?`,
    message: `This deletes the files for reading ${name} text in pictures (${size}) from this computer. You can download them again.`,
    confirm: 'Remove',
    destructive: true,
  };
}

/** What a notice says when the main process did not change "Always translate". */
export const alwaysRefused = (language: string): string =>
  `“Always translate ${language}” was not changed. Try again.`;
