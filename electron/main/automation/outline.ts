/**
 * The accessibility tree as text (plan A.7): one node a line, two spaces a level, names as JSON strings of 120
 * characters at most without control or bidi characters, so that a page cannot forge a line. Pure.
 *
 * The tree is a stranger's: the page wrote its names and values, and a renderer that a page took over can write
 * the rest, cycles and all. `readAxTree` keeps only what the outline prints, each part bounded, and the walk
 * visits each node once, without recursion, whatever the ids say.
 */
import { AUTOMATION_LIMITS } from './automation';
import type { RefEntry, RefTable } from './refs';

/**
 * The properties the guard keeps. `focusable` is never printed: the `interactive` filter reads it (U5's
 * addition to the lead's list).
 */
export type OutlineProperty =
  | 'value'
  | 'checked'
  | 'pressed'
  | 'selected'
  | 'expanded'
  | 'disabled'
  | 'required'
  | 'invalid'
  | 'focused'
  | 'level'
  | 'url'
  | 'focusable';

/** One node of `Accessibility.getFullAXTree`, as the guard keeps it. */
export interface AxNode {
  readonly id: string;
  readonly parent: string | null;
  readonly children: readonly string[];
  readonly ignored: boolean;
  readonly role: string;
  readonly name: string;
  /** Only the whitelist of `OutlineProperty`. */
  readonly properties: Readonly<Partial<Record<OutlineProperty, string | number | boolean>>>;
  readonly backendNodeId: number | null;
  readonly frameId: string | null;
}

export interface OutlineOptions {
  readonly filter: 'all' | 'interactive';
  readonly depth: number;
  readonly maxChars: number;
  /** The node to start from (a reference's entry), or the root. */
  readonly from?: RefEntry;
}

/** A child frame's tree, read by its own `frameId`, and the `backendNodeId` of its owner (`DOM.getFrameOwner`). */
export interface OutlineFrame {
  readonly owner: number;
  readonly nodes: readonly AxNode[];
}

export interface OutlineSource {
  readonly view: 'ui' | 'page';
  readonly nodes: readonly AxNode[];
  /** The page's first line: `page "<title>" "<url>"`; for the window `window <id>`. */
  readonly header: string;
  /**
   * The child frames read with this tree (32 at most; more are left out): each placed under its owner's
   * `Iframe` node. An `Iframe` node that owns none of them prints as `- frame <url> (out of reach)`.
   */
  readonly frames?: readonly OutlineFrame[];
}

/** The most child frames one source places. */
export const MAX_FRAMES = 32;

const LIMITS = {
  nodeId: 32,
  children: 10_000,
  name: 2_000,
  frameId: 64,
  properties: 64,
  value: 200,
  url: 2_048,
  /** What the outline quotes. */
  printedName: 120,
  printedValue: 200,
  printedUrl: 200,
} as const;

const ROLE = /^[A-Za-z]{1,40}$/;
/** Every character of categories Cc, Cf, Zl and Zp: line breaks, bidi marks, zero-width characters. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const INTERACTIVE = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'combobox',
  'listbox',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'treeitem',
]);
/** The ancestors the `interactive` filter keeps as context, without references. */
const CONTEXT = new Set([
  'banner',
  'navigation',
  'main',
  'complementary',
  'contentinfo',
  'region',
  'form',
  'search',
  'dialog',
  'alertdialog',
  'heading',
]);
const DROPPED = new Set(['InlineTextBox', 'LineBreak']);
const PASS_THROUGH = new Set(['generic', 'none']);

/** The properties that print their name when true and `name=false` when false. */
const STATES = new Set<OutlineProperty>(['checked', 'pressed', 'selected', 'expanded']);
/** The properties that print their name when true, and nothing when false. */
const FLAGS = new Set<OutlineProperty>(['disabled', 'required', 'focused', 'focusable']);
const PRINT_ORDER: readonly OutlineProperty[] = [
  'value',
  'checked',
  'pressed',
  'selected',
  'expanded',
  'disabled',
  'required',
  'invalid',
  'focused',
  'level',
  'url',
];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNodeId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const shortString = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

