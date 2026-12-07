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
