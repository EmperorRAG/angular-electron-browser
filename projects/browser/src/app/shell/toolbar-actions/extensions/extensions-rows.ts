import {
  ACTION_LIMITS,
  type ActionView,
  type ControlHolder,
  type ControlState,
  type ExtensionItem,
  type ExtensionsState,
} from '@oriel/contract';

/** The tab on show in this window, as the Extensions popup needs it. */
export interface ActiveTab {
  readonly id: string;
  /** It shows a web page (`content.kind === 'web'`), not one of Oriel's own pages or an error. */
  readonly web: boolean;
}

/** What the Extensions popup is drawn from. */
export interface RowsInput {
  readonly extensions: ExtensionsState;
  /** This window's `WindowState.control`. */
  readonly control: ControlState;
  readonly private: boolean;
  readonly tab: ActiveTab | null;
}

/** One extension's part of the popup: Oriel's own rows for its control, then its view. */
export interface ExtensionSection {
  readonly id: string;
  /** The extension's name, or the holder's where its item is gone. Oriel writes it as the section's heading. */
  readonly name: string;
  /** What the extension shows, or `null`. */
  readonly view: ActionView | null;
  /** The view's badge, held to `ACTION_LIMITS.badge` characters, or `null`. */
  readonly badge: string | null;
  /** It is on the window's stopped list: `{name} was stopped.`, and none of the rows below. */
  readonly stopped: boolean;
  /** `Let {name} continue`: stopped, and the window is not one an extension controls (by either slice). */
  readonly canContinue: boolean;
  /** How many of this window's tabs it holds. */
  readonly using: number;
  /** It controls this window's own interface. */
  readonly window: boolean;
  /** `Let {name} use this tab` is offered for the tab on show (never in a window an extension controls). */
  readonly handOver: boolean;
  /** Its copy is not as Oriel pinned it (part C's `damaged`): the page's words say so, and nothing is offered. */
  readonly damaged: boolean;
}

export interface ExtensionsRows {
  /** The toolbar shows the Extensions button (the popup being open keeps it too: that is the toolbar's rule). */
  readonly shown: boolean;
  /** An extension holds a tab of this window or its interface: the button carries its mark. */
  readonly inUse: boolean;
  /** The button's accessible name and tooltip. */
  readonly name: string;
  readonly sections: readonly ExtensionSection[];
}

const COUNT = new Intl.NumberFormat('en');

/**
 * A name of an extension's, set apart from the words around it (U+2068 FIRST STRONG ISOLATE … U+2069 POP
 * DIRECTIONAL ISOLATE), for text that cannot hold a `<bdi>`, such as the button's name: a name in a right-to-left
 * script cannot then reorder Oriel's words. Main strips such marks from the name itself.
 */
export function isolated(name: string): string {
  return `\u2068${name}\u2069`;
}

/** `1 tab`, `2 tabs`: what follows `{name} is using` (Appendix C). */
export function tabsWords(tabs: number): string {
  return `${COUNT.format(tabs)} ${tabs === 1 ? 'tab' : 'tabs'}`;
}

/** `{name} is using {n} tabs`, and `{name} is using 1 tab` for one (Appendix C), the name isolated. */
export function usingWords(name: string, tabs: number): string {
  return `${isolated(name)} is using ${tabsWords(tabs)}`;
}

/** The badge as Oriel draws it: whole characters, at most `ACTION_LIMITS.badge` of them; empty is none. */
function badgeOf(view: ActionView | null): string | null {
  const badge = view?.badge;
  if (!badge) {
    return null;
  }
  return [...badge].slice(0, ACTION_LIMITS.badge).join('');
}

/**
 * The view as the popup draws it in a box of its own: one with no lines and no buttons is none, so that no empty
 * frame stands under the heading (main publishes such a view for an extension whose host has set none yet, as
 * Claude's until a program connects). Its badge is drawn beside the heading in any case.
 */
function drawn(view: ActionView | null): ActionView | null {
  return view !== null && (view.lines.length > 0 || view.buttons.length > 0) ? view : null;
}

/** An item that has something to show in the popup by itself: it is on, and has an action or holds `automation`. */
function offers(item: ExtensionItem): boolean {
  return item.enabled && (item.action !== null || item.permissions.includes('automation'));
}

/** The holders the window's control names, each once, in the order tabs, window, stopped. */
function holdersOf(control: ControlState): readonly ControlHolder[] {
  const all = [
    ...Object.values(control.tabs).map((entry) => entry.holder),
    ...(control.window ? [control.window] : []),
    ...control.stopped,
  ];
  return all.filter(
    (holder, at) => all.findIndex((each) => each.extensionId === holder.extensionId) === at,
  );
}

/** Something of this window is under an extension's control: a tab, or its own interface. */
export function underControl(control: ControlState): boolean {
  return Object.keys(control.tabs).length > 0 || control.window !== null;
}

/**
 * Which extensions the toolbar's Extensions popup shows, with which rows, and the button's name. A private window
 * shows nothing at all: no button, no section.
 */
export function extensionsRows({
  extensions,
  control,
  private: isPrivate,
  tab,
}: RowsInput): ExtensionsRows {
  if (isPrivate) {
    return { shown: false, inUse: false, name: 'Extensions', sections: [] };
  }
  const named = holdersOf(control);
  const namedIds = new Set(named.map((holder) => holder.extensionId));
  const itemIds = new Set(extensions.items.map((item) => item.id));
  const held = Object.entries(control.tabs);
  const tabHeld = tab !== null && held.some(([id]) => id === tab.id);
  // Two slices say that an extension controls this window (`locked`, and the window's own `control.window`), each
  // with its own revision: either is enough to offer no person-only request, so that none is offered while one of
  // them has not yet caught up with the other. Main refuses such a request from that window in any case.
  const unlocked = extensions.locked === null && control.window === null;

  const section = (id: string, name: string, item: ExtensionItem | null): ExtensionSection => {
    const stopped = control.stopped.some((holder) => holder.extensionId === id);
    const damaged = item?.status.kind === 'damaged';
    const shown = item?.enabled && !damaged ? (item.action?.view ?? null) : null;
    return {
      id,
      name,
      view: drawn(shown),
      badge: badgeOf(shown),
      stopped,
      canContinue: stopped && unlocked,
      using: stopped ? 0 : held.filter(([, entry]) => entry.holder.extensionId === id).length,
      window: !stopped && control.window?.extensionId === id,
      handOver:
        item !== null &&
        item.enabled &&
        !damaged &&
        item.permissions.includes('automation') &&
        tab !== null &&
        tab.web &&
        !tabHeld &&
        !stopped &&
        unlocked,
      damaged,
    };
  };

  const sections = [
    ...extensions.items
      .filter((item) => offers(item) || namedIds.has(item.id))
      .map((item) => section(item.id, item.name, item)),
    ...named
      .filter((holder) => !itemIds.has(holder.extensionId))
      .map((holder) => section(holder.extensionId, holder.name, null)),
  ];

  const said = sections.flatMap((each) => [
    ...(each.using > 0 ? [usingWords(each.name, each.using)] : []),
    ...(each.window ? [`${isolated(each.name)} is controlling this window`] : []),
  ]);
  return {
    shown: extensions.items.some(offers) || named.length > 0,
    inUse: underControl(control),
    name: said.length > 0 ? `Extensions, ${said.join(', ')}` : 'Extensions',
    sections,
  };
}
