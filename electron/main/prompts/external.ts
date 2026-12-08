import { shell } from 'electron';
import { MAX_URL_LENGTH, type NoticeEvent, schemeOf } from '@oriel/contract';
import type { ExternalRequest, PromptAnswers, PromptQueue } from '../services';
import { navigationVerdict } from '../sessions/url-policy';

export interface ExternalOpenerDeps {
  readonly prompts: PromptQueue;
  /** Hands an address to the operating system, which starts the app for it. Default: `shell.openExternal`. */
  readonly open?: (url: string) => Promise<void>;
  /** Tells the person when the system could not open an address they said yes to. */
  readonly notify?: (notice: NoticeEvent) => void;
}

/**
 * Opens addresses that belong to other apps (`mailto:`, `tel:`, an app's own scheme), after asking the person
 * each time. A yes is for that one address and is never kept, so no page can start an app unasked.
 */
export function createExternalOpener(deps: ExternalOpenerDeps): (request: ExternalRequest) => void {
  // `shell` is read only at the moment of opening: nothing of the system is touched before the person's yes.
  const open = deps.open ?? ((url: string) => shell.openExternal(url));
  /** Tabs with a question open. A page gets one at a time: what it sends meanwhile is dropped, not queued. */
  const asking = new Set<string>();

  async function askThenOpen({ tabId, origin, url }: ExternalRequest): Promise<void> {
    asking.add(tabId);
    let answer: PromptAnswers['external'] | null;
    try {
      answer = await deps.prompts.ask<'external'>({
        kind: 'external',
        tabId,
        origin,
        scheme: schemeOf(url),
        url,
      });
    } finally {
      // Whatever became of the question, the tab may ask again.
      asking.delete(tabId);
    }
    // Only a plain yes opens anything: a question that was cancelled, or an answer of any other shape, does not.
    if (answer?.allow !== true) {
      return;
    }
    try {
      // The very text the person was shown, and nothing made from it.
      await open(url);
    } catch {
      deps.notify?.({
        message: 'No app opened the link. Check that an app for this kind of link is installed.',
      });
    }
  }

  return (request) => {
    // Checked again here, whoever calls: only an address that the navigation rules give to another app goes on.
    const external =
      request.url.length <= MAX_URL_LENGTH &&
      navigationVerdict({ url: request.url, initiator: 'page', mainFrame: true }) === 'external';
    if (external && !asking.has(request.tabId)) {
      void askThenOpen(request).catch(() => undefined);
    }
  };
}
