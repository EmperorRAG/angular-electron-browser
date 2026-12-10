/**
 * The rules of fetching a pinned file (a model's, or one of a language's for translation), as functions over
 * plain data: which addresses may be asked, what an answer means given what is already on the disk, how many
 * tries a download gets and how long it waits between them, and whether the disk has room. `model-download.ts`
 * follows them.
 *
 * The server is a third party and the file is read by native code or by the translation engine, so nothing an
 * answer says is taken on trust: whatever it says of the file must agree with the catalogue's pin, and the bytes
 * are hashed at the end anyway.
 *
 * Pure: no disk, no network and no clock.
 */
import type { AiDownloadFailure } from '@oriel/contract';

/**
 * A file Oriel fetches under a pin: from one address, of one size, with one SHA-256, kept under one name. A
 * model's file (`catalogue.ts`) is one, and so is each file of a language (`translation/language-catalogue.ts`).
 */
export interface PinnedFile {
  /** What names it in the record of what was hashed. */
  readonly id: string;
  /** Its name on the disk, in the folder its kind is kept in. */
  readonly file: string;
  readonly sizeBytes: number;
  /** SHA-256 of the whole file, in lower-case hex. */
  readonly sha256: string;
  /** Where it is fetched from. */
  readonly url: string;
}

/** The longest address asked for. A signed address on a CDN runs to a kilobyte or two. */
export const MAX_ADDRESS_LENGTH = 8192;
/** How many redirects one request may follow. The pinned address answers with one, or two for a moved repository. */
export const MAX_HOPS = 5;
/** The first wait after a try that failed, doubled for each further try in a row that brought nothing. */
export const FIRST_WAIT_MS = 1000;
export const LONGEST_WAIT_MS = 30_000;
/** This many tries in a row that bring nothing, and the download ends as `network`. */
export const IDLE_TRIES = 5;
/** What must be free beyond the bytes still missing: the disk is not filled to the last byte for a model. */
export const SPACE_MARGIN_BYTES = 256 * 1024 * 1024;

/** The statuses that redirect a GET. */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** From the pinned address itself: the file is not there, or wants an account. */
const GONE: ReadonlySet<number> = new Set([401, 403, 404, 410]);
/** From an address the pinned one sent the request to: the signature has expired. */
const EXPIRED: ReadonlySet<number> = new Set([403, 410]);
/**
 * The errors of a request's own (4xx) that may pass by themselves: a request that took too long (408), one that
 * reached the wrong server (421), one sent too early (425), and too many requests (429). Every other 4xx says the
 * server will not give the file to this request, and asking again in the same way only meets it again.
 */
const PASSING: ReadonlySet<number> = new Set([408, 421, 425, 429]);
/** What an unpackaged Oriel with a test catalogue may also fetch over plain http: this computer, by name. */
const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);
/**
 * A host that is a number: four parts for the old kind of address, brackets for the new. The URL parser writes
 * every number so, however it was given (`2130706433` and `0x7f.1` both come out as `127.0.0.1`).
 */
const NUMBERED_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[.*\])$/;
/**
 * The endings of names that are never out on the internet: this computer's, the ones set aside for a network
 * of one's own, and the ones such networks commonly give themselves without anybody having set them aside. No
 * list of the last kind is whole.
 */
const LOCAL_ENDINGS: readonly string[] = [
  '.localhost',
  '.localdomain',
  '.local',
  '.internal',
  '.intranet',
  '.private',
  '.home.arpa',
  '.home',
  '.lan',
  '.corp',
  '.test',
];

/**
 * Whether a host is named the way a server out on the internet is: by a name of more than one part. A number,
 * a name of one part, a name with a part that is empty (`nas.lan..` would hide its ending behind one) and a
 * name of the local network are not. The pinned address has such a name, and so has every address it is known
 * to send a request on to; an answer that sends one to this computer or into the network behind it is not
 * followed. (A name out on the internet may still stand for an address in there: that is not looked up.)
 */
export function isPublicHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  const parts = name.split('.');
  return (
    parts.length > 1 &&
    !parts.includes('') &&
    !NUMBERED_HOST.test(name) &&
    !LOCAL_ENDINGS.some((ending) => name.endsWith(ending))
  );
}

export interface AddressRule {
  /**
   * `http:` to this computer's loopback names is allowed too. Only for an unpackaged Oriel that was given a test
   * catalogue: the end-to-end tests fetch from the fixture site.
   */
  readonly loopbackHttp: boolean;
}

/**
 * `url` as it is asked for, or `null` when it may not be: `https:` only, to a host out on the internet (or
 * loopback `http:` under `rule`), no user name or password, and not too long. The fragment is dropped: it is
 * never sent.
 */
