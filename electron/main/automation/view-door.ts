/**
 * A `ViewDoor` over one view's web contents (plan A.7): its protocol door with a fixed list of methods, its size
 * and zoom, its picture, and input marked as automation's before it is sent.
 *
 * Every door is checked at run time as well as by its type: a method outside the door's list is refused before
 * anything is sent, so is a parameter that names an execution context, and so is input that is not one of
 * `ViewInput`'s kinds or that would reach the clipboard. Nothing here logs a parameter, a result or a key.
 *
 * Pure: it is given the view and its contents as plain shapes (Electron's own fit them), and imports no `electron`.
 */
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type {
  Button,
  Modifier,
  PageMethod,
  Picture,
  ProtocolDoor,
  Size,
  ViewDoor,
  ViewInput,
} from './doors';

/** Why a protocol door refused a call or let go of one (`ProtocolFailure.code`). */
export type ProtocolRefusal =
  /** The method is not in the door's list. */
  | 'not-listed'
  /** A parameter names an execution context, or is not plain data within bounds. */
  | 'params'
  /** The door is not attached. */
  | 'not-attached'
  /** The person's developer tools are open on the contents. */
  | 'devtools'
  /** The contents have gone. */
  | 'gone'
  /** No answer within the call's time. */
  | 'timeout'
  /** The debugger let go, or the door was detached, while the call was out. */
  | 'detached';

export interface ProtocolFailure extends Error {
  readonly code: ProtocolRefusal;
}

function failure(code: ProtocolRefusal): ProtocolFailure {
  // The message is the code alone: nothing of a call's parameters or of a page goes into it.
  return Object.assign(new Error(`protocol door: ${code}`), { code });
}

/** The refusal a protocol door's rejection carries, or `null` for any other error. */
export function refusalOf(error: unknown): ProtocolRefusal | null {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return PROTOCOL_REFUSALS.includes(error.code as ProtocolRefusal)
      ? (error.code as ProtocolRefusal)
      : null;
  }
  return null;
}

const PROTOCOL_REFUSALS: readonly ProtocolRefusal[] = [
  'not-listed',
  'params',
  'not-attached',
  'devtools',
  'gone',
  'timeout',
  'detached',
];

/**
 * Keys that name, or reach, an execution context. Main builds every parameter, so one of these is a mistake of
 * main's: a context id is how a caller's script would reach `PAGE_WORLD` (the translation's world) or
 * `AUTOMATION_WORLD`, and the command line's API and the REPL's mode belong to the person's developer tools.
 */
export const CONTEXT_KEYS: readonly string[] = [
  'contextId',
  'uniqueContextId',
  'executionContextId',
  'includeCommandLineAPI',
  'replMode',
];

/** How deep and how wide a call's parameters may be: main's own never come near. */
const PARAMS_DEPTH = 16;
const PARAMS_ENTRIES = 10_000;

/** `true`: the parameters are plain data within bounds and name no execution context, at any depth. */
export function paramsAllowed(params: unknown): boolean {
  let entries = 0;
  const walk = (value: unknown, depth: number): boolean => {
    if (value === null || typeof value !== 'object') {
      return typeof value !== 'function' && typeof value !== 'symbol';
    }
    if (depth > PARAMS_DEPTH) {
      return false;
    }
    const keys = Object.keys(value);
    entries += keys.length;
    if (entries > PARAMS_ENTRIES) {
      return false;
    }
    return keys.every(
      (key) =>
        !CONTEXT_KEYS.includes(key) &&
        walk((value as Readonly<Record<string, unknown>>)[key], depth + 1),
    );
  };
  return params !== null && typeof params === 'object' && !Array.isArray(params) && walk(params, 0);
}

