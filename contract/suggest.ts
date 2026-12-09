/**
 * What the address bar offers while someone types: first what Enter does, then the open tabs, the bookmarks and
 * the history that match. Pure, and quick enough to run on every keystroke.
 */
import type {
  OriBookmark,
  OriSuggestion,
  OriTabSuggestion,
} from '../projects/oriel-ui/src/lib/models';
import type { HistoryIndexEntry } from './history';
import { resolveNavigation, searchText, searchUrl } from './navigation';

/** A tab of the window, as much of it as the address bar needs. */
export interface SuggestTab {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface SuggestSources {
  readonly history: readonly HistoryIndexEntry[];
  /** The bookmark tree; folders are walked. */
  readonly bookmarks: readonly OriBookmark[];
  /** Search address with `%s` where the query goes. */
  readonly searchTemplate: string;
  /** The window's tabs that show a web page, in strip order. */
  readonly tabs: readonly SuggestTab[];
  /** The tab the person types in. It is never offered. */
  readonly activeTabId: string | null;
}

export const MAX_SUGGESTIONS = 8;
/** At most this many suggestions are open tabs. */
export const MAX_TAB_SUGGESTIONS = 3;

/**
 * What one step of match quality is worth next to frecency. A score counts as its base-2 logarithm, so a better
 * match wins until the other page is sixteen times (2 ** 4) as likely to be wanted.
 */
const QUALITY_WEIGHT = 4;
/** What being a bookmark adds to a score: one visit made just now, on the scale of `frecency`. */
const BOOKMARK_BONUS = 100;
/** What being open in a tab adds to a score, on top of the address's own: one recent visit more again. */
const TAB_BONUS = 100;
/** Longer text, or text with more words, is a paste or an essay: it is not looked up in the lists. */
const MAX_MATCH_LENGTH = 2048;
const MAX_TERMS = 16;
/** The search entry repeats the words typed. A long paste is cut, so the entry stays one line. */
const MAX_WORDS_SHOWN = 120;

const URL_ID = 'ori-suggest-url';
const SEARCH_ID = 'ori-suggest-search';

const LISTED_ADDRESS = /^(?:https?|file):/i;
const LISTED_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'file:']);
/** What an address starts with before its host: the scheme, the slashes and a sign-in. */
const BEFORE_HOST = /^[a-z][a-z0-9+.-]*:\/*(?:[^/?#@]*@)?/i;
/** A scheme typed before a word: "https://docs.ex" looks for "docs.ex". */
const TYPED_SCHEME = /^(?:https?|file):\/*/i;
const NON_ASCII = /[\u0080-\uffff]/;
// The accents of Latin, Greek and Cyrillic letters once they are decomposed. The marks of other scripts stay:
// a kana voicing mark or an Indic vowel sign makes a different word.
const ACCENTS = /[\u0300-\u036f]+/g;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const SLASH = 47;

interface Term {
  readonly text: string;
  /** The term starts with punctuation, so it starts a word of its own wherever it is found. */
  readonly bounded: boolean;
}

interface BookmarkedPage {
  readonly url: string;
  readonly title: string;
  /** Every title the address is bookmarked under, in the form that is compared. */
  readonly titles: string;
}

interface PageCandidate {
  readonly kind: 'bookmark' | 'history';
  readonly key: string;
  readonly url: string;
  readonly title: string;
  readonly rank: number;
}

interface TabCandidate {
  readonly kind: 'tab';
  readonly key: string;
  /** In the parser's form. */
  readonly url: string;
  readonly title: string;
  readonly rank: number;
  readonly tabId: string;
}

type Candidate = PageCandidate | TabCandidate;

/** A tab that may be offered, with its address in the parser's form. */
interface OpenTab {
  readonly tab: SuggestTab;
  readonly url: string;
}

interface Matches {
  readonly candidates: readonly Candidate[];
  /** The title the typed address is known by, when it is bookmarked or in the history. */
  readonly typedTitle: string;
  /** The tab open on the typed address. */
  readonly typedTab: TabCandidate | null;
}

