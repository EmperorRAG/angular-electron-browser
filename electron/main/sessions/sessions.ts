import { type Session, session } from 'electron';
import { ORIEL_SCHEME } from '@oriel/contract';
import { permissionVerdict } from '../permissions/policy';
import { UI_ROOT } from '../paths';
import { placeholderResponse } from './placeholder-protocol';
import { createUiProtocolHandler } from './ui-protocol';

export interface Sessions {
  /** The window UI's own session. It serves `oriel://chrome/` and nothing reaches the network from it. */
  readonly ui: Session;
  /** Where web pages live: cookies, cache, storage and permissions. */
  readonly browsing: Session;
}

const UI_PARTITION = 'oriel-ui'; // in memory: the UI stores nothing
const BROWSING_PARTITION = 'persist:oriel-browsing';

function refuseEveryPermission(target: Session): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
}

/** Until the permission prompt exists, a permission that needs a person's answer is refused. */
function applyPermissionPolicy(target: Session): void {
  target.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permissionVerdict(permission) === 'allow'),
  );
  target.setPermissionCheckHandler(
    (_contents, permission) => permissionVerdict(permission) === 'allow',
  );
  target.setDevicePermissionHandler(() => false);
}

/** Call once, after the app is ready. */
export function createSessions(): Sessions {
  const ui = session.fromPartition(UI_PARTITION);
  ui.protocol.handle(ORIEL_SCHEME, createUiProtocolHandler(UI_ROOT));
  refuseEveryPermission(ui);
  // The UI's content security policy already forbids every connection. This holds if a policy is ever wrong.
  ui.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );

  const browsing = session.fromPartition(BROWSING_PARTITION);
  browsing.protocol.handle(ORIEL_SCHEME, placeholderResponse);
  applyPermissionPolicy(browsing);

  return { ui, browsing };
}
