import { TestBed } from '@angular/core/testing';
import type { AiState, AiStatus } from '@oriel/contract';
import { BrowserState } from '../state/browser-state';
import { createMockBridge, MOCK_MODEL, type MockBridge } from './mock-bridge';

function mockWith(status: AiStatus, model: AiState['model'] = MOCK_MODEL): MockBridge {
  return createMockBridge({ slices: { ai: { model, status } } });
}

describe('the mock bridge and the model on this computer', () => {
  it('offers a model with nothing of it on the disk', () => {
    expect(createMockBridge().slice('ai')).toEqual({
      model: MOCK_MODEL,
      status: { kind: 'absent' },
    });
  });

  it('starts a download, stops it with what has arrived, and goes on from there', async () => {
    const mock = createMockBridge();

    await mock.invoke('ai:download');
    expect(mock.slice('ai').status).toEqual({ kind: 'downloading', receivedBytes: 0 });

    mock.set('ai', { model: MOCK_MODEL, status: { kind: 'downloading', receivedBytes: 2_000 } });
    await mock.invoke('ai:cancel');
    expect(mock.slice('ai').status).toEqual({ kind: 'partial', receivedBytes: 2_000 });

    await mock.invoke('ai:download');
    expect(mock.slice('ai').status).toEqual({ kind: 'downloading', receivedBytes: 2_000 });
  });

  it('tries a failed download again from what was kept', async () => {
    const mock = mockWith({ kind: 'failed', reason: 'network', receivedBytes: 700 });
    await mock.invoke('ai:download');
    expect(mock.slice('ai').status).toEqual({ kind: 'downloading', receivedBytes: 700 });
  });

  it('starts no download where there is nothing to fetch', async () => {
    const settled: readonly AiStatus[] = [
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'checking' },
      { kind: 'ready' },
      { kind: 'stopped' },
      { kind: 'unusable' },
    ];
    for (const status of settled) {
      const mock = mockWith(status);
      await mock.invoke('ai:download');
      expect(mock.slice('ai').status, status.kind).toEqual(status);
    }
    const none = mockWith({ kind: 'absent' }, null);
    await none.invoke('ai:download');
    expect(none.slice('ai')).toEqual({ model: null, status: { kind: 'absent' } });
  });

  it('cancels only a download that is under way', async () => {
    const mock = mockWith({ kind: 'ready' });
    await mock.invoke('ai:cancel');
    expect(mock.slice('ai').status).toEqual({ kind: 'ready' });
  });

  it('removes the file, or what has arrived of it', async () => {
    const onDisk: readonly AiStatus[] = [
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'partial', receivedBytes: 5 },
      { kind: 'failed', reason: 'space', receivedBytes: 5 },
      { kind: 'checking' },
      { kind: 'ready' },
      { kind: 'stopped' },
    ];
    for (const status of onDisk) {
      const mock = mockWith(status);
      await mock.invoke('ai:remove');
      expect(mock.slice('ai').status, status.kind).toEqual({ kind: 'absent' });
    }
  });

  it('leaves a model that came with Oriel where it is', async () => {
    const mock = mockWith({ kind: 'ready' }, { ...MOCK_MODEL, source: null });
    await mock.invoke('ai:remove');
    expect(mock.slice('ai').status).toEqual({ kind: 'ready' });
  });

  it('starts the model again only after it stopped', async () => {
    const stopped = mockWith({ kind: 'stopped' });
    await stopped.invoke('ai:restart');
    expect(stopped.slice('ai').status).toEqual({ kind: 'ready' });

    const absent = mockWith({ kind: 'absent' });
    await absent.invoke('ai:restart');
    expect(absent.slice('ai').status).toEqual({ kind: 'absent' });
  });

  it('refuses a request that carries anything, as the main process does', async () => {
    const mock = createMockBridge();
    const sent = mock.invoke as (channel: string, arg: unknown) => Promise<unknown>;
    for (const channel of ['ai:download', 'ai:cancel', 'ai:remove', 'ai:restart']) {
      await expect(sent(channel, { url: 'https://models.example/any.gguf' })).rejects.toThrow(
        'the argument is not valid',
      );
    }
    expect(mock.slice('ai').status).toEqual({ kind: 'absent' });
  });
});

describe('BrowserState', () => {
  it('shows the model as the main process last described it', async () => {
    const state = TestBed.inject(BrowserState);
    expect(state.ai()).toEqual({ model: null, status: { kind: 'absent' } });

    await state.load();
    expect(state.ai()).toEqual({ model: MOCK_MODEL, status: { kind: 'absent' } });
  });
});
