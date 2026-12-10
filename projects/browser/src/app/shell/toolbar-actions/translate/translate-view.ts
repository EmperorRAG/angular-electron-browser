import type {
  LanguageFiles,
  LanguagePair,
  LanguagesState,
  PictureReader,
  PicturesPhase,
  TabPictures,
  TabTranslation,
  TranslationPhase,
} from '@oriel/contract';
import { languageName } from '../../../shared/language-name';

const COUNT = new Intl.NumberFormat('en');
const PLURALS = new Intl.PluralRules('en');

/** What a button of the popup asks the main process for. Each request answers nothing. */
export type TranslateRequest =
  | { readonly channel: 'translation:translate'; readonly arg: { id: string; from: string } }
  | { readonly channel: 'translation:show-original'; readonly arg: { id: string } }
  | { readonly channel: 'languages:cancel'; readonly arg: { from: string } }
  | { readonly channel: 'pictures:translate'; readonly arg: { id: string; from: string } }
  | { readonly channel: 'readers:cancel'; readonly arg: { from: string } };

export interface TranslateButton {
  /** Its words, which are its name. */
  readonly label: string;
  readonly request: TranslateRequest;
  /** Material's look: `filled` for what the popup is there for, `outlined` for a choice, `text` for Cancel. */
  readonly look: 'filled' | 'outlined' | 'text';
}

/** The download that comes before a translation, as its progress bar shows it. */
export interface TranslateProgress {
  readonly label: string;
  /** 0 to 100. */
  readonly percent: number;
  readonly valueText: string;
}

/** The popup's part for the text in the page's pictures, under the part for the page's own text. */
export interface PicturesView {
  /** Sentences, one paragraph each. */
  readonly lines: readonly string[];
  readonly progress: TranslateProgress | null;
  readonly buttons: readonly TranslateButton[];
}

/** The popup of the toolbar's Translate action, as it is drawn for one state of the active tab. */
export interface TranslateView {
  /** Sentences, one paragraph each. */
  readonly lines: readonly string[];
  readonly progress: TranslateProgress | null;
  readonly buttons: readonly TranslateButton[];
  /** "Always translate German", or `null` where the checkbox does not show. */
  readonly always: { readonly from: string; readonly label: string } | null;
  /** The part for the pictures, or `null` where Oriel reads no pictures and has read none on this page. */
  readonly pictures: PicturesView | null;
}

export interface TranslateFacts {
  readonly tabId: string;
  readonly translation: TabTranslation;
  readonly pictures: TabPictures;
  readonly languages: LanguagesState;
  /** The window is a private one. Where `canChange` is false and it is not, Oriel keeps nothing on disk. */
  readonly privateWindow: boolean;
  /** A size as people read it: `oriBytes`. */
  readonly bytes: (bytes: number) => string;
}

/** The popup without its part for the pictures: what it says and offers for the page's own text. */
type PageView = Omit<TranslateView, 'pictures'>;

/** Why nothing is downloaded from this window, where `canChange` is false. */
function whyNoDownload(privateWindow: boolean): string {
  return privateWindow
    ? 'A private window downloads nothing.'
    : 'Oriel cannot save files now, so it downloads nothing.';
}

const translate = (id: string, from: string): TranslateRequest => ({
  channel: 'translation:translate',
  arg: { id, from },
});

/** "1 sentence", "5 sentences": a count and its noun, singular or plural as English has it. */
function counted(count: number, one: string, other: string): string {
  return `${COUNT.format(count)} ${PLURALS.select(count) === 'one' ? one : other}`;
}

function sentences(count: number): string {
  return counted(count, 'sentence', 'sentences');
}

/** Files that are downloaded: a language's or a picture reader's. */
interface Download {
  readonly sizeBytes: number;
  readonly files: LanguageFiles;
}

function progressOf(
  label: string,
  download: Download | undefined,
  bytes: TranslateFacts['bytes'],
): TranslateProgress {
  const size = download?.sizeBytes ?? 0;
  const received =
    download?.files.kind === 'downloading'
      ? download.files.receivedBytes
      : download?.files.kind === 'ready'
        ? size
        : 0;
  return {
    label,
    percent: size > 0 ? Math.min(100, (received / size) * 100) : 0,
    valueText: size > 0 ? `${bytes(received)} of ${bytes(size)}` : bytes(received),
  };
}

