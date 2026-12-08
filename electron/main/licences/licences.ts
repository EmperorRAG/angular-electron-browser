import {
  INVOKE_GUARDS,
  LICENCE_GROUPS,
  type LicenceEntry,
  type LicenceGroup,
  type LicenceList,
  MAX_LICENCE_TEXT_LENGTH,
} from '@oriel/contract';
import type { Licences } from '../services';

export interface LicencesDeps {
  /**
   * What the build wrote about the licences (`tools/licences.mjs`), as parsed from its file, or `undefined`
   * when there is nothing to read. Asked once, the first time the list or a text is wanted.
   */
  readonly read: () => unknown;
  /** The address of this Oriel's copy of Chromium's credits, for a tab to load. `null`: it has none. */
  readonly creditsUrl: () => string | null;
}

/**
 * How large a list may be, and each of its values: well above what the build writes (about 150 parts, the
 * longest name under 40 characters), and far below what would weigh on the page. `tools/licences.mjs` holds
 * itself to the same numbers (its spec says so), so a build never writes a list that is refused here.
 */
export const LICENCE_LIMITS = {
  /** Parts in one group. */
  entries: 1000,
  /** Parts in the whole list. */
  parts: 2000,
  name: 256,
  version: 128,
  licence: 256,
} as const;

/** The fields of a group and of a part in the file, in the order the build writes them: no more, no fewer. */
const GROUP_FIELDS = ['id', 'entries'];
const ENTRY_FIELDS = ['id', 'name', 'version', 'licence', 'text'];

/** The list and every text, as read from a file that is Oriel's. */
interface Read {
  readonly groups: readonly LicenceGroup[];
  readonly texts: ReadonlyMap<string, string>;
}

const NOTHING: Read = { groups: [], texts: new Map() };

/** The contract's own rule for an id that names a part: the guard of `licences:text`. */
const isId = (value: unknown): value is string => INVOKE_GUARDS['licences:text']({ id: value });

/** A line of text, between `least` and `most` UTF-16 units long, with no control characters. */
const isLine = (value: unknown, least: number, most: number): value is string =>
  typeof value === 'string' &&
  value.length >= least &&
  value.length <= most &&
  !/[\u0000-\u001f\u007f-\u009f]/.test(value);

/** `value` when it is an object with exactly these fields, whatever they hold. */
function withFields(
  value: unknown,
  fields: readonly string[],
): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Readonly<Record<string, unknown>>;
  return Object.keys(record).length === fields.length &&
    fields.every((field) => Object.hasOwn(record, field))
    ? record
    : null;
}

/** One part with its text, or `null` when anything of it is not as the build writes it. */
function readEntry(value: unknown): (LicenceEntry & { readonly text: string }) | null {
  const entry = withFields(value, ENTRY_FIELDS);
  if (!entry) {
    return null;
  }
  const { id, name, version, licence, text } = entry;
  return isId(id) &&
    isLine(name, 1, LICENCE_LIMITS.name) &&
    isLine(version, 0, LICENCE_LIMITS.version) &&
    isLine(licence, 1, LICENCE_LIMITS.licence) &&
    typeof text === 'string' &&
    text.length > 0 &&
    text.length <= MAX_LICENCE_TEXT_LENGTH
    ? { id, name, version, licence, text }
    : null;
}

/**
 * The list a file holds, or `null` when the file is not one the build wrote: an object with its groups and
 * nothing else; the groups known, each once, in the contract's order, each with at least one part; every part
 * with exactly its fields, each as it should be, and no two parts with one id.
 */
function readLicences(value: unknown): Read | null {
  const file = withFields(value, ['groups']);
  const listed = file?.['groups'];
  if (!Array.isArray(listed) || listed.length > LICENCE_GROUPS.length) {
    return null;
  }
  const groups: LicenceGroup[] = [];
  const texts = new Map<string, string>();
  let after = -1;
  for (const each of listed) {
    const group = withFields(each, GROUP_FIELDS);
    const at = LICENCE_GROUPS.findIndex((id) => id === group?.['id']);
    const values = group?.['entries'];
    if (
      at <= after ||
      !Array.isArray(values) ||
      values.length < 1 ||
      values.length > LICENCE_LIMITS.entries ||
      texts.size + values.length > LICENCE_LIMITS.parts
    ) {
      return null;
    }
    after = at;
    const entries: LicenceEntry[] = [];
    for (const value of values) {
      const entry = readEntry(value);
      if (!entry || texts.has(entry.id)) {
        return null;
      }
      const { text, ...shown } = entry;
      texts.set(entry.id, text);
      entries.push(shown);
    }
    groups.push({ id: LICENCE_GROUPS[at], entries });
  }
  return { groups, texts };
}

/**
 * What Oriel is made of and ships with, for the licences page. The file comes from the build and lies inside
 * the package, and is read all the same as a stranger's would be: nothing of it reaches the window UI that
 * has not the shape the contract gives the list. A file that is not as the build writes it is refused whole,
 * and the page shows no list.
 */
export function createLicences(deps: LicencesDeps): Licences {
  let read: Read | undefined;
  /** The file, read and checked the first time anything of it is wanted, and kept. */
  const held = (): Read => {
    if (read === undefined) {
      const value = deps.read();
      const found = value === undefined ? NOTHING : readLicences(value);
      if (found === null) {
        // Nothing of the file goes with this: it is not Oriel's, and what it says is nobody's business here.
        console.error(
          'Oriel: the list of licences is not as the build writes it. The page shows none.',
        );
      }
      read = found ?? NOTHING;
    }
    return read;
  };
  return {
    list: (): LicenceList => ({ groups: held().groups, credits: deps.creditsUrl() !== null }),
    text: (id) => held().texts.get(id) ?? null,
    creditsUrl: deps.creditsUrl,
  };
}
