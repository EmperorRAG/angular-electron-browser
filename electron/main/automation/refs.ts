/**
 * References (`ref_12`) to nodes of the accessibility tree, good for as long as their document lives, and the
 * point, the scroll and the node they lead to (plan A.7, spike S6). Pure: the protocol comes in as a door.
 *
 * Everything the protocol answers is a stranger's data: the page wrote the names in it, and a renderer that a
 * page took over can write the rest. Each answer is read through a guard here, and a shape it does not know is
 * nothing. Only methods of `UI_METHODS` are sent, so that the same code serves a page and the window UI, and
 * the only values of a caller's that reach the protocol are a `backendNodeId` of the table's own and numbers
 * worked out here.
 */
import { AUTOMATION_LIMITS } from './automation';
import type { ProtocolDoor, UiMethod } from './doors';

export interface RefEntry {
  readonly ref: number;
  readonly view: 'ui' | 'page';
  readonly document: number;
  readonly backendNodeId: number;
  readonly frameId: string | null;
  readonly role: string;
  readonly name: string;
}

export interface RefTable {
  /** The same node in the same document keeps its number; `null` when the table is full. */
  mint(
    view: 'ui' | 'page',
    backendNodeId: number,
    frameId: string | null,
    role: string,
    name: string,
  ): number | null;
  /** `stale`: the reference was good in a document the target has left. `null`: never minted here. */
  get(ref: string): RefEntry | 'stale' | null;
  readonly size: number;
}

export type Point = { readonly x: number; readonly y: number };
export type Reached = Point | { readonly covered: string } | 'gone' | 'out-of-reach';

/** The last number a table gives: `ref_` and six digits at most. */
const LAST_NUMBER = 999_999;
/** How much of an entry's role and name the table keeps (the outline's guard cuts names to 2,000 already). */
const ENTRY_TEXT = 2_000;

/**
 * One table for one target (a tab, or a window's UI). Numbers are never reused, so a number that is not live
 * and lies below the next one was minted here and its document has gone: `stale`.
 */
export function createRefTable(documents: {
  readonly ui: () => number;
  readonly page: () => number;
}): RefTable {
  /** The live entries by number, and by view and node. Every live entry is of its view's current document. */
  const byNumber = new Map<number, RefEntry>();
  const byNode = new Map<string, number>();
  const seen = { ui: documents.ui(), page: documents.page() };
  let next = 1;

  const key = (view: 'ui' | 'page', backendNodeId: number): string => `${view}:${backendNodeId}`;

  /** Drops the entries of a view whose document has moved on since they were minted. */
  function sync(): void {
    for (const view of ['ui', 'page'] as const) {
      const now = documents[view]();
      if (now === seen[view]) {
        continue;
      }
      seen[view] = now;
      for (const [number, entry] of byNumber) {
        if (entry.view === view) {
          byNumber.delete(number);
          byNode.delete(key(view, entry.backendNodeId));
        }
      }
    }
  }

  return {
    mint(view, backendNodeId, frameId, role, name) {
      if ((view !== 'ui' && view !== 'page') || !isNodeId(backendNodeId)) {
        return null;
      }
      sync();
      const entry = (ref: number): RefEntry => ({
        ref,
        view,
        document: seen[view],
        backendNodeId,
        frameId: typeof frameId === 'string' ? frameId : null,
        role: String(role).slice(0, ENTRY_TEXT),
        name: String(name).slice(0, ENTRY_TEXT),
      });
      const known = byNode.get(key(view, backendNodeId));
      if (known !== undefined) {
        // The same node in the same document: the same number, with what the tree says of it now.
        byNumber.set(known, entry(known));
        return known;
      }
      if (byNumber.size >= AUTOMATION_LIMITS.refs || next > LAST_NUMBER) {
        return null;
      }
      const ref = next;
      next += 1;
      byNumber.set(ref, entry(ref));
      byNode.set(key(view, backendNodeId), ref);
      return ref;
    },
    get(text) {
      const ref = parseRef(text);
      if (ref === null || ref >= next) {
        return null;
      }
      sync();
      return byNumber.get(ref) ?? 'stale';
    },
    get size() {
      sync();
      return byNumber.size;
    },
  };
}