/** The timers a door waits with; the global ones by default. */
export interface DoorTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const GLOBAL_TIMERS: DoorTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Electron's `webContents.debugger`, as much of it as a door uses. */
export interface DebuggerLike {
  attach(protocolVersion?: string): void;
  detach(): void;
  isAttached(): boolean;
  sendCommand(method: string, commandParams?: object): Promise<unknown>;
  on(
    event: 'message',
    listener: (event: unknown, method: string, params: unknown, sessionId: string) => void,
  ): unknown;
  on(event: 'detach', listener: (event: unknown, reason: string) => void): unknown;
  off(
    event: 'message',
    listener: (event: unknown, method: string, params: unknown, sessionId: string) => void,
  ): unknown;
  off(event: 'detach', listener: (event: unknown, reason: string) => void): unknown;
}

export interface ProtocolDoorDeps<M extends PageMethod> {
  readonly debugger: DebuggerLike;
  /** The contents are gone. */
  readonly isDestroyed: () => boolean;
  /** The person's developer tools are open on the contents (AM-5: Electron 45 attaches beside them unasked). */
  readonly isDevToolsOpened: () => boolean;
  /** Calls `listener` at the contents' `devtools-opened`; answers its unsubscribe. */
  readonly onDevToolsOpened: (listener: () => void) => () => void;
  /** The door's list, checked at run time whatever the type said. */
  readonly methods: readonly M[];
  readonly timers?: DoorTimers;
}

interface Pending {
  readonly reject: (error: ProtocolFailure) => void;
}

