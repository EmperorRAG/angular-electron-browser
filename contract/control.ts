/**
 * What each window shows of extensions' control (`WindowState.control`): which of its tabs an extension holds,
 * whether one controls the window's own interface, and which were stopped. Main publishes it; the window UI draws
 * the band and the Extensions popup's rows from it.
 */

export interface ControlHolder {
  readonly extensionId: string;
  readonly name: string;
}

export interface ControlState {
  /** The tabs of this window an extension holds, by tab id: opened by it, or handed to it by the person. */
  readonly tabs: Readonly<
    Record<
      string,
      {
        readonly holder: ControlHolder;
        readonly how: 'opened' | 'handed';
        readonly acting: boolean;
      }
    >
  >;
  /**
   * An extension controls this window's own interface: from its first operation on the window until Stop,
   * its release, its host's end, or five minutes without one. The band says so for exactly that long.
   */
  readonly window: ControlHolder | null;
  readonly stopped: readonly ControlHolder[];
}

export const NO_CONTROL: ControlState = { tabs: {}, window: null, stopped: [] };

/**
 * One row of the band above the page, in Appendix C's words:
 * - `window`: "{name} is controlling this window." with Stop;
 * - `tab`: "{name} is controlling this tab." with Stop;
 * - `handed`: "You let {name} use this tab." with Take back.
 */
export type BandRow =
  | { readonly kind: 'window'; readonly holder: ControlHolder }
  | { readonly kind: 'tab'; readonly holder: ControlHolder; readonly tabId: string }
  | { readonly kind: 'handed'; readonly holder: ControlHolder; readonly tabId: string };

/**
 * The band's rows for a window and its active tab, the window's first. A tab an extension opened is left out
 * when the same extension controls the window, whose Stop says it all; a tab the person handed over never is,
 * since its row carries Take back. Whether the extension is acting this moment changes no word: the words say
 * how the tab was taken. A tab id that names something of every object (`__proto__`) reads nothing.
 */
export function bandRows(control: ControlState, activeTabId: string | null): readonly BandRow[] {
  const rows: BandRow[] = [];
  const whole = control.window;
  if (whole) {
    rows.push({ kind: 'window', holder: whole });
  }
  const held =
    activeTabId !== null && Object.hasOwn(control.tabs, activeTabId)
      ? control.tabs[activeTabId]
      : undefined;
  if (held && activeTabId !== null) {
    if (held.how === 'handed') {
      rows.push({ kind: 'handed', holder: held.holder, tabId: activeTabId });
    } else if (whole?.extensionId !== held.holder.extensionId) {
      rows.push({ kind: 'tab', holder: held.holder, tabId: activeTabId });
    }
  }
  return rows;
}
