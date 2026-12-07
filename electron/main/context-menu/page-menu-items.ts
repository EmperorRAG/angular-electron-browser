/**
 * What the menu for a right-click in a web page offers, as plain data. `page-menu.ts` turns the items into
 * Electron's menu and carries them out.
 *
 * The page says what was clicked (its link, its image, the text it lets the person select), so all of it is
 * hostile here. An address is offered only when the browser would open it for a page, and text a page chose is
 * cleaned before a label shows it. Pure: no Electron, so every kind of click is tested with plain facts.
 */
import {
  type Settings,
  schemeOf,
  searchEngineName,
  searchTemplateOf,
  searchUrl,
} from '@oriel/contract';
import { navigationVerdict } from '../sessions/url-policy';

/** What the page can do with the text it holds, as the page's renderer reports it. */
export interface PageEditFacts {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canCut: boolean;
  readonly canCopy: boolean;
  readonly canPaste: boolean;
  readonly canSelectAll: boolean;
}

/** What was clicked, and where the page is. The names that come from Electron's `ContextMenuParams` keep theirs. */
export interface PageMenuFacts {
  /** The page is in a private window. */
  readonly private: boolean;
  /** The address of the link that was clicked, or `''`. */
  readonly linkURL: string;
  /** What kind of element was clicked: `image`, `video`, `canvas`… or `none`. */
  readonly mediaType: string;
  /** The address of the image (or other media) that was clicked, or `''`. */
  readonly srcURL: string;
  /** The image has loaded, so there is a picture to copy. */
  readonly hasImageContents: boolean;
  readonly selectionText: string;
  readonly isEditable: boolean;
  /** The kind of form field, as Chromium names it: `input-text`, `input-password`, `text-area`… or `none`. */
  readonly formControlType: string;
  /** The misspelt word that was clicked in an editable field, or `''`. */
  readonly misspelledWord: string;
  readonly dictionarySuggestions: readonly string[];
  readonly editFlags: PageEditFacts;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** Which search engine a search for the selection goes to. */
  readonly settings: Settings;
}

/** What choosing an item does. Each is carried out by `page-menu.ts`. */
export type PageMenuAction =
  | 'spelling.replace'
  | 'spelling.add'
  | 'link.openTab'
  | 'link.openWindow'
  | 'link.openPrivateWindow'
  | 'link.copyAddress'
  | 'image.openTab'
  | 'image.save'
  | 'image.copy'
  | 'image.copyAddress'
  | 'selection.copy'
  | 'selection.search'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.cut'
  | 'edit.copy'
  | 'edit.paste'
  | 'edit.pasteAsText'
  | 'edit.selectAll'
  | 'page.back'
  | 'page.forward'
  | 'page.reload'
  | 'page.print'
  | 'inspect';

export type PageMenuItem =
  | {
      readonly kind: 'item';
      readonly id: PageMenuAction;
      readonly label: string;
      readonly enabled: boolean;
      /** What the action works on: the address to open, copy or save, the word to put in, the search to run. */
      readonly value?: string;
    }
  | { readonly kind: 'separator' };

/** The search label shows this many characters of the selection at most. */
const MAX_SHOWN_SELECTION = 30;
/** A search needs no more of the selection than this. A page can select megabytes. */
const MAX_SEARCH_TEXT = 1000;
/** Images that can be saved through the downloads. Anything else (`file:`, the browser's own) is not offered. */
const SAVABLE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'data', 'blob']);

// Marks that reorder the text around them: a selection could make "Search … for" read as something else.
const BIDI_CONTROLS = /\p{Bidi_Control}/gu;
// Control characters, line breaks and every kind of space: a label is one line.
const BLANKS = /[\p{Cc}\p{Z}\s]+/gu;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const SEPARATOR: PageMenuItem = { kind: 'separator' };

function item(
  id: PageMenuAction,
  label: string,
  enabled = true,
  value?: string,
): PageMenuItem & { readonly kind: 'item' } {
  return value === undefined
    ? { kind: 'item', id, label, enabled }
    : { kind: 'item', id, label, enabled, value };
}

/** Text a page gave, fit for a label: on one line, without marks that reorder it, and without spaces at the ends. */
function cleaned(text: string): string {
  return text.replace(BIDI_CONTROLS, '').replace(BLANKS, ' ').trim();
}

/** The start of `text`, cut between characters as a reader sees them, with an ellipsis when something was cut. */
function shortened(text: string, max: number): string {
  const parts = Array.from(graphemes.segment(text), (each) => each.segment);
  return parts.length <= max ? text : `${parts.slice(0, max).join('').trimEnd()}…`;
}