/** The protocol of one view's contents, through which only the door's methods go. */
export function createProtocolDoor<M extends PageMethod>(
  deps: ProtocolDoorDeps<M>,
): ProtocolDoor<M> {
  const timers = deps.timers ?? GLOBAL_TIMERS;
  const methods: readonly string[] = deps.methods;
  const debug = deps.debugger;
  const eventListeners = new Set<(method: string, params: unknown) => void>();
  const detachedListeners = new Set<(reason: string) => void>();
  const pending = new Set<Pending>();
  let attached = false;
  let unsubscribe: (() => void) | null = null;

  function rejectPending(code: ProtocolRefusal): void {
    const due = [...pending];
    pending.clear();
    due.forEach((call) => call.reject(failure(code)));
  }

  /** The door lets go: every pending call fails with `code`, and the debugger's listeners go. */
  function letGo(code: ProtocolRefusal): void {
    attached = false;
    unsubscribe?.();
    unsubscribe = null;
    rejectPending(code);
  }

  /** The debugger let go of the contents by itself: they closed, or something else took it. */
  function lost(reason: string): void {
    if (!attached) {
      return;
    }
    letGo('detached');
    detachedListeners.forEach((listener) => listener(reason));
  }

  function subscribe(): () => void {
    const onMessage = (_event: unknown, method: string, params: unknown, sessionId: string) => {
      // No child target is ever attached: a message of a session is none of the door's.
      if (typeof sessionId === 'string' && sessionId !== '') {
        return;
      }
      eventListeners.forEach((listener) => listener(method, params));
    };
    const onDetach = (_event: unknown, reason: string) => lost(String(reason));
    const stopDevTools = deps.onDevToolsOpened(() => {
      // No `detach` comes when the person's developer tools open (S1): the door lets go itself.
      if (!attached) {
        return;
      }
      letGo('devtools');
      if (!deps.isDestroyed() && debug.isAttached()) {
        debug.detach();
      }
      detachedListeners.forEach((listener) => listener('devtools'));
    });
    debug.on('message', onMessage);
    debug.on('detach', onDetach);
    return () => {
      debug.off('message', onMessage);
      debug.off('detach', onDetach);
      stopDevTools();
    };
  }

  return {
    get attached() {
      return attached;
    },
    attach() {
      if (deps.isDestroyed()) {
        return 'gone';
      }
      if (deps.isDevToolsOpened()) {
        return 'busy';
      }
      if (attached && debug.isAttached()) {
        return 'attached';
      }
      if (attached) {
        // The debugger let go without a `detach` event: what was out will never be answered, and the old
        // listeners go before new ones come, so that nothing is heard twice.
        letGo('detached');
      }
      if (debug.isAttached()) {
        return 'busy';
      }
      try {
        debug.attach('1.3');
      } catch {
        // It throws when something already holds it.
        return 'busy';
      }
      attached = true;
      unsubscribe = subscribe();
      return 'attached';
    },
    detach() {
      const was = attached;
      letGo('detached');
      if (was && !deps.isDestroyed() && debug.isAttached()) {
        debug.detach();
      }
    },
    send(method, params, ms) {
      if (!methods.includes(method)) {
        return Promise.reject(failure('not-listed'));
      }
      if (!paramsAllowed(params)) {
        return Promise.reject(failure('params'));
      }
      if (deps.isDestroyed()) {
        return Promise.reject(failure('gone'));
      }
      if (deps.isDevToolsOpened()) {
        return Promise.reject(failure('devtools'));
      }
      if (!attached) {
        return Promise.reject(failure('not-attached'));
      }
      const limit = Number.isFinite(ms) && ms > 0 ? ms : 0;
      return new Promise<unknown>((resolve, reject) => {
        let done = false;
        const timer = timers.setTimeout(() => finish(() => reject(failure('timeout'))), limit);
        const call: Pending = { reject: (error) => finish(() => reject(error)) };
        function finish(settle: () => void): void {
          if (done) {
            return;
          }
          done = true;
          timers.clearTimeout(timer);
          pending.delete(call);
          settle();
        }
        pending.add(call);
        debug.sendCommand(method, { ...params }).then(
          (result) => finish(() => resolve(result)),
          // Chromium's error names the method and its own reason: nothing of the page's, and nothing logged.
          () => finish(() => reject(failure(deps.isDestroyed() ? 'gone' : 'detached'))),
        );
      });
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    onDetached(listener) {
      detachedListeners.add(listener);
      return () => {
        detachedListeners.delete(listener);
      };
    },
  };
}

/**
 * Which input now arriving is automation's. The door records, before it sends an event, the `input-event` type
 * it will arrive as; the view's `input-event` listener takes the mark. Keys and the mouse's move, down and up
 * arrive inside the call (S1, AM-8), so the door drops their mark when the call returns, whether it was taken or
 * not (a key that `before-input-event` kept from the page never arrives). Only a wheel's mark outlives its call,
 * for its `mouseWheel` may come after it, and a mark older than a second is no one's.
 *
 * A person whose event of the same type arrives inside automation's call, or while a wheel's mark waits, may take
 * that mark: that only makes one event of the person's count as automation's, never one of automation's as the
 * person's.
 */
export interface InputMarks {
  /**
   * Records the event as automation's before it is sent. Answers a function that drops this one mark if it is
   * still there (nothing when it was taken).
   */
  expect(event: ViewInput): () => void;
  /** `true`: the input is automation's, and its mark is used up. */
  take(input: { readonly type: string }): boolean;
  clear(): void;
}

/** How long a mark waits for its event. */
export const MARK_MS = 1_000;

/** The `input-event` types each kind of `ViewInput` arrives as. `edit` sends no event. */
export function arrivesAs(event: ViewInput): readonly string[] {
  switch (event.kind) {
    case 'move':
      return ['mouseMove'];
    case 'down':
      return ['mouseDown'];
    case 'up':
      return ['mouseUp'];
    case 'wheel':
      return ['mouseWheel'];
    case 'keyDown':
      return ['rawKeyDown', 'keyDown'];
    case 'keyUp':
      return ['keyUp'];
    case 'char':
      return ['char'];
    case 'edit':
      return [];
  }
}

interface Mark {
  readonly types: readonly string[];
  readonly at: number;
}

export function createInputMarks(deps: { now(): number }): InputMarks {
  let marks: readonly Mark[] = [];
  const fresh = (): void => {
    const now = deps.now();
    marks = marks.filter((mark) => now - mark.at < MARK_MS && now >= mark.at);
  };
  return {
    expect(event) {
      const types = arrivesAs(event);
      if (!types.length) {
        return () => undefined;
      }
      fresh();
      // Each mark is its own object, so that dropping one never drops another of the same type and time.
      const mark: Mark = { types, at: deps.now() };
      marks = [...marks, mark];
      return () => {
        marks = marks.filter((each) => each !== mark);
      };
    },
    take(input) {
      fresh();
      const index = marks.findIndex((mark) => mark.types.includes(input.type));
      if (index < 0) {
        return false;
      }
      marks = [...marks.slice(0, index), ...marks.slice(index + 1)];
      return true;
    },
    clear() {
      marks = [];
    },
  };
}

const BUTTONS: readonly Button[] = ['left', 'right', 'middle'];
const MODIFIERS: readonly Modifier[] = ['shift', 'control', 'alt', 'meta'];
const EDITS: readonly string[] = ['selectAll', 'undo', 'redo'];
const KINDS: readonly string[] = [
  'move',
  'down',
  'up',
  'wheel',
  'keyDown',
  'keyUp',
  'char',
  'edit',
];

function isCoordinate(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) <= AUTOMATION_LIMITS.coordinate
  );
}

