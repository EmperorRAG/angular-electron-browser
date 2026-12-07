export type PermissionVerdict = 'allow' | 'ask' | 'deny';

// Harmless without a prompt: they need a user gesture and the user can always leave them (Escape).
const ALLOWED: ReadonlySet<string> = new Set([
  'fullscreen',
  'pointerLock',
  'clipboard-sanitized-write',
]);

// A person decides these, per site. `media` covers camera and microphone.
const ASKED: ReadonlySet<string> = new Set([
  'media',
  'geolocation',
  'notifications',
  'clipboard-read',
]);

/**
 * What to do with a permission a page asks for. Everything Oriel has no prompt for is refused, new Chromium
 * permissions included: screen capture, HID, serial, USB, MIDI, idle detection, storage access and the rest.
 */
export function permissionVerdict(permission: string): PermissionVerdict {
  return ALLOWED.has(permission) ? 'allow' : ASKED.has(permission) ? 'ask' : 'deny';
}
