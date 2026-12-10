/**
 * What a window shows of extensions (the `extensions` slice), and whether that window may change them: never
 * from a private one, nor from one an extension controls. Pure: the window and its requests both read it.
 */
import type { ControlState, ExtensionItem, ExtensionsState } from '@oriel/contract';

export function extensionsOf(
  items: readonly ExtensionItem[],
  isPrivate: boolean,
  control: ControlState,
): ExtensionsState {
  return {
    items,
    locked: isPrivate ? 'private' : control.window !== null ? 'controlled' : null,
  };
}