/** At most `max` code points of a text, so that no pair of surrogates is split. */
function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  let out = '';
  let count = 0;
  for (const point of text) {
    if (count >= max) {
      break;
    }
    out += point;
    count += 1;
  }
  return out;
}

/**
 * A text as the outline quotes it: a JSON string of at most `max` characters, without Cc, Cf, Zl or Zp. A text
 * that was longer ends in `…` (the `max`-th character).
 */
export function quoted(text: string, max: number): string {
  const clean = String(text).replace(UNPRINTABLE, '');
  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  const kept = cut(clean, limit);
  const whole = kept.length === clean.length;
  return JSON.stringify(whole || limit === 0 ? kept : `${cut(kept, limit - 1)}…`);
}

/** The value of `{ value: … }` (an `AXValue`), or undefined. */
const axValue = (value: unknown): unknown => (isRecord(value) ? value['value'] : undefined);

/** One whitelisted property, guarded, or undefined. */
function readProperty(name: OutlineProperty, raw: unknown): string | number | boolean | undefined {
  if (name === 'value') {
    if (typeof raw === 'string') {
      return cut(raw, LIMITS.value);
    }
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
  }
  if (name === 'level') {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 9
      ? raw
      : undefined;
  }
  if (name === 'url') {
    return shortString(raw, LIMITS.url) ? raw : undefined;
  }
  // The states and flags: booleans, the protocol's tristate strings, and `invalid`'s tokens.
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (raw === 'true' || raw === 'false') {
    return raw === 'true';
  }
  if (raw === 'mixed' && (name === 'checked' || name === 'pressed')) {
    return 'mixed';
  }
  if ((raw === 'grammar' || raw === 'spelling') && name === 'invalid') {
    return raw;
  }
  return undefined;
}

const WHITELIST = new Set<string>([
  'value',
  'checked',
  'pressed',
  'selected',
  'expanded',
  'disabled',
  'required',
  'invalid',
  'focused',
  'level',
  'url',
  'focusable',
]);

/** One node of the answer, guarded, or null when it is not the protocol's shape. */
function readNode(raw: unknown, childBudget: { left: number }): AxNode | null {
  if (!isRecord(raw) || !shortString(raw['nodeId'], LIMITS.nodeId)) {
    return null;
  }
  const parent = shortString(raw['parentId'], LIMITS.nodeId) ? raw['parentId'] : null;
  const children: string[] = [];
  const childIds = raw['childIds'];
  if (Array.isArray(childIds)) {
    for (const child of (childIds as readonly unknown[]).slice(0, LIMITS.children)) {
      if (childBudget.left <= 0) {
        break;
      }
      if (shortString(child, LIMITS.nodeId)) {
        children.push(child);
        childBudget.left -= 1;
      }
    }
  }
  const role = axValue(raw['role']);
  const name = axValue(raw['name']);
  const properties: Partial<Record<OutlineProperty, string | number | boolean>> = {};
  const list = raw['properties'];
  if (Array.isArray(list)) {
    for (const property of (list as readonly unknown[]).slice(0, LIMITS.properties)) {
      if (!isRecord(property) || typeof property['name'] !== 'string') {
        continue;
      }
      const key = property['name'];
      if (!WHITELIST.has(key) || key === 'value') {
        continue;
      }
      const kept = readProperty(key as OutlineProperty, axValue(property['value']));
      if (kept !== undefined) {
        properties[key as OutlineProperty] = kept;
      }
    }
  }
  // A field's value is the node's own `value`, beside its properties.
  const value = readProperty('value', axValue(raw['value']));
  if (value !== undefined) {
    properties.value = value;
  }
  return {
    id: raw['nodeId'],
    parent,
    children,
    ignored: raw['ignored'] === true,
    role: typeof role === 'string' && ROLE.test(role) ? role : 'unknown',
    name: typeof name === 'string' ? cut(name, LIMITS.name) : '',
    properties,
    backendNodeId: isNodeId(raw['backendDOMNodeId']) ? raw['backendDOMNodeId'] : null,
    frameId: shortString(raw['frameId'], LIMITS.frameId) ? raw['frameId'] : null,
  };
}

