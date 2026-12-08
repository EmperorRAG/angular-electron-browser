import { CLEAR_DATA_RANGE_MS, type OriClearDataRequest } from '@oriel/contract';
import { isRecordedOrigin } from '../history/history-rules';
import type { Profile } from '../services';

type BrowsingSession = Profile['session'];
type SiteDataType = NonNullable<
  NonNullable<Parameters<BrowsingSession['clearData']>[0]>['dataTypes']
>[number];

/** What clearing browsing data asks of a profile: a `Profile` is one, and a test can pass a plain object. */
export interface ClearableProfile {
  readonly private: boolean;
  readonly session: Pick<
    BrowsingSession,
    'clearData' | 'clearStorageData' | 'clearAuthCache' | 'clearCache'
  >;
  readonly history: Pick<Profile['history'], 'sites' | 'clear'>;
  readonly downloads: Pick<Profile['downloads'], 'forget'>;
  readonly favicons: Pick<Profile['favicons'], 'clear'>;
  readonly certificateExceptions: Set<string>;
}

/**
 * What "Cookies and site data" clears of each site visited in the range: everything Electron can clear by site
 * except its own list of downloads, which the download list replaces and which has a choice of its own. Electron
 * keeps the Cache API's storage (a site's offline copies) under `cache`, so a site's files in the HTTP cache go
 * with it.
 */
const SITE_DATA: readonly SiteDataType[] = [
  'backgroundFetch',
  'cache',
  'cookies',
  'fileSystems',
  'indexedDB',
  'localStorage',
  'serviceWorkers',
  'webSQL',
];

type Part = 'history' | 'downloads' | 'cookies' | 'cache' | 'icons';

/** The sites visited in the range, or why they are not known. */
type Sites = { readonly origins: readonly string[] } | { readonly error: unknown };

/** Each part as the dialog names it, for the message that says what could not be cleared. */
const PART_NAMES: Readonly<Record<Part, string>> = {
  history: 'browsing history',
  downloads: 'download history',
  cookies: 'cookies and site data',
  cache: 'cached images and files',
  icons: 'site icons',
};

/**
 * "Clear browsing data", for one profile. `since` is `now` minus the range; "All time" has no start.
 *
 * - Browsing history: the visits made since then (all of them for "All time"); an address left without a visit
 *   goes with its last one.
 * - Download history: the downloads started since then come off the list. The files stay where they are.
 * - Cookies and site data:
 *   - "All time": every site's cookies and storage (local storage, IndexedDB, the Cache API, service workers, file
 *     systems, shader caches), the user names and passwords given to sites that asked for them in the browser's
 *     own sign-in dialog (HTTP authentication), and every certificate problem the person chose to pass.
 *   - Any other range: the cookies and storage of the sites visited since then, as the history names them
 *     (local storage, IndexedDB, the Cache API, service workers, background fetches, file systems, WebSQL), and
 *     their files in the cache. Electron clears cookies by registrable domain, so a visit to `www.example.com`
 *     clears the cookies of every `*.example.com`. Other storage goes by origin, together with what other sites
 *     stored in frames on the visited site's pages; what those other sites stored as themselves stays. Sign-ins
 *     and certificate decisions stay. A private profile keeps no history to name the sites, so for it every
 *     range clears as "All time" does.
 * - Cached images and files: the whole cache, whatever the range (Electron has no range for it).
 * - Site icons: when browsing history or the cache is cleared, whatever the range, every icon the profile kept
 *   (for the normal profile, the bookmarks' icons too, which come back as their sites are visited).
 *
 * The sites are read before the history is cleared. One part that fails does not stop the others: the promise
 * rejects at the end, with a message that names what could not be cleared.
 */
export async function clearBrowsingData(
  request: OriClearDataRequest,
  profile: ClearableProfile,
  now: number = Date.now(),
): Promise<void> {
  const reach = CLEAR_DATA_RANGE_MS[request.range];
  const allTime = !Number.isFinite(reach);
  const since = allTime ? 0 : now - reach;
  const failed: Part[] = [];
  const step = async (part: Part, work: () => unknown): Promise<void> => {
    try {
      await work();
    } catch (error) {
      failed.push(part);
      console.error(`Oriel: ${PART_NAMES[part]} could not be cleared.`, error);
    }
  };

  // The history names the sites, so it is asked before it is cleared. Not knowing them fails the cookies only.
  const everySite = allTime || profile.private;
  let sites: Sites = { origins: [] };
  if (request.cookies && !everySite) {
    try {
      sites = { origins: await profile.history.sites(since) };
    } catch (error) {
      sites = { error };
    }
  }

  if (request.history) {
    await step('history', () => profile.history.clear(since));
  }
  if (request.downloads) {
    await step('downloads', () => profile.downloads.forget(since));
  }
  if (request.cookies) {
    await step('cookies', () => (everySite ? clearEverySite(profile) : clearSites(profile, sites)));
  }
  if (request.cache) {
    await step('cache', () => profile.session.clearCache());
  }
  if (request.history || request.cache) {
    await step('icons', () => profile.favicons.clear());
  }

  if (failed.length) {
    throw new Error(
      `Some browsing data could not be cleared: ${failed.map((part) => PART_NAMES[part]).join(', ')}. Try again.`,
    );
  }
}

/** The cookies and storage of the sites the history names, and their files in the cache. */
async function clearSites(profile: ClearableProfile, sites: Sites): Promise<void> {
  if ('error' in sites) {
    throw sites.error;
  }
  // The history is read from disk: only a site on the web, written as an origin is, has its storage cleared.
  const origins = sites.origins.filter(isRecordedOrigin);
  if (origins.length) {
    await profile.session.clearData({ dataTypes: [...SITE_DATA], origins });
  }
}

/** Every site's cookies and storage, the sign-ins held for sites and the certificate problems passed. */
async function clearEverySite(profile: ClearableProfile): Promise<void> {
  profile.certificateExceptions.clear();
  const results = await Promise.allSettled([
    profile.session.clearStorageData(),
    profile.session.clearAuthCache(),
  ]);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) {
    throw failure.reason;
  }
}