/**
 * The suggestions for the text in the address bar, best first, at most `limit` of them.
 *
 * - Nothing typed gives no suggestions, and so does a limit below one.
 * - The first is what Enter does (`resolveNavigation`): the address, or a search. After an address comes a search
 *   for the same text. An address that is bookmarked or in the history carries its title.
 * - Then come the open tabs, the bookmarks and the history in which every word typed is found, in the title or in
 *   the address, in any case and with or without accents. Text that starts with `?` asks for a search and nothing
 *   else.
 * - Best first: a word that starts the host (`www.` aside) counts for more than one that starts a later part of
 *   the address or a word of the title, and that for more than one found anywhere else. Frecency orders what
 *   matches about as well, a bookmark is worth one recent visit more, and what is still level goes shorter
 *   address first, then alphabetically.
 * - An open tab is worth what its address is worth, and one recent visit more. It takes the place of the bookmark
 *   or the history entry of its address. The active tab is never offered; two tabs on one address are one entry
 *   (the first in the strip); at most `MAX_TAB_SUGGESTIONS` are listed. When the typed address is open in a tab,
 *   that tab comes after the address, which Enter still loads in this tab.
 * - An address is listed once: as the tab when it is open, as the bookmark when it is in the history too, and
 *   whether or not its path ends with a slash. Only `http:`, `https:` and `file:` addresses with no sign-in are
 *   listed, in the parser's form. History addresses are compared as stored, which is the form Chromium reports
 *   them in.
 * - Ids are unique in the list, the same every time for the same address, and safe as DOM ids. A tab's id is not
 *   its address's id: the typed address and its tab are both listed.
 */
export function suggest(
  text: string,
  sources: SuggestSources,
  limit: number = MAX_SUGGESTIONS,
): readonly OriSuggestion[] {
  const navigation = resolveNavigation(text, sources.searchTemplate);
  const max = limit >= 1 ? Math.floor(limit) : 0;
  if (!navigation || max === 0) {
    return [];
  }
  const typed = text.trim();
  const words = searchText(typed);
  const isAddress = navigation.kind === 'url';
  const terms = termsOf(typed);
  const { candidates, typedTitle, typedTab } = matchesOf(
    terms,
    isAddress ? addressKey(navigation.url) : null,
    sources,
  );
  const search: OriSuggestion = {
    id: SEARCH_ID,
    kind: 'search',
    title: `${clipped(words)} — search`,
    url: isAddress ? searchUrl(words, sources.searchTemplate) : navigation.url,
  };
  const first: readonly OriSuggestion[] = isAddress
    ? [
        { id: URL_ID, kind: 'url', title: typedTitle || navigation.url, url: navigation.url },
        ...(typedTab
          ? [tabRow(typedTab, idFor(tabKeyOf(typedTab.key), new Set([URL_ID, SEARCH_ID])))]
          : []),
        search,
      ]
    : [search];
  return listed(first.slice(0, max), candidates, max);
}

/** The words to look for: in the form that is compared, each once, without a scheme typed before them. */
function termsOf(typed: string): readonly Term[] {
  if (typed.startsWith('?') || typed.length > MAX_MATCH_LENGTH) {
    return [];
  }
  const texts = new Set<string>();
  for (const word of typed.split(/\s+/)) {
    const text = fold(unescaped(word.replace(TYPED_SCHEME, ''))).trim();
    if (text) {
      texts.add(text);
    }
  }
  return texts.size > MAX_TERMS
    ? []
    : [...texts].map((term) => ({ text: term, bounded: !isLetterOrDigit(term.charCodeAt(0)) }));
}

/**
 * Every open tab, bookmark and history entry that holds all the terms, ranked; the title of the typed address;
 * and the tab open on it.
 */
