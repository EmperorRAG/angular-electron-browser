import { describe, expect, it } from 'vitest';
import type { AiStatus } from '@oriel/contract';
import { type AiParts, aiStateOf, type EngineState, type FileState, NO_FILE } from './ai-state';
import type { AddedModel, CatalogueModel, KnownModel, ShippedModel } from './catalogue';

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
const SHIPPED: ShippedModel = { ...SHIPPED_FIELDS, id: 'fieldwork-shipped' };

const OTHER: CatalogueModel = {
  ...MODEL,
  id: 'fieldwork-other',
  name: 'Fieldwork Other',
  file: 'fieldwork-other.gguf',
  sizeBytes: 5000,
  pick: 'chosen',
  note: 'A changed copy of Fieldwork Small. Made by somebody else.',
};

/** A model from a file the person added. */
const ADDED: AddedModel = {
  id: 'own-0123abcd',
  name: 'my-model.gguf',
  sizeBytes: 1000,
  format: 'chatml',
  contextTokens: 4096,
  origin: 'added',
};

/** One model, picked by Oriel and so in use, with nothing on the disk unless a test says otherwise. */
const parts = (change: Partial<AiParts> = {}): AiParts => ({
  models: [{ model: MODEL, file: NO_FILE }],
  chosen: null,
  picked: 'fieldwork-small',
  engine: 'ok',
  canAdd: false,
  ...change,
});

/** Where the one model stands that is in use, for a file and an engine. */
const says = (file: FileState, engine: EngineState = 'ok', model: KnownModel = MODEL): AiStatus => {
  const state = aiStateOf(parts({ models: [{ model, file }], picked: model.id, engine }));
  const only = state.models[0];
  if (!only) {
    throw new Error('the slice lists no model');
  }
  return only.status;
};