function isListOf<T extends string>(value: unknown, known: readonly T[]): value is readonly T[] {
  return (
    Array.isArray(value) &&
    value.length <= known.length &&
    new Set(value).size === value.length &&
    value.every((each) => known.includes(each as T))
  );
}

/** A key code as Electron's accelerators name keys: a character or a name, without control characters. */
function isKeyCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= AUTOMATION_LIMITS.chord &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

/** `true`: the event is one of `ViewInput`'s kinds, with every value in bounds. */
export function isViewInput(event: unknown): event is ViewInput {
  if (event === null || typeof event !== 'object') {
    return false;
  }
  const e = event as Readonly<Record<string, unknown>>;
  if (typeof e['kind'] !== 'string' || !KINDS.includes(e['kind'])) {
    return false;
  }
  if (e['kind'] === 'edit') {
    return typeof e['command'] === 'string' && EDITS.includes(e['command']);
  }
  if (!isListOf(e['modifiers'], MODIFIERS)) {
    return false;
  }
  switch (e['kind']) {
    case 'move':
      return isCoordinate(e['x']) && isCoordinate(e['y']) && isListOf(e['held'], BUTTONS);
    case 'down':
    case 'up':
      return (
        isCoordinate(e['x']) &&
        isCoordinate(e['y']) &&
        typeof e['button'] === 'string' &&
        BUTTONS.includes(e['button'] as Button) &&
        (e['clicks'] === 1 || e['clicks'] === 2 || e['clicks'] === 3)
      );
    case 'wheel':
      return (
        isCoordinate(e['x']) &&
        isCoordinate(e['y']) &&
        isCoordinate(e['dx']) &&
        isCoordinate(e['dy'])
      );
    default:
      // Enter types a carriage return (`chords.ts`): the one control character a `char` event may carry.
      return isKeyCode(e['keyCode']) || (e['kind'] === 'char' && e['keyCode'] === '\r');
  }
}

/**
 * A key event that would copy, cut or paste: C, X or V with Control or Meta, Insert with Shift or Control, Delete
 * with Shift, and the keys named Copy, Cut and Paste. Never sent, whatever the caller checked before.
 */
export function isClipboardKey(event: ViewInput): boolean {
  if (event.kind !== 'keyDown' && event.kind !== 'keyUp' && event.kind !== 'char') {
    return false;
  }
  const key = event.keyCode.toLowerCase();
  const has = (modifier: Modifier): boolean => event.modifiers.includes(modifier);
  return (
    ['copy', 'cut', 'paste'].includes(key) ||
    (['c', 'x', 'v'].includes(key) && (has('control') || has('meta'))) ||
    (key === 'insert' && (has('shift') || has('control'))) ||
    (key === 'delete' && has('shift'))
  );
}

/**
 * A press that would paste the person's primary selection: on Linux (X11, and Wayland with a primary selection)
 * Blink pastes what the person last selected, in any app, at a middle button's release over editable text, and an
 * event `sendInputEvent` sends reaches Blink as a person's does. So a middle button's down and up are never sent
 * there, as the clipboard's chords are not: the page could then read the selection. macOS and Windows have no
 * primary selection.
 */
export function pastesSelection(event: ViewInput, platform: string): boolean {
  return (
    platform === 'linux' &&
    (event.kind === 'down' || event.kind === 'up') &&
    event.button === 'middle'
  );
}

