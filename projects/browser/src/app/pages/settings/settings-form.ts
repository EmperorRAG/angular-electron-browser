import { debounce, hidden, schema, validate } from '@angular/forms/signals';
import {
  sanitizeSettings,
  SETTING_NAMES,
  type SettingName,
  type Settings,
  settingsProblems,
} from '@oriel/contract';

type Writable<T> = { -readonly [K in keyof T]: T[K] };

function copy<K extends SettingName>(
  to: Partial<Writable<Settings>>,
  from: Settings,
  name: K,
): void {
  to[name] = from[name];
}

/**
 * What the main process would refuse in these settings, in its own words. It tidies a value before it checks
 * it (`sanitizeSettings`, then `settingsProblems`), so the page does the same and the two cannot disagree.
 */
export function problemsOf(settings: Settings): ReturnType<typeof settingsProblems> {
  return settingsProblems(sanitizeSettings(settings, settings));
}

/** The rules of the settings form. Every problem and its words come from the contract. */
export const SETTINGS_SCHEMA = schema<Settings>((path) => {
  // Text reaches the form's model when the person leaves the field or presses Enter, never while they type.
  debounce(path.homepage, 'blur');
  debounce(path.customSearchUrl, 'blur');
  hidden(path.customSearchUrl, { when: ({ valueOf }) => valueOf(path.searchEngine) !== 'custom' });
  for (const name of ['homepage', 'customSearchUrl'] as const) {
    validate(path[name], ({ valueOf }) => {
      const message = problemsOf(valueOf(path))[name];
      return message ? { kind: 'settings', message } : undefined;
    });
  }
});

/**
 * The form's copy of the settings once the main process has published `saved`: every field follows the main
 * process, except the ones in `mine`, which stay as `draft` has them. Those hold something the person has not
 * saved: text they are typing or that has a problem, a choice on its way to the main process or refused by it.
 */
export function followSaved(
  saved: Settings,
  draft: Settings | undefined,
  mine: ReadonlySet<SettingName>,
): Settings {
  if (!draft || mine.size === 0) {
    return saved;
  }
  const next: Writable<Settings> = { ...saved };
  for (const name of mine) {
    copy(next, draft, name);
  }
  return next;
}

/**
 * What to send the main process so that `name` is saved as `draft` has it, or `null` when there is nothing to
 * send: the value is saved already, or it is Custom without an address that works.
 */
export function changesFor(
  name: SettingName,
  draft: Settings,
  saved: Settings,
): Partial<Settings> | null {
  const changes: Partial<Writable<Settings>> = {};
  const custom = draft.searchEngine === 'custom';
  if (name === 'customSearchUrl' || (name === 'searchEngine' && custom)) {
    // Custom and its address are saved together, and only together: the main process refuses Custom without
    // an address that works, and the address means nothing to another search engine.
    if (!custom || problemsOf(draft).customSearchUrl) {
      return null;
    }
    copy(changes, draft, 'searchEngine');
    copy(changes, draft, 'customSearchUrl');
  } else {
    copy(changes, draft, name);
  }
  return SETTING_NAMES.some((each) => each in changes && changes[each] !== saved[each])
    ? changes
    : null;
}

/**
 * `draft` with the values the main process saved in answer to `sent` (it trims text, for one). A field the
 * person has changed since it was sent stays as they left it.
 */
export function adopt(draft: Settings, sent: Partial<Settings>, saved: Settings): Settings {
  const next: Writable<Settings> = { ...draft };
  for (const name of SETTING_NAMES) {
    if (name in sent && draft[name] === sent[name]) {
      copy(next, saved, name);
    }
  }
  return next;
}

/**
 * The words of a refused save. Over IPC, Electron puts "Error invoking remote method '…': Error: " in front of
 * what the main process said; people get only the main process's own words.
 */
export function saveProblem(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  const words = text.replace(/^Error invoking remote method '[^']*': /, '').replace(/^Error: /, '');
  return words || 'Settings were not saved. Try again.';
}
