/**
 * The languages Oriel can translate from, each pinned to three files: the model, its lexical shortlist and its
 * vocabulary. Each file is pinned twice, packed (what is fetched and kept on the disk) and unpacked (what the
 * engine is given), by its size and its SHA-256. A file that does not match its pins is never used.
 *
 * Pure: a list, and the reader of the tests' catalogue, which is read as a stranger's file.
 */
import { isLanguageCode } from '@oriel/contract';
import { allowedAddress } from '../ai/download-rules';
import type { PairSpec, PinnedPart } from './types';

/** The three files of a pair, in the order a pair lists them. */
export const PART_KINDS: readonly PinnedPart['kind'][] = ['model', 'lex', 'vocab'];

/** `de-en.model`: the pair, and the kind of file. */
const PART_ID = /^([a-z]{2,3})-([a-z]{2,3})\.(model|lex|vocab)$/;

/** Whether `id` names one file of a pair: `de-en.model`, `de-en.lex`, `de-en.vocab`. */
export const isPartId = (id: string): boolean => PART_ID.test(id);

/** The name a part's file has on the disk: its id, and `.zst`, since it is kept packed. */
export const packFileName = (part: Pick<PinnedPart, 'id'>): string => `${part.id}.zst`;

/** Whether a name is one a part's file may have: one part of a path, a part's id and `.zst`. */
export const isPackFileName = (name: string): boolean =>
  name.endsWith('.zst') && isPartId(name.slice(0, -'.zst'.length));

/** The most a packed file may hold. The largest that Oriel pins is 42 MB. */
export const MAX_PACKED_BYTES = 128 * 1024 * 1024;
/** The most a file may unpack to: also the most memory one unpacking may take. The largest pinned is 60 MB. */
export const MAX_RAW_BYTES = 256 * 1024 * 1024;
/** The most pairs a catalogue may list. */
const MAX_PAIRS = 16;
const MAX_URL_LENGTH = 2048;
const SHA256 = /^[0-9a-f]{64}$/;

/** Where Mozilla keeps the files of `translations-models-v2`, the collection Firefox's translations use. */
const MOZILLA =
  'https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/';

/**
 * The pins, as Mozilla's records gave them on 9 December 2026, each file fetched and both of its hashes checked
 * on that day. The address is the record's `attachment.location`.
 *
 * Mozilla's records also list a version 3.1 of Japanese into English. This version of Oriel pins 3.0, the files
 * below: a newer version is a new pin, written after its files were fetched and hashed.
 */
export const LANGUAGE_PAIRS: readonly PairSpec[] = [
  {
    from: 'de',
    to: 'en',
    parts: [
      {
        kind: 'model',
        id: 'de-en.model',
        url: `${MOZILLA}172680a0-ffd1-4c00-8b35-216898c4f462.zst`,
        sizeBytes: 21_611_407,
        sha256: '1a1d3db174f2e555a2d5d11abc303cc839a84dace2de1dcc46d65e3a217d3a7c',
        rawBytes: 31_561_787,
        rawSha256: '3e6f7c2c2425d10824797270b382bee718ff34af2cab9308841c82ca46dc6f20',
      },
      {
        kind: 'lex',
        id: 'de-en.lex',
        url: `${MOZILLA}87ba9213-f69e-4e31-9251-aa2e297d1f26.zst`,
        sizeBytes: 1_953_706,
        sha256: 'a308bd1cae2bf372a352d2e37b9ba286616d2cf386d14bdf848b54f8eb1d7408',
        rawBytes: 4_945_796,
        rawSha256: '113b98460468360cca68c042e1cddf49c4e1931cbb975ed04349c9a3bd607010',
      },
      {
        kind: 'vocab',
        id: 'de-en.vocab',
        url: `${MOZILLA}3187809f-ec68-4da1-8149-f9c4b0f36644.zst`,
        sizeBytes: 352_776,
        sha256: '688bd61fce9ff1a1f93b81f0f039f9a850a3f345b0a82e044a743ff48b71ffbc',
        rawBytes: 810_073,
        rawSha256: '69f730becafa48e3bb2c244eab66456877c08959a02f2bd5519b5a3088b62f9c',
      },
    ],
  },
  {
    from: 'ja',
    to: 'en',
    parts: [
      {
        kind: 'model',
        id: 'ja-en.model',
        url: `${MOZILLA}53a52e41-5abb-4705-9ba8-8dbc07614bdc.zst`,
        sizeBytes: 41_929_252,
        sha256: 'c0c9f2e48979f022e16271049d96dbef9aa28f8fddc2d1db8fa0c399dec903f7',
        rawBytes: 59_504_955,
        rawSha256: 'a9bf800679bba570520e1161d7b4fbfcb957add32ca35812134add85689752ad',
      },
      {
        kind: 'lex',
        id: 'ja-en.lex',
        url: `${MOZILLA}3fe6eec6-c9fa-4262-85d1-a773ece70b6c.zst`,
        sizeBytes: 3_358_329,
        sha256: 'e6715f3e8a9d2ff08004b8185305de73906d7c31352f99a7f0424b4bf96a9422',
        rawBytes: 9_346_816,
        rawSha256: '8f858a72fcbaa476c582577b04d6f5f89d645d2335b0b4a794c2706d4b1f75ff',
      },
      {
        kind: 'vocab',
        id: 'ja-en.vocab',
        url: `${MOZILLA}2566c4c6-4b9f-4d94-8898-38dbda231813.zst`,
        sizeBytes: 617_539,
        sha256: 'f41f32e36f879643a47fedbd0616fa12f416da62e23af8620ee4fc7705217acc',
        rawBytes: 1_443_222,
        rawSha256: '5cb217758bae05877bb3f0c2f612e4e7c1e4cb03c10db11f4a47098d7ae62919',
      },
    ],
  },
];

