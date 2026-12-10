/**
 * The accessibility tree as text (plan A.7): one node a line, two spaces a level, names as JSON strings of 120
 * characters at most without control or bidi characters, so that a page cannot forge a line. Pure.
 *
 * Lead commit: the signatures, with stand-ins that read nothing. U5 writes it.
 */
import type { RefEntry, RefTable } from './refs';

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
  | 'url';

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

export interface OutlineSource {
  readonly view: 'ui' | 'page';
  readonly nodes: readonly AxNode[];
  /** The page's first line: `page "<title>" "<url>"`; for the window `window <id>`. */
  readonly header: string;
}

/** The answer's `nodes`, guarded: null for a shape that is not the protocol's; `too-large` past `maxNodes`. Lead commit: null. */
export function readAxTree(
  value: unknown,
  maxNodes: number,
): readonly AxNode[] | 'too-large' | null {
  void value;
  void maxNodes;
  return null;
}

/**
 * One outline. `page`, when given with `ui`, is joined under the UI's node of role `region` named "Page content".
 * Lead commit: empty.
 */
export function buildOutline(
  sources: { readonly ui?: OutlineSource; readonly page?: OutlineSource },
  refs: RefTable,
  options: OutlineOptions,
): { readonly outline: string; readonly refs: number; readonly truncated: boolean } {
  void sources;
  void refs;
  void options;
  return { outline: '', refs: 0, truncated: false };
}

/** A text as the outline quotes it: a JSON string of at most `max` characters, without Cc, Cf, Zl or Zp. Lead commit: empty. */
export function quoted(text: string, max: number): string {
  void text;
  void max;
  return '""';
}
