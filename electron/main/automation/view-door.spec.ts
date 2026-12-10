import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_METHODS, type PageMethod, UI_METHODS, type ViewInput } from './doors';
import {
  createInputMarks,
  createProtocolDoor,
  createViewDoor,
  type DebuggerLike,
  paramsAllowed,
  pastesSelection,
  REDRAW_MS,
  refusalOf,
  type SentInput,
} from './view-door';

/** A debugger as Electron's: events, and spies for its calls. */
function fakeDebugger() {
  const emitter = new EventEmitter();
  let attached = false;
  const answers = new Map<string, unknown>();
  /** Calls that have not been answered, in order. */
  const held: { method: string; resolve(value: unknown): void; reject(error: Error): void }[] = [];
  let holdAnswers = false;
  const debug = Object.assign(emitter, {
    attach: vi.fn((version?: string) => {
      void version;
      if (attached) {
        throw new Error('Debugger is already attached to the target');
      }
      attached = true;
    }),
    detach: vi.fn(() => {
      attached = false;
    }),
    isAttached: vi.fn(() => attached),
    sendCommand: vi.fn(
      (method: string, params?: object) =>
        new Promise<unknown>((resolve, reject) => {
          void params;
          if (holdAnswers) {
            held.push({ method, resolve, reject });
          } else {
            resolve(answers.get(method) ?? {});
          }
        }),
    ),
  });
  return {
    debug: debug as typeof debug & DebuggerLike,
    answers,
    held,
    hold: () => {
      holdAnswers = true;
    },
    setAttached: (value: boolean) => {
      attached = value;
    },
  };
}

function fakeContents() {
  const events = new EventEmitter();
  const debuggerFake = fakeDebugger();
  const state = { destroyed: false, devtools: false, zoom: 1 };
  const image = {
    empty: false,
    width: 4,
    height: 2,
    bitmap: new Uint8Array(4 * 2 * 4),
  };
  const contents = {
    debugger: debuggerFake.debug,
    isDestroyed: () => state.destroyed,
    isDevToolsOpened: () => state.devtools,
    getZoomFactor: () => state.zoom,
    capturePage: vi.fn(async (rect: undefined, options: { readonly stayHidden: boolean }) => {
      void rect;
      void options;
      return {
        isEmpty: () => image.empty,
        getSize: () => ({ width: image.width, height: image.height }),
        toBitmap: () => image.bitmap,
      };
    }),
    sendInputEvent: vi.fn((event: SentInput) => {
      void event;
    }),
    selectAll: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    // The clipboard's own commands: no input may ever reach them.
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
    pasteAndMatchStyle: vi.fn(),
    on: (event: 'devtools-opened', listener: () => void) => events.on(event, listener),
    off: (event: 'devtools-opened', listener: () => void) => events.off(event, listener),
  };
  const openDevTools = (): void => {
    state.devtools = true;
    events.emit('devtools-opened');
  };
  return { contents, state, image, debuggerFake, openDevTools };
}

