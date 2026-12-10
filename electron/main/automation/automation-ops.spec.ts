/**
 * The automation service's operations over the real modules it is made of (`hit.ts`, `input.ts`, `chords.ts`,
 * `refs.ts`, `outline.ts`, `page-text.ts`, `form-value.ts`, `capture.ts`, `picture.ts`, `json-value.ts`): nothing
 * of Oriel's own is mocked. The fakes stand only at the true edges: the doors, the extensions service, the image
 * kit and the timers (`automationRig`). Where a real module reads the protocol, the page answers through a small
 * model of it here (`modelPage`), in the protocol's own shapes.
 */
import { COMMAND_IDS, commandKeys, NO_CONTROL, type OrielPlatform } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { AUTOMATION } from '../../extension-host/api-automation';
import type { Answer } from '../../extension-host/ext-protocol';
import {
  automationRig,
  type FakeProtocolDoor,
  type FakeTabDoor,
  fakeMenu,
  type Rig,
  settleMicrotasks,
} from '../../testing/automation-fakes';
import { siteQuestion } from '../extensions/questions';
import { type Automation, type AutomationDeps, createAutomation } from './automation';
import {
  addressFor,
  answerOf,
  automationHandlers,
  CODE_ERRORS,
  childFrames,
  createRateLimit,
  evaluateParams,
  readConsoleEvent,
  readDialogEvent,
  readEvaluate,
} from './automation-ops';
import type { ImageKit } from './capture';
import { readChords } from './chords';
import type { PageMethod, Picture } from './doors';
import { FORM_VALUE_FUNCTION } from './form-value';
import { MASK_GREY } from './picture';
import { INSIDE_FUNCTION, KIND_FUNCTION, RECENTRE_FUNCTION } from './refs';

const SITE = 'https://example.com';
/** A tab's first settle, with a poll to spare. */
const QUIET = 600;

/**
 * `Accessibility.getFullAXTree`'s answer as the protocol gives it: a root web area and, under it, one node for
 * each `[role, name, backendDOMNodeId]`.
 */
function axTree(...children: readonly (readonly [string, string, number])[]): object {
  return {
    nodes: [
      {
        nodeId: '1',
        ignored: false,
        role: { type: 'internalRole', value: 'RootWebArea' },
        name: { type: 'computedString', value: '' },
        childIds: children.map((_, index) => String(index + 2)),
        backendDOMNodeId: 1_000,
      },
      ...children.map(([role, name, backendDOMNodeId], index) => ({
        nodeId: String(index + 2),
        parentId: '1',
        ignored: false,
        role: { type: 'role', value: role },
        name: { type: 'computedString', value: name },
        childIds: [],
        backendDOMNodeId,
      })),
    ],
  };
}

const TREE = axTree(['button', 'Go', 5], ['textbox', 'Email', 6]);

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What a modelled page holds; a test changes it between calls. */
interface PageModel {
  /** Each node's box in the viewport's CSS pixels; a later node is drawn over an earlier one. */
  readonly boxes: Map<number, Box>;
  /** Each node's local name and, for an input, its type; a node not named here is a `div`. */
  readonly kinds: Map<number, { readonly localName: string; readonly type: string }>;
  /** Nodes the protocol no longer knows. */
  readonly gone: Set<number>;
  /** What the field's fixed function answers; `undefined`: the value it was given, set. */
  form: unknown;
}

const VIEWPORT = { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 };

/**
 * Answers the protocol's methods that `refs.ts` and `form-value.ts` send as Chromium would for a page of boxes:
 * `DOM.getNodeForLocation` finds the topmost box under the point, a function called on a node runs on the model,
 * and a node that is gone is refused in the protocol's own words.
 */
function modelPage(protocol: FakeProtocolDoor<PageMethod>): PageModel {
  const model: PageModel = { boxes: new Map(), kinds: new Map(), gone: new Set(), form: undefined };
  const known = (id: unknown): number => {
    if (typeof id !== 'number' || model.gone.has(id)) {
      throw new Error('No node with given id found');
    }
    return id;
  };
  const nodeOf = (objectId: unknown): number =>
    known(Number(String(objectId).replace(/^node:/, '')));
  protocol.answers.set('Page.getLayoutMetrics', { cssLayoutViewport: VIEWPORT });
  protocol.answers.set('DOM.scrollIntoViewIfNeeded', (params: { backendNodeId: unknown }) => {
    known(params.backendNodeId);
    return {};
  });
  protocol.answers.set('DOM.resolveNode', (params: { backendNodeId: unknown }) => ({
    object: { type: 'object', objectId: `node:${known(params.backendNodeId)}` },
  }));
  protocol.answers.set('DOM.getContentQuads', (params: { backendNodeId: unknown }) => {
    const box = model.boxes.get(known(params.backendNodeId));
    if (box === undefined) {
      throw new Error('Could not compute content quads.');
    }
    const { x, y, width, height } = box;
    return { quads: [[x, y, x + width, y, x + width, y + height, x, y + height]] };
  });
  protocol.answers.set('DOM.getNodeForLocation', (params: { x: number; y: number }) => {
    const under = [...model.boxes].filter(
      ([, box]) =>
        params.x >= box.x &&
        params.x < box.x + box.width &&
        params.y >= box.y &&
        params.y < box.y + box.height,
    );
    const top = under.at(-1);
    if (top === undefined) {
      throw new Error('No node found at given location');
    }
    return { backendNodeId: top[0], frameId: 'main' };
  });
  protocol.answers.set(
    'Runtime.callFunctionOn',
    (params: {
      objectId: string;
      functionDeclaration: string;
      arguments?: readonly { readonly objectId?: string; readonly value?: unknown }[];
    }) => {
      const node = nodeOf(params.objectId);
      switch (params.functionDeclaration) {
        case KIND_FUNCTION:
          return {
            result: {
              type: 'object',
              value: model.kinds.get(node) ?? { localName: 'div', type: '' },
            },
          };
        case INSIDE_FUNCTION:
          return {
            result: { type: 'boolean', value: nodeOf(params.arguments?.[0]?.objectId) === node },
          };
        case RECENTRE_FUNCTION:
          return { result: { type: 'undefined' } };
        case FORM_VALUE_FUNCTION: {
          const given = params.arguments?.[0]?.value;
          return {
            result: {
              type: 'object',
              value: model.form ?? {
                ok: true,
                value: typeof given === 'boolean' ? given : String(given),
              },
            },
          };
        }
        default:
          throw new Error('Not a function of Oriel’s.');
      }
    },
  );
  protocol.answers.set('Runtime.releaseObject', {});
  return model;
}

function rigged(
  options: Parameters<typeof automationRig>[1] = {},
  change: (deps: AutomationDeps) => AutomationDeps = (deps) => deps,
): Rig {
  return automationRig((deps) => createAutomation(change(deps)), options);
}

/** The rig on another system: the chords and their events are that system's. */
function riggedOn(platform: OrielPlatform, options: Parameters<typeof automationRig>[1] = {}): Rig {
  return rigged(options, (deps) => ({ ...deps, platform }));
}

/** An image kit that keeps every picture it was asked to encode. */
function keeping(kit: ImageKit, encoded: Picture[]): ImageKit {
  return {
    resize: (picture, size) => kit.resize(picture, size),
    jpeg: (picture, quality) => (encoded.push(picture), kit.jpeg(picture, quality)),
    png: (picture) => (encoded.push(picture), kit.png(picture)),
  };
}

/** The four bytes of one pixel of a picture (BGRA). */
function pixel(picture: Picture, x: number, y: number): number[] {
  const at = (y * picture.width + x) * 4;
  return [...picture.bitmap.subarray(at, at + 4)];
}

async function handed(rig: Rig, tabId = 't1', url = `${SITE}/`): Promise<FakeTabDoor> {
  const door = rig.addTab(tabId, { url });
  door.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
  door.protocol.answers.set('Accessibility.getFullAXTree', TREE);
  rig.extensions.sites.set(`claude ${new URL(url).origin}`, 'allow');
  rig.automation.handOver(tabId, 'claude');
  // Attached once its first load has stopped: a quiet half second of its document.
  await rig.clock.advance(QUIET);
  return door;
}

function value(answer: Answer): Record<string, unknown> {
  if (!answer.ok) {
    throw new Error(`refused: ${JSON.stringify(answer)}`);
  }
  return answer.value as Record<string, unknown>;
}

