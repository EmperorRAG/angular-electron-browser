import type {
  LanguagePair,
  LanguagesState,
  TabTranslation,
  TranslationPhase,
} from '@oriel/contract';
import { languageName } from '../../../shared/language-name';

const COUNT = new Intl.NumberFormat('en');
const SENTENCES = new Intl.PluralRules('en');

/** What a button of the popup asks the main process for. Each request answers nothing. */
export type TranslateRequest =
  | { readonly channel: 'translation:translate'; readonly arg: { id: string; from: string } }
  | { readonly channel: 'translation:show-original'; readonly arg: { id: string } }
  | { readonly channel: 'languages:cancel'; readonly arg: { from: string } };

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

/** The popup of the toolbar's Translate action, as it is drawn for one state of the active tab. */
export interface TranslateView {
  /** Sentences, one paragraph each. */
  readonly lines: readonly string[];
  readonly progress: TranslateProgress | null;
  readonly buttons: readonly TranslateButton[];
  /** "Always translate German", or `null` where the checkbox does not show. */
  readonly always: { readonly from: string; readonly label: string } | null;
}

export interface TranslateFacts {
  readonly tabId: string;
  readonly translation: TabTranslation;
  readonly languages: LanguagesState;
  /** The window is a private one. Where `canChange` is false and it is not, Oriel keeps nothing on disk. */
  readonly privateWindow: boolean;
  /** A size as people read it: `oriBytes`. */
  readonly bytes: (bytes: number) => string;
}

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

function sentences(count: number): string {
  return `${COUNT.format(count)} ${SENTENCES.select(count) === 'one' ? 'sentence' : 'sentences'}`;
}

function progressOf(
  name: string,
  pair: LanguagePair | undefined,
  bytes: TranslateFacts['bytes'],
): TranslateProgress {
  const size = pair?.sizeBytes ?? 0;
  const received =
    pair?.files.kind === 'downloading'
      ? pair.files.receivedBytes
      : pair?.files.kind === 'ready'
        ? size
        : 0;
  return {
    label: `Downloading ${name}`,
    percent: size > 0 ? Math.min(100, (received / size) * 100) : 0,
    valueText: size > 0 ? `${bytes(received)} of ${bytes(size)}` : bytes(received),
  };
}

/** The popup when Oriel cannot tell the page's language: one button for each language it translates. */
function unknownLanguage(facts: TranslateFacts): TranslateView {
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
 * What the popup says and offers for the active tab's translation, word for word as Appendix A10 has it. The
 * checkbox "Always translate" shows only where the languages may be changed from this window.
 */
export function translateView(facts: TranslateFacts): TranslateView {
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
  ): TranslateView => ({ lines, progress: null, buttons, always: withAlways ? always : null });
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
        progress: progressOf(name, pair, bytes),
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