function setUp(
  methods: readonly PageMethod[] = PAGE_METHODS,
  platform = 'darwin',
  keepDrawing?: () => () => void,
) {
  const fake = fakeContents();
  const bounds = { x: 0, y: 0, width: 2, height: 1 };
  let clock = 1_000;
  const door = createViewDoor({
    view: { getBounds: () => bounds, webContents: fake.contents },
    methods,
    now: () => clock,
    platform,
    ...(keepDrawing ? { keepDrawing } : {}),
  });
  return {
    ...fake,
    door,
    bounds,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the protocol door: its list at run time', () => {
  it('sends every method of the page list through a tab door', async () => {
    const { door, debuggerFake } = setUp(PAGE_METHODS);
    expect(door.protocol.attach()).toBe('attached');
    for (const method of PAGE_METHODS) {
      await expect(door.protocol.send(method, {}, 1_000)).resolves.toEqual({});
    }
    expect(debuggerFake.debug.sendCommand.mock.calls.map(([method]) => method)).toEqual([
      ...PAGE_METHODS,
    ]);
  });

  it('sends every method of the UI list through the UI door', async () => {
    const { door, debuggerFake } = setUp(UI_METHODS);
    door.protocol.attach();
    for (const method of UI_METHODS) {
      await door.protocol.send(method, {}, 1_000);
    }
    expect(debuggerFake.debug.sendCommand).toHaveBeenCalledTimes(UI_METHODS.length);
  });

  it.each([
    'Page.navigate',
    'Input.dispatchKeyEvent',
    'Input.dispatchMouseEvent',
    'Target.setAutoAttach',
    'Fetch.enable',
    'Storage.clearDataForOrigin',
    'Browser.close',
    'Page.captureScreenshot',
    'Page.handleJavaScriptDialog',
  ])(
    'refuses %s through a tab door, whatever the type said, and never sends it',
    async (method) => {
      const { door, debuggerFake } = setUp(PAGE_METHODS);
      door.protocol.attach();
      const sent = door.protocol.send(method as PageMethod, {}, 1_000);
      await expect(sent).rejects.toThrow();
      expect(refusalOf(await sent.catch((error: unknown) => error))).toBe('not-listed');
      expect(debuggerFake.debug.sendCommand).not.toHaveBeenCalled();
    },
  );

  it.each([
    'Runtime.evaluate',
    'Network.enable',
    'Page.handleJavaScriptDialog',
    'Page.setInterceptFileChooserDialog',
    'Page.enable',
    'Emulation.setDeviceMetricsOverride',
  ])('refuses %s through the UI door and never sends it', async (method) => {
    const { door, debuggerFake } = setUp(UI_METHODS);
    door.protocol.attach();
    const error = await door.protocol
      .send(method as PageMethod, {}, 1_000)
      .catch((e: unknown) => e);
    expect(refusalOf(error)).toBe('not-listed');
    expect(debuggerFake.debug.sendCommand).not.toHaveBeenCalled();
  });

  it.each([
    { contextId: 1 },
    { uniqueContextId: 'a' },
    { executionContextId: 2 },
    { includeCommandLineAPI: true },
    { replMode: true },
    { nested: { deeper: [{ executionContextId: 3 }] } },
    { arguments: [{ value: 1 }, { contextId: 4 }] },
  ])('refuses parameters that name an execution context: %j', async (params) => {
    const { door, debuggerFake } = setUp();
    door.protocol.attach();
    const error = await door.protocol
      .send('Runtime.evaluate', params, 1_000)
      .catch((e: unknown) => e);
    expect(refusalOf(error)).toBe('params');
    expect(debuggerFake.debug.sendCommand).not.toHaveBeenCalled();
  });

  it('takes plain parameters, and passes a copy of them', async () => {
    const { door, debuggerFake } = setUp();
    door.protocol.attach();
    const params = { expression: '1 + 1', awaitPromise: true, returnByValue: true };
    await door.protocol.send('Runtime.evaluate', params, 1_000);
    expect(debuggerFake.debug.sendCommand).toHaveBeenCalledWith('Runtime.evaluate', params);
    expect(paramsAllowed({ a: { b: { c: [1, 'x', null, false] } } })).toBe(true);
    expect(paramsAllowed([])).toBe(false);
    expect(paramsAllowed({ f: () => 1 })).toBe(false);
  });
});