const WINDOW = { window: 'w1' };

describe('keys', () => {
  /** Copy, cut and paste as each system writes them, and as any other writes them too. */
  const CLIPBOARD = [
    'Mod+C',
    'Mod+X',
    'Mod+V',
    'mod+c',
    'Mod+Shift+V',
    'Mod+Alt+V',
    'Ctrl+C',
    'Control+X',
    'Ctrl+V',
    'Ctrl+Shift+V',
    'Cmd+C',
    'Command+X',
    'Meta+V',
    'Shift+Insert',
    'Ctrl+Insert',
    'Shift+Delete',
    'Ctrl+Shift+Delete',
  ];

  it.each(['mac', 'windows', 'linux'] as const)(
    'refuses copy, cut and paste on %s, on both targets, before anything is sent',
    async (platform) => {
      const rig = riggedOn(platform, { granted: { claude: ['automation', 'interface'] } });
      const door = await handed(rig);
      rig.window.state.activeTab = 't1';
      for (const chord of CLIPBOARD) {
        // The real chords refuse it as the clipboard's, not as a chord they cannot read.
        expect(readChords([chord], platform)).toEqual({ ok: false, why: 'clipboard', index: 0 });
        expect(await rig.call('keys', { target: { tab: 't1' }, chords: ['a', chord] })).toEqual({
          ok: false,
          error: 'permission',
          detail: 'not-allowed',
        });
        expect(await rig.call('keys', { target: WINDOW, chords: ['a', chord] })).toEqual({
          ok: false,
          error: 'permission',
          detail: 'not-allowed',
        });
      }
      // The press that sends the window's keys to its page, then the same again: nothing reaches either view.
      expect(
        await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 50, y: 150 } }),
      ).toEqual({ ok: true, value: { reached: 'page' } });
      for (const chord of CLIPBOARD) {
        expect(await rig.call('keys', { target: WINDOW, chords: [chord] })).toMatchObject({
          detail: 'not-allowed',
        });
      }
      const keyed = (event: { readonly kind: string }): boolean =>
        ['keyDown', 'char', 'keyUp', 'edit'].includes(event.kind);
      expect(door.inputs.filter(keyed)).toEqual([]);
      expect(rig.window.ui.inputs.filter(keyed)).toEqual([]);
      expect(door.protocol.sent.map((call) => call.method)).not.toContain('Input.insertText');
    },
  );

  it('sends select all as the edit of the contents on macOS, to a tab and to the window', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.keyboard = 'ui';
    expect(value(await rig.call('keys', { target: { tab: 't1' }, chords: ['Mod+A'] }))).toEqual({
      sent: 1,
      commands: [],
    });
    expect(door.inputs).toEqual([{ kind: 'edit', command: 'selectAll' }]);
    expect(value(await rig.call('keys', { target: WINDOW, chords: ['Mod+A'] }))).toEqual({
      sent: 1,
      commands: [],
    });
    expect(rig.window.ui.inputs).toEqual([{ kind: 'edit', command: 'selectAll' }]);
  });

  it.each(['windows', 'linux'] as const)(
    'sends select all on %s as its chord: Control and A, typing nothing',
    async (platform) => {
      const rig = riggedOn(platform);
      const door = await handed(rig);
      expect(value(await rig.call('keys', { target: { tab: 't1' }, chords: ['Mod+A'] }))).toEqual({
        sent: 1,
        commands: [],
      });
      expect(door.inputs).toEqual([
        { kind: 'keyDown', keyCode: 'A', modifiers: ['control'] },
        { kind: 'keyUp', keyCode: 'A', modifiers: ['control'] },
      ]);
    },
  );

  it('refuses a chord it cannot read as invalid', async () => {
    const rig = rigged();
    await handed(rig);
    expect(await rig.call('keys', { target: { tab: 't1' }, chords: ['bad'] })).toEqual({
      ok: false,
      error: 'arguments',
      detail: 'invalid',
    });
  });

  it('refuses Mod+T on a tab target, the whole call, and sends nothing', async () => {
    const rig = rigged();
    const door = await handed(rig);
    expect(await rig.call('keys', { target: { tab: 't1' }, chords: ['a', 'Mod+T'] })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-allowed',
    });
    expect(door.inputs).toEqual([]);
  });

  it.each(['mac', 'windows', 'linux'] as const)(
    "refuses every command's chord on a tab target on %s, reserved or not (AM-6), and sends nothing",
    async (platform) => {
      const rig = riggedOn(platform);
      const door = await handed(rig);
      const chords = COMMAND_IDS.flatMap((id) =>
        commandKeys(id, platform)
          .split(' ')
          .filter((keys) => keys !== ''),
      );
      // The whole table, none left out: every chord of it is one the real chords read, or one they refuse as the
      // clipboard's (Clear browsing data's Mod+Shift+Delete holds Shift+Delete), which answers not-allowed too.
      expect(chords.length).toBeGreaterThan(40);
      for (const chord of chords) {
        const read = readChords([chord], platform);
        expect(read.ok || read.why === 'clipboard').toBe(true);
      }
      for (const chord of chords) {
        expect(await rig.call('keys', { target: { tab: 't1' }, chords: [chord] })).toEqual({
          ok: false,
          error: 'permission',
          detail: 'not-allowed',
        });
      }
      expect(door.inputs).toEqual([]);
    },
  );

  it('sends plain keys to a tab', async () => {
    const rig = rigged();
    const door = await handed(rig);
    expect(
      value(await rig.call('keys', { target: { tab: 't1' }, chords: ['a', 'Enter'] })),
    ).toEqual({ sent: 2, commands: [] });
    // Each key types what it types: a `char` between its down and its up, Enter's a carriage return (chords.ts).
    expect(door.inputs).toEqual([
      { kind: 'keyDown', keyCode: 'A', modifiers: [] },
      { kind: 'char', keyCode: 'a', modifiers: [] },
      { kind: 'keyUp', keyCode: 'A', modifiers: [] },
      { kind: 'keyDown', keyCode: 'Enter', modifiers: [] },
      { kind: 'char', keyCode: '\r', modifiers: [] },
      { kind: 'keyUp', keyCode: 'Enter', modifiers: [] },
    ]);
  });

  it('sends a reserved chord as keys to a window, and runs find.open by runCommand while the UI has the keyboard', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.state.keyboard = 'ui';
    const answer = value(await rig.call('keys', { target: WINDOW, chords: ['Mod+T', 'Mod+F'] }));
    expect(answer).toEqual({
      sent: 2,
      commands: [
        { chord: 'Mod+T', id: 'tab.new', ran: true },
        { chord: 'Mod+F', id: 'find.open', ran: true },
      ],
    });
    expect(rig.window.ui.inputs.map((event) => event.kind)).toEqual(['keyDown', 'keyUp']);
    expect(rig.window.commands).toEqual(['find.open']);
  });

  it("does not run a command while the window UI's overlay is open, by its chord or by command", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.state.keyboard = 'ui';
    rig.window.state.modal = true;
    expect(value(await rig.call('keys', { target: WINDOW, chords: ['Mod+F'] }))).toEqual({
      sent: 1,
      commands: [{ chord: 'Mod+F', id: 'find.open', ran: false }],
    });
    expect(await rig.call('command', { window: 'w1', id: 'find.open' })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
    expect(rig.window.commands).toEqual([]);
    expect(rig.window.ui.inputs).toEqual([]);
  });

  it("goes on in the window while the window UI's overlay is open, and refuses its tabs (the first journey)", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.keyboard = 'ui';
    // The extension opened Oriel's menu: the overlay holds the keyboard, and the window is modal.
    rig.window.state.modal = true;
    // It can see the window, press in it and close the menu with Escape.
    expect(
      await rig.call('capture', {
        target: WINDOW,
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'jpeg',
      }),
    ).toMatchObject({ ok: true });
    expect(
      await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 5, y: 5 } }),
    ).toMatchObject({ ok: true });
    expect(value(await rig.call('keys', { target: WINDOW, chords: ['Escape'] }))).toEqual({
      sent: 1,
      commands: [],
    });
    expect(rig.window.ui.inputs.some((event) => event.kind === 'keyDown')).toBe(true);
    // A tab of that window waits for the overlay to close.
    expect(await rig.call('keys', { target: { tab: 't1' }, chords: ['a'] })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
    expect(door.inputs).toEqual([]);
    // A box of the system's still refuses the window itself.
    rig.window.state.asking = true;
    expect(await rig.call('keys', { target: WINDOW, chords: ['Escape'] })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
  });

  it('refuses all input with asking while a box of the system is open on the window', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.asking = true;
    for (const [op, args] of [
      ['keys', { target: WINDOW, chords: ['a'] }],
      ['keys', { target: { tab: 't1' }, chords: ['a'] }],
      ['text', { target: { tab: 't1' }, text: 'hi' }],
      ['pointer', { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 } }],
      ['scroll', { target: WINDOW, at: { x: 1, y: 1 }, dx: 0, dy: 10 }],
    ] as const) {
      expect(await rig.call(op, args)).toEqual({ ok: false, error: 'busy', detail: 'asking' });
    }
    expect(door.inputs).toEqual([]);
    expect(rig.window.ui.inputs).toEqual([]);
  });

  it("sends a window's keys to the view the last press reached, until the active tab changes (AM-6)", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.activeTab = 't1';
    rig.window.state.keyboard = 'ui';
    // A press in the page area (y 100 and below is the page).
    await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 50, y: 150 } });
    const before = door.inputs.length;
    await rig.call('keys', { target: WINDOW, chords: ['a'] });
    expect(door.inputs.slice(before).map((event) => event.kind)).toEqual([
      'keyDown',
      'char',
      'keyUp',
    ]);
    rig.window.state.activeTab = null;
    await rig.call('keys', { target: WINDOW, chords: ['a'] });
    expect(rig.window.ui.inputs.at(-1)?.kind).toBe('keyUp');
  });
});