/** What a pair's three packed files come to together: what Download fetches. */
export const pairSize = (pair: PairSpec): number =>
  pair.parts.reduce((sum, part) => sum + part.sizeBytes, 0);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` when it is an object with exactly these fields, whatever they hold. */
function exactly(
  value: unknown,
  fields: readonly string[],
): Readonly<Record<string, unknown>> | null {
  if (!isRecord(value)) {
    return null;
  }
  const keys = Object.keys(value);
  return keys.length === fields.length && fields.every((field) => Object.hasOwn(value, field))
    ? value
    : null;
}

const isCount = (value: unknown, most: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= most;

const isHash = (value: unknown): value is string => typeof value === 'string' && SHA256.test(value);

/**
 * An address the download may ask: the download's own rule, with plain http to this computer allowed, since only
 * an unpackaged Oriel reads a catalogue of the tests' (`language-source.ts`) and they fetch from the fixture site.
 */
const isAddress = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_URL_LENGTH &&
  allowedAddress(value, { loopbackHttp: true }) !== null;

const PART_FIELDS = ['kind', 'id', 'url', 'sizeBytes', 'sha256', 'rawBytes', 'rawSha256'];
const PAIR_FIELDS = ['from', 'to', 'parts'];

function readPart(
  value: unknown,
  from: string,
  to: string,
  kind: PinnedPart['kind'],
): PinnedPart | null {
  const entry = exactly(value, PART_FIELDS);
  if (!entry) {
    return null;
  }
  const { id, url, sizeBytes, sha256, rawBytes, rawSha256 } = entry;
  if (
    entry['kind'] !== kind ||
    typeof id !== 'string' ||
    id !== `${from}-${to}.${kind}` ||
    !isAddress(url) ||
    !isCount(sizeBytes, MAX_PACKED_BYTES) ||
    !isHash(sha256) ||
    !isCount(rawBytes, MAX_RAW_BYTES) ||
    !isHash(rawSha256)
  ) {
    return null;
  }
  return { kind, id, url, sizeBytes, sha256, rawBytes, rawSha256 };
}

function readPair(value: unknown): PairSpec | null {
  const entry = exactly(value, PAIR_FIELDS);
  if (!entry) {
    return null;
  }
  const { from, to, parts } = entry;
  if (
    !isLanguageCode(from) ||
    !isLanguageCode(to) ||
    from === to ||
    !Array.isArray(parts) ||
    parts.length !== PART_KINDS.length
  ) {
    return null;
  }
  const read: PinnedPart[] = [];
  for (const [at, kind] of PART_KINDS.entries()) {
    const part = readPart(parts[at], from, to, kind);
    if (!part) {
      return null;
    }
    read.push(part);
  }
  return { from, to, parts: read };
}

/**
 * The tests' catalogue, read as a stranger's file: a list of pairs exactly as `LANGUAGE_PAIRS` is written, each
 * with its three files in the order model, lex, vocab, and nothing else. `null` when anything of it is not so:
 * a field too many or too few, a name that is not the pair's, a size out of bounds, a hash that is not 64 hex
 * digits, an address the download may not ask, or two pairs from one language.
 */
export function readLanguageCatalogue(value: unknown): readonly PairSpec[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PAIRS) {
    return null;
  }
  const pairs: PairSpec[] = [];
  for (const each of value as readonly unknown[]) {
    const pair = readPair(each);
    if (!pair || pairs.some((other) => other.from === pair.from)) {
      return null;
    }
    pairs.push(pair);
  }
  return pairs;
}