/** `/^ref_([1-9]\d{0,5})$/`: the number, or null. */
export function parseRef(text: string): number | null {
  if (typeof text !== 'string') {
    return null;
  }
  const match = /^ref_([1-9]\d{0,5})$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** Whether the page's own containment holds: run on the reference's node, with the hit as its argument. */
export const INSIDE_FUNCTION =
  'function (hit) { for (let n = hit; n; n = n.parentNode || n.host) if (n === this) return true; return false; }';
/** The page's own scroll to the middle of the view: `scrollIntoViewIfNeeded` counts a node under a fixed header as shown. */
export const RECENTRE_FUNCTION =
  "function () { this.scrollIntoView({ block: 'center', inline: 'center' }); }";
/** A node's local name, and its `type` for an input. */
export const KIND_FUNCTION =
  "function () { const name = typeof this.localName === 'string' ? this.localName : ''; return { localName: name, type: name === 'input' && typeof this.type === 'string' ? this.type : '' }; }";

/** The grid inside a quad, after its centre (spike S6). */
const GRID_U = [0.5, 0.15, 0.85, 0.3, 0.7] as const;
const GRID_V = [0.5, 0.2, 0.8] as const;
/** At most this many points are tried in one search. */
const MAX_POINTS = 16;
/** A quad smaller than this (square CSS pixels) is not pressed. */
const MIN_AREA = 4;
/** At most this many quads of one node are read. */
const MAX_QUADS = 64;
/** The bound on a coordinate of any answer: past it the answer is not the protocol's. */
const MAX_COORDINATE = 10_000_000;
/** A release is sent and not waited for; it has this long. */
const RELEASE_MS = 1_000;
const LOCAL_NAME = /^[a-z][a-z0-9-]{0,40}$/;
const INPUT_TYPE = /^[a-z-]{0,40}$/;

/** The protocol's words for a node or a document it no longer knows. */
const GONE =
  /No node with given id|Could not find node with given id|No node found for given backend id|does not belong to the document|Node is detached|Cannot find context with specified id|Cannot find object with id|Could not find object with given id|Execution context was destroyed|Inspected target navigated or closed/i;
/** The protocol's words for a node that has no box. */
const NO_BOX =
  /does not have a layout object|Could not compute content quads|Node is not an Element|Node does not have a layout/i;

const isNodeId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCoordinate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;

/** The message of a rejection, cut: only Oriel's own patterns read it. */
function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return message.slice(0, 500);
}

/** Whether a rejection says the node or its document is gone. */
export function isGoneError(error: unknown): boolean {
  return GONE.test(messageOf(error));
}

const isNoBoxError = (error: unknown): boolean => NO_BOX.test(messageOf(error));

/** The rejection of a step that had no time left. */
function timedOut(): Error {
  const error = new Error('timeout');
  error.name = 'TimeoutError';
  return error;
}

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && error.name === 'TimeoutError';

