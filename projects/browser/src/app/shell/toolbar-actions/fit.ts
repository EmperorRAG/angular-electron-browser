/** The actions that apply right now, before any of them has had to make room. The Oriel menu always applies. */
export interface ActionsWanted {
  readonly question: boolean;
  readonly popups: boolean;
  readonly zoom: boolean;
  readonly translate: boolean;
  readonly star: boolean;
  readonly downloads: boolean;
  readonly extensions: boolean;
  readonly private: boolean;
}

/** What is left of the actions that can make room for the address bar. */
export interface ActionsFit {
  readonly zoom: boolean;
  readonly translate: boolean;
  readonly downloads: boolean;
  readonly extensions: boolean;
  /** The private window's label shows its word, not only its icon. */
  readonly privateWord: boolean;
}

/** An action that must stay because its popup is open: the popup hangs from it and gives focus back to it. */
export interface ActionsPinned {
  readonly zoom: boolean;
  readonly translate: boolean;
  readonly downloads: boolean;
  readonly extensions: boolean;
}

// The stylesheets of the actions draw these sizes; change them together.
/** An icon button, and the private window's label once it is only an icon. */
const BUTTON = 40;
const GAP = 4;
/** The zoom button: wide enough for "500%". */
const ZOOM = 56;
/** The private window's label with its word. */
const PRIVATE_LABEL = 96;
/** What the address bar keeps for itself: its site button and about ten characters of the address. */
const ADDRESS = 120;

function widthOf(wanted: ActionsWanted, fit: ActionsFit): number {
  const widths = [
    wanted.question ? BUTTON : 0,
    wanted.popups ? BUTTON : 0,
    fit.zoom ? ZOOM : 0,
    fit.translate ? BUTTON : 0,
    wanted.star ? BUTTON : 0,
    fit.downloads ? BUTTON : 0,
    fit.extensions ? BUTTON : 0,
    wanted.private ? (fit.privateWord ? PRIVATE_LABEL : BUTTON) : 0,
    BUTTON, // the Oriel menu
  ].filter((width) => width > 0);
  return widths.reduce((sum, width) => sum + width, 0) + GAP * (widths.length - 1);
}

/**
 * Decides which actions show when the window is too narrow for all of them beside the address bar.
 *
 * `room` is the width the address bar and the actions share, in CSS pixels, or `null` while it is not known
 * (then everything shows). What makes room, in this order, each only if the one before was not enough:
 * 1. the word "Private" (its icon stays, and so does its text for assistive technology),
 * 2. the Downloads button (the Oriel menu and the shortcut still open the downloads),
 * 3. the zoom button (the Oriel menu shows the percentage and steps it),
 * 4. the Extensions button (the Oriel menu still opens the Extensions page and, while an extension controls
 *    something of the window, still stops it),
 * 5. the Translate button ("Translate page…" in the Oriel menu opens its popup, which brings the button back
 *    for as long as it is open). It goes last: it is the only sign that a page could be, or has been, translated.
 * A waiting question, blocked pop-ups, the bookmark star and the Oriel menu never make room: each is the only
 * way to what it does.
 */
export function fitActions(
  wanted: ActionsWanted,
  room: number | null,
  pinned: ActionsPinned,
): ActionsFit {
  let fit: ActionsFit = {
    zoom: wanted.zoom,
    translate: wanted.translate,
    downloads: wanted.downloads,
    extensions: wanted.extensions,
    privateWord: wanted.private,
  };
  if (room === null) {
    return fit;
  }
  const yields: readonly ((from: ActionsFit) => ActionsFit)[] = [
    (from) => ({ ...from, privateWord: false }),
    (from) => (pinned.downloads ? from : { ...from, downloads: false }),
    (from) => (pinned.zoom ? from : { ...from, zoom: false }),
    (from) => (pinned.extensions ? from : { ...from, extensions: false }),
    (from) => (pinned.translate ? from : { ...from, translate: false }),
  ];
  for (const step of yields) {
    if (widthOf(wanted, fit) + ADDRESS <= room) {
      break;
    }
    fit = step(fit);
  }
  return fit;
}
