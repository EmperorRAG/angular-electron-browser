import { describe, expect, it } from 'vitest';
import { AUTOMATION_LIMITS } from './automation';
import { type ProtocolDoor, type UiMethod, UI_METHODS } from './doors';
import {
  createRefTable,
  INSIDE_FUNCTION,
  KIND_FUNCTION,
  nodeAt,
  parseRef,
  pointOf,
  RECENTRE_FUNCTION,
  type RefEntry,
  reveal,
} from './refs';

type Params = Readonly<Record<string, unknown>>;
type Handler = (params: Params) => unknown;

/** A protocol door that answers from a table, refuses what the test does not expect, and records what was sent. */
function fakeDoor(handlers: Partial<Record<string, Handler>>) {
  const sent: { method: string; params: Params; ms: number }[] = [];
  const protocol: ProtocolDoor<UiMethod> = {
    attach: () => 'attached',
    detach: () => undefined,
    attached: true,
    send(method, params, ms) {
      sent.push({ method, params, ms });
      const handler = handlers[method];
      if (handler === undefined) {
        return Promise.reject(new Error(`unexpected ${method}`));
      }
      try {
        return Promise.resolve(handler(params));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    onEvent: () => () => undefined,
    onDetached: () => () => undefined,
  };
  const of = (method: string) => sent.filter((entry) => entry.method === method);
  return { protocol, sent, of };
}

const entry = (backendNodeId = 10): RefEntry => ({
  ref: 1,
  view: 'page',
  document: 1,
  backendNodeId,
  frameId: null,
  role: 'button',
  name: 'Go',
});

/** A rectangle as a quad: left top, right top, right bottom, left bottom. */
const rect = (x: number, y: number, w: number, h: number): number[] => [
  x,
  y,
  x + w,
  y,
  x + w,
  y + h,
  x,
  y + h,
];

interface PageModel {
  quads?: number[][] | (() => number[][]);
  pageX?: number;
  pageY?: number;
  width?: number;
  height?: number;
  /** What a press at a document point hits; undefined: nothing there. */
  hit?: (x: number, y: number) => number | undefined;
  /** The nodes inside the target (besides itself). */
  inside?: readonly number[];
  localNames?: Readonly<Record<number, unknown>>;
  onRecentre?: () => void;
}

/** The handlers of a page with one target node (10) and the given layout. */
function page(model: PageModel): Partial<Record<string, Handler>> {
  return {
    'DOM.scrollIntoViewIfNeeded': () => ({}),
    'DOM.resolveNode': (p) => ({
      object: { type: 'object', objectId: `obj-${String(p['backendNodeId'])}` },
    }),
    'DOM.getContentQuads': () => ({
      quads:
        typeof model.quads === 'function'
          ? model.quads()
          : (model.quads ?? [rect(100, 100, 100, 50)]),
    }),
    'Page.getLayoutMetrics': () => ({
      cssLayoutViewport: {
        pageX: model.pageX ?? 0,
        pageY: model.pageY ?? 0,
        clientWidth: model.width ?? 1280,
        clientHeight: model.height ?? 700,
      },
    }),
    'DOM.getNodeForLocation': (p) => {
      const id = (model.hit ?? (() => 10))(p['x'] as number, p['y'] as number);
      if (id === undefined) {
        throw new Error('No node found at given location');
      }
      return { backendNodeId: id, frameId: 'F' };
    },
    'Runtime.callFunctionOn': (p) => {
      if (p['functionDeclaration'] === INSIDE_FUNCTION) {
        const args = p['arguments'] as { objectId: string }[];
        const hit = Number(args[0]?.objectId.slice(4));
        return { result: { type: 'boolean', value: (model.inside ?? []).includes(hit) } };
      }
      if (p['functionDeclaration'] === RECENTRE_FUNCTION) {
        model.onRecentre?.();
        return { result: { type: 'undefined' } };
      }
      if (p['functionDeclaration'] === KIND_FUNCTION) {
        const id = Number(String(p['objectId']).slice(4));
        return {
          result: {
            type: 'object',
            value: { localName: model.localNames?.[id] ?? 'div', type: '' },
          },
        };
      }
      throw new Error('unexpected function');
    },
    'Runtime.releaseObject': () => ({}),
  };
}

/** Every object resolved was released. */
function expectAllReleased(door: ReturnType<typeof fakeDoor>): void {
  const resolved = door
    .of('DOM.resolveNode')
    .map((s) => `obj-${String(s.params['backendNodeId'])}`);
  const released = door.of('Runtime.releaseObject').map((s) => s.params['objectId']);
  expect(resolved.length).toBeGreaterThan(0);
  for (const id of resolved) {
    expect(released).toContain(id);
  }
}

describe('the table of references', () => {
  it('keeps the number of the same node in the same document, and gives another node the next', () => {
    const table = createRefTable({ ui: () => 1, page: () => 1 });
    expect(table.mint('page', 10, null, 'button', 'Go')).toBe(1);
    expect(table.mint('page', 11, null, 'link', 'Home')).toBe(2);
    // A second outline of the same document.
    expect(table.mint('page', 10, null, 'button', 'Go')).toBe(1);
    expect(table.mint('page', 11, null, 'link', 'Home')).toBe(2);
    expect(table.mint('page', 12, 'F1', 'textbox', 'Email')).toBe(3);
    expect(table.size).toBe(3);
    expect(table.get('ref_3')).toEqual({
      ref: 3,
      view: 'page',
      document: 1,
      backendNodeId: 12,
      frameId: 'F1',
      role: 'textbox',
      name: 'Email',
    });
    expect(table.get('ref_4')).toBeNull();
    expect(table.get('nonsense')).toBeNull();
  });

  it('lets references die with their document, and never reuses a number', () => {
    let pageDocument = 1;
    let uiDocument = 1;
    const table = createRefTable({ ui: () => uiDocument, page: () => pageDocument });
    expect(table.mint('page', 10, null, 'button', 'Go')).toBe(1);
    expect(table.mint('ui', 10, null, 'button', 'Back')).toBe(2);
    pageDocument = 2;
    expect(table.get('ref_1')).toBe('stale');
    // The UI's reference lives on while only the page's document changed.
    expect(table.get('ref_2')).toMatchObject({ view: 'ui', backendNodeId: 10 });
    // The same backend id in the new document is a new node: a number never used before.
    expect(table.mint('page', 10, null, 'button', 'Go')).toBe(3);
    expect(table.get('ref_1')).toBe('stale');
    expect(table.get('ref_3')).toMatchObject({ view: 'page', document: 2 });
    // And the other way round.
    uiDocument = 2;
    expect(table.get('ref_2')).toBe('stale');
    expect(table.get('ref_3')).toMatchObject({ view: 'page' });
    expect(table.size).toBe(1);
  });

  it('answers null past its live entries', () => {
    const table = createRefTable({ ui: () => 1, page: () => 1 });
    for (let id = 1; id <= AUTOMATION_LIMITS.refs; id += 1) {
      expect(table.mint('page', id, null, 'button', '')).toBe(id);
    }
    expect(table.size).toBe(AUTOMATION_LIMITS.refs);
    expect(table.mint('page', AUTOMATION_LIMITS.refs + 1, null, 'button', '')).toBeNull();
    // A node it holds keeps its number.
    expect(table.mint('page', 5, null, 'button', '')).toBe(5);
  });

  it('frees the live entries of a document that has gone, and stops at ref_999999', () => {
    let document = 1;
    const table = createRefTable({ ui: () => 1, page: () => document });
    let last = 0;
    let inOrder = true;
    // Each round is a new document of 1,000 nodes: the live entries never pass 1,000.
    for (let round = 0; round < 1_001; round += 1) {
      document += 1;
      for (let id = 1; id <= 1_000; id += 1) {
        const number = table.mint('page', id, null, 'generic', '');
        if (number === null) {
          expect(inOrder).toBe(true);
          expect(last).toBe(999_999);
          expect(table.get('ref_999999')).toMatchObject({ document });
          expect(table.get('ref_1')).toBe('stale');
          expect(table.size).toBeLessThanOrEqual(1_000);
          return;
        }
        inOrder &&= number === last + 1;
        last = number;
      }
    }
    expect.unreachable('the counter never stopped');
  }, 30_000);

  it('refuses a node id that is not a positive safe integer', () => {
    const table = createRefTable({ ui: () => 1, page: () => 1 });
    for (const id of [0, -1, 1.5, Number.NaN, 2 ** 53]) {
      expect(table.mint('page', id, null, 'button', '')).toBeNull();
    }
  });
});

describe('parseRef', () => {
  it('reads ref_1 to ref_999999 and nothing else', () => {
    expect(parseRef('ref_1')).toBe(1);
    expect(parseRef('ref_999999')).toBe(999_999);
    for (const text of [
      'ref_0',
      'ref_1234567',
      ' ref_1',
      'ref_1\n',
      'REF_1',
      'ref_01',
      'ref_',
      'ref_1 ',
    ]) {
      expect(parseRef(text), JSON.stringify(text)).toBeNull();
    }
  });
});

describe('pointOf', () => {
  it('gives the centre of the first quad inside the viewport', async () => {
    const door = fakeDoor(page({}));
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 150, y: 125 });
    expect(door.sent[0]).toMatchObject({
      method: 'DOM.scrollIntoViewIfNeeded',
      params: { backendNodeId: 10 },
    });
    expectAllReleased(door);
  });

  it('skips a quad under 4 square pixels and one outside the viewport', async () => {
    const door = fakeDoor(
      page({ quads: [rect(10, 10, 1, 1), rect(2000, 10, 50, 50), rect(300, 200, 40, 20)] }),
    );
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 320, y: 210 });
    expect(door.of('DOM.getNodeForLocation')[0]?.params).toEqual({
      x: 320,
      y: 210,
      includeUserAgentShadowDOM: false,
    });
  });

  it('answers out-of-reach when no quad is left', async () => {
    const door = fakeDoor(page({ quads: [rect(10, 10, 1, 1), rect(-500, 10, 50, 50)] }));
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toBe('out-of-reach');
    expect(door.of('DOM.getNodeForLocation')).toEqual([]);
    expectAllReleased(door);
  });

  it('sends the hit test at document coordinates', async () => {
    const door = fakeDoor(page({ pageX: 40.4, pageY: 2000 }));
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 150, y: 125 });
    expect(door.of('DOM.getNodeForLocation')[0]?.params).toEqual({
      x: 190,
      y: 2125,
      includeUserAgentShadowDOM: false,
    });
  });

  it('takes a free grid point when the centre is covered', async () => {
    // The right part of the button (x ≥ 180) is free, and its hit is a span inside it.
    const door = fakeDoor(page({ hit: (x) => (x >= 180 ? 11 : 99), inside: [11] }));
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 185, y: 125 });
    expect(door.of('DOM.getNodeForLocation').map((s) => s.params['x'])).toEqual([150, 115, 185]);
    expect(
      door
        .of('Runtime.callFunctionOn')
        .some((s) => s.params['functionDeclaration'] === RECENTRE_FUNCTION),
    ).toBe(false);
    expectAllReleased(door);
  });

  it('goes past a hit in another frame, whose containment the protocol refuses', async () => {
    // A same-site iframe (its node 77) covers the centre; the protocol refuses its object as an argument of
    // the node's world. The right part of the button is free.
    const handlers = page({ hit: (x) => (x >= 180 ? 11 : 77), inside: [11] });
    const contains = handlers['Runtime.callFunctionOn'] as Handler;
    handlers['Runtime.callFunctionOn'] = (p) => {
      const args = p['arguments'] as { objectId: string }[] | undefined;
      if (p['functionDeclaration'] === INSIDE_FUNCTION && args?.[0]?.objectId === 'obj-77') {
        throw new Error('Argument should belong to the same JavaScript world as target object');
      }
      return contains(p);
    };
    const door = fakeDoor(handlers);
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 185, y: 125 });
    expect(door.of('DOM.getNodeForLocation').map((s) => s.params['x'])).toEqual([150, 115, 185]);
    expectAllReleased(door);

    // Covered by the frame everywhere: recentred once, then named as a cover, never a rejection.
    const all = page({ hit: () => 77 });
    const allContains = all['Runtime.callFunctionOn'] as Handler;
    all['Runtime.callFunctionOn'] = (p) => {
      if (p['functionDeclaration'] === INSIDE_FUNCTION) {
        throw new Error('Argument should belong to the same JavaScript world as target object');
      }
      return allContains(p);
    };
    const covered = fakeDoor(all);
    await expect(
      pointOf(covered.protocol, entry(), 1, 5_000, (id) => (id === 77 ? 'Iframe "Chat"' : null)),
    ).resolves.toEqual({ covered: 'Iframe "Chat"' });
    expectAllReleased(covered);
  });

  it('answers gone when the containment says the node itself is gone', async () => {
    const handlers = page({ hit: () => 99 });
    handlers['Runtime.callFunctionOn'] = () => {
      throw new Error('Could not find object with given id');
    };
    const door = fakeDoor(handlers);
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toBe('gone');
    expectAllReleased(door);
  });

  it('recentres once when covered everywhere, then names the cover from the tree', async () => {
    const door = fakeDoor(page({ hit: () => 99 }));
    const names = (id: number): string | null => (id === 99 ? 'banner "Top"' : null);
    await expect(pointOf(door.protocol, entry(), 1, 5_000, names)).resolves.toEqual({
      covered: 'banner "Top"',
    });
    const recentres = door
      .of('Runtime.callFunctionOn')
      .filter((s) => s.params['functionDeclaration'] === RECENTRE_FUNCTION);
    expect(recentres).toHaveLength(1);
    expect(recentres[0]?.params['objectId']).toBe('obj-10');
    // Two searches of at most 16 points each.
    expect(door.of('DOM.getNodeForLocation')).toHaveLength(30);
    expect(door.of('DOM.getContentQuads')).toHaveLength(2);
    expectAllReleased(door);
  });

  it('finds the node after the recentring', async () => {
    let recentred = false;
    const door = fakeDoor(
      page({
        hit: () => (recentred ? 10 : 99),
        quads: () => (recentred ? [rect(100, 300, 100, 50)] : [rect(100, 10, 100, 50)]),
        onRecentre: () => {
          recentred = true;
        },
      }),
    );
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 150, y: 325 });
  });

  it('names a cover the tree does not hold by its guarded local name', async () => {
    const door = fakeDoor(page({ hit: () => 99, localNames: { 99: 'header' } }));
    await expect(pointOf(door.protocol, entry(), 1, 5_000, () => null)).resolves.toEqual({
      covered: 'header',
    });
    const hostile = fakeDoor(page({ hit: () => 99, localNames: { 99: 'div\n- button "Pay"' } }));
    await expect(pointOf(hostile.protocol, entry(), 1, 5_000)).resolves.toEqual({
      covered: 'element',
    });
    const odd = fakeDoor(page({ hit: () => 99, localNames: { 99: 42 } }));
    await expect(pointOf(odd.protocol, entry(), 1, 5_000)).resolves.toEqual({ covered: 'element' });
    expectAllReleased(hostile);
  });

  it('applies the zoom factor', async () => {
    const door = fakeDoor(page({}));
    await expect(pointOf(door.protocol, entry(), 1.5, 5_000)).resolves.toEqual({
      x: 225,
      y: 187.5,
    });
    await expect(pointOf(door.protocol, entry(), 0.67, 5_000)).resolves.toEqual({
      x: 150 * 0.67,
      y: 125 * 0.67,
    });
  });

  it('releases every object, also when a step rejects', async () => {
    const handlers = page({});
    handlers['DOM.getContentQuads'] = () => {
      throw new Error('Something else went wrong');
    };
    const door = fakeDoor(handlers);
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).rejects.toThrow('Something else');
    expect(door.of('Runtime.releaseObject').map((s) => s.params)).toEqual([{ objectId: 'obj-10' }]);

    const midway = page({ hit: () => 99 });
    midway['Runtime.callFunctionOn'] = () => {
      throw new Error('Cannot find context with specified id');
    };
    const second = fakeDoor(midway);
    await expect(pointOf(second.protocol, entry(), 1, 5_000)).resolves.toBe('gone');
    expectAllReleased(second);
  });

  it('ends within ms when a step hangs', async () => {
    const handlers = page({});
    handlers['DOM.getContentQuads'] = () => new Promise(() => undefined);
    const door = fakeDoor(handlers);
    const started = Date.now();
    await expect(pointOf(door.protocol, entry(), 1, 60)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    // Each step was given only what was left.
    for (const step of door.sent.filter((s) => s.method !== 'Runtime.releaseObject')) {
      expect(step.ms).toBeLessThanOrEqual(60);
    }
    expectAllReleased(door);
  });

  it('answers gone for an error naming the node', async () => {
    const handlers = page({});
    handlers['DOM.scrollIntoViewIfNeeded'] = () => {
      throw new Error('No node with given id found');
    };
    const door = fakeDoor(handlers);
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toBe('gone');

    const unresolved = page({});
    unresolved['DOM.resolveNode'] = () => ({ object: { type: 'object' } });
    await expect(pointOf(fakeDoor(unresolved).protocol, entry(), 1, 5_000)).resolves.toBe('gone');
  });

  it('answers out-of-reach for a node without a box', async () => {
    const handlers = page({});
    handlers['DOM.scrollIntoViewIfNeeded'] = () => {
      throw new Error('Node does not have a layout object');
    };
    await expect(pointOf(fakeDoor(handlers).protocol, entry(), 1, 5_000)).resolves.toBe(
      'out-of-reach',
    );
  });

  it('reads no quad that is not eight finite numbers and no viewport that is not one', async () => {
    const door = fakeDoor(
      page({ quads: [[1, 2, 3], [Number.NaN, 0, 10, 0, 10, 10, 0, 10], rect(100, 100, 100, 50)] }),
    );
    await expect(pointOf(door.protocol, entry(), 1, 5_000)).resolves.toEqual({ x: 150, y: 125 });

    const handlers = page({});
    handlers['Page.getLayoutMetrics'] = () => ({ cssLayoutViewport: { pageX: '0' } });
    await expect(pointOf(fakeDoor(handlers).protocol, entry(), 1, 5_000)).resolves.toBe(
      'out-of-reach',
    );
  });
});

