/**
 * The sites an extension may use (plan A.7, "the site check"): which site a page or a destination is, what the
 * extension's record and this run's answers say of it, and the question a box of the system's puts
 * (`Let Claude use example.com?`). Pure: the record is asked through a function, and the run's answers and the
 * open questions are the automation service's.
 */
import type { TabContent } from '@oriel/contract';
import { siteQuestion } from '../extensions/questions';
import type { Question } from '../extensions/types';
import { permissionOrigin } from '../permissions/origin';

/** What the extension's record says of a site (`ExtensionsService.site`). */
export type KeptSite = 'allow' | 'block' | 'ask';
/** An answer the person gave without "Remember for this site": kept in memory for this run of Oriel alone. */
export type RunAnswer = 'allow' | 'block';

/**
 * - `allow`: go on.
 * - `site-refused`: the record, or an answer of this run, says no.
 * - `site-asked`: a question about the site is open now.
 * - `ask`: nothing says yet: the service asks the person once, and the call answers `site-asked` at once.
 */
export type SiteVerdict = 'allow' | 'site-refused' | 'site-asked' | 'ask';

const WEB = /^https?:$/;

/**
 * The site of an address an extension may use: its origin for an `http:` or `https:` address alone, and `null`
 * for every other scheme (`file:`, `oriel:`, `javascript:`, `data:`, `blob:`, `view-source:`, `devtools:`,
 * `about:`) and for text that is no address. A `null` site answers `not-allowed`.
 */
export function siteOf(url: string): string | null {
  if (!URL.canParse(url)) {
    return null;
  }
  const { protocol } = new URL(url);
  return WEB.test(protocol) ? permissionOrigin(url) : null;
}

/**
 * The site of what a tab shows: none for anything but a web page (one of Oriel's pages, an error, a certificate
 * warning, a crashed page), nor for a web page whose address is no `http:` or `https:` one.
 */
export function shownSite(shows: TabContent['kind'], url: string): string | null {
  return shows === 'web' ? siteOf(url) : null;
}

/**
 * The verdict on a site for one extension, in this order: a kept `allow` or `block` (also `allow` for every site
 * while `every-site` is on, and so in a seeded run); an answer of this run; an open question; else ask.
 */
export function siteVerdict(
  kept: KeptSite,
  run: RunAnswer | undefined,
  asking: boolean,
): SiteVerdict {
  if (kept === 'allow') {
    return 'allow';
  }
  if (kept === 'block') {
    return 'site-refused';
  }
  if (run === 'allow') {
    return 'allow';
  }
  if (run === 'block') {
    return 'site-refused';
  }
  return asking ? 'site-asked' : 'ask';
}

/** What `targets` says of a tab's site: its verdict, an open or owed question being `ask`. */
export function siteStateOf(verdict: SiteVerdict): 'allow' | 'block' | 'ask' {
  if (verdict === 'allow') {
    return 'allow';
  }
  return verdict === 'site-refused' ? 'block' : 'ask';
}

/** The question, in P1's words (Appendix C, "A site"): never written here. */
export function siteQuestionFor(name: string, origin: string): Question {
  return siteQuestion(name, origin);
}

/**
 * What the person's answer does: with the box ticked it is kept in the extension's record; without it, it holds
 * for this run of Oriel alone; a dismissed question (`null`) does nothing, and the next call asks again.
 */
export function readSiteAnswer(
  answer: { readonly yes: boolean; readonly checked: boolean } | null,
): { readonly keep: RunAnswer } | { readonly run: RunAnswer } | null {
  if (answer === null) {
    return null;
  }
  const setting: RunAnswer = answer.yes ? 'allow' : 'block';
  return answer.checked ? { keep: setting } : { run: setting };
}
