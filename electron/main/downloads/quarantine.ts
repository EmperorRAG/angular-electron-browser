/**
 * The mark macOS keeps on a file that came from the internet. With it on a file, the system checks a program,
 * and what a disk image or an archive holds, before it runs for the first time. Chromium puts the mark on for
 * the browsers built on it; Electron leaves that part out, so a file Oriel saved would run unchecked.
 */

/** The name of the extended attribute that holds the mark. */
export const QUARANTINE_ATTRIBUTE = 'com.apple.quarantine';

/** `0001` says "downloaded". `0081` is what the system's own files from a browser have long carried. */
const DOWNLOADED_BY_A_BROWSER = '0081';
const MAX_FIELD_LENGTH = 64;

/** One field of the mark: nothing in it may end the field (`;`) or the line. */
function field(text: string): string {
  return text.replace(/[;\p{Cc}\p{Zl}\p{Zp}]/gu, '').slice(0, MAX_FIELD_LENGTH);
}

/**
 * The mark for a file downloaded at `at` (milliseconds since the epoch): `flags;when;who;which`.
 * - when: seconds since the epoch, in hexadecimal;
 * - who: the name of the app, which the system gives when it asks before the file is first opened;
 * - which: an identifier of this download. Nothing is recorded under it, here or by the system.
 *
 * No address is part of it: where a file came from stays in the list of downloads, which a private window
 * does not keep.
 */
export function quarantineValue(at: number, agent: string, id: string): string {
  const seconds = Number.isFinite(at) && at > 0 ? Math.floor(at / 1000) : 0;
  const when = seconds.toString(16).padStart(8, '0');
  return `${DOWNLOADED_BY_A_BROWSER};${when};${field(agent)};${field(id)}`;
}
