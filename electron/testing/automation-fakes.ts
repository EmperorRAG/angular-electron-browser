/**
 * Fakes for the automation service's specs: protocol, tab and window doors, the extensions service, an image kit
 * and timers that run when told. For tests only: nothing that ships imports this file, and it imports nothing
 * from Vitest, so `electron/tsconfig.json` checks it.
 */
import {
  type CommandId,
  EXTENSION_PERMISSIONS,
  type ExtensionItem,
  type ExtensionPermission,
  type TabContent,
} from '@oriel/contract';
import type { Answer } from '../extension-host/ext-protocol';
import type { Automation, AutomationDeps } from '../main/automation/automation';
import type { ImageKit } from '../main/automation/capture';
import {
  type AreaAccount,
  type CommandOutcome,
  type OfferedMenu,
  PAGE_METHODS,
  type PageMethod,
  type Picture,
  type ProtocolDoor,
  type Size,
  type TabDoor,
  UI_METHODS,
  type UiMethod,
  type ViewInput,
  type WindowDoor,
} from '../main/automation/doors';
import type { ExtensionsService, Question } from '../main/extensions/types';
import type { Timers } from '../main/ipc/throttle';

/** Lets every promise that is ready run. */
export async function settleMicrotasks(rounds = 20): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await Promise.resolve();
  }
}

export interface FakeTimers {
  readonly timers: Timers;
  /** Moves the clock on by `ms`, running each timer that falls due in order, with the promises it starts. */
  advance(ms: number): Promise<void>;
  /** The timers waiting now. */
  pending(): number;
}

export function fakeTimers(start = 1_000): FakeTimers {
  let now = start;
  let handles = 0;
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  const timers: Timers = {
    now: () => now,
    setTimeout: (run, ms) => {
      handles += 1;
      waiting.set(handles, { at: now + Math.max(0, ms), run });
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    async advance(ms) {
      const until = now + ms;
      await settleMicrotasks();
      for (;;) {
        let next: [number, { readonly at: number; readonly run: () => void }] | undefined;
        for (const entry of waiting) {
          if (entry[1].at <= until && (next === undefined || entry[1].at < next[1].at)) {
            next = entry;
          }
        }
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].run();
        await settleMicrotasks();
      }
      now = until;
      await settleMicrotasks();
    },
    pending: () => waiting.size,
  };
}

export interface SentCall {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly ms: number;
}

export interface FakeProtocolDoor<M extends PageMethod> extends ProtocolDoor<M> {
  readonly sent: SentCall[];
  /** What `send` answers for a method: a value, or a function of the parameters. */
  readonly answers: Map<string, unknown>;
  /** Methods that never answer (they reject after their `ms`, as the real door does). */
  readonly hanging: Set<string>;
  /** Methods that reject at once. */
  readonly rejecting: Set<string>;
  /** What `attach()` answers next. */
  attachAnswer: 'attached' | 'busy' | 'gone';
  attaches: number;
  emit(method: string, params: unknown): void;
  /** The contents detached it (developer tools, a crash, the contents' end). */
  lose(reason: string): void;
}

/**
 * A protocol door that refuses a method outside its list, records every `send` with its parameters, and can
 * hang, reject or emit events. `log` receives `send:<name>:<method>` and `detach:<name>` in order.
 */
