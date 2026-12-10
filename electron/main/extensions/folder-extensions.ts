/**
 * Extensions loaded from a folder: "Load from folder…" (the folder dialog, the checks, main's question, Oriel's
 * copy) and Remove (main's question, then the copy, the record and the data it kept). Pure: the dialogs, the store
 * and the records come in as deps.
 *
 * One instance serves every window. Nothing is written, ended, forgotten or deleted before the person's yes in a
 * box of the system's, and a loaded extension is kept off, with nothing granted. The folder's path stays here: no
 * answer, error or log holds it, and nothing of the disk's own error crosses to the window UI.
 */
import {
  LOADED_EXTENSIONS_MAX,
  type ExtensionLoadRefusal,
  type ExtensionLoadResult,
} from '@oriel/contract';
import type {
  CheckedFiles,
  FolderExtensions,
  FolderExtensionsDeps,
  FolderRead,
  InstalledStore,
  LoadAsk,
  PinnedFile,
} from './folder-types';
import { loadQuestion, removeQuestion } from './load-questions';

const refused = (reason: ExtensionLoadRefusal): ExtensionLoadResult => ({
  kind: 'refused',
  reason,
});

export function createFolderExtensions(deps: FolderExtensionsDeps): FolderExtensions {
  /** A load is under way, in any window: from the folder dialog until its answer. */
  let loading = false;
  /** The id of the extension whose load is under way, once its folder was read. */
  let loadingId: string | null = null;
  /** The ids whose removal the person said yes to and that is not over yet. */
  const removing = new Set<string>();

  const recordOf = (id: string) => deps.loaded().find((each) => each.id === id);

  /** The name its copy's manifest gives, or its id when the copy cannot say (damaged, or no store). */
  const nameOf = (id: string, pins: readonly PinnedFile[]): string => {
    try {
      return deps.store?.manifestOf(id, pins)?.name ?? id;
    } catch {
      return id;
    }
  };

  /** Reads the folder; a read that fails in a way of its own is a file that could not be read. */
  const read = (folder: string): Promise<FolderRead> =>
    Promise.resolve(folder)
      .then((path) => deps.readFolder(path))
      .catch(() => ({ ok: false, reason: 'files' }) as const);

  /** From the folder's checked files on: the checks against what is loaded, the question, the copy, the record. */
  const admit = async (
    checked: CheckedFiles,
    ask: LoadAsk,
    store: InstalledStore,
  ): Promise<ExtensionLoadResult> => {
    const { manifest } = checked;
    const { id, version } = manifest;
    if (deps.builtInIds().includes(id)) {
      return refused('built-in');
    }
    if (removing.has(id)) {
      // Its removal is under way: the two would race over its copy and its record.
      return refused('busy');
    }
    const loaded = deps.loaded();
    const previous = loaded.find((each) => each.id === id)?.version ?? null;
    if (previous === null && loaded.length >= LOADED_EXTENSIONS_MAX) {
      return refused('full');
    }
    if (!(await ask.confirm(loadQuestion(manifest, previous)))) {
      return { kind: 'cancelled' };
    }
    if (previous !== null) {
      // Its host goes before its files change.
      try {
        await deps.end(id);
      } catch {
        throw new Error('extensions:load: the extension it replaces could not be stopped');
      }
    }
    try {
      await store.add(checked);
    } catch {
      return refused('disk');
    }
    // Off, nothing granted, no switch and no site, whether new or replacing one: the grants were for other code.
    try {
      deps.keep({ id, version, files: checked.pins });
    } catch {
      // The copy stays without a record, and the next sweep takes it.
      return refused('disk');
    }
    if (previous !== null) {
      // While its files were written, its old record was still on, with its grants, and its host may have started
      // again from the old copy: end it now that the record is off. Ending none is at once.
      try {
        await deps.end(id);
      } catch {
        throw new Error('extensions:load: the extension it replaced could not be stopped');
      }
    }
    return { kind: 'loaded', id, replaced: previous !== null };
  };

  return {
    async load(ask) {
      if (loading) {
        return refused('busy');
      }
      const { store } = deps;
      if (store === null) {
        return refused('disk');
      }
      loading = true;
      try {
        const folder = await ask.pick();
        if (folder === null) {
          return { kind: 'cancelled' };
        }
        const result = await read(folder);
        if (!result.ok) {
          return refused(result.reason);
        }
        loadingId = result.checked.manifest.id;
        return await admit(result.checked, ask, store);
      } finally {
        loading = false;
        loadingId = null;
      }
    },

    async remove(id, ask) {
      const record = recordOf(id);
      if (record === undefined) {
        throw new Error('extensions:remove: only an extension loaded from a folder can be removed');
      }
      if (loadingId === id) {
        throw new Error('extensions:remove: it is being loaded');
      }
      if (!(await ask.confirm(removeQuestion(nameOf(id, record.files))))) {
        return;
      }
      // While the question was open, a load of the same id may have begun, or another removal of it.
      if (loadingId === id) {
        throw new Error('extensions:remove: it is being loaded');
      }
      if (removing.has(id) || recordOf(id) === undefined) {
        return;
      }
      removing.add(id);
      try {
        await deps.end(id);
        deps.forget(id);
        // `false`: something could not be deleted; the next sweep takes it.
        await deps.store?.remove(id);
        await deps.dropData(id);
      } catch {
        throw new Error('extensions:remove: it could not be removed whole');
      } finally {
        removing.delete(id);
      }
    },

    served(id) {
      const record = recordOf(id);
      return record === undefined || deps.store === null
        ? Promise.resolve(null)
        : deps.store.served(id, record.files);
    },

    manifestOf(id) {
      const record = recordOf(id);
      return record === undefined || deps.store === null
        ? null
        : deps.store.manifestOf(id, record.files);
    },

    sweep() {
      deps.store?.sweep(deps.loaded().map((each) => each.id));
    },
  };
}