describe("a window's input into its page", () => {
  it('sends no press into the page on show once it moved to a site the extension may not use', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.activeTab = 't1';
    door.protocol.answers.set('Page.getLayoutMetrics', () => {
      door.moveDocument('https://other.test/');
      return {};
    });
    expect(
      await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 50, y: 150 } }),
    ).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
    expect(door.inputs).toEqual([]);
  });
});

describe('a document a caller’s script ran in (final review, F1)', () => {
  it('stays under control after the tab is taken back, until the tab leaves it', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Runtime.evaluate', { result: { type: 'number', value: 1 } });
    // The script may leave a timer behind that waits for the tab to be the person's.
    value(
      await rig.call('evaluate', {
        tab: 't1',
        code: 'setInterval(() => {}, 1000)',
        timeoutMs: 500,
      }),
    );
    rig.automation.takeBack('t1');
    await rig.clock.advance(0);
    expect(rig.automation.control('w1')).toEqual(NO_CONTROL);
    // No band, yet a kept permission is not used, a download is refused, the whole screen is given back.
    expect(rig.automation.controlled('t1')).toBe(true);
    expect(rig.automation.scriptedBy('t1')).toBe('Name of claude');
    expect(rig.automation.pageFullscreen('t1')).toBe(true);
    // A new document holds nothing of the script's: the tab is wholly the person's.
    door.moveDocument(`${SITE}/next`);
    expect(rig.automation.controlled('t1')).toBe(false);
    expect(rig.automation.scriptedBy('t1')).toBeNull();
    expect(rig.automation.pageFullscreen('t1')).toBe(false);
  });

  it('stays under control after Stop, and after the extension releases the tab itself', async () => {
    const rig = rigged();
    const first = await handed(rig, 't1');
    const second = await handed(rig, 't2');
    for (const door of [first, second]) {
      door.protocol.answers.set('Runtime.evaluate', { result: { type: 'number', value: 1 } });
    }
    value(await rig.call('evaluate', { tab: 't1', code: '1', timeoutMs: 500 }));
    value(await rig.call('evaluate', { tab: 't2', code: '1', timeoutMs: 500 }));
    value(await rig.call('release', { tab: 't2' }));
    expect(rig.automation.controlled('t2')).toBe(true);
    rig.automation.stop('claude');
    await rig.clock.advance(0);
    expect(rig.automation.controlled('t1')).toBe(true);
    expect(rig.automation.controlled('t2')).toBe(true);
  });

  it('a tab handed back without a script run in it is the person’s at once', async () => {
    const rig = rigged();
    await handed(rig);
    rig.automation.takeBack('t1');
    await rig.clock.advance(0);
    expect(rig.automation.controlled('t1')).toBe(false);
    expect(rig.automation.scriptedBy('t1')).toBeNull();
  });
});

describe('a window an extension controls, and the pages it may not see (final review, F2)', () => {
  async function controlling(rig: Rig): Promise<void> {
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    value(await rig.call('tree', { target: WINDOW, filter: 'all', depth: 5, maxChars: 1_000 }));
    expect(rig.automation.control('w1').window).not.toBeNull();
  }

  it('loads, at a press in its interface, only Oriel’s pages and the sites the controller may use', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    // Nobody controls the window yet: the person goes where they like.
    expect(rig.automation.mayOpen('w1', 'https://blocked.test/')).toBe(true);
    await controlling(rig);
    expect(rig.automation.mayOpen('w1', `${SITE}/page`)).toBe(true);
    expect(rig.automation.mayOpen('w1', 'oriel://settings/')).toBe(true);
    expect(rig.automation.mayOpen('w1', 'https://blocked.test/')).toBe(false);
    expect(rig.automation.mayOpen('w1', 'file:///etc/hosts')).toBe(false);
    expect(rig.automation.mayOpen('w1', 'about:blank')).toBe(false);
    // A site nothing says of yet is refused, and asked about once in the window.
    expect(rig.window.asks).toHaveLength(0);
    expect(rig.automation.mayOpen('w1', 'https://unasked.test/')).toBe(false);
    expect(rig.automation.mayOpen('w1', 'https://unasked.test/again')).toBe(false);
    expect(rig.window.asks).toHaveLength(1);
    expect(rig.window.asks[0]?.question).toEqual(
      siteQuestion('Name of claude', 'https://unasked.test'),
    );
  });

  it('a tab of the window that shows a page the controller may not use is hidden from it', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const allowed = rig.addTab('a', { url: `${SITE}/` });
    const refused = rig.addTab('r', { url: 'http://127.0.0.1:47311/hello' });
    const file = rig.addTab('f', { url: 'file:///etc/hosts' });
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    for (const door of [allowed, refused, file]) {
      door.state.shows = 'web';
    }
    // While nobody controls the window, nothing is hidden: the person's find bar counts as ever.
    expect(rig.automation.pageHidden('r')).toBe(false);
    await controlling(rig);
    expect(rig.automation.pageHidden('a')).toBe(false);
    expect(rig.automation.pageHidden('r')).toBe(true);
    expect(rig.automation.pageHidden('f')).toBe(true);
    expect(rig.automation.pageHidden('nothing')).toBe(false);
  });
});

describe('evaluate', () => {
  it("sends exactly main's parameters and no other key", async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Runtime.evaluate', { result: { type: 'number', value: 2 } });
    expect(value(await rig.call('evaluate', { tab: 't1', code: '1+1', timeoutMs: 500 }))).toEqual({
      result: '2',
      truncated: false,
    });
    const sent = door.protocol.sent.find((call) => call.method === 'Runtime.evaluate');
    expect(sent?.params).toEqual({
      expression: '1+1',
      awaitPromise: true,
      returnByValue: true,
      timeout: 500,
      silent: true,
      userGesture: false,
    });
    expect(Object.keys(evaluateParams('x', 1)).sort()).toEqual(
      ['awaitPromise', 'expression', 'returnByValue', 'silent', 'timeout', 'userGesture'].sort(),
    );
  });

  it('is never run on a window target: the guard takes a tab alone', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(await rig.call('evaluate', { target: WINDOW, code: '1', timeoutMs: 1 })).toMatchObject({
      error: 'arguments',
    });
    expect(await rig.call('evaluate', { tab: 'w1', code: '1', timeoutMs: 1 })).toMatchObject({
      detail: 'gone',
    });
    expect(rig.window.ui.protocol.sent).toEqual([]);
  });

  it('cuts a result over 50,000 characters and marks it', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Runtime.evaluate', {
      result: { type: 'string', value: 'x'.repeat(60_000) },
    });
    const answer = value(await rig.call('evaluate', { tab: 't1', code: 'big', timeoutMs: 100 }));
    expect(answer['truncated']).toBe(true);
    expect((answer['result'] as string).length).toBe(50_000);
  });

  it("answers an exception's text as a value, at most 2,000 characters", () => {
    expect(
      readEvaluate({
        result: { type: 'object' },
        exceptionDetails: {
          text: 'Uncaught',
          exception: { description: `Error: ${'e'.repeat(3_000)}` },
        },
      }),
    ).toEqual({ exception: `Error: ${'e'.repeat(1_993)}` });
    expect(readEvaluate({ result: { type: 'undefined' } })).toEqual({
      result: 'null',
      truncated: false,
    });
    expect(readEvaluate('nonsense')).toBeNull();
  });
});

