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

/** What any value but a string or a key costs: `null`, a boolean, a number, an array, an object. */
const OTHER = 8;

/** Passed a limit, or met something that is not plain JSON. */
const REFUSED = Symbol('refused');

/** The value of `key` of `owner` when it is an enumerable data property, never by its getter; else `REFUSED`. */
function dataOf(owner: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  return descriptor !== undefined && descriptor.enumerable === true && 'value' in descriptor
    ? descriptor.value
    : REFUSED;
}

/**
 * The cost of `value` (UTF-16 units of every string and key, 8 for any other value), or null when it is not
 * plain JSON within the limits.
 *
 * - Plain JSON: `null`, a boolean, a finite number, a string; an `Array` of `Array.prototype` without holes whose
 *   own keys are its indices and `length` alone; an object of `Object.prototype` or of no prototype whose own keys
 *   are all strings and whose properties are all enumerable data properties. A getter is never run.
 * - `entries` counts the elements and properties of the whole value; `depth` counts containers (a scalar at the
 *   top is depth 0), which also ends a cycle.
 * - It stops at the first limit passed, as far as plain JavaScript lets it: an array longer than the entries left
 *   is refused by its `length`, before a key of it is read, and it never goes deeper than `depth + 1` frames. An
 *   object's keys can only be had as one list (`Reflect.ownKeys`), so an object of more keys than the entries left
 *   is listed once and then refused; the structured clone that made it has already paid as much.
 */
export function measureJson(value: unknown, limits: JsonLimits): number | null {
  let units = 0;
  let entries = 0;

  const spend = (cost: number): boolean => {
    units += cost;
    return units <= limits.units;
  };

  /** `value`, held inside `level` containers. False: refused. */
  const walk = (value: unknown, level: number): boolean => {
    if (value === null || typeof value === 'boolean') {
      return spend(OTHER);
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) && spend(OTHER);
    }
    if (typeof value === 'string') {
      return spend(value.length);
    }
    if (typeof value !== 'object' || level + 1 > limits.depth || !spend(OTHER)) {
      return false;
    }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) {
        return false;
      }
      const length = value.length;
      entries += length;
      if (entries > limits.entries) {
        return false;
      }
      // Indices and `length` alone: no hole, no key of another kind.
      if (Reflect.ownKeys(value).length !== length + 1) {
        return false;
      }
      for (let index = 0; index < length; index += 1) {
        const item = dataOf(value, String(index));
        if (item === REFUSED || !walk(item, level + 1)) {
          return false;
        }
      }
      return true;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      return false;
    }
    const keys = Reflect.ownKeys(value);
    entries += keys.length;
    if (entries > limits.entries) {
      return false;
    }
    for (const key of keys) {
      if (typeof key !== 'string' || !spend(key.length)) {
        return false;
      }
      const item = dataOf(value, key);
      if (item === REFUSED || !walk(item, level + 1)) {
        return false;
      }
    }
    return true;
  };

  return walk(value, 0) ? units : null;
}