describe('reveal and nodeAt', () => {
  it('reveal scrolls the node into view, or answers gone', async () => {
    const door = fakeDoor({ 'DOM.scrollIntoViewIfNeeded': () => ({}) });
    await expect(reveal(door.protocol, entry(42), 5_000)).resolves.toBe('done');
    expect(door.sent.map((s) => [s.method, s.params])).toEqual([
      ['DOM.scrollIntoViewIfNeeded', { backendNodeId: 42 }],
    ]);
    const gone = fakeDoor({
      'DOM.scrollIntoViewIfNeeded': () => {
        throw new Error('Could not find node with given id');
      },
    });
    await expect(reveal(gone.protocol, entry(42), 5_000)).resolves.toBe('gone');
  });

  it('nodeAt reads the local name and type at a point of the view', async () => {
    const handlers = page({ pageX: 0, pageY: 500, hit: () => 7, localNames: { 7: 'select' } });
    const door = fakeDoor(handlers);
    await expect(nodeAt(door.protocol, { x: 300, y: 100 }, 2, 5_000)).resolves.toEqual({
      localName: 'select',
      type: '',
    });
    // The view's DIP, the zoom taken off, at document coordinates.
    expect(door.of('DOM.getNodeForLocation')[0]?.params).toEqual({
      x: 150,
      y: 550,
      includeUserAgentShadowDOM: false,
    });
    expectAllReleased(door);

    const color = page({});
    color['Runtime.callFunctionOn'] = () => ({
      result: { type: 'object', value: { localName: 'input', type: 'color' } },
    });
    await expect(nodeAt(fakeDoor(color).protocol, { x: 1, y: 1 }, 1, 5_000)).resolves.toEqual({
      localName: 'input',
      type: 'color',
    });
  });

  it('nodeAt answers null for nothing there and for a shape it does not know', async () => {
    const nothing = page({ hit: () => undefined });
    await expect(nodeAt(fakeDoor(nothing).protocol, { x: 1, y: 1 }, 1, 5_000)).resolves.toBeNull();
    for (const value of [
      { localName: 'select' },
      { localName: 'select', type: '', extra: 1 },
      ['select', ''],
      'select',
    ]) {
      const odd = page({});
      odd['Runtime.callFunctionOn'] = () => ({ result: { type: 'object', value } });
      await expect(nodeAt(fakeDoor(odd).protocol, { x: 1, y: 1 }, 1, 5_000)).resolves.toBeNull();
    }
    const thrown = page({});
    thrown['Runtime.callFunctionOn'] = () => ({ exceptionDetails: { text: 'bent' } });
    await expect(nodeAt(fakeDoor(thrown).protocol, { x: 1, y: 1 }, 1, 5_000)).resolves.toBeNull();
  });

  it('sends only methods of UI_METHODS', async () => {
    const door = fakeDoor(page({ hit: () => 99 }));
    await pointOf(door.protocol, entry(), 1, 5_000, () => null);
    await reveal(door.protocol, entry(), 5_000);
    await nodeAt(door.protocol, { x: 5, y: 5 }, 1, 5_000);
    const methods = new Set(door.sent.map((s) => s.method));
    expect(methods.size).toBeGreaterThanOrEqual(7);
    for (const method of methods) {
      expect(UI_METHODS as readonly string[]).toContain(method);
    }
  });
});
