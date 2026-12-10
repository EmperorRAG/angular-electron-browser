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
  /^((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
/**
 * The pre-releases Oriel names: numbers, or `alpha`, `beta` or `rc` and numbers after it (`beta.1`, `rc.2`,
 * `3`). Semantic versioning lets a pre-release hold any letters, and they could say who built it or where, or name
 * another browser (`1.2.3-mjb.laptop`, `1.2.3-Chrome`): such a pre-release is dropped, and the three numbers stay.
 */
const PRE_RELEASE = /^(?:(?:alpha|beta|rc)|0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8}))*$/;

/**
 * Oriel's name and version, and nothing else: no other browser's token, nothing of who built it or where. It is
 * what Oriel says it is where it asks a server for its own files under its own name (the language files). A
 * version's build metadata is dropped, and so is a pre-release that is not one of `PRE_RELEASE`'s; a text that is
 * no version, or is too long, gives `Oriel/0.0.0`.
 */
export function orielUserAgent(version: string): string {
  const [whole = ''] = version.trim().split('+', 1);
  const parts = whole.length <= MAX_VERSION_LENGTH ? VERSION.exec(whole) : null;
  if (parts === null) {
    return `Oriel/${NO_VERSION}`;
  }
  const [, core = NO_VERSION, pre] = parts;
  return pre !== undefined && PRE_RELEASE.test(pre) ? `Oriel/${core}-${pre}` : `Oriel/${core}`;
}
