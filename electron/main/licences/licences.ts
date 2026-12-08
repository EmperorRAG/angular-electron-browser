import type { LicenceList } from '@oriel/contract';
import type { Licences } from '../services';

export interface LicencesDeps {
  /**
   * What the build wrote about the licences (`tools/licences.mjs`), as parsed from its file, or `undefined`
   * when there is nothing to read. Asked once, the first time the list or a text is wanted.
   */
  readonly read: () => unknown;
  /** The address of this Oriel's copy of Chromium's credits, for a tab to load. `null`: it has none. */
  readonly creditsUrl: () => string | null;
}

const NO_LIST: LicenceList = { groups: [], credits: false };

/**
 * What Oriel is made of and ships with, for the licences page. The file comes from the build and lies inside
 * the package, and is read all the same as a stranger's would be: nothing of it reaches the window UI that
 * has not the shape the contract gives the list.
 */
export function createLicences(deps: LicencesDeps): Licences {
  return {
    list: () => NO_LIST,
    text: () => null,
    creditsUrl: deps.creditsUrl,
  };
}