export function fakeProtocolDoor<M extends PageMethod>(
  methods: readonly M[],
  options: { readonly name: string; readonly timers: Timers; readonly log?: string[] },
): FakeProtocolDoor<M> {
  const events = new Set<(method: string, params: unknown) => void>();
  const detached = new Set<(reason: string) => void>();
  const pending = new Set<(error: Error) => void>();
  let attached = false;
  const door: FakeProtocolDoor<M> = {
    sent: [],
    answers: new Map(),
    hanging: new Set(),
    rejecting: new Set(),
    attachAnswer: 'attached',
    attaches: 0,
    get attached() {
      return attached;
    },
    attach() {
      door.attaches += 1;
      if (door.attachAnswer === 'attached') {
        if (attached) {
          return 'busy';
        }
        attached = true;
      }
      return door.attachAnswer;
    },
    detach() {
      if (!attached) {
        return;
      }
      attached = false;
      options.log?.push(`detach:${options.name}`);
      for (const reject of [...pending]) {
        reject(new Error('detached'));
      }
      for (const listener of [...detached]) {
        listener('target closed');
      }
    },
    send(method, params, ms) {
      if (!(methods as readonly string[]).includes(method)) {
        return Promise.reject(new Error(`${method} is not in the door's list`));
      }
      door.sent.push({ method, params, ms });
      options.log?.push(`send:${options.name}:${method}`);
      if (!attached) {
        return Promise.reject(new Error('not attached'));
      }
      if (door.rejecting.has(method)) {
        return Promise.reject(new Error('refused'));
      }
      return new Promise((resolve, reject) => {
        const fail = (error: Error): void => {
          pending.delete(fail);
          options.timers.clearTimeout(timer);
          reject(error);
        };
        pending.add(fail);
        const timer = options.timers.setTimeout(() => fail(new Error('time limit')), ms);
        if (door.hanging.has(method)) {
          return;
        }
        const answer = door.answers.get(method);
        pending.delete(fail);
        options.timers.clearTimeout(timer);
        resolve(
          typeof answer === 'function'
            ? (answer as (p: unknown) => unknown)(params)
            : (answer ?? {}),
        );
      });
    },
    onEvent(listener) {
      events.add(listener);
      return () => events.delete(listener);
    },
    onDetached(listener) {
      detached.add(listener);
      return () => detached.delete(listener);
    },
    emit(method, params) {
      for (const listener of [...events]) {
        listener(method, params);
      }
    },
    lose(reason) {
      attached = false;
      for (const reject of [...pending]) {
        reject(new Error(reason));
      }
      for (const listener of [...detached]) {
        listener(reason);
      }
    },
  };
  return door;
}

export function fakePicture(width: number, height: number, scale = 1): Picture {
  return { bitmap: new Uint8Array(width * height * 4), width, height, scale };
}

export interface FakeTabDoor extends TabDoor {
  readonly protocol: FakeProtocolDoor<PageMethod>;
  readonly inputs: ViewInput[];
  /** Calls of `navigate`, `back`, `forward`, `reload`, `activate`, `close`, `leaveFullscreen`, `fit`. */
  readonly calls: string[];
  state: {
    url: string;
    title: string;
    shows: TabContent['kind'];
    onShow: boolean;
    size: Size | null;
    document: number;
    gone: boolean;
    zoom: number;
    picture: Picture | null;
    isolated: unknown;
  };
  /** The page moved to another document. */
  moveDocument(url?: string): void;
}

export function fakeTabDoor(options: {
  readonly tabId: string;
  readonly windowId: string;
  readonly timers: Timers;
  readonly url?: string;
  readonly shows?: TabContent['kind'];
  readonly onShow?: boolean;
  readonly log?: string[];
}): FakeTabDoor {
  const log = options.log;
  const protocol = fakeProtocolDoor(PAGE_METHODS, {
    name: options.tabId,
    timers: options.timers,
    ...(log ? { log } : {}),
  });
  const door: FakeTabDoor = {
    tabId: options.tabId,
    windowId: options.windowId,
    protocol,
    inputs: [],
    calls: [],
    state: {
      url: options.url ?? 'https://example.com/',
      title: 'Example',
      shows: options.shows ?? 'web',
      onShow: options.onShow ?? true,
      size: { width: 800, height: 600 },
      document: 1,
      gone: false,
      zoom: 1,
      picture: fakePicture(800, 600),
      isolated: null,
    },
    moveDocument(url) {
      door.state.document += 1;
      if (url !== undefined) {
        door.state.url = url;
      }
    },
    size: () => door.state.size,
    zoom: () => door.state.zoom,
    capture: () => Promise.resolve(door.state.picture),
    input(event) {
      if (door.state.gone) {
        return false;
      }
      door.inputs.push(event);
      log?.push(`input:${options.tabId}:${event.kind}`);
      return true;
    },
    document: () => door.state.document,
    shows: () => door.state.shows,
    url: () => door.state.url,
    title: () => door.state.title,
    onShow: () => door.state.onShow,
    fit() {
      door.calls.push('fit');
      return Promise.resolve();
    },
    navigate(url) {
      door.calls.push(`navigate ${url}`);
    },
    back: () => door.calls.push('back') && undefined,
    forward: () => door.calls.push('forward') && undefined,
    reload: () => door.calls.push('reload') && undefined,
    activate: () => door.calls.push('activate') && undefined,
    close: () => door.calls.push('close') && undefined,
    leaveFullscreen: () => door.calls.push('leaveFullscreen') && undefined,
    isolated: () => Promise.resolve(door.state.isolated),
  };
  return door;
}