describe('aiStateOf', () => {
  it('lists no model for a computer that has room for none, whatever else is said', () => {
    expect(aiStateOf(parts({ models: [], picked: null }))).toEqual({
      models: [],
      chosen: null,
      picked: null,
      active: null,
      canAdd: false,
    });
    expect(
      aiStateOf(
        parts({
          models: [],
          chosen: 'fieldwork-small',
          picked: 'fieldwork-small',
          engine: 'stopped',
        }),
      ),
    ).toEqual({ models: [], chosen: null, picked: null, active: null, canAdd: false });
  });

  it('describes each model, in the order it was given them: where its file comes from and what to know of it', () => {
    const state = aiStateOf(
      parts({
        models: [
          { model: SHIPPED, file: { kind: 'ready' } },
          { model: OTHER, file: NO_FILE },
          { model: MODEL, file: { kind: 'checking' } },
        ],
        picked: 'fieldwork-shipped',
      }),
    );
    expect(state.models).toEqual([
      {
        model: {
          id: 'fieldwork-shipped',
          name: 'Fieldwork Small',
          publisher: 'Fieldwork',
          licence: 'Apache License 2.0',
          sizeBytes: 1000,
          origin: 'shipped',
          source: null,
          note: null,
        },
        status: { kind: 'ready' },
      },
      {
        model: {
          id: 'fieldwork-other',
          name: 'Fieldwork Other',
          publisher: 'Fieldwork',
          licence: 'Apache License 2.0',
          sizeBytes: 5000,
          origin: 'fetched',
          source: 'models.example',
          note: 'A changed copy of Fieldwork Small. Made by somebody else.',
        },
        status: { kind: 'absent' },
      },
      {
        model: {
          id: 'fieldwork-small',
          name: 'Fieldwork Small',
          publisher: 'Fieldwork',
          licence: 'Apache License 2.0',
          sizeBytes: 1000,
          origin: 'fetched',
          source: 'models.example',
          note: null,
        },
        status: { kind: 'checking' },
      },
    ]);
  });

  it('says which model the person chose, which Oriel picks, and which of the two is in use', () => {
    const models = [
      { model: OTHER, file: NO_FILE },
      { model: MODEL, file: NO_FILE },
    ];
    expect(aiStateOf(parts({ models }))).toMatchObject({
      chosen: null,
      picked: 'fieldwork-small',
      active: 'fieldwork-small',
    });
    expect(aiStateOf(parts({ models, chosen: 'fieldwork-other' }))).toMatchObject({
      chosen: 'fieldwork-other',
      picked: 'fieldwork-small',
      active: 'fieldwork-other',
    });
    // Nothing that Oriel may pick, and no choice: no model is in use.
    expect(
      aiStateOf(parts({ models: [{ model: OTHER, file: NO_FILE }], picked: null })),
    ).toMatchObject({
      chosen: null,
      picked: null,
      active: null,
    });
    expect(
      aiStateOf(
        parts({
          models: [{ model: OTHER, file: NO_FILE }],
          chosen: 'fieldwork-other',
          picked: null,
        }),
      ),
    ).toMatchObject({ chosen: 'fieldwork-other', picked: null, active: 'fieldwork-other' });
  });

  it('never points at a model it does not list', () => {
    expect(aiStateOf(parts({ chosen: 'fieldwork-gone' }))).toMatchObject({
      chosen: null,
      picked: 'fieldwork-small',
      active: 'fieldwork-small',
    });
    expect(aiStateOf(parts({ chosen: 'fieldwork-gone', picked: 'fieldwork-lost' }))).toMatchObject({
      chosen: null,
      picked: null,
      active: null,
    });
    expect(aiStateOf(parts({ chosen: '', picked: '' }))).toMatchObject({
      chosen: null,
      picked: null,
      active: null,
    });
  });

  it('says whether a file of the person’s own can be added, as it was told', () => {
    expect(aiStateOf(parts()).canAdd).toBe(false);
    expect(aiStateOf(parts({ canAdd: true })).canAdd).toBe(true);
    expect(aiStateOf(parts({ models: [], picked: null, canAdd: true })).canAdd).toBe(true);
  });

  it('tells what is on the disk', () => {
    const cases: readonly [FileState, unknown][] = [
      [{ kind: 'absent' }, { kind: 'absent' }],
      [
        { kind: 'waiting', receivedBytes: 400 },
        { kind: 'waiting', receivedBytes: 400 },
      ],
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
      expect(says(file), file.kind).toEqual(status);
    }
  });

  it('never counts fewer bytes than none or more than the whole file', () => {
    const received = (receivedBytes: number): unknown =>
      says({ kind: 'downloading', receivedBytes });
    expect(received(-5)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(received(1001)).toEqual({ kind: 'downloading', receivedBytes: 1000 });
    expect(received(12.9)).toEqual({ kind: 'downloading', receivedBytes: 12 });
    expect(received(Number.NaN)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(received(Number.POSITIVE_INFINITY)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(says({ kind: 'failed', reason: 'space', receivedBytes: 5000 })).toEqual({
      kind: 'failed',
      reason: 'space',
      receivedBytes: 1000,
    });
    expect(says({ kind: 'waiting', receivedBytes: 5000 })).toEqual({
      kind: 'waiting',
      receivedBytes: 1000,
    });
    expect(says({ kind: 'partial', receivedBytes: -1 })).toEqual({
      kind: 'partial',
      receivedBytes: 0,
    });
    // Each model's bytes are held to its own size.
    const state = aiStateOf(
      parts({
        models: [
          { model: OTHER, file: { kind: 'downloading', receivedBytes: 4000 } },
          { model: MODEL, file: { kind: 'downloading', receivedBytes: 4000 } },
        ],
      }),
    );
    expect(state.models.map(({ status }) => status)).toEqual([
      { kind: 'downloading', receivedBytes: 4000 },
      { kind: 'downloading', receivedBytes: 1000 },
    ]);
  });

  it('says that the model stopped only when its file is ready', () => {
    expect(says({ kind: 'ready' }, 'stopped')).toEqual({ kind: 'stopped' });
    // Without the file there is nothing that could have stopped: the file's own news stands.
    expect(says(NO_FILE, 'stopped')).toEqual({ kind: 'absent' });
    expect(says({ kind: 'downloading', receivedBytes: 1 }, 'stopped')).toEqual({
      kind: 'downloading',
      receivedBytes: 1,
    });
    expect(says({ kind: 'waiting', receivedBytes: 1 }, 'stopped')).toEqual({
      kind: 'waiting',
      receivedBytes: 1,
    });
  });

  it('says that the engine stopped of the model in use alone: it runs no other', () => {
    const models = [
      { model: OTHER, file: { kind: 'ready' } as const },
      { model: MODEL, file: { kind: 'ready' } as const },
    ];
    const kinds = (change: Partial<AiParts>): string[] =>
      aiStateOf(parts({ models, engine: 'stopped', ...change })).models.map(
        ({ status }) => status.kind,
      );
    expect(kinds({})).toEqual(['ready', 'stopped']);
    expect(kinds({ chosen: 'fieldwork-other' })).toEqual(['stopped', 'ready']);
    // No model is in use: none has stopped.
    expect(kinds({ picked: null })).toEqual(['ready', 'ready']);
  });

  it('says of a model that came with Oriel only what can be true of a file nobody fetches', () => {
    const shipped = (file: FileState, engine: EngineState = 'ok'): unknown =>
      says(file, engine, SHIPPED);
    expect(shipped({ kind: 'checking' })).toEqual({ kind: 'checking' });
    expect(shipped({ kind: 'ready' })).toEqual({ kind: 'ready' });
    expect(shipped({ kind: 'ready' }, 'stopped')).toEqual({ kind: 'stopped' });
    // Not the file the package listed, unreadable, or nothing to look after it: the model does not work, and
    // no download is spoken of.
    expect(shipped({ kind: 'failed', reason: 'mismatch', receivedBytes: 0 })).toEqual({
      kind: 'stopped',
    });
    expect(shipped({ kind: 'failed', reason: 'disk', receivedBytes: 0 })).toEqual({
      kind: 'stopped',
    });
    expect(shipped(NO_FILE)).toEqual({ kind: 'stopped' });
    expect(shipped({ kind: 'failed', reason: 'mismatch', receivedBytes: 0 }, 'unusable')).toEqual({
      kind: 'unusable',
    });
    // That holds while another model is in use as well: its file is what stopped it, not the engine.
    const state = aiStateOf(
      parts({
        models: [
          { model: SHIPPED, file: { kind: 'failed', reason: 'mismatch', receivedBytes: 0 } },
          { model: MODEL, file: { kind: 'ready' } },
        ],
        chosen: 'fieldwork-small',
        picked: 'fieldwork-shipped',
      }),
    );
    expect(state.models.map(({ status }) => status.kind)).toEqual(['stopped', 'ready']);
  });

  it('tells how far the copy of a file the person added has got, within the file’s size', () => {
    const copied = (receivedBytes: number): unknown =>
      says({ kind: 'copying', receivedBytes }, 'ok', ADDED);
    expect(copied(400)).toEqual({ kind: 'copying', receivedBytes: 400 });
    expect(copied(1000)).toEqual({ kind: 'copying', receivedBytes: 1000 });
    expect(copied(-1)).toEqual({ kind: 'copying', receivedBytes: 0 });
    expect(copied(1001)).toEqual({ kind: 'copying', receivedBytes: 1000 });
    expect(copied(12.9)).toEqual({ kind: 'copying', receivedBytes: 12 });
    expect(copied(Number.NaN)).toEqual({ kind: 'copying', receivedBytes: 0 });
    // An engine that stopped says nothing of a file that is not there yet.
    expect(says({ kind: 'copying', receivedBytes: 400 }, 'stopped', ADDED)).toEqual({
      kind: 'copying',
      receivedBytes: 400,
    });
  });

  it('says of a file the person added what is true of its copy, and never takes it for one that came with Oriel', () => {
    const added = (file: FileState, engine: EngineState = 'ok'): unknown =>
      says(file, engine, ADDED);
    expect(added({ kind: 'checking' })).toEqual({ kind: 'checking' });
    expect(added({ kind: 'ready' })).toEqual({ kind: 'ready' });
    expect(added({ kind: 'ready' }, 'stopped')).toEqual({ kind: 'stopped' });
    // Its copy can be gone, and adding it can fail: both are said as they are, where a file that came with
    // Oriel would only be said to have stopped.
    expect(added(NO_FILE)).toEqual({ kind: 'absent' });
    for (const reason of ['space', 'disk', 'mismatch'] as const) {
      expect(added({ kind: 'failed', reason, receivedBytes: 400 }), reason).toEqual({
        kind: 'failed',
        reason,
        receivedBytes: 400,
      });
    }
    expect(added({ kind: 'copying', receivedBytes: 400 }, 'unusable')).toEqual({
      kind: 'unusable',
    });
    expect(added({ kind: 'ready' }, 'unusable')).toEqual({ kind: 'unusable' });
    // Listed after the models Oriel offers, described as a file that was added, and in use only when chosen.
    const models = [
      { model: MODEL, file: { kind: 'ready' } as const },
      { model: ADDED, file: { kind: 'ready' } as const },
    ];
    const state = aiStateOf(parts({ models, engine: 'stopped' }));
    expect(state.models.map(({ model }) => model.origin)).toEqual(['fetched', 'added']);
    expect(state.models.map(({ status }) => status.kind)).toEqual(['stopped', 'ready']);
    expect(state.active).toBe('fieldwork-small');
    const chosen = aiStateOf(parts({ models, engine: 'stopped', chosen: 'own-0123abcd' }));
    expect(chosen.models.map(({ status }) => status.kind)).toEqual(['ready', 'stopped']);
    expect(chosen).toMatchObject({
      chosen: 'own-0123abcd',
      picked: 'fieldwork-small',
      active: 'own-0123abcd',
    });
  });

  it('says first that the engine cannot run here, of every model, before anything is fetched for it', () => {
    const files: readonly FileState[] = [
      { kind: 'absent' },
      { kind: 'waiting', receivedBytes: 400 },
      { kind: 'downloading', receivedBytes: 400 },
      { kind: 'partial', receivedBytes: 400 },
      { kind: 'failed', reason: 'gone', receivedBytes: 0 },
      { kind: 'checking' },
      { kind: 'ready' },
    ];
    for (const file of files) {
      expect(says(file, 'unusable'), file.kind).toEqual({ kind: 'unusable' });
    }
    const state = aiStateOf(
      parts({
        models: [
          { model: OTHER, file: { kind: 'ready' } },
          { model: MODEL, file: NO_FILE },
          { model: SHIPPED, file: { kind: 'checking' } },
        ],
        engine: 'unusable',
      }),
    );
    expect(state.models.map(({ status }) => status.kind)).toEqual([
      'unusable',
      'unusable',
      'unusable',
    ]);
  });
});
