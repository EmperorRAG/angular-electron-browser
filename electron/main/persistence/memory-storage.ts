import type { JsonFile, Storage } from '../services';

/**
 * Storage that forgets everything when the browser quits. Tests use it, and so does the browser itself when it
 * has no folder to write to.
 */
export function createMemoryStorage(initial: Readonly<Record<string, unknown>> = {}): Storage {
  const values = new Map<string, unknown>(Object.entries(initial));
  const files = new Map<string, JsonFile>();
  return {
    folder: null,
    file(name) {
      let file = files.get(name);
      if (!file) {
        file = {
          read: () => values.get(name),
          write(value) {
            values.set(name, value);
          },
        };
        files.set(name, file);
      }
      return file;
    },
    flush: () => Promise.resolve(),
    remove(name) {
      values.delete(name);
      return Promise.resolve();
    },
  };
}