/** The popup when Oriel cannot tell the page's language: one button for each language it translates. */
function unknownLanguage(facts: TranslateFacts): PageView {
  const { pairs, canChange } = facts.languages;
  // Where nothing may be fetched, a language whose files are not here could only fail.
  const offered = canChange ? pairs : pairs.filter((pair) => pair.files.kind === 'ready');
  const froms = [...new Set(offered.map((pair) => pair.from))];
  const lines = ['Oriel cannot tell which language this page is in.'];
  if (froms.length === 0 && !canChange) {
    lines.push(
      `None of the languages Oriel translates is on this computer. ${whyNoDownload(facts.privateWindow)}`,
    );
  }
  return {
    lines,
    progress: null,
    buttons: froms.map((from) => ({
      label: `Translate from ${languageName(from)}`,
      request: translate(facts.tabId, from),
      look: 'outlined',
    })),
    always: null,
  };
}

/**
 * What the popup says and offers for the page's own text, word for word as Appendix A10 has it. The checkbox
 * "Always translate" shows only where the languages may be changed from this window.
 */
function pageView(facts: TranslateFacts): PageView {
  const { tabId: id, translation, languages, bytes } = facts;
  const from = translation.from;
  if (translation.phase === 'none' || from === null) {
    return unknownLanguage(facts);
  }
  const name = languageName(from);
  const pair = languages.pairs.find((each) => each.from === from);
  const notHere = `${name} is not on this computer. ${whyNoDownload(facts.privateWindow)}`;
  const always = languages.canChange ? { from, label: `Always translate ${name}` } : null;
  const view = (
    lines: readonly string[],
    buttons: readonly TranslateButton[],
    withAlways = false,
  ): PageView => ({ lines, progress: null, buttons, always: withAlways ? always : null });
  const tryAgain: TranslateButton = {
    label: 'Try again',
    request: translate(id, from),
    look: 'filled',
  };
  const showOriginal: TranslateButton = {
    label: 'Show original',
    request: { channel: 'translation:show-original', arg: { id } },
    look: 'outlined',
  };

  switch (translation.phase) {
    case 'offered': {
      // Without a pair, main offers a language it has no files for: it says so when asked.
      if (!pair || pair.files.kind === 'ready') {
        return view(
          [`This page is in ${name}.`],
          [{ label: 'Translate', request: translate(id, from), look: 'filled' }],
          true,
        );
      }
      if (!languages.canChange) {
        return view([notHere], []);
      }
      return view(
        [`This page is in ${name}.`],
        [
          {
            label: `Download ${name} (${bytes(pair.sizeBytes)}) and translate`,
            request: translate(id, from),
            look: 'filled',
          },
        ],
        true,
      );
    }
    case 'fetching':
      return {
        lines: [`Downloading ${name}…`],
        progress: progressOf(`Downloading ${name}`, pair, bytes),
        buttons: [
          {
            label: 'Cancel',
            request: { channel: 'languages:cancel', arg: { from } },
            look: 'text',
          },
        ],
        always: null,
      };
    case 'working':
      return view(
        [
          translation.total > 0
            ? `Translating… ${COUNT.format(translation.done)} of ${COUNT.format(translation.total)}`
            : 'Translating…',
        ],
        [showOriginal],
      );
    case 'translated': {
      const lines = [`Translated from ${name}.`];
      if (translation.partial) {
        lines.push('This page is longer than Oriel reads. Its first part is translated.');
      }
      if (translation.checked > 0) {
        lines.push(
          `The model read ${sentences(translation.checked)} and changed ${COUNT.format(translation.changed)}.`,
        );
      }
      return view(lines, [showOriginal], true);
    }
    case 'failed':
      switch (translation.problem) {
        case 'files':
          // Where nothing may be fetched, trying again gets the same answer.
          return languages.canChange
            ? view([`${name} could not be downloaded.`], [tryAgain])
            : view([notHere], []);
        case 'page':
          return view(['This page could not be translated.'], []);
        case 'site':
          return view(
            [
              'Translation stopped twice on this site. It stays off here until Oriel is started again.',
            ],
            [],
          );
        default:
          return view(['The translation stopped.'], [tryAgain]);
      }
  }
}