/**
 * The answer's `nodes`, guarded: null for a shape that is not the protocol's; `too-large` past `maxNodes`, so
 * that the caller can ask for a `from` subtree. A node that is not the protocol's shape is left out.
 */
export function readAxTree(
  value: unknown,
  maxNodes: number,
): readonly AxNode[] | 'too-large' | null {
  if (!isRecord(value) || !Array.isArray(value['nodes'])) {
    return null;
  }
  const raw = value['nodes'] as readonly unknown[];
  const limit = Number.isFinite(maxNodes)
    ? Math.min(Math.max(0, Math.floor(maxNodes)), AUTOMATION_LIMITS.treeNodes)
    : AUTOMATION_LIMITS.treeNodes;
  if (raw.length > limit) {
    return 'too-large';
  }
  // A real tree lists each node once as a child; a hostile one may list far more. Bound the sum.
  const childBudget = { left: 2 * limit + LIMITS.children };
  const nodes: AxNode[] = [];
  for (const entry of raw) {
    const node = readNode(entry, childBudget);
    if (node !== null) {
      nodes.push(node);
    }
  }
  return nodes;
}

/** One tree, its nodes by id (the first of a repeated id wins) and its root. */
interface Tree {
  readonly view: 'ui' | 'page';
  readonly byId: ReadonlyMap<string, AxNode>;
  readonly root: AxNode | null;
  /** The frame the tree's nodes are in when a node names none. */
  readonly frameId: string | null;
  readonly visited: Set<string>;
}

function treeOf(view: 'ui' | 'page', nodes: readonly AxNode[]): Tree {
  const byId = new Map<string, AxNode>();
  for (const node of nodes) {
    if (!byId.has(node.id)) {
      byId.set(node.id, node);
    }
  }
  const first = nodes[0];
  const root =
    first !== undefined && (first.parent === null || !byId.has(first.parent))
      ? first
      : (nodes.find((node) => node.parent === null || !byId.has(node.parent)) ?? first ?? null);
  const frameId = nodes.find((node) => node.frameId !== null)?.frameId ?? null;
  return { view, byId, root, frameId, visited: new Set() };
}

/**
 * The children a node shows: ignored nodes lifted (their children in their place), `InlineTextBox` and
 * `LineBreak` dropped, each node at most once in a tree. Without recursion.
 */
function shownChildren(tree: Tree, node: AxNode): AxNode[] {
  const out: AxNode[] = [];
  const stack = [...node.children].reverse();
  while (stack.length > 0) {
    const id = stack.pop() as string;
    const child = tree.byId.get(id);
    if (child === undefined || tree.visited.has(id)) {
      continue;
    }
    tree.visited.add(id);
    if (child.ignored) {
      for (let i = child.children.length - 1; i >= 0; i -= 1) {
        stack.push(child.children[i] as string);
      }
    } else if (!DROPPED.has(child.role)) {
      out.push(child);
    }
  }
  return out;
}

/** A node after collapsing: a nameless `generic` or `none` with one child is that child. */
function collapsed(tree: Tree, start: AxNode): { node: AxNode; kids: AxNode[] } {
  let node = start;
  let kids = shownChildren(tree, node);
  while (PASS_THROUGH.has(node.role) && node.name === '' && kids.length === 1) {
    node = kids[0] as AxNode;
    kids = shownChildren(tree, node);
  }
  return {
    node,
    kids: kids.filter((kid) => !(kid.role === 'StaticText' && kid.name === node.name)),
  };
}

