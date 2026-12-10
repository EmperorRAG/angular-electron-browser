/**
 * Plain JSON, as it crosses between main and an extension's host. Imports nothing: the host's page, its worker
 * and main all read it.
 */

export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface JsonLimits {
  /** UTF-16 units of every string and key, and 8 for any other value, together. */
  readonly units: number;
  readonly depth: number;
  /** Entries of every array and object, together. */
  readonly entries: number;
}

/**
 * The cost of `value` (UTF-16 units of every string and key, 8 for any other value), or null when it is not
 * plain JSON within the limits.
 *
 * Stand-in of the lead commit: it answers null for everything, so nothing passes until P3 writes it.
 */
export function measureJson(value: unknown, limits: JsonLimits): number | null {
  void value;
  void limits;
  return null;
}
