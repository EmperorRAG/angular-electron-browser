/**
 * The page script's text, as the build wrote it beside main.js (`PAGE_SCRIPT_PATH`), for `probe` to send. It is
 * Oriel's own file, inside the archive in a package. It is read the first time it is wanted, and only once: a
 * file that cannot be read is not tried again, and no page is probed in this run.
 *
 * It imports no Electron.
 */
import { readFile } from 'node:fs/promises';

import { PAGE_SCRIPT_PATH } from '../paths';

export interface PageSourceDeps {
  readonly file: string;
  readonly read: (file: string) => Promise<string>;
}

const FROM_DISK: PageSourceDeps = {
  file: PAGE_SCRIPT_PATH,
  read: (file) => readFile(file, 'utf8'),
};

/** A function that answers the script's text, or `null` when it could not be read; the file is read once. */
export function createPageSource(deps: PageSourceDeps = FROM_DISK): () => Promise<string | null> {
  let text: Promise<string | null> | null = null;
  return () => {
    text ??= Promise.resolve()
      .then(() => deps.read(deps.file))
      .then(
        (read) => read,
        () => null,
      );
    return text;
  };
}
