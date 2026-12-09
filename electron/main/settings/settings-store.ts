import {
  DEFAULT_SETTINGS,
  sanitizeSettings,
  type Settings,
  settingsProblems,
} from '@oriel/contract';
import type { SettingsStore } from '../services';
import { createStore } from '../store';

export interface SettingsStoreDeps {
  /** What was saved last time, in whatever shape the file held. */
  readonly saved?: unknown;
  /** Called with the settings after every change, to save them. */
  readonly save?: (settings: Settings) => void;
}

/**
 * The settings, checked on the way in. A value read from disk that no longer passes the rules falls back to its
 * default one field at a time, so one bad field never costs the person the rest.
 */
export function createSettingsStore(deps: SettingsStoreDeps = {}): SettingsStore {
  const loaded = sanitizeSettings(deps.saved);
  const problems = settingsProblems(loaded);
  const store = createStore<Settings>(
    Object.keys(problems).length
      ? { ...loaded, ...pick(DEFAULT_SETTINGS, Object.keys(problems)) }
      : loaded,
  );

  function replace(next: Settings): Settings {
    store.set(next);
    // A listener may change the settings in answer to a change: a chosen model that this computer does not
    // have is set back so. What stands then is what the caller is told, and that change has saved it already.
    const now = store.get();
    if (now === next) {
      deps.save?.(next);
    }
    return now;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    set(patch) {
      const next = sanitizeSettings({ ...store.get(), ...patch }, store.get());
      const found = Object.values(settingsProblems(next));
      if (found.length) {
        throw new Error(`Settings were not saved. ${found.join(' ')}`);
      }
      return replace(next);
    },
    reset: () => replace(DEFAULT_SETTINGS),
  };
}

function pick(settings: Settings, names: readonly string[]): Partial<Settings> {
  return Object.fromEntries(Object.entries(settings).filter(([name]) => names.includes(name)));
}