function matchesOf(
  terms: readonly Term[],
  typedKey: string | null,
  sources: SuggestSources,
): Matches {
  if (terms.length === 0 && typedKey === null) {
    return { candidates: [], typedTitle: '', typedTab: null };
  }
  const bookmarks = bookmarkedPages(sources.bookmarks);
  const tabs = openTabs(sources.tabs, sources.activeTabId);
  // The history rows of bookmarked addresses: each is folded into its bookmark.
  const visits = new Map<string, HistoryIndexEntry>();
  // The history rows of addresses open in a tab: the tab is worth what they are.
  const tabVisits = new Map<string, HistoryIndexEntry>();
  const candidates: PageCandidate[] = [];
  let typedTitle = '';

  for (const entry of sources.history) {
    if (!LISTED_ADDRESS.test(entry.url)) {
      continue;
    }
    const key = addressKey(entry.url);
    if (tabs.has(key)) {
      const other = tabVisits.get(key);
      if (!other || scoreOf(entry) > scoreOf(other)) {
        tabVisits.set(key, entry);
      }
    }
    if (bookmarks.has(key)) {
      const other = visits.get(key);
      if (!other || scoreOf(entry) > scoreOf(other)) {
        visits.set(key, entry);
      }
    } else if (key === typedKey) {
      typedTitle ||= entry.title.trim();
    } else {
      const quality = qualityOf(terms, addressText(entry.url), fold(entry.title));
      if (quality > 0) {
        candidates.push({
          kind: 'history',
          key,
          url: entry.url,
          title: entry.title.trim() || entry.url,
          rank: rankOf(quality, scoreOf(entry)),
        });
      }
    }
  }

  for (const [key, page] of bookmarks) {
    const visit = visits.get(key);
    const title = page.title || visit?.title.trim() || '';
    if (key === typedKey) {
      typedTitle = title; // the name the person gave the page comes before the one in the history
      continue;
    }
    const titles = visit ? `${page.titles}\n${fold(visit.title)}` : page.titles;
    const quality = qualityOf(terms, addressText(page.url), titles);
    if (quality > 0) {
      candidates.push({
        kind: 'bookmark',
        key,
        url: page.url,
        title: title || page.url,
        rank: rankOf(quality, (visit ? scoreOf(visit) : 0) + BOOKMARK_BONUS),
      });
    }
  }

  const { offered, typedTab } = tabMatches(terms, typedKey, tabs, tabVisits, bookmarks);
  // A tab that is offered takes the place of the bookmark or the history entry of its address.
  const replaced = new Set(offered.map((tab) => tab.key));
  return {
    candidates: [...offered, ...candidates.filter((candidate) => !replaced.has(candidate.key))],
    typedTitle,
    typedTab,
  };
}

/**
 * The open tabs to offer, best first: those that hold all the terms, and the one on the typed address whatever
 * it holds. That one is listed after the address, and counts among the `MAX_TAB_SUGGESTIONS`.
 */
function tabMatches(
  terms: readonly Term[],
  typedKey: string | null,
  tabs: ReadonlyMap<string, OpenTab>,
  visits: ReadonlyMap<string, HistoryIndexEntry>,
  bookmarks: ReadonlyMap<string, BookmarkedPage>,
): { readonly offered: readonly TabCandidate[]; readonly typedTab: TabCandidate | null } {
  let typedTab: TabCandidate | null = null;
  const matching: TabCandidate[] = [];
  for (const [key, { tab, url }] of tabs) {
    const visit = visits.get(key);
    const page = bookmarks.get(key);
    const titles = [fold(tab.title), page?.titles ?? '', visit ? fold(visit.title) : ''].join('\n');
    const quality = qualityOf(terms, addressText(url), titles);
    if (key !== typedKey && quality === 0) {
      continue;
    }
    const candidate: TabCandidate = {
      kind: 'tab',
      key,
      url,
      title: tab.title.trim() || url,
      rank: rankOf(quality, (visit ? scoreOf(visit) : 0) + (page ? BOOKMARK_BONUS : 0) + TAB_BONUS),
      tabId: tab.id,
    };
    if (key === typedKey) {
      typedTab = candidate;
    } else {
      matching.push(candidate);
    }
  }
  const room = MAX_TAB_SUGGESTIONS - (typedTab ? 1 : 0);
  return { offered: matching.sort(byRank).slice(0, room), typedTab };
}

/** The tabs that may be offered, by address key: never the active one, and one for an address, the first. */
function openTabs(
  tabs: readonly SuggestTab[],
  activeTabId: string | null,
): ReadonlyMap<string, OpenTab> {
  const open = new Map<string, OpenTab>();
  for (const tab of tabs) {
    const url = tab.id !== activeTabId && LISTED_ADDRESS.test(tab.url) ? canonical(tab.url) : null;
    if (url === null) {
      continue;
    }
    const key = addressKey(url);
    if (!open.has(key)) {
      open.set(key, { tab, url });
    }
  }
  return open;
}