/** A picture reader and its language's files: a picture's text is read with one, translated with the other. */
interface Offer {
  readonly reader: PictureReader;
  readonly pair: LanguagePair;
}

/** The picture readers whose language Oriel also translates: pictures can be read only with both. */
function offersOf(languages: LanguagesState): readonly Offer[] {
  return languages.readers.flatMap((reader) => {
    const pair = languages.pairs.find((each) => each.from === reader.from);
    return pair ? [{ reader, pair }] : [];
  });
}

/** What has to be fetched before pictures in this language can be read: nothing when all is here. */
function missingOf({ reader, pair }: Offer): readonly Download[] {
  return [reader, pair].filter((part) => part.files.kind !== 'ready');
}

/**
 * Whether a run that stopped for want of files stopped at the language's and not at the reader's. Main fetches
 * the language's files first, so the reader is not to blame where those failed, or where they are not here while
 * the reader's are; a reader's files that failed are always to blame.
 */
function languageFailed({ reader, pair }: Offer): boolean {
  return (
    reader.files.kind !== 'failed' &&
    (pair.files.kind === 'failed' || (pair.files.kind !== 'ready' && reader.files.kind === 'ready'))
  );
}

/** Lines and buttons of the pictures' part, before they are put together. */
interface Part {
  readonly lines: readonly string[];
  readonly buttons: readonly TranslateButton[];
}

const NOTHING: Part = { lines: [], buttons: [] };

const readPictures = (id: string, from: string): TranslateRequest => ({
  channel: 'pictures:translate',
  arg: { id, from },
});

/** Why pictures in this language cannot be read from this window, where nothing may be fetched. */
function cannotRead({ reader }: Offer, privateWindow: boolean): string {
  const name = languageName(reader.from);
  const what = reader.files.kind === 'ready' ? name : 'the picture reader';
  const why = privateWindow
    ? 'A private window downloads nothing.'
    : 'Oriel cannot save files on this computer.';
  return `Pictures in ${name} cannot be read here: ${what} is not on this computer. ${why}`;
}

/**
 * What the popup offers for one picture reader: its button, which fetches first what is missing, or why
 * there is none. While the page's own text is fetched or written (`busy`), no button starts reading its
 * pictures.
 */
function offerPart(offer: Offer, facts: TranslateFacts, busy: boolean): Part {
  const name = languageName(offer.reader.from);
  const missing = missingOf(offer);
  if (missing.length > 0 && !facts.languages.canChange) {
    return { lines: [cannotRead(offer, facts.privateWindow)], buttons: [] };
  }
  if (busy) {
    return NOTHING;
  }
  const size = missing.reduce((sum, part) => sum + part.sizeBytes, 0);
  const label =
    missing.length > 0
      ? `Download the picture reader for ${name} (${facts.bytes(size)}) and translate pictures`
      : `Translate pictures from ${name}`;
  return {
    lines: [],
    buttons: [{ label, request: readPictures(facts.tabId, offer.reader.from), look: 'outlined' }],
  };
}

/** Pictures of the last run that Oriel read: those it went through, but for those it could not read. */
export function picturesRead(pictures: TabPictures): number {
  return Math.max(0, pictures.done - pictures.skipped);
}

/**
 * The number of the picture a run reads now: the one after those it went through, and never past the last.
 * A picture takes seconds, so "0 of 4" would look stuck while the first is read.
 */
function inWork(pictures: TabPictures): number {
  return Math.min(pictures.done + 1, pictures.total);
}

/**
 * What the popup says once a run has gone through the page's pictures. The pictures are the last run's, the lines
 * every run's in this document, as main counts them: two sentences, each with its own scope.
 */
