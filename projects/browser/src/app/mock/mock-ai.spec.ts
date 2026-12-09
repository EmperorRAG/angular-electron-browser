import { TestBed } from '@angular/core/testing';
import {
  AI_MAX_ADDED,
  type AiModel,
  type AiStatus,
  DEFAULT_SETTINGS,
  isAiModelId,
} from '@oriel/contract';
import { BrowserState } from '../state/browser-state';
import { createMockBridge, MOCK_MODEL, mockAi, type MockBridge } from './mock-bridge';

const ID = MOCK_MODEL.id;
/** A second model this computer is offered, smaller than the first. */
const SMALL: AiModel = { ...MOCK_MODEL, id: 'gemma-4-e2b', name: 'Gemma 4 E2B' };
/** One that came with Oriel. */
const SHIPPED: AiModel = { ...MOCK_MODEL, id: 'shipped', origin: 'shipped', source: null };

function mockWith(status: AiStatus, model: AiModel | null = MOCK_MODEL): MockBridge {
  return createMockBridge({ slices: { ai: mockAi(status, model) } });
}

/** A computer that is offered several models, each where the test says. Oriel picks the first. */
function mockOf(...models: readonly (readonly [AiModel, AiStatus])[]): MockBridge {
  return createMockBridge({
    slices: {
      ai: {
        ...mockAi({ kind: 'absent' }, models[0]?.[0] ?? null),
        models: models.map(([model, status]) => ({ model, status })),
      },
    },
  });
}

/** Where a model of the mock stands. */
const standing = (mock: MockBridge, id: string = ID): AiStatus | undefined =>
  mock.slice('ai').models.find((each) => each.model.id === id)?.status;

describe('the mock bridge and the model on this computer', () => {
  it('offers one model, which Oriel picks, with nothing of it on the disk', () => {
    expect(createMockBridge().slice('ai')).toEqual({
      models: [{ model: MOCK_MODEL, status: { kind: 'absent' } }],
      chosen: null,
      picked: ID,
      active: ID,
      canAdd: false,
    });
  });

  it('describes a computer that is offered no model', () => {
    expect(mockAi({ kind: 'absent' }, null)).toEqual({
      models: [],
      chosen: null,
      picked: null,
      active: null,
      canAdd: false,
    });
  });

  it('starts a download, stops it with what has arrived, and goes on from there', async () => {
    const mock = createMockBridge();

    await mock.invoke('ai:download', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'downloading', receivedBytes: 0 });

    mock.set('ai', mockAi({ kind: 'downloading', receivedBytes: 2_000 }));
    await mock.invoke('ai:cancel', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'partial', receivedBytes: 2_000 });

    await mock.invoke('ai:download', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'downloading', receivedBytes: 2_000 });
  });

  it('leaves nothing behind when a download is stopped before anything arrived', async () => {
    const mock = createMockBridge();
    await mock.invoke('ai:download', { id: ID });
    await mock.invoke('ai:cancel', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'absent' });
  });

  it('tries a failed download again from what was kept', async () => {
    const mock = mockWith({ kind: 'failed', reason: 'network', receivedBytes: 700 });
    await mock.invoke('ai:download', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'downloading', receivedBytes: 700 });
  });

  it('starts no download where there is nothing to fetch', async () => {
    const settled: readonly AiStatus[] = [
      { kind: 'waiting', receivedBytes: 5 },
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'copying', receivedBytes: 5 },
      { kind: 'checking' },
      { kind: 'ready' },
      { kind: 'stopped' },
      { kind: 'unusable' },
    ];
    for (const status of settled) {
      const mock = mockWith(status);
      await mock.invoke('ai:download', { id: ID });
      expect(standing(mock), status.kind).toEqual(status);
    }
    const none = mockWith({ kind: 'absent' }, null);
    await none.invoke('ai:download', { id: ID });
    expect(none.slice('ai')).toEqual(mockAi({ kind: 'absent' }, null));
  });

  it('cancels only a download that is under way, or waits to be', async () => {
    const mock = mockWith({ kind: 'ready' });
    await mock.invoke('ai:cancel', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'ready' });
  });

  it('removes the file, or what has arrived of it', async () => {
    const onDisk: readonly AiStatus[] = [
      { kind: 'waiting', receivedBytes: 5 },
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'partial', receivedBytes: 5 },
      { kind: 'failed', reason: 'space', receivedBytes: 5 },
      { kind: 'checking' },
      { kind: 'ready' },
      { kind: 'stopped' },
    ];
    for (const status of onDisk) {
      const mock = mockWith(status);
      await mock.invoke('ai:remove', { id: ID });
      expect(standing(mock), status.kind).toEqual({ kind: 'absent' });
    }
  });

  it('leaves a model that came with Oriel where it is', async () => {
    const mock = mockWith({ kind: 'ready' }, SHIPPED);
    await mock.invoke('ai:remove', { id: SHIPPED.id });
    expect(standing(mock, SHIPPED.id)).toEqual({ kind: 'ready' });
  });

  it('starts the model again only after it stopped', async () => {
    const stopped = mockWith({ kind: 'stopped' });
    await stopped.invoke('ai:restart', { id: ID });
    expect(standing(stopped)).toEqual({ kind: 'ready' });

    const absent = mockWith({ kind: 'absent' });
    await absent.invoke('ai:restart', { id: ID });
    expect(standing(absent)).toEqual({ kind: 'absent' });
  });

  it('does nothing for a request that names no model of this computer', async () => {
    const mock = mockWith({ kind: 'partial', receivedBytes: 5 });
    const before = mock.slice('ai');
    for (const channel of ['ai:download', 'ai:cancel', 'ai:remove', 'ai:restart'] as const) {
      await mock.invoke(channel, { id: 'no-such-model' });
    }
    expect(mock.slice('ai')).toBe(before);
  });

  it('refuses a request that names no model at all, or carries anything else, as the main process does', async () => {
    const mock = createMockBridge();
    const sent = mock.invoke as (channel: string, arg?: unknown) => Promise<unknown>;
    for (const channel of ['ai:download', 'ai:cancel', 'ai:remove', 'ai:restart']) {
      await expect(sent(channel), channel).rejects.toThrow('the argument is not valid');
      await expect(
        sent(channel, { url: 'https://models.example/any.gguf' }),
        channel,
      ).rejects.toThrow('the argument is not valid');
    }
    expect(standing(mock)).toEqual({ kind: 'absent' });
  });

  it('adds no file of the person’s own, and says that none can be added', async () => {
    const mock = createMockBridge();
    expect(mock.slice('ai').canAdd).toBe(false);
    await expect(mock.invoke('ai:add-file')).rejects.toThrow('no file can be added here');
  });
});