/** One line to be: a node of a tree, a frame out of reach, or the page area of Oriel's own. */
interface Item {
  readonly parent: number;
  readonly kids: number[];
  readonly view: 'ui' | 'page';
  readonly node: AxNode | null;
  readonly frameId: string | null;
  /** `frame` for an `Iframe` that owns no frame read; `page-area` for the line of Oriel's own. */
  readonly special: 'frame' | 'page-area' | null;
}

const PAGE_AREA_ROLE = 'region';
const PAGE_AREA_NAME = 'Page content';

/** The items of the sources, parents before children. */
function itemsOf(
  sources: { readonly ui?: OutlineSource; readonly page?: OutlineSource },
  from: RefEntry | undefined,
): Item[] {
  const items: Item[] = [];
  const trees = {
    ui: sources.ui ? treeOf('ui', sources.ui.nodes) : null,
    page: sources.page ? treeOf('page', sources.page.nodes) : null,
  };
  const frames = {
    ui: framesOf(sources.ui),
    page: framesOf(sources.page),
  };
  let pageJoined = false;
  type Work = { readonly tree: Tree; readonly node: AxNode; readonly parent: number };
  const stack: Work[] = [];

  const add = (item: Item): number => {
    items.push(item);
    if (item.parent >= 0) {
      (items[item.parent] as Item).kids.push(items.length - 1);
    }
    return items.length - 1;
  };
  /** Puts a tree's root's children under `parent`, to be walked after what the stack holds above them. */
  const pushRootKids = (tree: Tree, parent: number): void => {
    if (tree.root === null || tree.visited.has(tree.root.id)) {
      return;
    }
    tree.visited.add(tree.root.id);
    const { kids } = collapsed(tree, tree.root);
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      stack.push({ tree, node: kids[i] as AxNode, parent });
    }
  };
  /** The tree and node a `from` names, by its view and its backend node id. */
  const findFrom = (entry: RefEntry): { tree: Tree; node: AxNode } | null => {
    const main = trees[entry.view];
    for (const tree of [main, ...frames[entry.view].map((frame) => frame.tree)]) {
      if (tree === null) {
        continue;
      }
      for (const node of tree.byId.values()) {
        if (node.backendNodeId === entry.backendNodeId && !node.ignored) {
          return { tree, node };
        }
      }
    }
    return null;
  };

  if (from !== undefined) {
    const found = findFrom(from);
    if (found === null) {
      return items;
    }
    found.tree.visited.add(found.node.id);
    stack.push({ tree: found.tree, node: found.node, parent: -1 });
  } else if (trees.ui !== null) {
    pushRootKids(trees.ui, -1);
  } else if (trees.page !== null) {
    pushRootKids(trees.page, -1);
  }

  const walk = (): void => {
    while (stack.length > 0) {
      const work = stack.pop() as Work;
      const { node, kids } = collapsed(work.tree, work.node);
      const view = work.tree.view;
      const owned =
        node.role === 'Iframe' && node.backendNodeId !== null
          ? frames[view].find((frame) => frame.owner === node.backendNodeId && !frame.used)
          : undefined;
      const index = add({
        parent: work.parent,
        kids: [],
        view,
        node,
        frameId: node.frameId ?? work.tree.frameId,
        special: node.role === 'Iframe' && owned === undefined ? 'frame' : null,
      });
      // What is pushed first is walked last: the frame's tree, or the page, after the node's own children.
      if (owned !== undefined) {
        owned.used = true;
        pushRootKids(owned.tree, index);
      }
      if (
        view === 'ui' &&
        !pageJoined &&
        trees.page !== null &&
        node.role === PAGE_AREA_ROLE &&
        node.name === PAGE_AREA_NAME
      ) {
        pageJoined = true;
        pushRootKids(trees.page, index);
      }
      if (owned === undefined && node.role === 'Iframe') {
        continue;
      }
      for (let i = kids.length - 1; i >= 0; i -= 1) {
        stack.push({ tree: work.tree, node: kids[i] as AxNode, parent: index });
      }
    }
  };
  walk();
  // A window's UI without its page area: the page follows under a line of Oriel's own.
  if (from === undefined && trees.ui !== null && trees.page !== null && !pageJoined) {
    pageJoined = true;
    const area = add({
      parent: -1,
      kids: [],
      view: 'ui',
      node: null,
      frameId: null,
      special: 'page-area',
    });
    pushRootKids(trees.page, area);
    walk();
  }
  return items;
}

