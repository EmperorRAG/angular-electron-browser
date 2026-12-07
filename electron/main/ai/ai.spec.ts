import { describe, expect, it } from 'vitest';
import { createStore } from '../store';
import { createAi } from './ai';
import type { FileState } from './ai-state';
import type { CatalogueModel } from './catalogue';
import type { ModelStore } from './model-store';

const MODEL: CatalogueModel = {
  id: 'fieldwork-small',
  name: 'Fieldwork Small',
  publisher: 'Fieldwork',
  licence: 'Apache License 2.0',
  file: 'fieldwork-small.gguf',
  sizeBytes: 1000,
  sha256: 'a'.repeat(64),
  url: 'https://models.example/fieldwork-small.gguf',
  minMemoryBytes: 2000,
  format: 'gemma4',
  contextTokens: 2048,
};

/** A store of the file that notes what it was asked. */
function fakeFiles(initial: FileState = { kind: 'absent' }) {
  const state = createStore<FileState>(initial);
  const asked: string[] = [];
  const made: CatalogueModel[] = [];
  const make = (model: CatalogueModel): ModelStore => {
    made.push(model);
    return {
      model,
      get: state.get,
      subscribe: state.subscribe,
      download: () => asked.push('download'),
      cancel: () => asked.push('cancel'),
      remove: () => asked.push('remove'),
      path: () => null,
      confirm: () => Promise.resolve(false),
      close: () => asked.push('close'),
    };
  };
  return { state, asked, made, make };
}

describe('createAi', () => {
  it('keeps the file of the model the computer is offered, and says where it stands', () => {
    const files = fakeFiles({ kind: 'partial', receivedBytes: 300 });
    const ai = createAi({ totalMemory: 4000, catalogue: [MODEL], files: files.make });
    expect(files.made).toEqual([MODEL]);
    expect(ai.get().status).toEqual({ kind: 'partial', receivedBytes: 300 });
    const told: unknown[] = [];
    ai.subscribe((value) => told.push(value.status));
    files.state.set({ kind: 'downloading', receivedBytes: 500 });
    files.state.set({ kind: 'ready' });
    expect(told).toEqual([{ kind: 'downloading', receivedBytes: 500 }, { kind: 'ready' }]);
    expect(ai.get().model?.id).toBe('fieldwork-small');
  });

  it('passes the person’s requests to the file, and stops it when the browser quits', () => {
    const files = fakeFiles();
    const ai = createAi({ totalMemory: 4000, catalogue: [MODEL], files: files.make });
    ai.download();
    ai.cancel();
    ai.remove();
    ai.close();
    expect(files.asked).toEqual(['download', 'cancel', 'remove', 'close']);
  });

  it('keeps no file for a computer offered no model', () => {
    const files = fakeFiles();
    const ai = createAi({ totalMemory: 1000, catalogue: [MODEL], files: files.make });
    expect(files.made).toEqual([]);
    expect(ai.get()).toEqual({ model: null, status: { kind: 'absent' } });
    ai.download();
    ai.close();
    expect(files.asked).toEqual([]);
  });

  it('stays absent with nowhere to keep the file', () => {
    const ai = createAi({ totalMemory: 4000, catalogue: [MODEL], files: null });
    expect(ai.get().status).toEqual({ kind: 'absent' });
    ai.download();
    expect(ai.get().status).toEqual({ kind: 'absent' });
  });

  it('starts without a model file when its store cannot be made', () => {
    const ai = createAi({
      totalMemory: 4000,
      catalogue: [MODEL],
      files: () => {
        throw new Error('no place');
      },
    });
    expect(ai.get().status).toEqual({ kind: 'absent' });
    expect(() => ai.download()).not.toThrow();
  });
});
