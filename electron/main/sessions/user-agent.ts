const KEPT = /^(?:Mozilla|AppleWebKit|Chrome|Safari)\//;

/**
 * Electron's default user agent without the application and Electron product tokens, which is what Chrome sends.
 * Sites sniff user agents; naming a browser they have never heard of only gets pages broken or refused.
 */
export function browserUserAgent(electronUserAgent: string): string {
  return electronUserAgent
    .split(/ (?![^(]*\))/) // spaces outside the parenthesised comments
    .filter((token) => token.startsWith('(') || !token.includes('/') || KEPT.test(token))
    .join(' ');
}

/** The version Oriel names itself with when it is given a text that is no version. */
const NO_VERSION = '0.0.0';
/** The longest version Oriel names itself with. */
const MAX_VERSION_LENGTH = 32;
/**
 * A version as semantic versioning writes it: three numbers, and perhaps a pre-release after a hyphen. What it
 * may carry after a `+` (who built it, where, from which commit) is not part of the name.
 */
const VERSION =
  /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Oriel's name and version, and nothing else: no other browser's token, nothing of who built it or where. It is
 * what Oriel says it is where it asks a server for its own files under its own name (the language files). A
 * version's build metadata is dropped, and a text that is no version, or is too long, gives `Oriel/0.0.0`.
 */
export function orielUserAgent(version: string): string {
  const [core = ''] = version.trim().split('+', 1);
  const named = core.length <= MAX_VERSION_LENGTH && VERSION.test(core) ? core : NO_VERSION;
  return `Oriel/${named}`;
}