describe('the protocol door: attaching and letting go', () => {
  it('attaches with version 1.3', () => {
    const { door, debuggerFake } = setUp();
    expect(door.protocol.attached).toBe(false);
    expect(door.protocol.attach()).toBe('attached');
    expect(door.protocol.attached).toBe(true);
    expect(debuggerFake.debug.attach).toHaveBeenCalledWith('1.3');
  });

  it('answers busy while the developer tools are open (AM-5)', () => {
    const { door, state, debuggerFake } = setUp();
    state.devtools = true;
    expect(door.protocol.attach()).toBe('busy');
    expect(debuggerFake.debug.attach).not.toHaveBeenCalled();
  });

  it('answers busy when the debugger is already attached', () => {
    const { door, debuggerFake } = setUp();
    debuggerFake.setAttached(true);
    expect(door.protocol.attach()).toBe('busy');
    expect(door.protocol.attached).toBe(false);
  });

  it('answers busy when attach throws', () => {
    const { door, debuggerFake } = setUp();
    debuggerFake.debug.attach.mockImplementationOnce(() => {
      throw new Error('Debugger is already attached to the target');
    });
    expect(door.protocol.attach()).toBe('busy');
    expect(door.protocol.attached).toBe(false);
  });

  it('answers gone for destroyed contents', () => {
    const { door, state } = setUp();
    state.destroyed = true;
    expect(door.protocol.attach()).toBe('gone');
  });

  it('refuses to send while not attached', async () => {
    const { door, debuggerFake } = setUp();
    const error = await door.protocol.send('Page.enable', {}, 1_000).catch((e: unknown) => e);
    expect(refusalOf(error)).toBe('not-attached');
    expect(debuggerFake.debug.sendCommand).not.toHaveBeenCalled();
  });

  it('rejects a send after its time', async () => {
    const { door, debuggerFake } = setUp();
    door.protocol.attach();
    debuggerFake.hold();
    const sent = door.protocol.send('Page.getLayoutMetrics', {}, 500);
    const caught = sent.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(499);
    await vi.advanceTimersByTimeAsync(1);
    expect(refusalOf(await caught)).toBe('timeout');
  });

  it('rejects every pending call when the debugger detaches, and tells the reason', async () => {
    const { door, debuggerFake } = setUp();
    const reasons: string[] = [];
    door.protocol.onDetached((reason) => reasons.push(reason));
    door.protocol.attach();
    debuggerFake.hold();
    const first = door.protocol.send('Page.enable', {}, 5_000).catch((e: unknown) => e);
    const second = door.protocol.send('Runtime.enable', {}, 5_000).catch((e: unknown) => e);
    debuggerFake.setAttached(false);
    debuggerFake.debug.emit('detach', {}, 'target closed');
    expect(refusalOf(await first)).toBe('detached');
    expect(refusalOf(await second)).toBe('detached');
    expect(reasons).toEqual(['target closed']);
    expect(door.protocol.attached).toBe(false);
  });

  it('rejects what is pending on detach(), detaches the debugger once, and is safe twice', async () => {
    const { door, debuggerFake } = setUp();
    const reasons: string[] = [];
    door.protocol.onDetached((reason) => reasons.push(reason));
    door.protocol.attach();
    debuggerFake.hold();
    const pending = door.protocol.send('Page.enable', {}, 5_000).catch((e: unknown) => e);
    door.protocol.detach();
    door.protocol.detach();
    expect(refusalOf(await pending)).toBe('detached');
    expect(debuggerFake.debug.detach).toHaveBeenCalledTimes(1);
    expect(door.protocol.attached).toBe(false);
    // A detach the door asked for is no news to its listeners; events after it are not heard.
    expect(reasons).toEqual([]);
    const heard: string[] = [];
    door.protocol.onEvent((method) => heard.push(method));
    debuggerFake.debug.emit('message', {}, 'Log.entryAdded', {}, '');
    expect(heard).toEqual([]);
  });

  it('attaches again after the debugger let go without a word, and hears each event once', async () => {
    const { door, debuggerFake } = setUp();
    const heard: string[] = [];
    door.protocol.onEvent((method) => heard.push(method));
    door.protocol.attach();
    debuggerFake.hold();
    const pending = door.protocol.send('Page.enable', {}, 5_000).catch((e: unknown) => e);
    // The debugger lets go, and no `detach` event comes.
    debuggerFake.setAttached(false);
    expect(door.protocol.attach()).toBe('attached');
    expect(refusalOf(await pending)).toBe('detached');
    debuggerFake.debug.emit('message', {}, 'Log.entryAdded', {}, '');
    expect(heard).toEqual(['Log.entryAdded']);
    expect(debuggerFake.debug.listenerCount('message')).toBe(1);
    expect(debuggerFake.debug.listenerCount('detach')).toBe(1);
  });

  it('lets go when the developer tools open: rejects what is pending, detaches, says devtools (AM-5)', async () => {
    const { door, debuggerFake, openDevTools } = setUp();
    const reasons: string[] = [];
    door.protocol.onDetached((reason) => reasons.push(reason));
    door.protocol.attach();
    debuggerFake.hold();
    const pending = door.protocol.send('Page.enable', {}, 5_000).catch((e: unknown) => e);
    openDevTools();
    expect(refusalOf(await pending)).toBe('devtools');
    expect(debuggerFake.debug.detach).toHaveBeenCalledTimes(1);
    expect(reasons).toEqual(['devtools']);
    expect(door.protocol.attached).toBe(false);
  });

  it('refuses to send while the developer tools are open', async () => {
    const { door, state, debuggerFake } = setUp();
    door.protocol.attach();
    state.devtools = true;
    const error = await door.protocol.send('Page.enable', {}, 1_000).catch((e: unknown) => e);
    expect(refusalOf(error)).toBe('devtools');
    expect(debuggerFake.debug.sendCommand).not.toHaveBeenCalled();
  });

  it('passes on events without a session, drops those of a session, and unsubscribes', () => {
    const { door, debuggerFake } = setUp();
    door.protocol.attach();
    const heard: [string, unknown][] = [];
    const stop = door.protocol.onEvent((method, params) => heard.push([method, params]));
    debuggerFake.debug.emit('message', {}, 'Page.javascriptDialogOpening', { type: 'alert' }, '');
    debuggerFake.debug.emit('message', {}, 'Runtime.consoleAPICalled', { a: 1 }, 'child-1');
    debuggerFake.debug.emit('message', {}, 'Log.entryAdded', { b: 2 });
    stop();
    debuggerFake.debug.emit('message', {}, 'Log.entryAdded', { c: 3 }, '');
    expect(heard).toEqual([
      ['Page.javascriptDialogOpening', { type: 'alert' }],
      ['Log.entryAdded', { b: 2 }],
    ]);
  });

  it('works through createProtocolDoor alone, with timers of its own', async () => {
    const { debug } = fakeDebugger();
    const timers = { setTimeout: vi.fn(() => 7), clearTimeout: vi.fn() };
    const door = createProtocolDoor({
      debugger: debug,
      isDestroyed: () => false,
      isDevToolsOpened: () => false,
      onDevToolsOpened: () => () => undefined,
      methods: ['Page.enable'],
      timers,
    });
    door.attach();
    await door.send('Page.enable', {}, 250);
    expect(timers.setTimeout).toHaveBeenCalledWith(expect.any(Function), 250);
    expect(timers.clearTimeout).toHaveBeenCalledWith(7);
  });
});