export interface FakeAsk {
  readonly question: Question;
  readonly signal: AbortSignal | undefined;
  answer(value: { readonly yes: boolean; readonly checked: boolean } | null): void;
  /** Not yet answered nor dismissed. */
  open(): boolean;
}

export interface FakeWindowDoor extends WindowDoor {
  readonly ui: WindowDoor['ui'] & {
    readonly protocol: FakeProtocolDoor<UiMethod>;
    readonly inputs: ViewInput[];
  };
  readonly commands: CommandId[];
  readonly asks: FakeAsk[];
  state: {
    account: AreaAccount;
    activeTab: string | null;
    keyboard: 'ui' | 'page';
    asking: boolean;
    modal: boolean;
    size: Size;
    picture: Picture | null;
    /** What the command runner says of each command it is given (`ran` unless a test says otherwise). */
    outcome: CommandOutcome;
  };
}

export const WINDOW_ACCOUNT: AreaAccount = {
  size: { width: 1000, height: 700 },
  ui: { x: 0, y: 0, width: 1000, height: 700 },
  page: { x: 0, y: 100, width: 1000, height: 600 },
  top: 'page',
  raised: false,
  notice: false,
  owed: false,
};

export function fakeWindowDoor(options: {
  readonly windowId: string;
  readonly timers: Timers;
  readonly activeTab?: string | null;
  readonly log?: string[];
}): FakeWindowDoor {
  const log = options.log;
  const protocol = fakeProtocolDoor(UI_METHODS, {
    name: `ui:${options.windowId}`,
    timers: options.timers,
    ...(log ? { log } : {}),
  });
  const inputs: ViewInput[] = [];
  const door: FakeWindowDoor = {
    windowId: options.windowId,
    ui: {
      protocol,
      inputs,
      size: () => door.state.account.size,
      zoom: () => 1,
      capture: () => Promise.resolve(door.state.picture),
      input(event) {
        inputs.push(event);
        log?.push(`input:ui:${options.windowId}:${event.kind}`);
        return true;
      },
    },
    commands: [],
    asks: [],
    state: {
      account: WINDOW_ACCOUNT,
      activeTab: options.activeTab ?? null,
      keyboard: 'ui',
      asking: false,
      modal: false,
      size: { width: 1000, height: 700 },
      picture: fakePicture(1000, 700),
      outcome: 'ran',
    },
    account: () => door.state.account,
    activeTab: () => door.state.activeTab,
    keyboard: () => door.state.keyboard,
    isModal: () => door.state.modal,
    asking: () => door.state.asking,
    runCommand(id) {
      door.commands.push(id);
      log?.push(`command:${options.windowId}:${id}`);
      return door.state.outcome;
    },
    contentSize: () => door.state.size,
    resize(size) {
      door.state.size = size;
      return size;
    },
    // As U2's door: while a box of the system's is open on the window, `asking()` says so.
    ask(question, signal) {
      return new Promise((resolve) => {
        let open = true;
        door.state.asking = true;
        const settle = (
          value: { readonly yes: boolean; readonly checked: boolean } | null,
        ): void => {
          if (!open) {
            return;
          }
          open = false;
          door.state.asking = door.asks.some((other) => other !== entry && other.open());
          resolve(value);
        };
        const entry: FakeAsk = { question, signal, answer: settle, open: () => open };
        door.asks.push(entry);
        signal?.addEventListener('abort', () => {
          log?.push(`dismiss:${options.windowId}`);
          settle(null);
        });
      });
    },
  };
  return door;
}

