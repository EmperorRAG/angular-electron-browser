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