/** Sends that share one time limit: each is given what is left, and none outlasts it. */
export interface TimedSender {
  send(method: UiMethod, params: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** Sends a release and does not wait for it; a failure is nothing. */
  release(objectId: string): void;
}

export function timedSender(protocol: ProtocolDoor<UiMethod>, ms: number): TimedSender {
  const end = Date.now() + (Number.isFinite(ms) && ms > 0 ? ms : 0);
  return {
    async send(method, params) {
      const rest = end - Date.now();
      if (!(rest > 0)) {
        throw timedOut();
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          protocol.send(method, params, rest),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(timedOut()), rest);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    release(objectId) {
      try {
        void protocol
          .send('Runtime.releaseObject', { objectId }, RELEASE_MS)
          .catch(() => undefined);
      } catch {
        // A door that throws at once has nothing to release.
      }
    },
  };
}

/** The object id of a `DOM.resolveNode` answer, or null. */
export function objectIdOf(answer: unknown): string | null {
  if (!isRecord(answer) || !isRecord(answer['object'])) {
    return null;
  }
  const id = answer['object']['objectId'];
  return typeof id === 'string' && id.length > 0 && id.length <= 256 ? id : null;
}

/** The value of a `Runtime.callFunctionOn` answer with `returnByValue`, or undefined when it threw or is no answer. */
export function returnedValue(answer: unknown): unknown {
  if (!isRecord(answer) || answer['exceptionDetails'] !== undefined) {
    return undefined;
  }
  const result = answer['result'];
  return isRecord(result) ? result['value'] : undefined;
}

/** The quads of a `DOM.getContentQuads` answer: each 8 finite numbers; anything else is left out. */
function readQuads(answer: unknown): readonly (readonly number[])[] {
  if (!isRecord(answer) || !Array.isArray(answer['quads'])) {
    return [];
  }
  const quads: (readonly number[])[] = [];
  for (const quad of (answer['quads'] as readonly unknown[]).slice(0, MAX_QUADS)) {
    if (Array.isArray(quad) && quad.length === 8 && quad.every(isCoordinate)) {
      quads.push(quad as readonly number[]);
    }
  }
  return quads;
}

interface Viewport {
  readonly pageX: number;
  readonly pageY: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
}

/** `cssLayoutViewport` of a `Page.getLayoutMetrics` answer (CSS px at any zoom), or null. */
function readViewport(answer: unknown): Viewport | null {
  if (!isRecord(answer) || !isRecord(answer['cssLayoutViewport'])) {
    return null;
  }
  const port = answer['cssLayoutViewport'];
  const { pageX, pageY, clientWidth, clientHeight } = port;
  if (
    !isCoordinate(pageX) ||
    !isCoordinate(pageY) ||
    !isCoordinate(clientWidth) ||
    !isCoordinate(clientHeight) ||
    clientWidth <= 0 ||
    clientHeight <= 0
  ) {
    return null;
  }
  return { pageX, pageY, clientWidth, clientHeight };
}

/** The backend node id of a `DOM.getNodeForLocation` answer, or null. */
function readHit(answer: unknown): number | null {
  if (!isRecord(answer)) {
    return null;
  }
  const id = answer['backendNodeId'];
  return isNodeId(id) ? id : null;
}

/** The area of a quad (shoelace), in square CSS px. */
function areaOf(q: readonly number[]): number {
  let twice = 0;
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    twice += (q[2 * i] ?? 0) * (q[2 * j + 1] ?? 0) - (q[2 * j] ?? 0) * (q[2 * i + 1] ?? 0);
  }
  return Math.abs(twice) / 2;
}

/** The point at (u, v) of a quad, bilinear over its four corners. */
function at(q: readonly number[], u: number, v: number): Point {
  const corner = (i: number): Point => ({ x: q[2 * i] ?? 0, y: q[2 * i + 1] ?? 0 });
  const [a, b, c, d] = [corner(0), corner(1), corner(2), corner(3)];
  return {
    x: (1 - u) * (1 - v) * a.x + u * (1 - v) * b.x + u * v * c.x + (1 - u) * v * d.x,
    y: (1 - u) * (1 - v) * a.y + u * (1 - v) * b.y + u * v * c.y + (1 - u) * v * d.y,
  };
}

/**
 * The points to try, in the viewport's CSS px: each quad of at least 4 square pixels, the centres first, then
 * the grid inside each, at most 16, each inside the viewport.
 */
export function candidates(quads: readonly (readonly number[])[], port: Viewport): Point[] {
  const large = quads.filter((q) => areaOf(q) >= MIN_AREA);
  const all: Point[] = [
    ...large.map((q) => at(q, 0.5, 0.5)),
    ...large.flatMap((q) =>
      GRID_V.flatMap((v) =>
        GRID_U.filter((u) => !(u === 0.5 && v === 0.5)).map((u) => at(q, u, v)),
      ),
    ),
  ];
  return all
    .filter((p) => p.x >= 0 && p.x < port.clientWidth && p.y >= 0 && p.y < port.clientHeight)
    .slice(0, MAX_POINTS);
}

/** The guarded local name of a node, or `element`. */
const localNameOf = (value: unknown): string =>
  typeof value === 'string' && LOCAL_NAME.test(value) ? value : 'element';

/**
 * From a reference to a point of its view, in that view's DIP (the zoom factor applied), as spike S6 proved it:
 * scroll it into view, try its quads' centres and a grid inside them, the hit at each read at document
 * coordinates and held to the node by the page's own containment; when none is the node's, recentre once and
 * search again; only then `covered`, named by `nameOf` from the tree already read, or by its local name.
 * Rejects with a `TimeoutError` when `ms` runs out, and with the protocol's error when it is neither of a node
 * that is gone nor of one without a box. A hit in another frame than the node's is not the node's, and the
 * search goes on past it.
 *
 * `'gone'` comes only from the protocol's own words: `pointOf` is given no `document()`, so it cannot see a
 * document change between its steps by itself. After a navigation into a new renderer, backend node ids start
 * again, and an old `backendNodeId` may name a node of the new document. The caller must hold the entry to its
 * document around the press: compare `entry.document` with the target's document (`TabDoor.document()`, or the
 * UI's counter) before `pointOf` and again after it, before pressing, and answer `stale-ref` when it moved.
 */
export async function pointOf(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  zoom: number,
  ms: number,
  nameOf?: (backendNodeId: number) => string | null,
): Promise<Reached> {
  if (!isNodeId(entry.backendNodeId)) {
    return 'gone';
  }
  if (!(Number.isFinite(zoom) && zoom > 0)) {
    throw new RangeError('zoom');
  }
  const backendNodeId = entry.backendNodeId;
  const steps = timedSender(protocol, ms);
  let node: string | null = null;
  try {
    await steps.send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
    node = objectIdOf(await steps.send('DOM.resolveNode', { backendNodeId }));
    if (node === null) {
      return 'gone';
    }
    let lastHit: number | null = null;
    for (let pass = 0; pass < 2; pass += 1) {
      const quads = readQuads(await steps.send('DOM.getContentQuads', { backendNodeId }));
      const port = readViewport(await steps.send('Page.getLayoutMetrics', {}));
      const points = port === null ? [] : candidates(quads, port);
      if (points.length === 0 && pass === 0) {
        return 'out-of-reach';
      }
      for (const point of points) {
        const hit = await hitAt(steps, point, port as Viewport);
        if (hit === null) {
          continue;
        }
        if (hit === backendNodeId || (await inside(steps, node, hit))) {
          return { x: point.x * zoom, y: point.y * zoom };
        }
        lastHit = hit;
      }
      if (pass === 0) {
        await steps.send('Runtime.callFunctionOn', {
          objectId: node,
          functionDeclaration: RECENTRE_FUNCTION,
          returnByValue: true,
          silent: true,
        });
      }
    }
    if (lastHit === null) {
      return 'out-of-reach';
    }
    return { covered: nameOf?.(lastHit) ?? (await localNameAt(steps, lastHit)) };
  } catch (error) {
    if (isTimeout(error)) {
      throw error;
    }
    if (isGoneError(error)) {
      return 'gone';
    }
    if (isNoBoxError(error)) {
      return 'out-of-reach';
    }
    throw error;
  } finally {
    if (node !== null) {
      steps.release(node);
    }
  }
}

/** The node a press at a viewport point would reach, read at document coordinates; null for none. */
async function hitAt(steps: TimedSender, point: Point, port: Viewport): Promise<number | null> {
  try {
    return readHit(
      await steps.send('DOM.getNodeForLocation', {
        x: Math.round(point.x + port.pageX),
        y: Math.round(point.y + port.pageY),
        includeUserAgentShadowDOM: false,
      }),
    );
  } catch (error) {
    if (isTimeout(error)) {
      throw error;
    }
    return null;
  }
}

/** Whether the hit is the node or inside it, across shadow roots, by the page's own tree. */
async function inside(steps: TimedSender, node: string, hit: number): Promise<boolean> {
  let object: string | null = null;
  try {
    try {
      object = objectIdOf(await steps.send('DOM.resolveNode', { backendNodeId: hit }));
    } catch (error) {
      // A hit that cannot be resolved is not the node's; only the time running out ends the search.
      if (isTimeout(error)) {
        throw error;
      }
      return false;
    }
    if (object === null) {
      return false;
    }
    let answer: unknown;
    try {
      answer = await steps.send('Runtime.callFunctionOn', {
        objectId: node,
        functionDeclaration: INSIDE_FUNCTION,
        arguments: [{ objectId: object }],
        returnByValue: true,
        silent: true,
      });
    } catch (error) {
      // The time running out, or the node's own document gone, ends the search: `pointOf` reads it. Any other
      // refusal is of this hit: one in another frame than the node's lives in another JavaScript world, and
      // the protocol refuses an argument of another world ("Argument should belong to the same JavaScript
      // world as target object"). Such a hit is not the node's, and the search goes on.
      if (isTimeout(error) || isGoneError(error)) {
        throw error;
      }
      return false;
    }
    return returnedValue(answer) === true;
  } finally {
    if (object !== null) {
      steps.release(object);
    }
  }
}

/** The guarded local name of a node by its backend id: `element` when it cannot be read. */
async function localNameAt(steps: TimedSender, backendNodeId: number): Promise<string> {
  const kind = await kindOf(steps, backendNodeId);
  return kind === null ? 'element' : kind.localName;
}

/** A node's guarded local name and input type, or null. */
async function kindOf(
  steps: TimedSender,
  backendNodeId: number,
): Promise<{ readonly localName: string; readonly type: string } | null> {
  let object: string | null = null;
  try {
    object = objectIdOf(await steps.send('DOM.resolveNode', { backendNodeId }));
    if (object === null) {
      return null;
    }
    const value = returnedValue(
      await steps.send('Runtime.callFunctionOn', {
        objectId: object,
        functionDeclaration: KIND_FUNCTION,
        returnByValue: true,
        silent: true,
      }),
    );
    return readKind(value);
  } catch (error) {
    if (isTimeout(error)) {
      throw error;
    }
    return null;
  } finally {
    if (object !== null) {
      steps.release(object);
    }
  }
}

/** `{ localName, type }` exactly, each guarded; anything else is null. */
function readKind(value: unknown): { readonly localName: string; readonly type: string } | null {
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    return null;
  }
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('localName') || !keys.includes('type')) {
    return null;
  }
  const type = value['type'];
  return {
    localName: localNameOf(value['localName']),
    type: typeof type === 'string' && INPUT_TYPE.test(type) ? type : '',
  };
}