export interface FakeExtensions extends Pick<
  ExtensionsService,
  'name' | 'holds' | 'site' | 'keepSite' | 'deliver' | 'hold' | 'get'
> {
  readonly kept: {
    readonly id: string;
    readonly origin: string;
    readonly setting: 'allow' | 'block';
  }[];
  readonly delivered: { readonly id: string; readonly name: string }[];
  /** Holds taken and not yet let go, by extension. */
  readonly holding: Map<string, number>;
  /** Permissions each extension holds now. */
  readonly granted: Map<string, Set<string>>;
  /** What `site` answers, by `<id> <origin>`; `ask` otherwise. */
  readonly sites: Map<string, 'allow' | 'block' | 'ask'>;
}

export function fakeExtensions(
  options: { readonly granted?: Readonly<Record<string, readonly string[]>> } = {},
): FakeExtensions {
  const granted = new Map<string, Set<string>>(
    Object.entries(options.granted ?? {}).map(([id, list]) => [id, new Set(list)]),
  );
  const extensions: FakeExtensions = {
    kept: [],
    delivered: [],
    holding: new Map(),
    granted,
    sites: new Map(),
    name: (id) => `Name of ${id}`,
    get: () =>
      [...granted.keys()].map((id): ExtensionItem => ({
        id,
        name: `Name of ${id}`,
        version: '1.0.0',
        author: 'Tests',
        description: '',
        origin: 'built-in',
        permissions: [...(granted.get(id) ?? [])].filter(
          (permission): permission is ExtensionPermission =>
            (EXTENSION_PERMISSIONS as readonly string[]).includes(permission),
        ),
        enabled: true,
        switches: [],
        sites: 0,
        status: { kind: 'idle' },
        action: null,
      })),
    holds: (id, permission) => granted.get(id)?.has(permission) === true,
    site: (id, origin) => extensions.sites.get(`${id} ${origin}`) ?? 'ask',
    keepSite(id, origin, setting) {
      extensions.kept.push({ id, origin, setting });
      extensions.sites.set(`${id} ${origin}`, setting);
    },
    deliver(id, name) {
      extensions.delivered.push({ id, name });
      return Promise.resolve('sent');
    },
    hold(id) {
      extensions.holding.set(id, (extensions.holding.get(id) ?? 0) + 1);
      let released = false;
      return () => {
        if (!released) {
          released = true;
          extensions.holding.set(id, (extensions.holding.get(id) ?? 1) - 1);
        }
      };
    },
  };
  return extensions;
}

/** Resizes by keeping the bitmap's length right, and encodes to a tagged text. */
export function fakeImageKit(): ImageKit {
  return {
    resize: (picture, size) => ({
      bitmap: new Uint8Array(size.width * size.height * 4),
      width: size.width,
      height: size.height,
      scale: 1,
    }),
    jpeg: (picture, quality) =>
      new TextEncoder().encode(`JPEG${quality}:${picture.width}x${picture.height}`),
    png: (picture) => new TextEncoder().encode(`PNG:${picture.width}x${picture.height}`),
  };
}