type ElectronModifier = Modifier | 'leftbuttondown' | 'middlebuttondown' | 'rightbuttondown';

const HELD_FLAG: Readonly<Record<Button, ElectronModifier>> = {
  left: 'leftbuttondown',
  middle: 'middlebuttondown',
  right: 'rightbuttondown',
};

/** The event `sendInputEvent` takes, as Electron names it. */
export type SentInput =
  | {
      readonly type: 'mouseMove' | 'mouseDown' | 'mouseUp';
      readonly x: number;
      readonly y: number;
      readonly button?: Button;
      readonly clickCount?: number;
      readonly modifiers: ElectronModifier[];
    }
  | {
      readonly type: 'mouseWheel';
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly canScroll: boolean;
      readonly modifiers: ElectronModifier[];
    }
  | {
      readonly type: 'keyDown' | 'keyUp' | 'char';
      readonly keyCode: string;
      readonly modifiers: ElectronModifier[];
    };

/** `0` for `-0`: a delta that does not move says so plainly. */
const flip = (delta: number): number => (delta === 0 ? 0 : -delta);

/** The Electron event for one checked `ViewInput` (not `edit`). */
export function toSentInput(event: Exclude<ViewInput, { readonly kind: 'edit' }>): SentInput {
  const modifiers: ElectronModifier[] = [...event.modifiers];
  switch (event.kind) {
    case 'move':
      return {
        type: 'mouseMove',
        x: event.x,
        y: event.y,
        modifiers: [...modifiers, ...event.held.map((button) => HELD_FLAG[button])],
      };
    case 'down':
    case 'up':
      return {
        type: event.kind === 'down' ? 'mouseDown' : 'mouseUp',
        x: event.x,
        y: event.y,
        button: event.button,
        clickCount: event.clicks,
        modifiers,
      };
    case 'wheel':
      // `dy > 0` scrolls the page down; Chromium's wheel delta is positive upward (towards the top).
      return {
        type: 'mouseWheel',
        x: event.x,
        y: event.y,
        deltaX: flip(event.dx),
        deltaY: flip(event.dy),
        canScroll: true,
        modifiers,
      };
    default:
      return { type: event.kind, keyCode: event.keyCode, modifiers };
  }
}

/** How long a view that is kept drawing (`keepDrawing`) is given to draw before its picture is taken again. */
export const REDRAW_MS = 100;

/** A picture `capturePage` gives, as much of it as a view door reads. */
export interface CapturedImage {
  isEmpty(): boolean;
  getSize(): { readonly width: number; readonly height: number };
  toBitmap(): Uint8Array;
}

/** A view's web contents, as much of them as a view door uses. */
export interface ViewContents {
  readonly debugger: DebuggerLike;
  isDestroyed(): boolean;
  isDevToolsOpened(): boolean;
  getZoomFactor(): number;
  capturePage(rect: undefined, options: { readonly stayHidden: boolean }): Promise<CapturedImage>;
  sendInputEvent(event: SentInput): void;
  selectAll(): void;
  undo(): void;
  redo(): void;
  on(event: 'devtools-opened', listener: () => void): unknown;
  off(event: 'devtools-opened', listener: () => void): unknown;
}