describe('the view door: size, zoom and pictures', () => {
  it('answers the bounds in DIP, or null while a side is 0', () => {
    const { door, bounds } = setUp();
    expect(door.size()).toEqual({ width: 2, height: 1 });
    bounds.width = 0;
    expect(door.size()).toBeNull();
  });

  it('answers the zoom factor', () => {
    const { door, state } = setUp();
    state.zoom = 1.25;
    expect(door.zoom()).toBe(1.25);
  });

  it('captures hidden, in device pixels, with the scale read against the bounds (AM-4)', async () => {
    const { door, contents } = setUp();
    const picture = await door.capture();
    expect(contents.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true });
    expect(picture).toEqual({
      bitmap: expect.any(Uint8Array),
      width: 4,
      height: 2,
      scale: 2,
    });
  });

  it('keeps a view that has drawn nothing drawing for a moment, and takes its picture again, once', async () => {
    const log: string[] = [];
    const keepDrawing = (): (() => void) => {
      log.push('kept');
      return () => log.push('let go');
    };
    const { door, contents } = setUp(UI_METHODS, 'darwin', keepDrawing);
    contents.capturePage.mockRejectedValueOnce(
      new Error('Current display surface not available for capture'),
    );
    const picture = door.capture();
    await vi.advanceTimersByTimeAsync(REDRAW_MS - 1);
    expect(log).toEqual(['kept']);
    expect(contents.capturePage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await picture).toMatchObject({ width: 4, height: 2, scale: 2 });
    expect(contents.capturePage).toHaveBeenCalledTimes(2);
    expect(contents.capturePage).toHaveBeenLastCalledWith(undefined, { stayHidden: true });
    expect(log).toEqual(['kept', 'let go']);
  });

  it('answers null when the view kept drawing still gives nothing, and lets it go', async () => {
    const log: string[] = [];
    const { door, contents, image } = setUp(UI_METHODS, 'darwin', () => {
      log.push('kept');
      return () => log.push('let go');
    });
    image.empty = true;
    const picture = door.capture();
    await vi.advanceTimersByTimeAsync(REDRAW_MS);
    expect(await picture).toBeNull();
    expect(contents.capturePage).toHaveBeenCalledTimes(2);
    expect(log).toEqual(['kept', 'let go']);
  });

  it('takes a picture once and answers null at once without keepDrawing (a tab is made to draw by fit)', async () => {
    const { door, contents } = setUp();
    contents.capturePage.mockRejectedValueOnce(new Error('no surface'));
    expect(await door.capture()).toBeNull();
    expect(contents.capturePage).toHaveBeenCalledTimes(1);
  });

  it('answers null for an empty picture, a bitmap of the wrong length, or gone contents', async () => {
    const { door, image, state } = setUp();
    image.empty = true;
    expect(await door.capture()).toBeNull();
    image.empty = false;
    image.bitmap = new Uint8Array(5);
    expect(await door.capture()).toBeNull();
    state.destroyed = true;
    expect(await door.capture()).toBeNull();
  });
});