describe('the mock bridge and several models', () => {
  it('moves only the model a request names', async () => {
    const mock = mockOf([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'absent' }]);

    await mock.invoke('ai:download', { id: SMALL.id });
    expect(standing(mock, SMALL.id)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(standing(mock)).toEqual({ kind: 'ready' });

    await mock.invoke('ai:remove', { id: ID });
    expect(standing(mock)).toEqual({ kind: 'absent' });
    expect(standing(mock, SMALL.id)).toEqual({ kind: 'downloading', receivedBytes: 0 });
  });

  it('fetches one file at a time: a second download waits with what it has kept', async () => {
    const mock = mockOf(
      [MOCK_MODEL, { kind: 'absent' }],
      [SMALL, { kind: 'partial', receivedBytes: 300 }],
    );

    await mock.invoke('ai:download', { id: ID });
    await mock.invoke('ai:download', { id: SMALL.id });

    expect(standing(mock)).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(standing(mock, SMALL.id)).toEqual({ kind: 'waiting', receivedBytes: 300 });
  });

  it('starts the download that waited longest when the one under way is stopped or removed', async () => {
    const third: AiModel = { ...MOCK_MODEL, id: 'third' };
    for (const end of ['ai:cancel', 'ai:remove'] as const) {
      const mock = mockOf(
        [third, { kind: 'absent' }],
        [SMALL, { kind: 'absent' }],
        [MOCK_MODEL, { kind: 'absent' }],
      );
      // Asked for in another order than the list has them.
      await mock.invoke('ai:download', { id: ID });
      await mock.invoke('ai:download', { id: SMALL.id });
      await mock.invoke('ai:download', { id: third.id });

      await mock.invoke(end, { id: ID });

      expect(standing(mock), end).toEqual({ kind: 'absent' });
      expect(standing(mock, SMALL.id), end).toEqual({ kind: 'downloading', receivedBytes: 0 });
      expect(standing(mock, third.id), end).toEqual({ kind: 'waiting', receivedBytes: 0 });
    }
  });

  it('lets a waiting download leave the line, and starts nothing in its place', async () => {
    const mock = mockOf(
      [MOCK_MODEL, { kind: 'absent' }],
      [SMALL, { kind: 'partial', receivedBytes: 300 }],
    );
    await mock.invoke('ai:download', { id: ID });
    await mock.invoke('ai:download', { id: SMALL.id });

    await mock.invoke('ai:cancel', { id: SMALL.id });

    expect(standing(mock, SMALL.id)).toEqual({ kind: 'partial', receivedBytes: 300 });
    expect(standing(mock)).toEqual({ kind: 'downloading', receivedBytes: 0 });

    // It left the line: when the first is stopped, nothing starts.
    await mock.invoke('ai:cancel', { id: ID });
    expect(standing(mock, SMALL.id)).toEqual({ kind: 'partial', receivedBytes: 300 });
  });

  it('puts a download that left the line and was asked for again behind those that kept waiting', async () => {
    const third: AiModel = { ...MOCK_MODEL, id: 'third' };
    for (const leave of ['ai:cancel', 'ai:remove'] as const) {
      const mock = mockOf(
        [SMALL, { kind: 'partial', receivedBytes: 300 }],
        [third, { kind: 'absent' }],
        [MOCK_MODEL, { kind: 'absent' }],
      );
      await mock.invoke('ai:download', { id: ID });
      await mock.invoke('ai:download', { id: SMALL.id });
      await mock.invoke('ai:download', { id: third.id });

      await mock.invoke(leave, { id: SMALL.id });
      await mock.invoke('ai:download', { id: SMALL.id });
      await mock.invoke('ai:cancel', { id: ID });

      expect(standing(mock, third.id), leave).toEqual({ kind: 'downloading', receivedBytes: 0 });
      expect(standing(mock, SMALL.id)?.kind, leave).toBe('waiting');
    }
  });

  it('starts a download that was only said to wait, once the one before it is stopped', async () => {
    const mock = mockOf(
      [MOCK_MODEL, { kind: 'downloading', receivedBytes: 10 }],
      [SMALL, { kind: 'waiting', receivedBytes: 300 }],
    );

    await mock.invoke('ai:cancel', { id: ID });

    expect(standing(mock)).toEqual({ kind: 'partial', receivedBytes: 10 });
    expect(standing(mock, SMALL.id)).toEqual({ kind: 'downloading', receivedBytes: 300 });
  });
});

