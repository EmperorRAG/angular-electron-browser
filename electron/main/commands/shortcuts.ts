/**
 * The shortcuts a page may not take. They are matched before the page sees the key (`before-input-event`), so
 * a page that swallows every key press still cannot stop someone opening a tab, closing one, reaching the
 * address bar, leaving the page with F6 or leaving the browser. Pure: it reads the key press it is given and
 * the command table.
 */
import {
  COMMAND_IDS,
  type CommandId,
  commandKeys,
  commandSpec,
  type OrielPlatform,
} from '@oriel/contract';
import { createKeyMatcher, type KeyInput } from './key-match';

/**
 * Answers a key press with the reserved command it stands for, if any.
 *
 * The press is matched against the whole table, not against the reserved commands alone: a press that is
 * another command's is no reserved one's, wherever its key sits. Dvorak has the comma where a US keyboard has
 * W, and `Mod+,` opens the settings there: read against the reserved commands alone, it had no binding for
 * what it typed, fell back on the position of its key and closed the tab.
 */
export function createReservedMatcher(
  platform: OrielPlatform,
): (input: KeyInput) => CommandId | undefined {
  const match = createKeyMatcher(
    COMMAND_IDS.map((id) => ({ keys: commandKeys(id, platform), value: id })),
    platform === 'mac' ? 'mac' : 'other',
  );
  return (input) => {
    const id = match(input);
    return id !== undefined && commandSpec(id).reserved === true ? id : undefined;
  };
}