export function allowedAddress(url: string, rule: AddressRule): string | null {
  if (url.length > MAX_ADDRESS_LENGTH || !URL.canParse(url)) {
    return null;
  }
  const parsed = new URL(url);
  parsed.hash = '';
  if (parsed.username !== '' || parsed.password !== '' || parsed.href.length > MAX_ADDRESS_LENGTH) {
    return null;
  }
  const secure = parsed.protocol === 'https:' && isPublicHost(parsed.hostname);
  const loopback =
    rule.loopbackHttp && parsed.protocol === 'http:' && LOOPBACK.has(parsed.hostname);
  return secure || loopback ? parsed.href : null;
}

/**
 * Where a redirect from `from` leads, or `null` when it may not be followed: no `location`, one that names no
 * address, one that the address rule refuses, or one hop too many. `followed` is how many redirects led to
 * `from`. A relative `location` is read against `from`.
 */
export function redirectTarget(
  from: string,
  location: string | null,
  followed: number,
  rule: AddressRule,
): string | null {
  if (followed >= MAX_HOPS || !location || location.length > MAX_ADDRESS_LENGTH) {
    return null;
  }
  if (!URL.canParse(location, from)) {
    return null;
  }
  return allowedAddress(new URL(location, from).href, rule);
}

/** The `Range` a request carries when `have` bytes are on the disk already, or `null` for none. */
export function rangeHeader(have: number): string | null {
  return have > 0 ? `bytes=${have}-` : null;
}

/** One answer, as far as the rules need it. */
export interface Answer {
  readonly status: number;
  /** A header's value by its lower-case name, or `null` when the answer has none. */
  readonly header: (name: string) => string | null;
}

/** What the request that brought an answer was. */
export interface Asked {
  /** The address it went to. */
  readonly url: string;
  /** How many redirects led to it: 0 for the pinned address itself. */
  readonly followed: number;
  /** The bytes on the disk when it was made. It asked for the rest of the file (`rangeHeader`) when above 0. */
  readonly have: number;
  /** The catalogue's pin. */
  readonly sizeBytes: number;
  readonly sha256: string;
}

export type Verdict =
  /** Ask this address next. */
  | { readonly kind: 'redirect'; readonly url: string }
  /**
   * The body goes on from the bytes on the disk, and ends, when nothing is wrong, with the file's byte `end - 1`.
   * `end` is below the file's size when the server sends a shorter range than was asked.
   */
  | { readonly kind: 'append'; readonly end: number }
  /** The body is the whole file from its first byte, although the rest was asked for: the part is dropped. */
  | { readonly kind: 'restart' }
  /** The part on the disk is the whole file already. */
  | { readonly kind: 'whole' }
  /** The signed address has expired: ask the pinned address again for a new one. */
  | { readonly kind: 'again' }
  /** Nothing for now: try again after a wait. */
  | { readonly kind: 'retry' }
  | {
      readonly kind: 'fail';
      readonly reason: Extract<AiDownloadFailure, 'gone' | 'mismatch' | 'network' | 'refused'>;
    };

const MISMATCH: Verdict = { kind: 'fail', reason: 'mismatch' };
const RETRY: Verdict = { kind: 'retry' };

/** A count of bytes written as a header writes it, or `null` for anything else. */
export function byteCount(text: string | null): number | null {
  if (text === null || !/^\d{1,16}$/.test(text.trim())) {
    return null;
  }
  const count = Number(text.trim());
  return Number.isSafeInteger(count) ? count : null;
}

export type ContentRange =
  | { readonly start: number; readonly end: number; readonly total: number | null }
  /** A star for the range and then the total: the range asked for is not in the file. */
  | { readonly start: null; readonly end: null; readonly total: number };

/** A `content-range` header, or `null` when it is missing or is not one. */
export function contentRange(text: string | null): ContentRange | null {
  const found = /^bytes\s+(?:(\d{1,16})-(\d{1,16})|(\*))\/(\d{1,16}|\*)$/i.exec(text?.trim() ?? '');
  if (!found) {
    return null;
  }
  const [, first, last, unsatisfied, size] = found;
  const total = size === '*' ? null : byteCount(size ?? null);
  if (unsatisfied) {
    return total === null ? null : { start: null, end: null, total };
  }
  const start = byteCount(first ?? null);
  const end = byteCount(last ?? null);
  return start === null || end === null || end < start ? null : { start, end, total };
}

