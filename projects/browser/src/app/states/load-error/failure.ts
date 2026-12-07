/** What a failed load is called, and what the person can do about it. */
export interface Failure {
  /** An icon of the library's set. */
  readonly icon: string;
  readonly heading: string;
  readonly advice: string;
}

// Chromium's net error codes (net/base/net_error_list.h), grouped by what a person can do about them.

/** ERR_INTERNET_DISCONNECTED: the computer has no network connection at all. */
const OFFLINE: readonly number[] = [-106];
/** ERR_NAME_NOT_RESOLVED and ERR_NAME_RESOLUTION_FAILED: nothing answers to this name. */
const NOT_FOUND: readonly number[] = [-105, -137];
/** ERR_TIMED_OUT and ERR_CONNECTION_TIMED_OUT. */
const TOO_LONG: readonly number[] = [-7, -118];

/**
 * The words for a net error code. Every code that has no group of its own, a refused connection (-102)
 * included, is a site that cannot be reached.
 */
export function failureFor(code: number): Failure {
  if (OFFLINE.includes(code)) {
    return {
      icon: 'ori:error',
      heading: 'You’re offline',
      advice: 'Check your network connection, then try again.',
    };
  }
  if (NOT_FOUND.includes(code)) {
    return {
      icon: 'ori:error',
      heading: 'This site can’t be found',
      advice: 'Check the spelling of the address, then try again.',
    };
  }
  if (TOO_LONG.includes(code)) {
    return {
      icon: 'ori:hourglass_top',
      heading: 'This site took too long to respond',
      advice: 'The site may be busy or down. Try again in a moment.',
    };
  }
  return {
    icon: 'ori:error',
    heading: 'This site can’t be reached',
    advice: 'Check the address and your network connection, then try again.',
  };
}
