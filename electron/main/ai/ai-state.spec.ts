import { describe, expect, it } from 'vitest';
import { type AiParts, aiStateOf, type FileState, NO_FILE } from './ai-state';
import type { CatalogueModel, ShippedModel } from './catalogue';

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

/** The same model as one that came with Oriel. */
const { url: _fetched, ...SHIPPED_FIELDS } = MODEL;
const SHIPPED: ShippedModel = SHIPPED_FIELDS;

const parts = (change: Partial<AiParts> = {}): AiParts => ({
  model: MODEL,
  file: NO_FILE,
  engine: 'ok',
  ...change,
});

describe('aiStateOf', () => {
  it('offers no model to a computer that has room for none, whatever else is said', () => {
    expect(aiStateOf(parts({ model: null }))).toEqual({ model: null, status: { kind: 'absent' } });
    expect(aiStateOf(parts({ model: null, file: { kind: 'ready' }, engine: 'stopped' }))).toEqual({
      model: null,
      status: { kind: 'absent' },
    });
  });

  it('describes the model and where its file comes from', () => {
    expect(aiStateOf(parts()).model).toEqual({
      id: 'fieldwork-small',
      name: 'Fieldwork Small',
      publisher: 'Fieldwork',
      licence: 'Apache License 2.0',
      sizeBytes: 1000,
      source: 'models.example',
    });
    expect(aiStateOf(parts({ model: SHIPPED })).model?.source).toBeNull();
  });

  it('tells what is on the disk', () => {
    const cases: readonly [FileState, unknown][] = [
      [{ kind: 'absent' }, { kind: 'absent' }],
      [
        { kind: 'downloading', receivedBytes: 400 },
        { kind: 'downloading', receivedBytes: 400 },
      ],
      [
        { kind: 'partial', receivedBytes: 400 },
        { kind: 'partial', receivedBytes: 400 },
      ],
      [
        { kind: 'failed', reason: 'network', receivedBytes: 400 },
        { kind: 'failed', reason: 'network', receivedBytes: 400 },
      ],
      [{ kind: 'checking' }, { kind: 'checking' }],
      [{ kind: 'ready' }, { kind: 'ready' }],
    ];
    for (const [file, status] of cases) {
      expect(aiStateOf(parts({ file })).status, file.kind).toEqual(status);
    }
  });

  it('never counts fewer bytes than none or more than the whole file', () => {
    const received = (receivedBytes: number): unknown =>
      aiStateOf(parts({ file: { kind: 'downloading', receivedBytes } })).status;
    expect(received(-5)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(received(1001)).toEqual({ kind: 'downloading', receivedBytes: 1000 });
    expect(received(12.9)).toEqual({ kind: 'downloading', receivedBytes: 12 });
    expect(received(Number.NaN)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(received(Number.POSITIVE_INFINITY)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(
      aiStateOf(parts({ file: { kind: 'failed', reason: 'space', receivedBytes: 5000 } })).status,
    ).toEqual({ kind: 'failed', reason: 'space', receivedBytes: 1000 });
  });

  it('says that the model stopped only when its file is ready', () => {
    expect(aiStateOf(parts({ file: { kind: 'ready' }, engine: 'stopped' })).status).toEqual({
      kind: 'stopped',
    });
    // Without the file there is nothing that could have stopped: the file's own news stands.
    expect(aiStateOf(parts({ engine: 'stopped' })).status).toEqual({ kind: 'absent' });
    expect(
      aiStateOf(parts({ file: { kind: 'downloading', receivedBytes: 1 }, engine: 'stopped' }))
        .status,
    ).toEqual({ kind: 'downloading', receivedBytes: 1 });
  });

  it('says of a model that came with Oriel only what can be true of a file nobody fetches', () => {
    const says = (file: FileState, engine: AiParts['engine'] = 'ok'): unknown =>
      aiStateOf(parts({ model: SHIPPED, file, engine })).status;
    expect(says({ kind: 'checking' })).toEqual({ kind: 'checking' });
    expect(says({ kind: 'ready' })).toEqual({ kind: 'ready' });
    expect(says({ kind: 'ready' }, 'stopped')).toEqual({ kind: 'stopped' });
    // Not the file the package listed, unreadable, or nothing to look after it: the model does not work, and
    // no download is spoken of.
    expect(says({ kind: 'failed', reason: 'mismatch', receivedBytes: 0 })).toEqual({
      kind: 'stopped',
    });
    expect(says({ kind: 'failed', reason: 'disk', receivedBytes: 0 })).toEqual({ kind: 'stopped' });
    expect(says(NO_FILE)).toEqual({ kind: 'stopped' });
    expect(says({ kind: 'failed', reason: 'mismatch', receivedBytes: 0 }, 'unusable')).toEqual({
      kind: 'unusable',
    });
  });

  it('says first that the engine cannot run here, before anything is fetched for it', () => {
    const files: readonly FileState[] = [
      { kind: 'absent' },
      { kind: 'downloading', receivedBytes: 400 },
      { kind: 'partial', receivedBytes: 400 },
      { kind: 'failed', reason: 'gone', receivedBytes: 0 },
      { kind: 'checking' },
      { kind: 'ready' },
    ];
    for (const file of files) {
      expect(aiStateOf(parts({ file, engine: 'unusable' })).status, file.kind).toEqual({
        kind: 'unusable',
      });
    }
  });
});