function doneLines(pictures: TabPictures): string[] {
  const shown = `${counted(pictures.lines, 'line is', 'lines are')} translated on this page.`;
  if (pictures.total === 0) {
    // A press finds no picture that is still loading, nor one an earlier run of this document read.
    return [
      pictures.lines > 0
        ? `Oriel found no more pictures to read. ${shown}`
        : 'Oriel found no pictures to read on this page. If some are still loading, press again.',
    ];
  }
  const read = counted(picturesRead(pictures), 'picture', 'pictures');
  const lines = [`${read} read. ${shown}`];
  if (pictures.skipped > 0) {
    lines.push(`${counted(pictures.skipped, 'picture', 'pictures')} could not be read.`);
  }
  if (pictures.more) {
    lines.push('This page has more pictures. Press again to read the next ones.');
  }
  return lines;
}

/**
 * What a download before reading pictures shows. Main fetches the language's files first, then the picture
 * reader's: the bar and "Cancel download" follow the one that is downloading now.
 */
function fetchingView(
  from: string,
  languages: LanguagesState,
  bytes: TranslateFacts['bytes'],
): PicturesView {
  const name = languageName(from);
  const reader = languages.readers.find((each) => each.from === from);
  const pair = languages.pairs.find((each) => each.from === from);
  // The language's files while they arrive, or while they are still to come and none of the reader's arrive.
  const language =
    pair !== undefined &&
    (pair.files.kind === 'downloading' ||
      (pair.files.kind !== 'ready' && reader?.files.kind !== 'downloading'));
  const cancel: TranslateRequest = language
    ? { channel: 'languages:cancel', arg: { from } }
    : { channel: 'readers:cancel', arg: { from } };
  return {
    lines: [`Downloading the picture reader for ${name}…`],
    progress: progressOf(
      `Downloading the picture reader for ${name}`,
      language ? pair : reader,
      bytes,
    ),
    buttons: [{ label: 'Cancel download', request: cancel, look: 'text' }],
  };
}

/** The page's own text is fetched or written: no button starts reading its pictures. */
const busyWith = ({ phase }: TabTranslation): boolean =>
  phase === 'fetching' || phase === 'working';

/** The text's engine stopped twice on this site: it is off for pictures too, and the page's part says so. */
const siteOffFor = ({ phase, problem }: TabTranslation): boolean =>
  phase === 'failed' && problem === 'site';

/**
 * What the popup says after reading pictures in `from` stopped, and where trying again can help, its button. It
 * offers none while the page's text is fetched or written, nor where the site is off.
 */
function failedView(
  facts: TranslateFacts,
  offers: readonly Offer[],
  from: string | null,
): PicturesView | null {
  const { tabId: id, pictures, languages, translation } = facts;
  const siteOff = siteOffFor(translation);
  const only = (line: string): PicturesView => ({ lines: [line], progress: null, buttons: [] });
  const again = (line: string): PicturesView => ({
    lines: [line],
    progress: null,
    buttons:
      busyWith(translation) || siteOff || from === null
        ? []
        : [{ label: 'Try pictures again', request: readPictures(id, from), look: 'outlined' }],
  });
  switch (pictures.problem) {
    case 'files': {
      const offer = offers.find((each) => each.reader.from === from);
      // Where nothing may be fetched, trying again gets the same answer.
      if (offer && missingOf(offer).length > 0 && !languages.canChange) {
        return only(cannotRead(offer, facts.privateWindow));
      }
      if (from === null) {
        return null;
      }
      const name = languageName(from);
      // The language is named in the words of the page's part, where its files are what stopped the run.
      return again(
        offer && languageFailed(offer)
          ? `${name} could not be downloaded.`
          : `The picture reader for ${name} could not be downloaded.`,
      );
    }
    case 'engine':
      return again('Translating the pictures stopped.');
    case 'page':
      return only("This page's pictures could not be read.");
    case 'site':
      // The reader, or the text's engine, stopped twice here. Where the page's part says it, it is said once.
      return siteOff
        ? null
        : only(
            'Translating pictures stopped twice on this site. It stays off here until Oriel is started again.',
          );
    default:
      return again('Reading the pictures stopped.');
  }
}

/**
 * The popup's part for the text in the page's pictures, word for word as Appendix B of the plan of 10 December
 * has it, or `null` where it has nothing to say. `page` is the part for the page's own text, drawn above it.
 */