/** A menu the page offers: `chosen` records the index chosen. */
export function fakeMenu(labels: readonly string[]): OfferedMenu & { readonly chosen: number[] } {
  const chosen: number[] = [];
  return {
    chosen,
    items: labels.map((label, index) => ({ index, id: `item${index}`, label, enabled: true })),
    choose(index) {
      if (index < 0 || index >= labels.length) {
        return false;
      }
      chosen.push(index);
      return true;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins for the modules other helpers write (U2's `hit.ts`, U4's `capture.ts` and `picture.ts`, U5's
// `refs.ts`, `outline.ts`, `page-text.ts` and `form-value.ts`, U6's `chords.ts` and `input.ts`, P3's
// `json-value.ts`), with the stubs' signatures. A spec hands them in through `vi.mock` while those stubs do nothing.

/** What the stand-ins answer; a spec sets it. */
export const standIn: {
  /** `refs.pointOf`'s answer, or a promise that never settles when 'hang'. */
  pointOf: Point | { readonly covered: string } | 'gone' | 'out-of-reach' | 'hang';
  nodeAt: { readonly localName: string; readonly type: string } | null | 'hang';
  form:
    | { readonly ok: true; readonly value: string | boolean }
    | { readonly ok: false; readonly why: 'file' | 'not-a-field' | 'disabled' | 'no-option' }
    | 'gone'
    | null;
  /** The `pageGrey` of the last `composeWindow`. */
  grey: boolean | null;
} = { pointOf: { x: 10, y: 10 }, nodeAt: null, form: null, grey: null };

export function resetStandIn(): void {
  standIn.pointOf = { x: 10, y: 10 };
  standIn.nodeAt = null;
  standIn.form = null;
  standIn.grey = null;
}

type Point = { readonly x: number; readonly y: number };

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

interface StandInHeld {
  note(event: ViewInput): void;
  release(): readonly ViewInput[];
}

export const STAND_INS = {
  hit: {
    viewAt(a: AreaAccount, p: Point): 'ui' | 'page' | 'wait' | null {
      if (a.top === 'cover' || a.owed) {
        return 'wait';
      }
      const within = (r: { x: number; y: number; width: number; height: number }): boolean =>
        p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
      if (a.page !== null && within(a.page) && a.top === 'page') {
        return 'page';
      }
      return within(a.ui) ? 'ui' : null;
    },
  },
  input: {
    inside: (point: Point, size: Size): boolean =>
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x >= 0 &&
      point.y >= 0 &&
      point.x < size.width &&
      point.y < size.height,
    pointerInputs(
      action: 'move' | 'click' | 'drag',
      at: Point,
      options: {
        readonly from?: Point;
        readonly button: 'left' | 'right' | 'middle';
        readonly clicks: 1 | 2 | 3;
        readonly modifiers: readonly ('shift' | 'control' | 'alt' | 'meta')[];
      },
    ): readonly ViewInput[] {
      const { button, clicks, modifiers } = options;
      if (action === 'move') {
        return [{ kind: 'move', x: at.x, y: at.y, held: [], modifiers }];
      }
      const from = action === 'drag' && options.from ? options.from : at;
      const events: ViewInput[] = [
        { kind: 'move', x: from.x, y: from.y, held: [], modifiers },
        { kind: 'down', x: from.x, y: from.y, button, clicks, modifiers },
      ];
      if (action === 'drag') {
        events.push({ kind: 'move', x: at.x, y: at.y, held: [button], modifiers });
      }
      events.push({ kind: 'up', x: at.x, y: at.y, button, clicks, modifiers });
      return events;
    },
    wheelInputs: (
      at: Point,
      dx: number,
      dy: number,
      modifiers: readonly ('shift' | 'control' | 'alt' | 'meta')[],
    ): readonly ViewInput[] => [{ kind: 'wheel', x: at.x, y: at.y, dx, dy, modifiers }],
    createHeld(): StandInHeld {
      const keys = new Set<string>();
      const buttons = new Map<string, Point>();
      return {
        note(event) {
          if (event.kind === 'keyDown') {
            keys.add(event.keyCode);
          } else if (event.kind === 'keyUp') {
            keys.delete(event.keyCode);
          } else if (event.kind === 'down') {
            buttons.set(event.button, { x: event.x, y: event.y });
          } else if (event.kind === 'up') {
            buttons.delete(event.button);
          }
        },
        release() {
          const events: ViewInput[] = [];
          for (const [button, at] of buttons) {
            events.push({
              kind: 'up',
              x: at.x,
              y: at.y,
              button: button as 'left',
              clicks: 1,
              modifiers: [],
            });
          }
          for (const keyCode of keys) {
            events.push({ kind: 'keyUp', keyCode, modifiers: [] });
          }
          keys.clear();
          buttons.clear();
          return events;
        },
      };
    },
    sendAll(
      input: (event: ViewInput) => boolean,
      events: readonly ViewInput[],
      held: StandInHeld,
      signal: AbortSignal,
    ): 'sent' | 'gone' | 'aborted' {
      for (const event of events) {
        if (signal.aborted) {
          held.release().forEach(input);
          return 'aborted';
        }
        held.note(event);
        if (!input(event)) {
          return 'gone';
        }
      }
      return 'sent';
    },
  },
  chords: {
    parseChord: (text: string) => ({
      key: text,
      code: text,
      keyCode: text,
      modifiers: [],
      text: null,
    }),
    readChords(texts: readonly string[]) {
      for (const [index, text] of texts.entries()) {
        if (/^(Mod|Control|Meta)\+[CXV]$/i.test(text)) {
          return { ok: false as const, why: 'clipboard' as const, index };
        }
        if (text === 'bad') {
          return { ok: false as const, why: 'invalid' as const, index };
        }
      }
      return {
        ok: true as const,
        chords: texts.map((text) => ({
          key: text,
          code: text,
          keyCode: text,
          modifiers: [],
          text: null,
        })),
      };
    },
    isClipboardChord: (chord: { readonly keyCode: string }) =>
      /^(Mod|Control|Meta)\+[CXV]$/i.test(chord.keyCode),
    createChordCommands:
      () =>
      (chord: { readonly keyCode: string }): CommandId | undefined =>
        ({ 'Mod+T': 'tab.new', 'Mod+F': 'find.open', 'Mod+W': 'tab.close' })[chord.keyCode] as
          CommandId | undefined,
    chordInputs(chord: { readonly keyCode: string }): readonly ViewInput[] {
      if (chord.keyCode === 'Hold') {
        return [
          { kind: 'keyDown', keyCode: 'Shift', modifiers: [] },
          { kind: 'down', x: 1, y: 1, button: 'left', clicks: 1, modifiers: [] },
        ];
      }
      return [
        { kind: 'keyDown', keyCode: chord.keyCode, modifiers: [] },
        { kind: 'keyUp', keyCode: chord.keyCode, modifiers: [] },
      ];
    },
  },
  refs: {
    createRefTable(documents: { readonly ui: () => number; readonly page: () => number }) {
      const entries = new Map<
        number,
        {
          ref: number;
          view: 'ui' | 'page';
          document: number;
          backendNodeId: number;
          frameId: string | null;
          role: string;
          name: string;
        }
      >();
      const table = {
        mint(
          view: 'ui' | 'page',
          backendNodeId: number,
          frameId: string | null,
          role: string,
          name: string,
        ): number | null {
          const document = documents[view]();
          for (const entry of entries.values()) {
            if (
              entry.view === view &&
              entry.backendNodeId === backendNodeId &&
              entry.document === document
            ) {
              return entry.ref;
            }
          }
          const ref = entries.size + 1;
          entries.set(ref, { ref, view, document, backendNodeId, frameId, role, name });
          return ref;
        },
        get(ref: string) {
          const match = /^ref_([1-9]\d{0,5})$/.exec(ref);
          const entry = match ? entries.get(Number(match[1])) : undefined;
          if (!entry) {
            return null;
          }
          return entry.document === documents[entry.view]() ? entry : ('stale' as const);
        },
        get size() {
          return entries.size;
        },
      };
      return table;
    },
    parseRef: (text: string): number | null => {
      const match = /^ref_([1-9]\d{0,5})$/.exec(text);
      return match ? Number(match[1]) : null;
    },
    pointOf: () => (standIn.pointOf === 'hang' ? never() : Promise.resolve(standIn.pointOf)),
    reveal: (_protocol: unknown, entry: { readonly backendNodeId: number }) =>
      Promise.resolve(entry.backendNodeId === 404 ? ('gone' as const) : ('done' as const)),
    nodeAt: () => (standIn.nodeAt === 'hang' ? never() : Promise.resolve(standIn.nodeAt)),
  },
  outline: {
    readAxTree(value: unknown, maxNodes: number) {
      const nodes = (value as { readonly nodes?: unknown } | null)?.nodes;
      if (!Array.isArray(nodes)) {
        return null;
      }
      if (nodes.length > maxNodes) {
        return 'too-large' as const;
      }
      return nodes.map(
        (node: { id?: string; role?: string; name?: string; backendNodeId?: number }, index) => ({
          id: node.id ?? String(index),
          parent: null,
          children: [],
          ignored: false,
          role: node.role ?? 'generic',
          name: node.name ?? '',
          properties: {},
          backendNodeId: node.backendNodeId ?? null,
          frameId: null,
        }),
      );
    },
    buildOutline(
      sources: {
        readonly ui?: {
          readonly nodes: readonly {
            role: string;
            name: string;
            backendNodeId: number | null;
            frameId: string | null;
          }[];
          readonly header: string;
        };
        readonly page?: {
          readonly nodes: readonly {
            role: string;
            name: string;
            backendNodeId: number | null;
            frameId: string | null;
          }[];
          readonly header: string;
        };
      },
      refs: {
        mint(
          view: 'ui' | 'page',
          id: number,
          frame: string | null,
          role: string,
          name: string,
        ): number | null;
      },
      options: { readonly maxChars: number },
    ) {
      const lines: string[] = [];
      let count = 0;
      for (const view of ['ui', 'page'] as const) {
        const source = sources[view];
        if (!source) {
          continue;
        }
        lines.push(source.header);
        for (const node of source.nodes) {
          const ref =
            node.backendNodeId === null
              ? null
              : refs.mint(view, node.backendNodeId, node.frameId, node.role, node.name);
          count += ref === null ? 0 : 1;
          lines.push(
            `- ${node.role} ${JSON.stringify(node.name)}${ref === null ? '' : ` [ref_${ref}]`}`,
          );
        }
      }
      const outline = lines.join('\n');
      return {
        outline: outline.slice(0, options.maxChars),
        refs: count,
        truncated: outline.length > options.maxChars,
      };
    },
    quoted: (text: string, max: number) => JSON.stringify(text.slice(0, max)),
  },
  pageText: {
    pageTextScript: (maxChars: number) => `pageText(${maxChars})`,
    readPageText(value: unknown) {
      const read = value as {
        title?: unknown;
        url?: unknown;
        text?: unknown;
        truncated?: unknown;
      } | null;
      return read &&
        typeof read.text === 'string' &&
        typeof read.title === 'string' &&
        typeof read.url === 'string' &&
        typeof read.truncated === 'boolean'
        ? { title: read.title, url: read.url, text: read.text, truncated: read.truncated }
        : null;
    },
  },
  formValue: {
    FORM_VALUE_FUNCTION: 'function (value) { return null; }',
    readFormAnswer: () => null,
    setFormValue: (_protocol: unknown, _entry: unknown, value: string | number | boolean) =>
      Promise.resolve(
        standIn.form ?? {
          ok: true as const,
          value: typeof value === 'boolean' ? value : String(value),
        },
      ),
  },
  capture: {
    composeWindow(
      account: AreaAccount,
      ui: Picture,
      page: Picture | null,
      pageGrey: boolean,
    ): Picture | null {
      void page;
      standIn.grey = pageGrey;
      if (account.top === 'cover' || account.owed) {
        return null;
      }
      return { ...ui, width: account.size.width, height: account.size.height };
    },
    cropPicture(
      picture: Picture,
      region: { x: number; y: number; width: number; height: number },
    ): Picture | null {
      if (region.x + region.width > picture.width || region.y + region.height > picture.height) {
        return null;
      }
      return fakePicture(Math.round(region.width), Math.round(region.height), picture.scale);
    },
  },
  picture: {
    roundHalfEven: (value: number) => Math.round(value),
    fitSize(size: Size, fit: { readonly maxEdge: number }): Size {
      const longest = Math.max(size.width, size.height);
      if (longest <= fit.maxEdge) {
        return size;
      }
      const scale = fit.maxEdge / longest;
      return {
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
      };
    },
  },
  json: {
    measureJson(value: unknown, limits: { readonly units: number }): number | null {
      try {
        const text = JSON.stringify(value);
        return text === undefined || text.length > limits.units ? null : text.length;
      } catch {
        return null;
      }
    },
  },
};

// ---------------------------------------------------------------------------------------------------------------
// A rig: the service over fakes, with one normal window `w1` and the extension `claude` holding `automation`.

export interface Rig {
  readonly automation: Automation;
  readonly clock: FakeTimers;
  readonly extensions: FakeExtensions;
  readonly window: FakeWindowDoor;
  /** Every door's sends, detaches and inputs, the dismissed questions and the publishes, in order. */
  readonly log: string[];
  readonly tabs: Map<string, FakeTabDoor>;
  /** What `openTab` was asked. */
  readonly opened: {
    readonly windowId: string | null;
    readonly url: string;
    readonly background: boolean;
  }[];
  /** What `openEmpty` was asked, when the rig was made with one (`openEmpty: true` or `'none'`). */
  readonly openedEmpty: { readonly windowId: string | null; readonly background: boolean }[];
  addTab(
    tabId: string,
    options?: {
      readonly url?: string;
      readonly shows?: TabContent['kind'];
      readonly onShow?: boolean;
      readonly opener?: string | null;
      readonly windowId?: string;
    },
  ): FakeTabDoor;
  addWindow(windowId: string): FakeWindowDoor;
  call(
    op: string,
    args: unknown,
    options?: { readonly ext?: string; readonly signal?: AbortSignal },
  ): Promise<Answer>;
}

export const EPOCH = 1_800_000_000_000;

/**
 * `create` is the service's `createAutomation`, handed in so that this file imports nothing of the modules a spec
 * replaces with `vi.mock`.
 */
export function automationRig(
  create: (deps: AutomationDeps) => Automation,
  options: {
    readonly seeded?: boolean;
    readonly granted?: Readonly<Record<string, readonly string[]>>;
    /**
     * Hands the service an `openEmpty`, which opens a tab of the person's new-tab page (`oriel://newtab/`), or with
     * `'none'` answers `null`, as main's does for a private window or when there is no normal window.
     */
    readonly openEmpty?: boolean | 'none';
  } = {},
): Rig {
  const clock = fakeTimers();
  const log: string[] = [];
  const extensions = fakeExtensions({ granted: options.granted ?? { claude: ['automation'] } });
  const tabs = new Map<string, FakeTabDoor>();
  const opened: { windowId: string | null; url: string; background: boolean }[] = [];
  const openedEmpty: { windowId: string | null; background: boolean }[] = [];
  let serial = 0;
  const automation = create({
    extensions,
    openTab(windowId, url, background) {
      opened.push({ windowId, url, background });
      serial += 1;
      const door = rig.addTab(`new${serial}`, { url, windowId: windowId ?? 'w1' });
      return door.tabId;
    },
    ...(options.openEmpty === true || options.openEmpty === 'none'
      ? {
          openEmpty(windowId: string | null, background: boolean) {
            openedEmpty.push({ windowId, background });
            if (options.openEmpty === 'none') {
              return null;
            }
            serial += 1;
            const door = rig.addTab(`new${serial}`, {
              url: 'oriel://newtab/',
              shows: 'internal',
              onShow: false,
              windowId: windowId ?? 'w1',
            });
            door.state.title = 'New tab';
            return door.tabId;
          },
        }
      : {}),
    lastWindow: () => 'w1',
    image: fakeImageKit(),
    platform: 'mac',
    seeded: options.seeded === true,
    timers: clock.timers,
    now: () => EPOCH + clock.timers.now(),
  });
  automation.subscribe((windowId) => log.push(`publish:${windowId}`));
  const rig: Rig = {
    automation,
    clock,
    extensions,
    window: fakeWindowDoor({ windowId: 'w1', timers: clock.timers, log }),
    log,
    tabs,
    opened,
    openedEmpty,
    addTab(tabId, tab = {}) {
      const door = fakeTabDoor({
        tabId,
        windowId: tab.windowId ?? 'w1',
        timers: clock.timers,
        log,
        ...(tab.url === undefined ? {} : { url: tab.url }),
        ...(tab.shows === undefined ? {} : { shows: tab.shows }),
        ...(tab.onShow === undefined ? {} : { onShow: tab.onShow }),
      });
      tabs.set(tabId, door);
      automation.tabOpened(door, tab.opener ?? null);
      return door;
    },
    addWindow(windowId) {
      const door = fakeWindowDoor({ windowId, timers: clock.timers, log });
      automation.windowOpened(door);
      return door;
    },
    call(op, args, call = {}) {
      return automation.call(
        call.ext ?? 'claude',
        op,
        args,
        call.signal ?? new AbortController().signal,
      );
    },
  };
  automation.windowOpened(rig.window);
  return rig;
}