describe('the view door: input', () => {
  const base = { modifiers: [] } as const;

  it.each<[ViewInput, SentInput]>([
    [
      { kind: 'move', x: 10, y: 20, held: ['left'], modifiers: ['shift'] },
      { type: 'mouseMove', x: 10, y: 20, modifiers: ['shift', 'leftbuttondown'] },
    ],
    [
      { kind: 'down', x: 1, y: 2, button: 'right', clicks: 2, modifiers: ['meta'] },
      { type: 'mouseDown', x: 1, y: 2, button: 'right', clickCount: 2, modifiers: ['meta'] },
    ],
    [
      { kind: 'up', x: 1, y: 2, button: 'left', clicks: 1, ...base },
      { type: 'mouseUp', x: 1, y: 2, button: 'left', clickCount: 1, modifiers: [] },
    ],
    [
      // `dy > 0` scrolls the page down: Chromium's delta is positive upward.
      { kind: 'wheel', x: 5, y: 6, dx: 0, dy: 120, ...base },
      { type: 'mouseWheel', x: 5, y: 6, deltaX: 0, deltaY: -120, canScroll: true, modifiers: [] },
    ],
    [
      { kind: 'wheel', x: 5, y: 6, dx: -30, dy: -40, ...base },
      { type: 'mouseWheel', x: 5, y: 6, deltaX: 30, deltaY: 40, canScroll: true, modifiers: [] },
    ],
    [
      { kind: 'keyDown', keyCode: 'Enter', modifiers: ['control', 'alt'] },
      { type: 'keyDown', keyCode: 'Enter', modifiers: ['control', 'alt'] },
    ],
    [
      { kind: 'keyUp', keyCode: 'A', ...base },
      { type: 'keyUp', keyCode: 'A', modifiers: [] },
    ],
    [
      { kind: 'char', keyCode: 'a', ...base },
      { type: 'char', keyCode: 'a', modifiers: [] },
    ],
    [
      // Enter's own character, as `chordInputs` makes it: a form is sent by it.
      { kind: 'char', keyCode: '\r', ...base },
      { type: 'char', keyCode: '\r', modifiers: [] },
    ],
  ])('sends %j as %j', (event, sent) => {
    const { door, contents } = setUp();
    expect(door.input(event)).toBe(true);
    expect(contents.sendInputEvent).toHaveBeenCalledWith(sent);
  });

  it('sends the carriage return that Enter types, and no other control character (final review, F6)', () => {
    const { door, contents } = setUp();
    // Enter's chord is keyDown, a char of "\r" (which sends a page's form), keyUp: all three reach the view.
    expect(door.input({ kind: 'keyDown', keyCode: 'Enter', ...base })).toBe(true);
    expect(door.input({ kind: 'char', keyCode: '\r', ...base })).toBe(true);
    expect(door.input({ kind: 'keyUp', keyCode: 'Enter', ...base })).toBe(true);
    expect(contents.sendInputEvent).toHaveBeenCalledWith({
      type: 'char',
      keyCode: '\r',
      modifiers: [],
    });
    expect(() => door.input({ kind: 'keyDown', keyCode: '\r', ...base })).toThrow(TypeError);
    for (const keyCode of ['\n', '\u0000', '\u001b', '\u007f', 'a\r']) {
      expect(() => door.input({ kind: 'char', keyCode, ...base })).toThrow(TypeError);
    }
  });

  it('marks the input before it is sent: the listener inside the call takes the mark', () => {
    const { door, contents } = setUp();
    const taken: boolean[] = [];
    contents.sendInputEvent.mockImplementation((event: SentInput) => {
      taken.push(door.marks.take({ type: event.type === 'keyDown' ? 'rawKeyDown' : event.type }));
    });
    door.input({ kind: 'down', x: 1, y: 1, button: 'left', clicks: 1, modifiers: [] });
    door.input({ kind: 'keyDown', keyCode: 'B', modifiers: [] });
    door.input({ kind: 'wheel', x: 1, y: 1, dx: 0, dy: 1, modifiers: [] });
    expect(taken).toEqual([true, true, true]);
    // Used up: the person's next press is the person's.
    expect(door.marks.take({ type: 'mouseDown' })).toBe(false);
  });

  it('drops the mark of a key or a press that did not arrive inside its call', () => {
    // A key that `before-input-event` kept from the page never reaches `input-event`: the person's next key of
    // that type is still the person's.
    const { door } = setUp();
    door.input({ kind: 'keyDown', keyCode: 'B', modifiers: [] });
    door.input({ kind: 'down', x: 1, y: 1, button: 'left', clicks: 1, modifiers: [] });
    door.input({ kind: 'move', x: 1, y: 1, held: [], modifiers: [] });
    expect(door.marks.take({ type: 'rawKeyDown' })).toBe(false);
    expect(door.marks.take({ type: 'mouseDown' })).toBe(false);
    expect(door.marks.take({ type: 'mouseMove' })).toBe(false);
  });

  it("keeps a wheel's mark past its call, for its mouseWheel may come after it", () => {
    const { door, tick } = setUp();
    door.input({ kind: 'wheel', x: 1, y: 1, dx: 0, dy: 1, modifiers: [] });
    tick(10);
    expect(door.marks.take({ type: 'mouseWheel' })).toBe(true);
  });

  it('drops the mark when sending throws', () => {
    const { door, contents } = setUp();
    contents.sendInputEvent.mockImplementationOnce(() => {
      throw new Error('gone');
    });
    expect(() => door.input({ kind: 'keyDown', keyCode: 'B', modifiers: [] })).toThrow();
    expect(door.marks.take({ type: 'rawKeyDown' })).toBe(false);
  });

  it.each<ViewInput>([
    { kind: 'down', x: 1, y: 1, button: 'middle', clicks: 1, modifiers: [] },
    { kind: 'up', x: 1, y: 1, button: 'middle', clicks: 1, modifiers: [] },
  ])('on Linux never sends %j: a middle release pastes the primary selection', (event) => {
    const { door, contents } = setUp(PAGE_METHODS, 'linux');
    expect(() => door.input(event)).toThrow(TypeError);
    expect(contents.sendInputEvent).not.toHaveBeenCalled();
    expect(door.marks.take({ type: event.kind === 'down' ? 'mouseDown' : 'mouseUp' })).toBe(false);
  });

  it('sends a middle press on macOS and Windows, and the left and right ones on Linux', () => {
    const middle = {
      kind: 'down',
      x: 1,
      y: 1,
      button: 'middle',
      clicks: 1,
      modifiers: [],
    } as const;
    for (const platform of ['darwin', 'win32']) {
      const { door, contents } = setUp(PAGE_METHODS, platform);
      expect(door.input(middle)).toBe(true);
      expect(contents.sendInputEvent).toHaveBeenCalledTimes(1);
    }
    const { door, contents } = setUp(PAGE_METHODS, 'linux');
    expect(door.input({ ...middle, button: 'left' })).toBe(true);
    expect(door.input({ ...middle, kind: 'up', button: 'right' })).toBe(true);
    expect(door.input({ kind: 'move', x: 1, y: 1, held: ['middle'], modifiers: [] })).toBe(true);
    expect(contents.sendInputEvent).toHaveBeenCalledTimes(3);
    expect(pastesSelection(middle, 'linux')).toBe(true);
    expect(pastesSelection(middle, 'darwin')).toBe(false);
  });

  it.each(['selectAll', 'undo', 'redo'] as const)(
    'edits by the contents own %s, and sends no event',
    (command) => {
      const { door, contents } = setUp();
      expect(door.input({ kind: 'edit', command })).toBe(true);
      expect(contents[command]).toHaveBeenCalledTimes(1);
      expect(contents.sendInputEvent).not.toHaveBeenCalled();
    },
  );

  it.each<ViewInput>([
    { kind: 'keyDown', keyCode: 'V', modifiers: ['control'] },
    { kind: 'keyDown', keyCode: 'v', modifiers: ['meta'] },
    { kind: 'keyDown', keyCode: 'C', modifiers: ['meta'] },
    { kind: 'keyUp', keyCode: 'c', modifiers: ['control'] },
    { kind: 'keyDown', keyCode: 'X', modifiers: ['control'] },
    { kind: 'char', keyCode: 'x', modifiers: ['meta'] },
    { kind: 'keyDown', keyCode: 'Insert', modifiers: ['shift'] },
    { kind: 'keyDown', keyCode: 'Insert', modifiers: ['control'] },
    { kind: 'keyDown', keyCode: 'Delete', modifiers: ['shift'] },
    { kind: 'keyDown', keyCode: 'Paste', modifiers: [] },
    { kind: 'keyDown', keyCode: 'Copy', modifiers: [] },
    { kind: 'keyDown', keyCode: 'cut', modifiers: [] },
  ])('never sends the clipboard chord %j', (event) => {
    const { door, contents } = setUp();
    expect(() => door.input(event)).toThrow(TypeError);
    expect(contents.sendInputEvent).not.toHaveBeenCalled();
    expect(door.marks.take({ type: 'rawKeyDown' })).toBe(false);
  });

  it('never reaches copy, cut or paste by any input', () => {
    const { door, contents } = setUp();
    const events: ViewInput[] = [
      { kind: 'edit', command: 'selectAll' },
      { kind: 'edit', command: 'undo' },
      { kind: 'edit', command: 'redo' },
      { kind: 'keyDown', keyCode: 'V', modifiers: [] },
      { kind: 'keyDown', keyCode: 'Delete', modifiers: [] },
      { kind: 'keyDown', keyCode: 'Insert', modifiers: [] },
    ];
    events.forEach((event) => door.input(event));
    for (const command of ['copy', 'cut', 'paste', 'pasteAndMatchStyle'] as const) {
      expect(contents[command]).not.toHaveBeenCalled();
    }
    expect(() => door.input({ kind: 'edit', command: 'paste' } as unknown as ViewInput)).toThrow(
      TypeError,
    );
    expect(() => door.input({ kind: 'edit', command: 'copy' } as unknown as ViewInput)).toThrow(
      TypeError,
    );
    expect(contents.paste).not.toHaveBeenCalled();
    expect(contents.copy).not.toHaveBeenCalled();
  });

  it.each<unknown>([
    null,
    'down',
    { kind: 'press', x: 1, y: 1, modifiers: [] },
    { kind: 'down', x: 1, y: 1, button: 'left', clicks: 4, modifiers: [] },
    { kind: 'down', x: 1, y: 1, button: 'back', clicks: 1, modifiers: [] },
    { kind: 'down', x: 16_385, y: 1, button: 'left', clicks: 1, modifiers: [] },
    { kind: 'move', x: Number.NaN, y: 1, held: [], modifiers: [] },
    { kind: 'move', x: 1, y: Number.POSITIVE_INFINITY, held: [], modifiers: [] },
    { kind: 'move', x: 1, y: 1, held: ['left', 'left'], modifiers: [] },
    { kind: 'move', x: 1, y: 1, held: [], modifiers: ['hyper'] },
    { kind: 'wheel', x: 1, y: 1, dx: 0, dy: 1e9, modifiers: [] },
    { kind: 'keyDown', keyCode: '', modifiers: [] },
    { kind: 'keyDown', keyCode: 'A'.repeat(41), modifiers: [] },
    { kind: 'keyDown', keyCode: '\u0007', modifiers: [] },
    { kind: 'keyDown', keyCode: 'A' },
    { kind: 'edit', command: 'cut' },
  ])('throws for %j and sends nothing', (event) => {
    const { door, contents } = setUp();
    expect(() => door.input(event as ViewInput)).toThrow(TypeError);
    expect(contents.sendInputEvent).not.toHaveBeenCalled();
  });

  it('answers false for gone contents, and sends nothing', () => {
    const { door, contents, state } = setUp();
    state.destroyed = true;
    expect(door.input({ kind: 'keyDown', keyCode: 'A', modifiers: [] })).toBe(false);
    expect(door.input({ kind: 'edit', command: 'undo' })).toBe(false);
    expect(contents.sendInputEvent).not.toHaveBeenCalled();
    expect(contents.undo).not.toHaveBeenCalled();
  });
});