function picturesView(facts: TranslateFacts, page: PageView): PicturesView | null {
  const { tabId: id, pictures, languages } = facts;
  const offers = offersOf(languages);
  // "Show original" takes away the pictures' text and puts back the page's: the popup offers it once.
  const showOriginal: readonly TranslateButton[] = page.buttons.some(
    (button) => button.request.channel === 'translation:show-original',
  )
    ? []
    : [
        {
          label: 'Show original',
          request: { channel: 'translation:show-original', arg: { id } },
          look: 'outlined',
        },
      ];
  const offered = siteOffFor(facts.translation)
    ? NOTHING
    : offers
        .map((offer) => offerPart(offer, facts, busyWith(facts.translation)))
        .reduce<Part>(
          (all, part) => ({
            lines: [...all.lines, ...part.lines],
            buttons: [...all.buttons, ...part.buttons],
          }),
          NOTHING,
        );
  const from = pictures.from ?? offers[0]?.reader.from ?? null;

  switch (pictures.phase) {
    case 'none':
      return offered.lines.length > 0 || offered.buttons.length > 0
        ? { ...offered, progress: null }
        : null;
    case 'done':
      return {
        lines: [...doneLines(pictures), ...offered.lines],
        progress: null,
        buttons: [...offered.buttons, ...(pictures.lines > 0 ? showOriginal : [])],
      };
    case 'working':
      return {
        lines: [
          pictures.total > 0
            ? `Reading picture ${COUNT.format(inWork(pictures))} of ${COUNT.format(pictures.total)}…`
            : 'Reading pictures…',
        ],
        progress: null,
        buttons: showOriginal,
      };
    case 'fetching':
      return from === null ? null : fetchingView(from, languages, facts.bytes);
    case 'failed':
      return failedView(facts, offers, from);
  }
}

/**
 * What the popup says and offers for the active tab: the part for the page's own text, and under it the part
 * for the text in its pictures.
 */
export function translateView(facts: TranslateFacts): TranslateView {
  const page = pageView(facts);
  return { ...page, pictures: picturesView(facts, page) };
}

/** What a screen reader is told of a tab's translation: enough to tell one page's changes from another's. */
export interface TranslationSeen {
  readonly tabId: string;
  readonly url: string;
  readonly phase: TranslationPhase;
  readonly from: string | null;
}

const SHOWING_TRANSLATION: readonly TranslationPhase[] = ['working', 'translated'];
const SHOWING_ORIGINAL: readonly TranslationPhase[] = ['offered', 'none'];

/**
 * The words said once to a screen reader when the active tab's translation changes phase, or `null`. Nothing
 * is said for progress, for another tab, or for a tab that went to another page: only a change of phase on the
 * same page is news.
 */
export function translationNews(
  before: TranslationSeen | undefined,
  now: TranslationSeen,
): string | null {
  if (
    !before ||
    before.tabId !== now.tabId ||
    before.url !== now.url ||
    before.phase === now.phase
  ) {
    return null;
  }
  if (now.phase === 'translated') {
    return now.from ? `Translated from ${languageName(now.from)}` : null;
  }
  if (now.phase === 'failed') {
    return 'Translation stopped';
  }
  if (SHOWING_TRANSLATION.includes(before.phase) && SHOWING_ORIGINAL.includes(now.phase)) {
    return 'Showing the original';
  }
  return null;
}

/** What a screen reader is told of a tab's pictures: enough to tell one page's changes from another's. */
export interface PicturesSeen {
  readonly tabId: string;
  readonly url: string;
  readonly phase: PicturesPhase;
  readonly from: string | null;
  /** `picturesRead`. */
  readonly read: number;
}

/**
 * The words said once to a screen reader when the active tab's pictures change phase, or `null`: that their
 * text was translated, that none was read, or that reading them stopped. As for the page's text, nothing is
 * said for progress, for another tab, or for a tab that went to another page.
 */
export function picturesNews(before: PicturesSeen | undefined, now: PicturesSeen): string | null {
  if (
    !before ||
    before.tabId !== now.tabId ||
    before.url !== now.url ||
    before.phase === now.phase
  ) {
    return null;
  }
  if (now.phase === 'done') {
    if (now.read === 0) {
      return 'No pictures were read';
    }
    return now.from ? `Pictures translated from ${languageName(now.from)}` : null;
  }
  return now.phase === 'failed' ? 'Reading pictures stopped' : null;
}