describe('requests', () => {
  it('enables the network at the first call, reads url, method, status and kind only, and never an ExtraInfo event', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.emit('Network.requestWillBeSent', {
      requestId: 'r0',
      request: { url: 'https://example.com/before', method: 'GET' },
    });
    expect(value(await rig.call('requests', { tab: 't1', clear: false }))).toEqual({
      entries: [],
      began: true,
    });
    expect(door.protocol.sent.filter((call) => call.method === 'Network.enable')).toHaveLength(1);
    door.protocol.emit('Network.requestWillBeSent', {
      requestId: 'r1',
      request: {
        url: 'https://example.com/a',
        method: 'POST',
        headers: { Cookie: 'secret=1' },
        postData: 'body',
      },
      type: 'Fetch',
    });
    door.protocol.emit('Network.requestWillBeSentExtraInfo', {
      requestId: 'r1',
      headers: { Cookie: 'secret=1' },
      associatedCookies: [{ cookie: { name: 'secret', value: '1' } }],
    });
    door.protocol.emit('Network.responseReceivedExtraInfo', {
      requestId: 'r1',
      headers: { 'set-cookie': 'a=b' },
    });
    door.protocol.emit('Network.responseReceived', {
      requestId: 'r1',
      response: { status: 201, headers: { 'set-cookie': 'a=b' } },
    });
    const answer = value(await rig.call('requests', { tab: 't1', clear: true }));
    expect(answer).toEqual({
      entries: [{ url: 'https://example.com/a', method: 'POST', status: 201, kind: 'Fetch' }],
      began: false,
    });
    expect(JSON.stringify(answer)).not.toContain('secret');
    expect(door.protocol.sent.filter((call) => call.method === 'Network.enable')).toHaveLength(1);
    expect(value(await rig.call('requests', { tab: 't1', clear: false }))).toEqual({
      entries: [],
      began: false,
    });
  });

  it('keeps the last 500 of 501 entries', async () => {
    const rig = rigged();
    const door = await handed(rig);
    await rig.call('requests', { tab: 't1', clear: false });
    for (let i = 0; i < 501; i += 1) {
      door.protocol.emit('Network.requestWillBeSent', {
        requestId: `r${i}`,
        request: { url: `https://example.com/${i}`, method: 'GET' },
      });
    }
    const entries = value(await rig.call('requests', { tab: 't1', clear: false }))['entries'] as {
      url: string;
    }[];
    expect(entries).toHaveLength(500);
    expect(entries[0]?.url).toBe('https://example.com/1');
    expect(entries.at(-1)?.url).toBe('https://example.com/500');
  });

  it('refuses a window target', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(await rig.call('requests', { target: WINDOW, clear: false })).toMatchObject({
      detail: 'invalid',
    });
  });
});

describe('captures', () => {
  it('answers a third capture of one target in one second busy', async () => {
    const rig = rigged();
    await handed(rig);
    const shot = {
      target: { tab: 't1' },
      fit: { maxEdge: 1_568, maxTokens: 1_568 },
      format: 'jpeg',
    };
    expect(await rig.call('capture', shot)).toMatchObject({ ok: true });
    expect(await rig.call('capture', shot)).toMatchObject({ ok: true });
    expect(await rig.call('capture', shot)).toEqual({ ok: false, error: 'busy', detail: 'busy' });
    await rig.clock.advance(1_000);
    expect(await rig.call('capture', shot)).toMatchObject({ ok: true });
  });

  it('answers the picture with its size, viewport, scale and notes; a tab not on show is fitted first', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.onShow = false;
    door.state.picture = {
      bitmap: new Uint8Array(1600 * 1200 * 4),
      width: 1600,
      height: 1200,
      scale: 2,
    };
    const answer = value(
      await rig.call('capture', {
        target: { tab: 't1' },
        fit: { maxEdge: 400, maxTokens: 1_568 },
        format: 'png',
      }),
    );
    expect(door.calls[0]).toBe('fit');
    // Taken to the page's 800 × 600 DIP, then fitted by the vision rule (`fitSize`): an edge of 400 holds 14
    // patches of 28 pixels, 392, and the height keeps the aspect.
    expect(answer).toEqual({
      mime: 'image/png',
      data: Buffer.from('PNG:392x294').toString('base64'),
      width: 392,
      height: 294,
      viewport: { width: 800, height: 600 },
      scale: 392 / 800,
      notes: [],
    });
  });

  it('crops a region of the picture, its scale to the region; a region not wholly inside answers out-of-reach', async () => {
    const rig = rigged();
    await handed(rig);
    const answer = value(
      await rig.call('capture', {
        target: { tab: 't1' },
        region: { x: 100, y: 100, width: 200, height: 100 },
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'png',
      }),
    );
    expect(answer).toMatchObject({ width: 200, height: 100, scale: 1 });
    expect(answer['data']).toBe(Buffer.from('PNG:200x100').toString('base64'));
    // Captures are held to two a second for each target.
    await rig.clock.advance(1_000);
    expect(
      await rig.call('capture', {
        target: { tab: 't1' },
        region: { x: 700, y: 500, width: 200, height: 200 },
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'png',
      }),
    ).toEqual({ ok: false, error: 'failed', detail: 'out-of-reach' });
    // Partly outside is refused too: its scale would be the region's, not the picture's.
    // Captures are held to two a second for each target.
    await rig.clock.advance(1_000);
    expect(
      await rig.call('capture', {
        target: { tab: 't1' },
        region: { x: 0, y: 0, width: 801, height: 600 },
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'png',
      }),
    ).toEqual({ ok: false, error: 'failed', detail: 'out-of-reach' });
  });

  it('captures a window again when its account changed between the two reads, and answers the new one', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await handed(rig);
    const wider = { ...rig.window.state.account, size: { width: 1_100, height: 700 } };
    let taken = 0;
    const first = rig.window.ui.capture.bind(rig.window.ui);
    Object.assign(rig.window.ui, {
      capture: () => {
        taken += 1;
        if (taken === 1) {
          // The window changed while its pictures were taken: the first pair is not one account's.
          rig.window.state.account = wider;
        }
        return first();
      },
    });
    const answer = value(
      await rig.call('capture', {
        target: WINDOW,
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'png',
      }),
    );
    expect(taken).toBe(2);
    expect(answer['viewport']).toEqual({ width: 1_100, height: 700 });
  });

  it('fits again once and answers busy for a picture that stays empty', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.picture = null;
    expect(
      await rig.call('capture', {
        target: { tab: 't1' },
        fit: { maxEdge: 400, maxTokens: 1_568 },
        format: 'jpeg',
      }),
    ).toEqual({ ok: false, error: 'busy', detail: 'busy' });
    expect(door.calls.filter((call) => call === 'fit')).toHaveLength(1);
  });

  it("paints a window's page grey when its site is not allowed, and says why", async () => {
    const encoded: Picture[] = [];
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } }, (deps) => ({
      ...deps,
      image: keeping(deps.image, encoded),
    }));
    const person = rig.addTab('person', { url: 'https://private-bank.test/' });
    let taken = 0;
    person.capture = () => {
      taken += 1;
      return Promise.resolve(person.state.picture);
    };
    rig.window.state.activeTab = 'person';
    const answer = value(
      await rig.call('capture', {
        target: WINDOW,
        fit: { maxEdge: 1_568, maxTokens: 1_568 },
        format: 'jpeg',
        quality: 60,
      }),
    );
    expect(answer['notes']).toEqual([
      'The page is grey: the extension may not use https://private-bank.test yet.',
    ]);
    expect(rig.window.asks).toEqual([]);
    expect(answer['data']).toBe(Buffer.from('JPEG60:1000x700').toString('base64'));
    // The page was never taken, and its rectangle (y 100 and below) is opaque grey; the UI above it is its own.
    expect(taken).toBe(0);
    expect(person.protocol.attaches).toBe(0);
    const [picture] = encoded;
    expect(picture).toBeDefined();
    if (picture) {
      expect([picture.width, picture.height]).toEqual([1_000, 700]);
      for (const [x, y] of [
        [0, 100],
        [500, 400],
        [999, 699],
      ] as const) {
        expect(pixel(picture, x, y)).toEqual([MASK_GREY, MASK_GREY, MASK_GREY, 0xff]);
      }
      expect(pixel(picture, 500, 99)).toEqual([0, 0, 0, 0]);
    }
  });
});