describe('the mock bridge and the model the person chose', () => {
  const two = (): MockBridge => mockOf([MOCK_MODEL, { kind: 'ready' }], [SMALL, { kind: 'ready' }]);

  it('makes the model the setting names the chosen one and the one in use', async () => {
    const mock = two();
    expect(mock.slice('ai')).toMatchObject({ chosen: null, picked: ID, active: ID });

    const saved = await mock.invoke('settings:set', { aiModel: SMALL.id });

    expect(saved.aiModel).toBe(SMALL.id);
    expect(mock.slice('ai')).toMatchObject({ chosen: SMALL.id, picked: ID, active: SMALL.id });
  });

  it('lets Oriel pick again when the setting is emptied, or everything is set back', async () => {
    const emptied = two();
    await emptied.invoke('settings:set', { aiModel: SMALL.id });
    await emptied.invoke('settings:set', { aiModel: '' });
    expect(emptied.slice('ai')).toMatchObject({ chosen: null, active: ID });

    const reset = two();
    await reset.invoke('settings:set', { aiModel: SMALL.id });
    await reset.invoke('settings:reset');
    expect(reset.slice('ai')).toMatchObject({ chosen: null, active: ID });
    expect(reset.slice('settings')).toEqual(DEFAULT_SETTINGS);
  });

  it('takes a choice that names no model of this computer as none, and sets it back', async () => {
    const mock = two();

    const saved = await mock.invoke('settings:set', {
      aiModel: 'no-such-model',
      showHomeButton: true,
    });

    expect(saved).toEqual({ ...DEFAULT_SETTINGS, showHomeButton: true });
    expect(mock.slice('settings')).toBe(saved);
    expect(mock.slice('ai')).toMatchObject({ chosen: null, active: ID });
  });

  it('leaves the slice alone when a setting changes that is not about the model', async () => {
    const mock = two();
    const before = mock.slice('ai');
    await mock.invoke('settings:set', { showHomeButton: true });
    expect(mock.slice('ai')).toBe(before);
  });

  it('sets the choice back when the chosen model’s file is removed, and Oriel picks again', async () => {
    const mock = two();
    await mock.invoke('settings:set', { aiModel: SMALL.id });

    await mock.invoke('ai:remove', { id: SMALL.id });

    expect(standing(mock, SMALL.id)).toEqual({ kind: 'absent' });
    expect(mock.slice('settings').aiModel).toBe('');
    expect(mock.slice('ai')).toMatchObject({ chosen: null, picked: ID, active: ID });
  });

  it('keeps the choice when another model’s file is removed', async () => {
    const mock = two();
    await mock.invoke('settings:set', { aiModel: SMALL.id });

    await mock.invoke('ai:remove', { id: ID });

    expect(mock.slice('settings').aiModel).toBe(SMALL.id);
    expect(mock.slice('ai')).toMatchObject({ chosen: SMALL.id, active: SMALL.id });
  });

  it('keeps a chosen model that came with Oriel, which is never removed', async () => {
    const mock = mockOf([MOCK_MODEL, { kind: 'ready' }], [SHIPPED, { kind: 'ready' }]);
    await mock.invoke('settings:set', { aiModel: SHIPPED.id });

    await mock.invoke('ai:remove', { id: SHIPPED.id });

    expect(mock.slice('settings').aiModel).toBe(SHIPPED.id);
    expect(mock.slice('ai')).toMatchObject({ chosen: SHIPPED.id, active: SHIPPED.id });
  });
});

