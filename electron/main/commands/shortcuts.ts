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

/** Answers a key press with the reserved command it stands for, if any. */
export function createReservedMatcher(
  platform: OrielPlatform,
): (input: KeyInput) => CommandId | undefined {
  return createKeyMatcher(
    COMMAND_IDS.filter((id) => commandSpec(id).reserved === true).map((id) => ({
      keys: commandKeys(id, platform),
      value: id,
    })),
    platform === 'mac' ? 'mac' : 'other',
  );
}