describe('the other operations', () => {
  it('targets: tabs with their shape, the title and the whole address only for an allowed site', async () => {
    const rig = rigged();
    await handed(rig);
    const door = rig.addTab('t2', { url: 'https://other.test/inbox?id=7#unread' });
    rig.automation.handOver('t2', 'claude');
    await settleMicrotasks();
    door.state.title = 'Secret';
    const answer = value(await rig.call('targets', {}));
    expect(answer['tabs']).toEqual([
      {
        tab: 't1',
        window: 'w1',
        url: `${SITE}/`,
        title: 'Example',
        how: 'handed',
        onShow: true,
        shows: 'web',
        size: { width: 800, height: 600 },
        site: 'allow',
        refused: [],
      },
      {
        tab: 't2',
        window: 'w1',
        url: 'https://other.test',
        title: '',
        how: 'handed',
        onShow: true,
        shows: 'web',
        size: { width: 800, height: 600 },
        site: 'ask',
        refused: [],
      },
    ]);
  });

  it('targets: the origin alone of a site refused, and no address of a file', async () => {
    const rig = rigged();
    rig.extensions.sites.set('claude https://refused.test:8443', 'block');
    rig.addTab('t1', { url: 'https://refused.test:8443/inbox/42?subject=private' });
    rig.addTab('t2', { url: 'file:///Users/someone/Documents/letter.html' });
    rig.automation.handOver('t1', 'claude');
    rig.automation.handOver('t2', 'claude');
    await settleMicrotasks();
    const tabs = value(await rig.call('targets', {}))['tabs'];
    expect(tabs).toMatchObject([
      { tab: 't1', url: 'https://refused.test:8443', title: '', site: 'block' },
      { tab: 't2', url: '', title: '', site: 'block' },
    ]);
  });

  it('addressFor: the whole address for an allowed site, else its origin, else nothing', () => {
    const url = 'https://mail.example/inbox?q=rent';
    expect(addressFor(url, 'allow')).toBe(url);
    expect(addressFor(url, 'ask')).toBe('https://mail.example');
    expect(addressFor(url, 'block')).toBe('https://mail.example');
    expect(addressFor('file:///etc/hosts', 'block')).toBe('');
    expect(addressFor('oriel://settings/', 'block')).toBe('');
  });

  it('open: asks openTab, waits for the page to settle, attaches, and answers the tab', async () => {
    const rig = rigged();
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    const opening = rig.call('open', { url: `${SITE}/a`, background: true });
    await rig.clock.advance(400);
    let done = false;
    void opening.then(() => (done = true));
    await settleMicrotasks();
    expect(done).toBe(false);
    await rig.clock.advance(200);
    expect(value(await opening)).toEqual({
      tab: 'new1',
      url: `${SITE}/a`,
      title: 'Example',
      settled: true,
    });
    expect(rig.opened).toEqual([{ windowId: null, url: `${SITE}/a`, background: true }]);
    const door = rig.tabs.get('new1');
    expect(door?.protocol.sent.map((call) => call.method)).toEqual([
      'Page.enable',
      'Page.setInterceptFileChooserDialog',
      'Runtime.enable',
      'Log.enable',
      'Emulation.setFocusEmulationEnabled',
      'Page.getFrameTree',
    ]);
    expect(door?.protocol.sent[1]?.params).toEqual({ enabled: true });
    expect(rig.automation.control('w1').tabs['new1']?.how).toBe('opened');
  });

  it('open: asks about a site in the last window when no window is named', async () => {
    const rig = rigged();
    expect(await rig.call('open', { url: 'https://new.test/' })).toMatchObject({
      detail: 'site-asked',
    });
    expect(rig.window.asks).toHaveLength(1);
    expect(rig.opened).toEqual([]);
  });

  it('navigate: through the door, settled by a load event of the main frame', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const going = rig.call('navigate', { tab: 't1', url: `${SITE}/next` });
    await settleMicrotasks();
    door.protocol.emit('Page.loadEventFired', { timestamp: 1 });
    await rig.clock.advance(50);
    expect(value(await going)).toMatchObject({ settled: true });
    expect(door.calls).toContain(`navigate ${SITE}/next`);
  });

  it('navigate: answers settled false rather than a failure past its deadline', async () => {
    const rig = rigged();
    await handed(rig);
    const going = rig.call('navigate', { tab: 't1', step: 'back' });
    await rig.clock.advance(35_000);
    expect(value(await going)).toMatchObject({ settled: false });
  });

  it('tree: frame by frame, each child frame under the Iframe that owns it (AM-11)', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Page.getFrameTree', {
      frameTree: { frame: { id: 'main' }, childFrames: [{ frame: { id: 'child' } }] },
    });
    door.protocol.answers.set('Accessibility.getFullAXTree', (params: { frameId?: string }) =>
      params.frameId === 'child'
        ? axTree(['link', 'In frame', 9])
        : axTree(['button', 'Go', 5], ['textbox', 'Email', 6], ['Iframe', '', 8]),
    );
    door.protocol.answers.set('DOM.getFrameOwner', (params: { frameId?: string }) => {
      if (params.frameId !== 'child') {
        throw new Error('Frame with the given id was not found.');
      }
      return { backendNodeId: 8 };
    });
    const answer = value(
      await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
    );
    expect(
      door.protocol.sent.some(
        (call) => call.method === 'DOM.getFrameOwner' && call.params['frameId'] === 'child',
      ),
    ).toBe(true);
    // AM-11: the frame's tree is placed under its owner's `Iframe` node; only an `Iframe` that owns no frame read
    // is out of reach.
    expect(answer['outline']).toMatch(
      /^page "Example" "https:\/\/example\.com\/"\n- button "Go" \[ref_1\]\n- textbox "Email" \[ref_2\]\n- Iframe[^\n]*\n {2}- link "In frame" \[ref_\d+\]$/,
    );
    expect(answer['outline']).not.toContain('out of reach');
  });

  it('tree: a child frame whose owner cannot be read stays out, and its Iframe is out of reach (AM-11)', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Page.getFrameTree', {
      frameTree: { frame: { id: 'main' }, childFrames: [{ frame: { id: 'child' } }] },
    });
    door.protocol.answers.set('Accessibility.getFullAXTree', (params: { frameId?: string }) =>
      params.frameId === 'child'
        ? axTree(['link', 'In frame', 9])
        : axTree(['button', 'Go', 5], ['Iframe', '', 8]),
    );
    door.protocol.answers.set('DOM.getFrameOwner', () => ({ backendNodeId: 'eight' }));
    const answer = value(
      await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
    );
    expect(answer['outline']).toContain('out of reach');
    expect(answer['outline']).not.toContain('In frame');
    expect(
      door.protocol.sent.some(
        (call) =>
          call.method === 'Accessibility.getFullAXTree' && call.params['frameId'] === 'child',
      ),
    ).toBe(false);
  });

  it('tree: a reference to press, stale once the document moves; too large answers failed with invalid', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const page = modelPage(door.protocol);
    page.boxes.set(5, { x: 10, y: 10, width: 80, height: 20 });
    page.kinds.set(5, { localName: 'button', type: '' });
    expect(
      value(
        await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
      )['outline'],
    ).toBe(
      [
        'page "Example" "https://example.com/"',
        '- button "Go" [ref_1]',
        '- textbox "Email" [ref_2]',
      ].join('\n'),
    );
    expect(
      value(
        await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { ref: 'ref_1' } }),
      ),
    ).toEqual({
      reached: 'page',
    });
    // The button's centre, found by its own quad and held to it by the hit there.
    expect(door.inputs.map((event) => event.kind)).toEqual(['move', 'down', 'up']);
    expect(door.inputs[1]).toMatchObject({ kind: 'down', x: 50, y: 20, button: 'left' });
    expect(
      door.protocol.sent.find((call) => call.method === 'DOM.getNodeForLocation')?.params,
    ).toEqual({ x: 50, y: 20, includeUserAgentShadowDOM: false });
    door.moveDocument();
    expect(
      await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { ref: 'ref_1' } }),
    ).toEqual({
      ok: false,
      error: 'failed',
      detail: 'stale-ref',
    });
    expect(door.inputs).toHaveLength(3);
    door.protocol.answers.set('Accessibility.getFullAXTree', {
      nodes: Array.from({ length: 50_001 }, (_, index) => ({
        nodeId: String(index + 1),
        ignored: false,
        role: { type: 'role', value: 'generic' },
      })),
    });
    expect(
      await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
    ).toEqual({
      ok: false,
      error: 'failed',
      detail: 'invalid',
    });
  });

  it("tree: a window's outline leaves out a page whose site is not allowed", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.ui.protocol.answers.set(
      'Accessibility.getFullAXTree',
      axTree(['button', 'Back', 1], ['region', 'Page content', 2]),
    );
    const person = rig.addTab('person', { url: 'https://private-bank.test/' });
    person.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    rig.window.state.activeTab = 'person';
    const answer = value(
      await rig.call('tree', { target: WINDOW, filter: 'all', depth: 5, maxChars: 1_000 }),
    );
    expect(answer['outline']).toBe(
      ['window w1', '- button "Back" [ref_1]', '- region "Page content" [ref_2]'].join('\n'),
    );
    expect(person.protocol.sent).toEqual([]);
    // Allowed, the page joins under the page area.
    rig.extensions.sites.set('claude https://private-bank.test', 'allow');
    person.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
    expect(
      value(await rig.call('tree', { target: WINDOW, filter: 'all', depth: 5, maxChars: 1_000 }))[
        'outline'
      ],
    ).toBe(
      [
        'window w1',
        'page "Example" "https://private-bank.test/"',
        '- button "Back" [ref_1]',
        '- region "Page content" [ref_2]',
        '  - button "Go" [ref_3]',
        '  - textbox "Email" [ref_4]',
      ].join('\n'),
    );
  });

  it('pointer: refuses a press on a <select> or a colour input as out of reach', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const page = modelPage(door.protocol);
    page.boxes.set(7, { x: 0, y: 0, width: 100, height: 30 });
    page.kinds.set(7, { localName: 'select', type: '' });
    expect(
      await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { x: 5, y: 5 } }),
    ).toEqual({
      ok: false,
      error: 'failed',
      detail: 'out-of-reach',
    });
    page.kinds.set(7, { localName: 'input', type: 'color' });
    expect(
      await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { x: 5, y: 5 } }),
    ).toMatchObject({
      detail: 'out-of-reach',
    });
    expect(door.inputs).toEqual([]);
    // Told by the local name, never the role: a text input there is pressed.
    page.kinds.set(7, { localName: 'input', type: 'text' });
    expect(
      value(
        await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { x: 5, y: 5 } }),
      ),
    ).toEqual({ reached: 'page' });
    expect(door.inputs.map((event) => event.kind)).toEqual(['move', 'down', 'up']);
  });

  it('pointer: a point outside the view is out of reach; a covered reference presses nothing', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const page = modelPage(door.protocol);
    expect(
      await rig.call('pointer', { target: { tab: 't1' }, action: 'move', at: { x: 800, y: 1 } }),
    ).toMatchObject({
      detail: 'out-of-reach',
    });
    await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 });
    // The button lies under the text box, which is drawn over the whole top of the page.
    page.boxes.set(5, { x: 10, y: 10, width: 80, height: 20 });
    page.boxes.set(6, { x: 0, y: 0, width: 800, height: 60 });
    const from = door.protocol.sent.length;
    expect(
      value(
        await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { ref: 'ref_1' } }),
      ),
    ).toEqual({
      reached: 'page',
      covered: 'textbox "Email"',
    });
    // It looked twice, before and after the page's own recentring, which it asked for once, and only then said
    // covered (AM-11): its searches, the recentring, its searches again.
    const steps = door.protocol.sent
      .slice(from)
      .flatMap((call) =>
        call.method === 'DOM.getNodeForLocation'
          ? ['look']
          : call.method === 'Runtime.callFunctionOn' &&
              call.params['functionDeclaration'] === RECENTRE_FUNCTION
            ? ['recentre']
            : [],
      );
    const recentred = steps.indexOf('recentre');
    expect(steps.filter((step) => step === 'recentre')).toHaveLength(1);
    expect(steps.slice(0, recentred)).toContain('look');
    expect(steps.slice(recentred + 1)).toContain('look');
    expect(door.inputs).toEqual([]);
  });

  it("pointer: a window's point reaches the UI or the page by the area's account", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const door = await handed(rig);
    rig.window.state.activeTab = 't1';
    expect(
      value(await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 10, y: 10 } })),
    ).toEqual({
      reached: 'ui',
    });
    expect(rig.window.ui.inputs[1]).toMatchObject({ kind: 'down', x: 10, y: 10 });
    expect(
      value(await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 10, y: 150 } })),
    ).toEqual({
      reached: 'page',
    });
    expect(door.inputs[1]).toMatchObject({ kind: 'down', x: 10, y: 50 });
    rig.window.state.activeTab = null;
    rig.addTab('person', { url: 'https://private-bank.test/' });
    rig.window.state.activeTab = 'person';
    expect(
      await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 10, y: 150 } }),
    ).toMatchObject({
      detail: 'site-asked',
    });
  });

  it('text: Input.insertText with the text alone; never the clipboard', async () => {
    const rig = rigged();
    const door = await handed(rig);
    expect(value(await rig.call('text', { target: { tab: 't1' }, text: 'héllo\n' }))).toEqual({
      sent: 6,
    });
    const sent = door.protocol.sent.find((call) => call.method === 'Input.insertText');
    expect(sent?.params).toEqual({ text: 'héllo\n' });
  });

  it('scroll and reveal', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const page = modelPage(door.protocol);
    expect(
      value(
        await rig.call('scroll', { target: { tab: 't1' }, at: { x: 5, y: 5 }, dx: 0, dy: 300 }),
      ),
    ).toEqual({
      reached: 'page',
    });
    expect(door.inputs.at(-1)).toEqual({
      kind: 'wheel',
      x: 5,
      y: 5,
      dx: 0,
      dy: 300,
      modifiers: [],
    });
    await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 });
    expect(value(await rig.call('reveal', { target: { tab: 't1' }, ref: 'ref_2' }))).toEqual({
      revealed: true,
    });
    expect(
      door.protocol.sent.filter((call) => call.method === 'DOM.scrollIntoViewIfNeeded').at(-1)
        ?.params,
    ).toEqual({ backendNodeId: 6 });
    expect(await rig.call('reveal', { target: { tab: 't1' }, ref: 'ref_77' })).toMatchObject({
      detail: 'invalid',
    });
    // A node the protocol no longer knows.
    page.gone.add(6);
    expect(await rig.call('reveal', { target: { tab: 't1' }, ref: 'ref_2' })).toEqual({
      ok: false,
      error: 'failed',
      detail: 'stale-ref',
    });
  });

  it('pageText: one fixed script in the isolated world, its answer guarded', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.isolated = { title: 'T', url: `${SITE}/`, text: 'Hello', truncated: false };
    expect(value(await rig.call('pageText', { tab: 't1', maxChars: 1_000 }))).toEqual({
      title: 'T',
      url: `${SITE}/`,
      text: 'Hello',
      truncated: false,
    });
    door.state.isolated = { text: 5 };
    expect(await rig.call('pageText', { tab: 't1', maxChars: 1_000 })).toMatchObject({
      detail: 'gone',
    });
  });

  it('setValue: a file input not-allowed, no option and not a field invalid, a disabled field out of reach', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const page = modelPage(door.protocol);
    await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 });
    const set = { target: { tab: 't1' }, ref: 'ref_2', value: 'a@b.c' };
    expect(value(await rig.call('setValue', set))).toEqual({ value: 'a@b.c' });
    // Oriel's one fixed function on the reference's node, with the value as its argument and nothing else.
    const sent = door.protocol.sent.find(
      (call) =>
        call.method === 'Runtime.callFunctionOn' &&
        call.params['functionDeclaration'] === FORM_VALUE_FUNCTION,
    );
    expect(sent?.params).toEqual({
      functionDeclaration: FORM_VALUE_FUNCTION,
      objectId: 'node:6',
      arguments: [{ value: 'a@b.c' }],
      returnByValue: true,
      awaitPromise: false,
      silent: true,
    });
    const codes: [unknown, string][] = [
      [{ ok: false, why: 'file' }, 'not-allowed'],
      [{ ok: false, why: 'no-option' }, 'invalid'],
      [{ ok: false, why: 'not-a-field' }, 'invalid'],
      [{ ok: false, why: 'disabled' }, 'out-of-reach'],
    ];
    for (const [form, detail] of codes) {
      page.form = form;
      expect(await rig.call('setValue', set)).toMatchObject({ ok: false, detail });
    }
    page.form = undefined;
    page.gone.add(6);
    expect(await rig.call('setValue', set)).toMatchObject({ ok: false, detail: 'stale-ref' });
  });

  it('console: entries from the three events, capped, read and cleared', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.emit('Runtime.consoleAPICalled', {
      type: 'log',
      args: [
        { type: 'string', value: 'hi' },
        { type: 'number', value: 2 },
        { type: 'object', description: 'Object' },
      ],
    });
    door.protocol.emit('Runtime.exceptionThrown', {
      exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: no' } },
    });
    door.protocol.emit('Log.entryAdded', { entry: { level: 'warning', text: 'x'.repeat(3_000) } });
    const entries = value(await rig.call('console', { target: { tab: 't1' }, clear: true }))[
      'entries'
    ] as {
      level: string;
      text: string;
    }[];
    expect(entries.map((entry) => [entry.level, entry.text.length])).toEqual([
      ['log', 'hi 2 Object'.length],
      ['error', 'Error: no'.length],
      ['warning', 2_000],
    ]);
    expect(value(await rig.call('console', { target: { tab: 't1' }, clear: false }))).toEqual({
      entries: [],
    });
  });

  it('dialog: the one open now, else the last since the previous call, or null; other operations answer dialog meanwhile', async () => {
    const rig = rigged();
    const door = await handed(rig);
    expect(
      value((await rig.call('dialog', { tab: 't1' })) as Answer & { ok: true }) as unknown,
    ).toBeNull();
    door.protocol.emit('Page.javascriptDialogOpening', {
      type: 'confirm',
      message: 'Sure?',
      hasBrowserHandler: true,
    });
    expect(value(await rig.call('dialog', { tab: 't1' }))).toEqual({
      type: 'confirm',
      message: 'Sure?',
      open: true,
    });
    expect(
      await rig.call('tree', { target: { tab: 't1' }, filter: 'all', depth: 5, maxChars: 1_000 }),
    ).toEqual({
      ok: false,
      error: 'failed',
      detail: 'dialog',
    });
    expect(await rig.call('targets', {})).toMatchObject({ ok: true });
    door.protocol.emit('Page.javascriptDialogClosed', { result: false });
    expect(value(await rig.call('dialog', { tab: 't1' })) as unknown).toBeNull();
    door.protocol.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'Done' });
    door.protocol.emit('Page.javascriptDialogClosed', {});
    expect(value(await rig.call('dialog', { tab: 't1' }))).toEqual({
      type: 'alert',
      message: 'Done',
      open: false,
    });
    expect(value(await rig.call('dialog', { tab: 't1' })) as unknown).toBeNull();
  });

  it("menu: a right-click, the page's offer, a choice; nothing offered answers no items", async () => {
    const rig = rigged();
    await handed(rig);
    const asking = rig.call('menu', { target: { tab: 't1' }, at: { x: 5, y: 5 } });
    await settleMicrotasks();
    expect(rig.automation.takesMenu('t1')).toBe(true);
    const offered = fakeMenu(['Back', 'Reload']);
    rig.automation.offerMenu('t1', offered);
    await rig.clock.advance(50);
    expect(value(await asking)).toEqual({
      items: [
        { index: 0, id: 'item0', label: 'Back', enabled: true },
        { index: 1, id: 'item1', label: 'Reload', enabled: true },
      ],
    });
    expect(value(await rig.call('menu', { target: { tab: 't1' } }))['items']).toHaveLength(2);
    expect(value(await rig.call('menu', { target: { tab: 't1' }, choose: 1 }))).toEqual({
      chosen: true,
    });
    expect(offered.chosen).toEqual([1]);
    expect(value(await rig.call('menu', { target: { tab: 't1' } }))).toEqual({ items: [] });
    const nothing = rig.call('menu', { target: { tab: 't1' }, at: { x: 5, y: 5 } });
    await rig.clock.advance(2_000);
    expect(value(await nothing)).toEqual({ items: [] });
  });

  it('menu: an offer is good until the next input, the next document, or 30 seconds', async () => {
    const rig = rigged();
    const door = await handed(rig);
    rig.automation.offerMenu('t1', fakeMenu(['A']));
    door.moveDocument();
    expect(value(await rig.call('menu', { target: { tab: 't1' } }))).toEqual({ items: [] });
    rig.automation.offerMenu('t1', fakeMenu(['A']));
    await rig.clock.advance(30_000);
    expect(value(await rig.call('menu', { target: { tab: 't1' } }))).toEqual({ items: [] });
    rig.automation.offerMenu('t1', fakeMenu(['A']));
    await rig.call('keys', { target: { tab: 't1' }, chords: ['a'] });
    expect(value(await rig.call('menu', { target: { tab: 't1' } }))).toEqual({ items: [] });
  });

  it("menu: a window's point in the UI presses there and answers drawn ui", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(value(await rig.call('menu', { target: WINDOW, at: { x: 5, y: 5 } }))).toEqual({
      items: [],
      drawn: 'ui',
    });
    expect(
      rig.window.ui.inputs.some((event) => event.kind === 'down' && event.button === 'right'),
    ).toBe(true);
  });

  it('command: an id of the table through runCommand; another id invalid', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(value(await rig.call('command', { window: 'w1', id: 'find.open' }))).toEqual({
      ran: true,
    });
    expect(await rig.call('command', { window: 'w1', id: 'nothing.here' })).toMatchObject({
      detail: 'invalid',
    });
    expect(rig.window.commands).toEqual(['find.open']);
  });

  it('command: a vouched command is not said to have run before the person said yes (final review, F6)', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    // The runner put the question to the person: it runs only on a yes, which no call waits for.
    rig.window.state.outcome = 'asked';
    expect(await rig.call('command', { window: 'w1', id: 'window.close' })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
    // Refused by its class (a seeded run's `leaves`), or because a box is open already.
    rig.window.state.outcome = 'refused';
    expect(await rig.call('command', { window: 'w1', id: 'page.print' })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-allowed',
    });
    expect(rig.window.commands).toEqual(['window.close', 'page.print']);
  });

  it('keys: a chord whose command the runner did not carry out is said not to have run (final review, F6)', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.state.keyboard = 'ui';
    rig.window.state.outcome = 'asked';
    expect(value(await rig.call('keys', { target: WINDOW, chords: ['Mod+F'] }))).toEqual({
      sent: 1,
      commands: [{ chord: 'Mod+F', id: 'find.open', ran: false }],
    });
    expect(rig.window.commands).toEqual(['find.open']);
  });

  it('command: what the runner refuses in a seeded run is said not to have run, and Stop runs there', async () => {
    const seeded = automationRig((deps) => createAutomation(deps), {
      granted: { claude: ['automation', 'interface'] },
      seeded: true,
    });
    // The real runner refuses what leaves the browser in a seeded run (`run-command.spec.ts`): the call says so.
    seeded.window.state.outcome = 'refused';
    for (const id of ['page.print', 'view.fullscreen']) {
      expect(await seeded.call('command', { window: 'w1', id })).toMatchObject({
        detail: 'not-allowed',
      });
    }
    // Stop is free, by `reachOfCommand` alone, in a seeded run too.
    seeded.window.state.outcome = 'ran';
    expect(value(await seeded.call('command', { window: 'w1', id: 'control.stop' }))).toEqual({
      ran: true,
    });
    expect(seeded.window.commands).toEqual(['page.print', 'view.fullscreen', 'control.stop']);
    // In a person's run the runner asks the person: the command goes on to it, and runs on a yes.
    const person = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(value(await person.call('command', { window: 'w1', id: 'page.print' }))).toEqual({
      ran: true,
    });
    expect(person.window.commands).toEqual(['page.print']);
  });

  it("lets go of the page it attached for a window's input when the window's control goes idle", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const page = rig.addTab('person', { url: `${SITE}/` });
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.window.state.activeTab = 'person';
    await rig.call('pointer', { target: WINDOW, action: 'click', at: { x: 10, y: 150 } });
    expect(page.protocol.attached).toBe(true);
    await rig.clock.advance(300_000);
    expect(page.protocol.attached).toBe(false);
    expect(rig.automation.controlled('person')).toBe(false);
  });

  it('a window another extension controls answers busy', async () => {
    const rig = rigged({
      granted: { claude: ['automation', 'interface'], other: ['automation', 'interface'] },
    });
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    await rig.call(
      'tree',
      { target: WINDOW, filter: 'all', depth: 5, maxChars: 1_000 },
      { ext: 'other' },
    );
    expect(await rig.call('command', { window: 'w1', id: 'find.open' })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'busy',
    });
  });
});