describe('the mock bridge and a file of the person’s own', () => {
  /** A computer where a file can be added, offered the one model, which is ready. */
  function adding(): MockBridge {
    return createMockBridge({ slices: { ai: { ...mockAi({ kind: 'ready' }), canAdd: true } } });
  }
  /** The entry the mock made for the file it was told was added. */
  const OWN: Omit<AiModel, 'id'> = {
    name: 'tinyllama.gguf',
    publisher: '',
    licence: '',
    sizeBytes: 668_788_096,
    origin: 'added',
    source: null,
    note: null,
  };
  const addOwn = async (mock: MockBridge): Promise<string> => {
    mock.answerAddFile({ kind: 'added', name: OWN.name, sizeBytes: OWN.sizeBytes });
    const result = await mock.invoke('ai:add-file');
    if (result.kind !== 'added') {
      throw new Error(`The file was not added: ${JSON.stringify(result)}`);
    }
    return result.id;
  };

  it('answers that the person closed the dialog, until it is told otherwise', async () => {
    const mock = adding();
    const before = mock.slice('ai');

    await expect(mock.invoke('ai:add-file')).resolves.toEqual({ kind: 'cancelled' });
    expect(mock.slice('ai')).toBe(before);
  });

  it('refuses a file for the reason it is told, and lists nothing', async () => {
    const mock = adding();
    const before = mock.slice('ai');

    mock.answerAddFile({ kind: 'refused', reason: 'split' });
    await expect(mock.invoke('ai:add-file')).resolves.toEqual({ kind: 'refused', reason: 'split' });
    expect(mock.slice('ai')).toBe(before);
  });

  it('lists a file it is told was added after the models it is offered, being copied, as the main process does', async () => {
    const mock = adding();

    const id = await addOwn(mock);

    expect(id).toMatch(/^own-[0-9a-f]+$/);
    expect(isAiModelId(id)).toBe(true);
    expect(mock.slice('ai').models).toEqual([
      { model: MOCK_MODEL, status: { kind: 'ready' } },
      { model: { ...OWN, id }, status: { kind: 'copying', receivedBytes: 0 } },
    ]);
    // Nobody chose it, and Oriel never picks a file of the person's own.
    expect(mock.slice('ai')).toMatchObject({ chosen: null, picked: ID, active: ID });
  });

  it('gives each file it lists an id of its own', async () => {
    const mock = adding();
    const first = await addOwn(mock);
    const second = await addOwn(mock);

    expect(second).not.toBe(first);
    expect(mock.slice('ai').models.map((each) => each.model.id)).toEqual([ID, first, second]);
  });

  it('takes the file out of the list when its copy is stopped', async () => {
    const mock = adding();
    const id = await addOwn(mock);

    await mock.invoke('ai:cancel', { id });

    expect(mock.slice('ai').models.map((each) => each.model.id)).toEqual([ID]);
  });

  it('takes the file out of the list when it is removed, wherever its copy stands', async () => {
    const statuses: readonly AiStatus[] = [
      { kind: 'copying', receivedBytes: 5 },
      { kind: 'checking' },
      { kind: 'ready' },
      { kind: 'stopped' },
      { kind: 'failed', reason: 'mismatch', receivedBytes: 0 },
    ];
    for (const status of statuses) {
      const mock = adding();
      const id = await addOwn(mock);
      mock.set('ai', {
        ...mock.slice('ai'),
        models: mock
          .slice('ai')
          .models.map((each) => (each.model.id === id ? { ...each, status } : each)),
      });

      await mock.invoke('ai:remove', { id });

      expect(
        mock.slice('ai').models.map((each) => each.model.id),
        status.kind,
      ).toEqual([ID]);
    }
  });

  it('sets the choice back when the chosen file leaves the list, and Oriel picks again', async () => {
    for (const end of ['ai:cancel', 'ai:remove'] as const) {
      const mock = adding();
      const id = await addOwn(mock);
      await mock.invoke('settings:set', { aiModel: id });
      expect(mock.slice('ai'), end).toMatchObject({ chosen: id, active: id });

      await mock.invoke(end, { id });

      expect(mock.slice('settings').aiModel, end).toBe('');
      expect(mock.slice('ai'), end).toMatchObject({ chosen: null, picked: ID, active: ID });
    }
  });

  it('keeps a copy that is no longer under way when it is asked to stop it', async () => {
    const mock = adding();
    const id = await addOwn(mock);
    const ready = mock
      .slice('ai')
      .models.map((each) =>
        each.model.id === id ? { ...each, status: { kind: 'ready' } as const } : each,
      );
    mock.set('ai', { ...mock.slice('ai'), models: ready });

    await mock.invoke('ai:cancel', { id });

    expect(standing(mock, id)).toEqual({ kind: 'ready' });
  });

  it('fetches nothing for a file of the person’s own', async () => {
    const mock = adding();
    const id = await addOwn(mock);
    const failed = mock.slice('ai').models.map((each) =>
      each.model.id === id
        ? {
            ...each,
            status: { kind: 'failed', reason: 'disk', receivedBytes: 0 } as const,
          }
        : each,
    );
    mock.set('ai', { ...mock.slice('ai'), models: failed });

    await mock.invoke('ai:download', { id });

    expect(standing(mock, id)).toEqual({ kind: 'failed', reason: 'disk', receivedBytes: 0 });
  });

  it('keeps as many added files as the main process does, and adds none past that', async () => {
    const mock = adding();
    const ids: string[] = [];
    for (let count = 1; count <= AI_MAX_ADDED; count += 1) {
      // Until the last one is listed, another can be added.
      expect(mock.slice('ai').canAdd, `before file ${count}`).toBe(true);
      ids.push(await addOwn(mock));
    }

    expect(mock.slice('ai').canAdd).toBe(false);
    await expect(mock.invoke('ai:add-file')).rejects.toThrow('no file can be added here');
    expect(mock.slice('ai').models.map((each) => each.model.id)).toEqual([ID, ...ids]);
  });

  it('has room for a file again when one of a full list leaves, however it leaves', async () => {
    for (const end of ['ai:cancel', 'ai:remove'] as const) {
      const mock = adding();
      const ids: string[] = [];
      for (let count = 1; count <= AI_MAX_ADDED; count += 1) {
        ids.push(await addOwn(mock));
      }

      await mock.invoke(end, { id: ids[0] as string });

      expect(mock.slice('ai').canAdd, end).toBe(true);
      await expect(addOwn(mock), end).resolves.toMatch(/^own-/);
      expect(mock.slice('ai').canAdd, end).toBe(false);
    }
  });

  it('adds none where the main process says none can be, also once a file has left', async () => {
    // One file short of a full list: the main process says no for a reason of its own, which stays.
    const ids = Array.from({ length: AI_MAX_ADDED - 1 }, (_, at) => `own-0000a1b${at}`);
    const mock = createMockBridge({
      slices: {
        ai: {
          ...mockAi({ kind: 'ready' }),
          models: [
            ...mockAi({ kind: 'ready' }).models,
            ...ids.map((id) => ({ model: { ...OWN, id }, status: { kind: 'ready' } as const })),
          ],
          canAdd: false,
        },
      },
    });

    await mock.invoke('ai:remove', { id: ids[0] as string });

    expect(mock.slice('ai').models.map((each) => each.model.id)).toEqual([ID, ...ids.slice(1)]);
    expect(mock.slice('ai').canAdd).toBe(false);
  });

  it('still refuses to add a file where none can be added, whatever it was told', async () => {
    const mock = createMockBridge();
    mock.answerAddFile({ kind: 'added', name: OWN.name, sizeBytes: OWN.sizeBytes });

    await expect(mock.invoke('ai:add-file')).rejects.toThrow('no file can be added here');
    expect(mock.slice('ai')).toEqual(mockAi({ kind: 'absent' }));
  });
});

describe('BrowserState', () => {
  it('shows the models as the main process last described them', async () => {
    const state = TestBed.inject(BrowserState);
    expect(state.ai()).toEqual({
      models: [],
      chosen: null,
      picked: null,
      active: null,
      canAdd: false,
    });

    await state.load();
    expect(state.ai()).toEqual(mockAi({ kind: 'absent' }));
  });
});