/** The browser opens an address from the menu only where a page itself could go. */
function opensFromPage(url: string): boolean {
  return url !== '' && navigationVerdict({ url, initiator: 'page', mainFrame: true }) === 'allow';
}

function spellingGroup(facts: PageMenuFacts): PageMenuItem[] {
  const word = cleaned(facts.misspelledWord);
  if (!facts.isEditable || !word) {
    return [];
  }
  const suggestions = [...new Set(facts.dictionarySuggestions.map(cleaned))]
    .filter(Boolean)
    .slice(0, 5)
    .map((suggestion) => item('spelling.replace', suggestion, true, suggestion));
  return [
    ...suggestions,
    ...(suggestions.length ? [SEPARATOR] : []),
    item('spelling.add', 'Add to dictionary', true, word),
  ];
}

function linkGroup(facts: PageMenuFacts): PageMenuItem[] {
  const url = facts.linkURL;
  if (!opensFromPage(url)) {
    return [];
  }
  return [
    item('link.openTab', 'Open link in new tab', true, url),
    // A new window from a private one is private too.
    item('link.openWindow', 'Open link in new window', true, url),
    ...(facts.private
      ? []
      : [item('link.openPrivateWindow', 'Open link in private window', true, url)]),
    item('link.copyAddress', 'Copy link address', true, url),
  ];
}

function imageGroup(facts: PageMenuFacts): PageMenuItem[] {
  const url = facts.srcURL;
  if (facts.mediaType !== 'image' || !url) {
    return [];
  }
  return [
    ...(opensFromPage(url) ? [item('image.openTab', 'Open image in new tab', true, url)] : []),
    ...(SAVABLE_SCHEMES.has(schemeOf(url)) ? [item('image.save', 'Save image', true, url)] : []),
    item('image.copy', 'Copy image', facts.hasImageContents),
    item('image.copyAddress', 'Copy image address', true, url),
  ];
}

function selectionGroup(facts: PageMenuFacts): PageMenuItem[] {
  const text = cleaned(facts.selectionText.slice(0, MAX_SEARCH_TEXT));
  if (!text) {
    return [];
  }
  const { settings } = facts;
  const search = item(
    'selection.search',
    `Search ${searchEngineName(settings)} for “${shortened(text, MAX_SHOWN_SELECTION)}”`,
    true,
    searchUrl(text, searchTemplateOf(settings)),
  );
  return [
    // In a field, "Copy" is with the field's own items.
    ...(facts.isEditable ? [] : [item('selection.copy', 'Copy', facts.editFlags.canCopy)]),
    // What is typed in a password field never goes to a search engine.
    ...(facts.formControlType === 'input-password' ? [] : [search]),
  ];
}

function editableGroup(facts: PageMenuFacts): PageMenuItem[] {
  if (!facts.isEditable) {
    return [];
  }
  const flags = facts.editFlags;
  return [
    item('edit.undo', 'Undo', flags.canUndo),
    item('edit.redo', 'Redo', flags.canRedo),
    SEPARATOR,
    item('edit.cut', 'Cut', flags.canCut),
    item('edit.copy', 'Copy', flags.canCopy),
    item('edit.paste', 'Paste', flags.canPaste),
    item('edit.pasteAsText', 'Paste as plain text', flags.canPaste),
    item('edit.selectAll', 'Select all', flags.canSelectAll),
  ];
}

function pageGroup(facts: PageMenuFacts): PageMenuItem[] {
  return [
    item('page.back', 'Back', facts.canGoBack),
    item('page.forward', 'Forward', facts.canGoForward),
    item('page.reload', 'Reload'),
    SEPARATOR,
    item('page.print', 'Print'),
  ];
}

/**
 * The menu for one click in a page: a group of items for each thing that was clicked, in a fixed order (spelling,
 * link, image, selection, editable field), the page's own items when none of those applies, and "Inspect" last.
 * Groups are kept apart by separators; the menu never starts or ends with one, and never has two in a row.
 */
export function pageMenuItems(facts: PageMenuFacts): readonly PageMenuItem[] {
  const groups = [
    spellingGroup(facts),
    linkGroup(facts),
    imageGroup(facts),
    selectionGroup(facts),
    editableGroup(facts),
  ].filter((group) => group.length > 0);
  if (!groups.length) {
    groups.push(pageGroup(facts));
  }
  groups.push([item('inspect', 'Inspect')]);
  return groups.flatMap((group, index) => (index === 0 ? group : [SEPARATOR, ...group]));
}
