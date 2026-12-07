import type { SitePermissionsState } from '@oriel/contract';
import type { Permissions } from '../services';
import { createStore } from '../store';
import { permissionVerdict } from './policy';

/**
 * Permission prompts are not built yet: a permission that needs a person's answer is refused, nothing is
 * remembered, and the fixed policy decides the rest.
 */
export function createPermissions(): Permissions {
  const store = createStore<SitePermissionsState>({ sites: [] });
  return {
    get: store.get,
    subscribe: store.subscribe,
    watch(session) {
      session.setPermissionRequestHandler((_contents, permission, callback) =>
        callback(permissionVerdict(permission) === 'allow'),
      );
      session.setPermissionCheckHandler(
        (_contents, permission) => permissionVerdict(permission) === 'allow',
      );
      session.setDevicePermissionHandler(() => false);
    },
    set: () => undefined,
    clear: () => undefined,
  };
}