/** Scrolls the reference's node into view, as the protocol judges it. Rejects as `pointOf` does. */
export async function reveal(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  ms: number,
): Promise<'done' | 'gone'> {
  if (!isNodeId(entry.backendNodeId)) {
    return 'gone';
  }
  try {
    await timedSender(protocol, ms).send('DOM.scrollIntoViewIfNeeded', {
      backendNodeId: entry.backendNodeId,
    });
    return 'done';
  } catch (error) {
    if (!isTimeout(error) && isGoneError(error)) {
      return 'gone';
    }
    throw error;
  }
}

/**
 * What is at a point of the view (in its DIP; the zoom is taken off here): its local name, and its `type` for
 * an input. Null: nothing, or no answer. A `<select>` is told by `localName`, never by its role.
 */
export async function nodeAt(
  protocol: ProtocolDoor<UiMethod>,
  point: Point,
  zoom: number,
  ms: number,
): Promise<{ readonly localName: string; readonly type: string } | null> {
  if (!(Number.isFinite(zoom) && zoom > 0) || !isCoordinate(point.x) || !isCoordinate(point.y)) {
    return null;
  }
  const steps = timedSender(protocol, ms);
  try {
    const port = readViewport(await steps.send('Page.getLayoutMetrics', {}));
    if (port === null) {
      return null;
    }
    const hit = await hitAt(steps, { x: point.x / zoom, y: point.y / zoom }, port);
    return hit === null ? null : await kindOf(steps, hit);
  } catch {
    return null;
  }
}