/**
 * Every bookmarked address that may be listed, by its key and in the order of the tree. A folder is walked and
 * never listed. An address bookmarked twice is one page with both titles.
 */
function bookmarkedPages(tree: readonly OriBookmark[]): ReadonlyMap<string, BookmarkedPage> {
  const pages = new Map<string, BookmarkedPage>();
  // A tree that came through structured clone can hold a folder twice, or a folder inside itself.
  const walked = new Set<OriBookmark>();
  const pending: OriBookmark[] = [];
  const queue = (nodes: readonly OriBookmark[]): void => {
    // Pushed last to first, so they are popped in the order of the tree.
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node) {
        pending.push(node);
      }
    }
  };
  queue(tree);
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.children) {
      if (!walked.has(node)) {
        walked.add(node);
        queue(node.children);
      }
      continue;
    }
    const url =
      node.url !== undefined && LISTED_ADDRESS.test(node.url) ? canonical(node.url) : null;
    if (url === null) {
      continue;
    }
    const key = addressKey(url);
    const first = pages.get(key);
    pages.set(
      key,
      first
        ? { ...first, titles: `${first.titles}\n${fold(node.title)}` }
        : { url, title: node.title.trim(), titles: fold(node.title) },
    );
  }
  return pages;
}

/**
 * The lead entries followed by the best candidates: one entry for an address, one id for an entry. A tab is an
 * entry of its own beside the entry of its address.
 */
function listed(
  first: readonly OriSuggestion[],
  candidates: readonly Candidate[],
  max: number,
): readonly OriSuggestion[] {
  const list = [...first];
  const keys = new Set(list.map(keyOf));
  const ids = new Set(list.map((entry) => entry.id));
  for (const candidate of [...candidates].sort(byRank)) {
    if (list.length >= max) {
      break;
    }
    // Only what is about to be listed is parsed: parsing the whole history on every keystroke is the slow part.
    // A tab's address was parsed when the tab was looked at, and choosing a tab loads nothing.
    const url = candidate.kind === 'tab' ? candidate.url : chosenAddress(candidate.url);
    if (url === null) {
      continue;
    }
    const key = candidate.kind === 'tab' ? tabKeyOf(addressKey(url)) : addressKey(url);
    if (keys.has(key)) {
      continue;
    }
    const id = idFor(key, ids);
    keys.add(key);
    ids.add(id);
    list.push(
      candidate.kind === 'tab'
        ? tabRow(candidate, id)
        : { id, kind: candidate.kind, title: candidate.title, url },
    );
  }
  return list;
}

/** What makes two entries one: their address, and for a tab that it is a tab. */
function keyOf(entry: OriSuggestion): string {
  const key = addressKey(entry.url);
  return entry.kind === 'tab' ? tabKeyOf(key) : key;
}

function tabKeyOf(key: string): string {
  return `tab ${key}`;
}

function tabRow(candidate: TabCandidate, id: string): OriTabSuggestion {
  return { id, kind: 'tab', title: candidate.title, url: candidate.url, tabId: candidate.tabId };
}

/** Best first; then the shorter address; then alphabetically, so the order never depends on the input order. */
function byRank(a: Candidate, b: Candidate): number {
  return (
    b.rank - a.rank || a.url.length - b.url.length || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)
  );
}

/** How well the terms match a page: the sum of what each is worth, or 0 when one of them is not found. */
function qualityOf(terms: readonly Term[], address: string, titles: string): number {
  let quality = 0;
  for (const term of terms) {
    const tier = tierOf(term, address, titles);
    if (tier === 0) {
      return 0;
    }
    quality += tier;
  }
  return quality;
}