interface FrameTree {
  readonly owner: number;
  readonly tree: Tree;
  used: boolean;
}

function framesOf(source: OutlineSource | undefined): FrameTree[] {
  if (source === undefined || !Array.isArray(source.frames)) {
    return [];
  }
  return source.frames
    .slice(0, MAX_FRAMES)
    .filter((frame) => isNodeId(frame.owner) && Array.isArray(frame.nodes))
    .map((frame) => ({ owner: frame.owner, tree: treeOf(source.view, frame.nodes), used: false }));
}

/** A node's properties as the outline prints them. */
function propertiesOf(node: AxNode): string {
  const parts: string[] = [];
  for (const name of PRINT_ORDER) {
    const value = node.properties[name];
    if (value === undefined) {
      continue;
    }
    if (name === 'value') {
      parts.push(
        typeof value === 'number'
          ? `value=${value}`
          : `value=${quoted(String(value), LIMITS.printedValue)}`,
      );
    } else if (name === 'url') {
      parts.push(`url=${quoted(String(value), LIMITS.printedUrl)}`);
    } else if (name === 'level') {
      parts.push(`level=${Number(value)}`);
    } else if (STATES.has(name)) {
      parts.push(value === true ? name : value === false ? `${name}=false` : `${name}=mixed`);
    } else if (name === 'invalid') {
      if (value === true) {
        parts.push('invalid');
      } else if (value === 'grammar' || value === 'spelling') {
        parts.push(`invalid=${value}`);
      }
    } else if (FLAGS.has(name) && value === true) {
      parts.push(name);
    }
  }
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

const isInteractive = (node: AxNode): boolean =>
  INTERACTIVE.has(node.role) || node.properties.focusable === true;
const roleOf = (item: Item): string =>
  item.special === 'page-area' ? PAGE_AREA_ROLE : (item.node?.role ?? 'unknown');

/** A header line, with nothing in it that could start another line. */
const headerLine = (header: string): string => String(header).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '');

const clamp = (value: number, low: number, high: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(Math.floor(value), low), high) : high;

/**
 * One outline. `page`, when given with `ui`, is joined under the UI's node of role `region` named
 * "Page content" (the window UI's page area); with no such node it follows the UI's tree under a line
 * `- region "Page content"` of its own.
 */