describe('input marks', () => {
  function marks() {
    let clock = 0;
    return {
      marks: createInputMarks({ now: () => clock }),
      tick: (ms: number) => {
        clock += ms;
      },
    };
  }
  const down = { kind: 'down', x: 0, y: 0, button: 'left', clicks: 1, modifiers: [] } as const;

  it('is taken once', () => {
    const { marks: m } = marks();
    m.expect(down);
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    expect(m.take({ type: 'mouseDown' })).toBe(false);
  });

  it('is taken by its type alone, the oldest first', () => {
    const { marks: m } = marks();
    m.expect({ kind: 'move', x: 0, y: 0, held: [], modifiers: [] });
    m.expect(down);
    m.expect(down);
    expect(m.take({ type: 'mouseUp' })).toBe(false);
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    expect(m.take({ type: 'mouseMove' })).toBe(true);
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    expect(m.take({ type: 'mouseDown' })).toBe(false);
  });

  it('takes a key going down as rawKeyDown or keyDown, and maps every kind', () => {
    const { marks: m } = marks();
    m.expect({ kind: 'keyDown', keyCode: 'A', modifiers: [] });
    m.expect({ kind: 'keyDown', keyCode: 'B', modifiers: [] });
    expect(m.take({ type: 'rawKeyDown' })).toBe(true);
    expect(m.take({ type: 'keyDown' })).toBe(true);
    m.expect({ kind: 'keyUp', keyCode: 'A', modifiers: [] });
    m.expect({ kind: 'char', keyCode: 'a', modifiers: [] });
    m.expect({ kind: 'up', x: 0, y: 0, button: 'left', clicks: 1, modifiers: [] });
    m.expect({ kind: 'wheel', x: 0, y: 0, dx: 0, dy: 1, modifiers: [] });
    m.expect({ kind: 'edit', command: 'undo' });
    expect(m.take({ type: 'keyUp' })).toBe(true);
    expect(m.take({ type: 'char' })).toBe(true);
    expect(m.take({ type: 'mouseUp' })).toBe(true);
    expect(m.take({ type: 'mouseWheel' })).toBe(true);
    // `edit` sends no event, and leaves no mark.
    expect(m.take({ type: 'keyDown' })).toBe(false);
  });

  it('is not taken after a second', () => {
    const { marks: m, tick } = marks();
    m.expect(down);
    tick(999);
    m.expect(down);
    tick(1);
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    expect(m.take({ type: 'mouseDown' })).toBe(false);
  });

  it('drops one mark alone, and nothing once it was taken', () => {
    const { marks: m } = marks();
    const dropFirst = m.expect(down);
    const dropSecond = m.expect(down);
    dropFirst();
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    dropSecond();
    m.expect(down);
    dropSecond();
    expect(m.take({ type: 'mouseDown' })).toBe(true);
    expect(m.take({ type: 'mouseDown' })).toBe(false);
  });

  it('is cleared', () => {
    const { marks: m } = marks();
    m.expect(down);
    m.clear();
    expect(m.take({ type: 'mouseDown' })).toBe(false);
  });
});