describe('after the review of U7', () => {
  it('navigate: a redirect, or a step back, onto a site not allowed answers the code and no data', async () => {
    const rig = rigged();
    const door = await handed(rig);
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    door.navigate = (url) => {
      door.calls.push(`navigate ${url}`);
      door.state.title = 'SECRET TITLE';
      door.moveDocument('https://blocked.test/secret');
    };
    const going = rig.call('navigate', { tab: 't1', url: `${SITE}/go` });
    await rig.clock.advance(1_000);
    expect(await going).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
    door.state.url = `${SITE}/`;
    door.back = () => {
      door.calls.push('back');
      door.moveDocument('https://blocked.test/secret');
    };
    const back = rig.call('navigate', { tab: 't1', step: 'back' });
    await rig.clock.advance(1_000);
    expect(await back).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
  });

  it('open: a redirect onto a site not allowed answers the code and no data', async () => {
    const rig = rigged();
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    const opening = rig.call('open', { url: `${SITE}/r` });
    await settleMicrotasks();
    const door = rig.tabs.get('new1');
    expect(door).toBeDefined();
    if (door) {
      door.state.title = 'SECRET TITLE';
      door.moveDocument('https://blocked.test/secret');
    }
    await rig.clock.advance(1_000);
    expect(await opening).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
    // The extension was never told the tab's id: the tab is the person's again, not one it holds out of reach.
    expect(rig.automation.controlled('new1')).toBe(false);
  });

  it('console, requests and dialog: what a page of a site not allowed said is never answered, back on an allowed one either', async () => {
    const rig = rigged();
    const door = await handed(rig);
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    expect(value(await rig.call('requests', { tab: 't1', clear: false }))).toEqual({
      entries: [],
      began: true,
    });
    door.moveDocument('https://blocked.test/secret');
    door.protocol.emit('Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ type: 'string', value: 'blocked-site secret' }],
    });
    door.protocol.emit('Network.requestWillBeSent', {
      requestId: 'r1',
      request: { url: 'https://blocked.test/api?token=secret', method: 'GET' },
      type: 'XHR',
    });
    door.protocol.emit('Page.javascriptDialogOpening', {
      type: 'alert',
      message: 'blocked secret',
    });
    door.protocol.emit('Page.javascriptDialogClosed', {});
    door.moveDocument(`${SITE}/back`);
    expect(value(await rig.call('console', { tab: 't1', clear: false }))).toEqual({ entries: [] });
    expect(value(await rig.call('requests', { tab: 't1', clear: false }))).toEqual({
      entries: [],
      began: false,
    });
    expect(value(await rig.call('dialog', { tab: 't1' })) as unknown).toBeNull();
    // The person still hears that the page asked: the refused list names the dialog, without its words.
    expect(await rig.call('targets', {})).toMatchObject({
      value: { tabs: [{ refused: [{ what: 'dialog' }] }] },
    });
    // What the allowed page says is answered.
    door.protocol.emit('Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ type: 'string', value: 'allowed line' }],
    });
    expect(value(await rig.call('console', { tab: 't1', clear: false }))).toMatchObject({
      entries: [{ level: 'log', text: 'allowed line' }],
    });
  });

  it("menu: a window's menu without a point is only its own offer, and only on a site allowed for it", async () => {
    const rig = rigged({
      granted: { claude: ['automation', 'interface'], other: ['automation'] },
    });
    const door = rig.addTab('t9', { url: 'https://other.test/' });
    door.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
    rig.extensions.sites.set('other https://other.test', 'allow');
    rig.automation.handOver('t9', 'other');
    await rig.clock.advance(QUIET);
    rig.window.state.activeTab = 't9';
    expect(
      await rig.call(
        'pointer',
        { target: { tab: 't9' }, action: 'click', at: { x: 5, y: 5 }, button: 'right' },
        { ext: 'other' },
      ),
    ).toMatchObject({ ok: true });
    const offered = fakeMenu(['Search for the selected words']);
    rig.automation.offerMenu('t9', offered);
    rig.extensions.sites.set('claude https://other.test', 'allow');
    expect(value(await rig.call('menu', { target: WINDOW }))).toEqual({ items: [] });
    expect(await rig.call('menu', { target: WINDOW, choose: 0 })).toMatchObject({
      detail: 'gone',
    });
    expect(offered.chosen).toEqual([]);
    expect(
      value(await rig.call('menu', { target: { tab: 't9' } }, { ext: 'other' }))['items'],
    ).toHaveLength(1);
    rig.extensions.sites.set('claude https://other.test', 'block');
    expect(await rig.call('menu', { target: WINDOW })).toMatchObject({ detail: 'site-refused' });
  });
});

