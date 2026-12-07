import type { Session } from 'electron';
import type { Settings } from '@oriel/contract';
import type { Store } from '../store';

/**
 * Keeps a browsing session in step with the "Block third-party cookies" setting, now and whenever it changes.
 * Not built yet: cookies are left as Chromium handles them.
 */
export function watchCookiePolicy(_session: Session, _settings: Store<Settings>): void {
  // Nothing yet.
}