/** What one term is worth: 3 at the start of the host, 2 at the start of a word, 1 anywhere else, 0 nowhere. */
function tierOf(term: Term, address: string, titles: string): number {
  if (
    address.startsWith(term.text) ||
    (address.startsWith('www.') && address.startsWith(term.text, 4))
  ) {
    return 3;
  }
  const inAddress = address.includes(term.text);
  const inTitles = titles.includes(term.text);
  if (!inAddress && !inTitles) {
    return 0;
  }
  return term.bounded ||
    (inAddress && startsWord(address, term.text)) ||
    (inTitles && startsWord(titles, term.text))
    ? 2
    : 1;
}

/** Whether `term` is found where a word starts: at the start of `text`, or after anything but a letter or digit. */
function startsWord(text: string, term: string): boolean {
  for (let at = text.indexOf(term); at !== -1; at = text.indexOf(term, at + 1)) {
    if (at === 0 || !isLetterOrDigit(text.charCodeAt(at - 1))) {
      return true;
    }
  }
  return false;
}

function isLetterOrDigit(code: number): boolean {
  if (code < 128) {
    return (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
  }
  return LETTER_OR_DIGIT.test(String.fromCharCode(code));
}

/** Match quality first, then frecency: dampened, so that a much-visited page cannot bury a better match. */
function rankOf(quality: number, score: number): number {
  return QUALITY_WEIGHT * quality + Math.log2(1 + score);
}

function scoreOf(entry: HistoryIndexEntry): number {
  return Number.isFinite(entry.score) && entry.score > 0 ? entry.score : 0;
}

/** `text` in the form that is compared: lower case, no accents, full-width forms and ligatures as plain letters. */
function fold(text: string): string {
  return NON_ASCII.test(text)
    ? text.normalize('NFKD').replace(ACCENTS, '').toLowerCase()
    : text.toLowerCase();
}

/** The address as it is searched: no scheme and no sign-in, with escapes read as the characters they stand for. */
function addressText(url: string): string {
  return fold(unescaped(url.replace(BEFORE_HOST, '')));
}

function unescaped(text: string): string {
  if (!text.includes('%')) {
    return text;
  }
  try {
    return decodeURIComponent(text);
  } catch {
    return text; // "100%" and Latin-1 escapes are not UTF-8: they stay as written
  }
}

/** What makes two addresses one entry: the address without the slash that ends its path. */
function addressKey(url: string): string {
  const query = url.indexOf('?');
  const hash = url.indexOf('#');
  const end = Math.min(query === -1 ? url.length : query, hash === -1 ? url.length : hash);
  return url.charCodeAt(end - 1) === SLASH ? url.slice(0, end - 1) + url.slice(end) : url;
}

/** The address in the parser's form, or `null` when it is not one that is listed. */
function canonical(url: string): string | null {
  if (!URL.canParse(url)) {
    return null;
  }
  const parsed = new URL(url);
  return LISTED_PROTOCOLS.has(parsed.protocol) && parsed.username === '' && parsed.password === ''
    ? parsed.href
    : null;
}

/** The address a suggestion carries, or `null` when choosing it would not go there. */
function chosenAddress(url: string): string | null {
  const address = canonical(url);
  if (address === null) {
    return null;
  }
  // The window sends a chosen suggestion through `resolveNavigation`: its address must come back as it is.
  const chosen = resolveNavigation(address);
  return chosen?.kind === 'url' && chosen.url === address ? address : null;
}

/** An id made from a hash of the address key, never from the address: it is a DOM id, and addresses hold secrets. */
function idFor(key: string, taken: ReadonlySet<string>): string {
  const id = `ori-suggest-${hashOf(key)}`;
  if (!taken.has(id)) {
    return id;
  }
  // Two addresses with one hash: the one listed later is numbered.
  let count = 2;
  while (taken.has(`${id}-${count}`)) {
    count += 1;
  }
  return `${id}-${count}`;
}

/** FNV-1a over the UTF-16 units, in base 36: short, the same on every run, and nothing to read back. */
function hashOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** `words` cut to what one line shows, never between the two halves of one character. */
function clipped(words: string): string {
  if (words.length <= MAX_WORDS_SHOWN) {
    return words;
  }
  const last = words.charCodeAt(MAX_WORDS_SHOWN - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_WORDS_SHOWN - 1 : MAX_WORDS_SHOWN;
  return `${words.slice(0, end)}…`;
}
