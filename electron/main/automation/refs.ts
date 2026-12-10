/**
 * References (`ref_12`) to nodes of the accessibility tree, good for as long as their document lives, and the
 * point, the scroll and the node they lead to (plan A.7, spike S6). Pure: the protocol comes in as a door.
 *
 * Lead commit: the signatures, with stand-ins that mint and find nothing. U5 writes it.
 */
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

/** Lead commit: a table that mints nothing. */
export function createRefTable(documents: {
  readonly ui: () => number;
  readonly page: () => number;
}): RefTable {
  void documents;
  return { mint: () => null, get: () => null, size: 0 };
}

/** `/^ref_([1-9]\d{0,5})$/`. Lead commit: none. */
export function parseRef(text: string): number | null {
  void text;
  return null;
}

/** From a reference to a point of its view, in that view's DIP (the zoom factor applied). Lead commit: `gone`. */
export function pointOf(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  zoom: number,
  ms: number,
  nameOf?: (backendNodeId: number) => string | null,
): Promise<Reached> {
  void protocol;
  void entry;
  void zoom;
  void ms;
  void nameOf;
  return Promise.resolve('gone');
}

/** Lead commit: `gone`. */
export function reveal(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  ms: number,
): Promise<'done' | 'gone'> {
  void protocol;
  void entry;
  void ms;
  return Promise.resolve('gone');
}

/** What is at a point of the view: its local name, and its `type` for an input. Lead commit: nothing. */
export function nodeAt(
  protocol: ProtocolDoor<UiMethod>,
  point: Point,
  zoom: number,
  ms: number,
): Promise<{ readonly localName: string; readonly type: string } | null> {
  void protocol;
  void point;
  void zoom;
  void ms;
  return Promise.resolve(null);
}
