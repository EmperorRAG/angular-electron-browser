/**
 * Who a download says it is, and the session it is made in: the partition of a session of its own, held in
 * memory, and the user agent that session names. Each identity is its own session, so nothing of one (a
 * connection, a cache, a cookie that a server set anyway) goes along with the other.
 *
 * - Models and picture readers are fetched as Chrome names itself (`BROWSER_HOP`): Hugging Face serves a browser.
 * - Language files are fetched under Oriel's own name and version (`languageHop`): Mozilla's server refuses a
 *   client that names itself as Chrome does, and Oriel never names itself as Firefox or any other client.
 *
 * Pure: no Electron. `net-hop.ts` makes the session.
 */
import { browserUserAgent, orielUserAgent } from '../sessions/user-agent';

export interface HopIdentity {
  /** The session's partition. Never `persist:`: nothing of a download is kept on the disk. */
  readonly partition: string;
  /** The user agent, out of the one Electron gives a new session. */
  readonly userAgent: (electronUserAgent: string) => string;
}

/** Whether a partition is held in memory alone: Electron keeps a `persist:` partition on the disk. */
export const inMemory = (partition: string): boolean =>
  partition !== '' && !partition.startsWith('persist:');

/** Models' and picture readers' files: Chrome's name, as the tabs send it. */
export const BROWSER_HOP: HopIdentity = {
  partition: 'oriel-ai-download',
  userAgent: browserUserAgent,
};

/** Language files: Oriel's own name and `version`, whatever Electron would say. */
export function languageHop(version: string): HopIdentity {
  const name = orielUserAgent(version);
  return { partition: 'oriel-language-download', userAgent: () => name };
}