describe('the pieces', () => {
  it('maps each code to its ApiError, with the code as the detail', () => {
    expect(CODE_ERRORS).toEqual({
      'not-allowed': 'permission',
      'not-yours': 'permission',
      'site-asked': 'permission',
      'site-refused': 'permission',
      stopped: 'stopped',
      timeout: 'timeout',
      invalid: 'arguments',
      busy: 'busy',
      asking: 'busy',
      gone: 'failed',
      crashed: 'failed',
      'stale-ref': 'failed',
      devtools: 'failed',
      dialog: 'failed',
      'out-of-reach': 'failed',
    });
    expect(answerOf({ ok: false, code: 'gone' })).toEqual({
      ok: false,
      error: 'failed',
      detail: 'gone',
    });
  });

  it('reads dialogs and console events through guards', () => {
    expect(readDialogEvent({ type: 'prompt', message: 'x' })).toEqual({
      type: 'prompt',
      message: 'x',
    });
    expect(readDialogEvent({ type: 'other', message: 'x' })).toBeNull();
    expect(readDialogEvent({ type: 'alert', message: 5 })).toBeNull();
    expect(readDialogEvent({ type: 'alert', message: 'm'.repeat(3_000) })?.message).toHaveLength(
      2_000,
    );
    expect(readConsoleEvent('Runtime.consoleAPICalled', { type: 'log', args: 'x' }, 1)).toBeNull();
    expect(readConsoleEvent('Log.entryAdded', null, 1)).toBeNull();
    expect(
      readConsoleEvent(
        'Runtime.consoleAPICalled',
        { type: 'log', args: [{ type: 'object', value: null }] },
        1,
      ),
    ).toEqual({
      level: 'log',
      text: 'null',
      at: 1,
    });
  });

  it('reads child frames, 32 at most', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ frame: { id: `f${i}` } }));
    const read = childFrames({ frameTree: { frame: { id: 'main' }, childFrames: many } });
    expect(read.main).toBe('main');
    expect(read.children).toHaveLength(32);
    expect(childFrames(null)).toEqual({ main: null, children: [] });
  });

  it('limits a key to so many a second', () => {
    let now = 0;
    const may = createRateLimit(() => now, 2);
    expect([may('a'), may('a'), may('a'), may('b')]).toEqual([true, true, false, true]);
    now = 999;
    expect(may('a')).toBe(false);
    now = 1_000;
    expect(may('a')).toBe(true);
  });

  it("hands every operation of the table to automation.call with the caller's id and signal", async () => {
    const seen: unknown[][] = [];
    const automation = {
      call: (...args: unknown[]) => (seen.push(args), Promise.resolve({ ok: true, value: null })),
    } as unknown as Automation;
    const handlers = automationHandlers(automation);
    expect(Object.keys(handlers).sort()).toEqual(Object.keys(AUTOMATION).sort());
    const signal = new AbortController().signal;
    await handlers.targets({}, { id: 'claude', signal });
    expect(seen).toEqual([['claude', 'targets', {}, signal]]);
  });
});
