import { CLEAR_DATA_RANGE_MS, type OriClearDataRequest } from '@oriel/contract';
import type { Profile } from '../services';

/**
 * "Clear browsing data". History and the download list are cleared for the range asked. Electron can only clear
 * cookies, site data and the cache as a whole, so those are cleared entirely whatever the range.
 */
export async function clearBrowsingData(
  request: OriClearDataRequest,
  profile: Profile,
  now: number = Date.now(),
): Promise<void> {
  const reach = CLEAR_DATA_RANGE_MS[request.range];
  const since = Number.isFinite(reach) ? now - reach : 0;
  if (request.history) {
    await profile.history.clear(since);
  }
  if (request.downloads) {
    profile.downloads.forget(since);
  }
  if (request.cookies) {
    await profile.session.clearStorageData();
  }
  if (request.cache) {
    await profile.session.clearCache();
  }
}