/** The hash an `x-linked-etag` names, when it names a SHA-256 at all: `"<hex>"`, maybe weak. */
function linkedHash(text: string | null): string | null {
  const found = /^(?:W\/)?"?([0-9a-f]{64})"?$/i.exec(text?.trim() ?? '');
  return found?.[1]?.toLowerCase() ?? null;
}

/**
 * Whether the answer says something of the whole file that the pin contradicts: its size (`x-linked-size`, the
 * total of a `content-range`) or its hash (`x-linked-etag`). Hugging Face puts both linked headers on the
 * redirect from the pinned address. A header that names no size or no hash says nothing.
 */
function contradictsPin(answer: Answer, asked: Asked): boolean {
  const size = byteCount(answer.header('x-linked-size'));
  const hash = linkedHash(answer.header('x-linked-etag'));
  const range = contentRange(answer.header('content-range'));
  const total = range === null ? null : range.total;
  return (
    (size !== null && size !== asked.sizeBytes) ||
    (hash !== null && hash !== asked.sha256) ||
    (total !== null && total !== asked.sizeBytes)
  );
}

/** What a 206 means: the rest of the file from where the part ends, or less of it. */
function partialContent(answer: Answer, asked: Asked): Verdict {
  const range = contentRange(answer.header('content-range'));
  // A range that does not start where the part ends, or names no total, cannot be checked against the pin.
  if (
    range === null ||
    range.start === null ||
    range.total === null ||
    range.start !== asked.have
  ) {
    return RETRY;
  }
  if (range.end >= asked.sizeBytes) {
    return MISMATCH;
  }
  const length = range.end - range.start + 1;
  const declared = byteCount(answer.header('content-length'));
  if (declared !== null && declared !== length) {
    return declared > asked.sizeBytes - asked.have ? MISMATCH : RETRY;
  }
  return { kind: 'append', end: range.end + 1 };
}

/** What an answer means for the download, given what was asked. */
export function judge(answer: Answer, asked: Asked, rule: AddressRule): Verdict {
  if (contradictsPin(answer, asked)) {
    return MISMATCH;
  }
  const { status } = answer;
  if (REDIRECTS.has(status)) {
    const url = redirectTarget(asked.url, answer.header('location'), asked.followed, rule);
    // A redirect that leads somewhere that may not be asked will lead there next time too.
    return url ? { kind: 'redirect', url } : { kind: 'fail', reason: 'network' };
  }
  if (status === 200) {
    const declared = byteCount(answer.header('content-length'));
    if (declared !== null && declared !== asked.sizeBytes) {
      return MISMATCH;
    }
    return asked.have === 0 ? { kind: 'append', end: asked.sizeBytes } : { kind: 'restart' };
  }
  if (status === 206) {
    return partialContent(answer, asked);
  }
  if (status === 416) {
    // Nothing is left to send after the bytes on the disk. That is the whole file only at the pinned size.
    return asked.have === asked.sizeBytes ? { kind: 'whole' } : RETRY;
  }
  if (asked.followed === 0 && GONE.has(status)) {
    return { kind: 'fail', reason: 'gone' };
  }
  if (asked.followed > 0 && EXPIRED.has(status)) {
    return { kind: 'again' };
  }
  if (asked.followed > 0 && status === 404) {
    // A CDN behind a redirect has answered so for a moment before, and then given the file.
    return RETRY;
  }
  if (status >= 400 && status < 500 && !PASSING.has(status)) {
    // The server will not give the file to this request (Mozilla's answers 406 to some clients): said at once.
    return { kind: 'fail', reason: 'refused' };
  }
  // 5xx, 408, 421, 425, 429, and whatever else a server may say that is no error of the request's.
  return RETRY;
}

/**
 * How long to wait before the next try, or `null` to give up. `idle` is how many tries in a row, the last one
 * included, brought no new byte: a try that brought some sets it back to 0, and so earns the next try.
 */
export function nextWait(idle: number): number | null {
  if (idle >= IDLE_TRIES) {
    return null;
  }
  return Math.min(FIRST_WAIT_MS * 2 ** Math.max(idle, 0), LONGEST_WAIT_MS);
}

/**
 * Whether a download that still misses `missing` bytes may start with `free` bytes free. A disk that will not
 * say how much is free gets the benefit of the doubt: a full disk then ends the download as `space` when a
 * write fails.
 */
export function enoughSpace(free: number | undefined, missing: number): boolean {
  return free === undefined || free >= Math.max(missing, 0) + SPACE_MARGIN_BYTES;
}

/** Why a write to the disk failed, by the system's error code. */
export function diskFailure(code: unknown): Extract<AiDownloadFailure, 'space' | 'disk'> {
  return code === 'ENOSPC' || code === 'EDQUOT' ? 'space' : 'disk';
}