export function buildOutline(
  sources: { readonly ui?: OutlineSource; readonly page?: OutlineSource },
  refs: RefTable,
  options: OutlineOptions,
): { readonly outline: string; readonly refs: number; readonly truncated: boolean } {
  const depth = clamp(options.depth, 1, AUTOMATION_LIMITS.treeDepth);
  const maxChars = clamp(options.maxChars, 1, AUTOMATION_LIMITS.treeChars);
  const interactive = options.filter === 'interactive';
  const from = options.from;

  const headers: string[] = [];
  if (from !== undefined) {
    const source = sources[from.view];
    if (source !== undefined) {
      headers.push(headerLine(source.header));
    }
  } else {
    for (const source of [sources.ui, sources.page]) {
      if (source !== undefined) {
        headers.push(headerLine(source.header));
      }
    }
  }

  const items = itemsOf(sources, from);
  // Which items print, and which only as context: children always come after their parents. A frame out of
  // reach stays in an `interactive` outline (it never has a reference): the agent must be told it is there.
  const kept = items.map((item) =>
    !interactive
      ? true
      : item.special === 'frame' ||
        (item.node !== null && item.special === null && isInteractive(item.node)),
  );
  const below = items.map(() => false);
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const parent = (items[i] as Item).parent;
    if (parent >= 0 && (kept[i] || below[i])) {
      below[parent] = true;
    }
  }
  const printed = items.map(
    (item, i) => kept[i] || (interactive && below[i] && CONTEXT.has(roleOf(item))),
  );

  // The lines in order, each with its level among the printed lines.
  const order: { readonly index: number; readonly level: number }[] = [];
  let truncated = false;
  const stack: { index: number; level: number }[] = [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if ((items[i] as Item).parent < 0) {
      stack.push({ index: i, level: 0 });
    }
  }
  while (stack.length > 0) {
    const { index, level } = stack.pop() as { index: number; level: number };
    const item = items[index] as Item;
    let next = level;
    if (printed[index]) {
      if (level >= depth) {
        truncated = true;
        continue;
      }
      order.push({ index, level });
      next = level + 1;
    }
    for (let k = item.kids.length - 1; k >= 0; k -= 1) {
      stack.push({ index: item.kids[k] as number, level: next });
    }
  }

  // The whole lines that fit, then the notes of what was left out; a note that does not fit takes lines back.
  const length = (lines: readonly string[]): number =>
    lines.reduce((sum, line) => sum + line.length, 0) + Math.max(0, lines.length - 1);
  const shown: { readonly text: string; readonly ref: boolean }[] = [];
  let used = length(headers);
  let full = false;
  for (const { index, level } of order) {
    const line = lineOf(items[index] as Item, level, kept[index] === true, refs, () => {
      full = true;
    });
    const added = used === 0 ? line.text.length : used + 1 + line.text.length;
    if (added > maxChars) {
      break;
    }
    shown.push(line);
    used = added;
  }
  const notes = (): string[] => [
    ...(shown.length < order.length ? [`… ${order.length - shown.length} more lines`] : []),
    ...(full ? ['… the table of references is full: some lines have none'] : []),
  ];
  const compose = (): string[] => [...headers, ...shown.map((line) => line.text), ...notes()];
  while (shown.length > 0 && length(compose()) > maxChars) {
    shown.pop();
  }
  if (shown.length < order.length) {
    truncated = true;
  }
  return {
    outline: compose().join('\n'),
    refs: shown.filter((line) => line.ref).length,
    truncated,
  };
}

/** One line: `- <role> <name> [ref_N] <properties>`, indented two spaces a level. */
function lineOf(
  item: Item,
  level: number,
  withRef: boolean,
  refs: RefTable,
  tableFull: () => void,
): { readonly text: string; readonly ref: boolean } {
  const indent = '  '.repeat(level);
  if (item.special === 'page-area') {
    return {
      text: `${indent}- ${PAGE_AREA_ROLE} ${quoted(PAGE_AREA_NAME, LIMITS.printedName)}`,
      ref: false,
    };
  }
  const node = item.node as AxNode;
  if (item.special === 'frame') {
    const url = node.properties.url;
    const where = typeof url === 'string' && url !== '' ? ` ${quoted(url, LIMITS.printedUrl)}` : '';
    return { text: `${indent}- frame${where} (out of reach)`, ref: false };
  }
  const name = node.name === '' ? '' : ` ${quoted(node.name, LIMITS.printedName)}`;
  let ref = '';
  if (withRef && node.backendNodeId !== null) {
    const number = refs.mint(item.view, node.backendNodeId, item.frameId, node.role, node.name);
    if (number === null) {
      tableFull();
    } else {
      ref = ` [ref_${number}]`;
    }
  }
  return { text: `${indent}- ${node.role}${name}${ref}${propertiesOf(node)}`, ref: ref !== '' };
}