export interface ViewDoorDeps<M extends PageMethod> {
  readonly view: {
    getBounds(): {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly webContents: ViewContents;
  };
  /** `PAGE_METHODS` for a tab, `UI_METHODS` for the window's UI. */
  readonly methods: readonly M[];
  readonly now?: () => number;
  readonly timers?: DoorTimers;
  /** `process.platform` by default: on Linux a middle press is refused (`pastesSelection`). */
  readonly platform?: string;
  /**
   * Keeps the view drawing until the function it answers is called: the window UI's door has it (`ui-wait.ts`),
   * a tab's door does not (a tab is made to draw by `fit`).
   */
  readonly keepDrawing?: () => () => void;
}

/**
 * A view door with, beside it, the marks its view's `input-event` listener reads (the tab controller for a tab,
 * the window for its UI). A `TabDoor` is made from one and does not pass `marks` on.
 */
export type MarkedViewDoor<M extends PageMethod> = ViewDoor<M> & { readonly marks: InputMarks };

/** One view's door, for the automation service alone. */
export function createViewDoor<M extends PageMethod>(deps: ViewDoorDeps<M>): MarkedViewDoor<M> {
  const contents = deps.view.webContents;
  const marks = createInputMarks({ now: deps.now ?? Date.now });
  const platform = deps.platform ?? process.platform;
  const timers = deps.timers ?? GLOBAL_TIMERS;
  const protocol = createProtocolDoor<M>({
    debugger: contents.debugger,
    isDestroyed: () => contents.isDestroyed(),
    isDevToolsOpened: () => !contents.isDestroyed() && contents.isDevToolsOpened(),
    onDevToolsOpened: (listener) => {
      contents.on('devtools-opened', listener);
      return () => {
        if (!contents.isDestroyed()) {
          contents.off('devtools-opened', listener);
        }
      };
    },
    methods: deps.methods,
    timers: deps.timers,
  });

  const size = (): Size | null => {
    const { width, height } = deps.view.getBounds();
    return width > 0 && height > 0 ? { width, height } : null;
  };

  return {
    protocol,
    marks,
    size,
    ...(deps.keepDrawing ? { keepDrawing: deps.keepDrawing } : {}),
    zoom: () => contents.getZoomFactor(),
    async capture(): Promise<Picture | null> {
      if (contents.isDestroyed()) {
        return null;
      }
      const take = async (): Promise<CapturedImage | null> => {
        try {
          const image = await contents.capturePage(undefined, { stayHidden: true });
          return contents.isDestroyed() || image.isEmpty() ? null : image;
        } catch {
          return null;
        }
      };
      let image = await take();
      if (image === null && deps.keepDrawing && !contents.isDestroyed()) {
        // A view that has not drawn since it was hidden has no picture ("Current display surface not available
        // for capture"): the UI of a window that opened behind the others on a locked screen draws nothing until
        // something in it changes. Kept drawing for a moment, it draws, and the picture is taken again.
        const release = deps.keepDrawing();
        try {
          await new Promise<void>((resolve) => {
            timers.setTimeout(resolve, REDRAW_MS);
          });
          image = contents.isDestroyed() ? null : await take();
        } finally {
          release();
        }
      }
      if (image === null) {
        return null;
      }
      try {
        // Device pixels (S2): `getScaleFactors()` says `[1]` whatever the display, so the scale is read from
        // the picture against the view's own bounds (AM-4).
        const { width, height } = image.getSize();
        const bounds = deps.view.getBounds();
        if (width <= 0 || height <= 0 || bounds.width <= 0) {
          return null;
        }
        const bitmap = image.toBitmap();
        if (bitmap.length !== width * height * 4) {
          return null;
        }
        return { bitmap, width, height, scale: width / bounds.width };
      } catch {
        return null;
      }
    },
    input(event) {
      if (contents.isDestroyed()) {
        return false;
      }
      if (!isViewInput(event)) {
        throw new TypeError('Not an input a view door sends.');
      }
      if (isClipboardKey(event)) {
        throw new TypeError('Copy, cut and paste are never sent.');
      }
      if (event.kind === 'edit') {
        // The editing commands of the contents themselves (a synthetic Cmd+A selects nothing on macOS). Never
        // copy, cut, paste or the clipboard.
        if (event.command === 'selectAll') {
          contents.selectAll();
        } else if (event.command === 'undo') {
          contents.undo();
        } else {
          contents.redo();
        }
        return true;
      }
      if (pastesSelection(event, platform)) {
        throw new TypeError('A middle press is never sent where it pastes the selection.');
      }
      // The mark is set before the event goes: its `input-event` fires inside the call.
      const drop = marks.expect(event);
      try {
        contents.sendInputEvent(toSentInput(event));
      } finally {
        // Keys and the mouse's move, down and up arrive inside the call (AM-8): a mark they did not take is
        // dropped, so that no later event of the person's can take it. A wheel's `mouseWheel` may come after.
        if (event.kind !== 'wheel') {
          drop();
        }
      }
      return true;
    },
  };
}
