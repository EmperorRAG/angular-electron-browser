import { describe, expect, it } from 'vitest';
import { createPromptQueue } from './prompt-queue';

const camera = (tabId: string) =>
  ({
    kind: 'permission',
    tabId,
    origin: 'https://meet.example',
    permission: 'camera',
    rememberable: true,
  }) as const;
const signIn = (tabId: string) =>
  ({ kind: 'signIn', tabId, host: 'intranet.example:443', realm: 'Staff', proxy: false }) as const;

describe('prompt queue', () => {
  it('lists prompts oldest first, each with its own id', () => {
    const queue = createPromptQueue();
    void queue.ask(camera('tab-1'));
    void queue.ask(signIn('tab-2'));
    const { prompts } = queue.get();
    expect(prompts.map((prompt) => prompt.kind)).toEqual(['permission', 'signIn']);
    expect(new Set(prompts.map((prompt) => prompt.id)).size).toBe(2);
  });

  it('settles a prompt with its answer and takes it off the list', async () => {
    const queue = createPromptQueue();
    const asked = queue.ask(camera('tab-1'));
    const id = queue.get().prompts[0]?.id ?? '';
    expect(queue.answer(id, 'permission', { allow: true, remember: false })).toBe(true);
    expect(await asked).toEqual({ allow: true, remember: false });
    expect(queue.get().prompts).toEqual([]);
  });

  it('refuses an answer of the wrong kind or for an unknown prompt', () => {
    const queue = createPromptQueue();
    void queue.ask(camera('tab-1'));
    const id = queue.get().prompts[0]?.id ?? '';
    expect(queue.answer(id, 'signIn', { username: 'a', password: 'b' })).toBe(false);
    expect(queue.answer('nope', 'permission', { allow: true, remember: true })).toBe(false);
    expect(queue.get().prompts).toHaveLength(1);
  });

  it('settles with null when a prompt is cancelled', async () => {
    const queue = createPromptQueue();
    const asked = queue.ask(signIn('tab-1'));
    queue.cancel(queue.get().prompts[0]?.id ?? '');
    expect(await asked).toBeNull();
  });

  it('cancels everything a tab was asking when the tab goes away', async () => {
    const queue = createPromptQueue();
    const first = queue.ask(camera('tab-1'));
    const second = queue.ask(signIn('tab-1'));
    const other = queue.ask(camera('tab-2'));
    queue.cancelForTab('tab-1');
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(queue.get().prompts.map((prompt) => prompt.tabId)).toEqual(['tab-2']);
    queue.cancel(queue.get().prompts[0]?.id ?? '');
    expect(await other).toBeNull();
  });

  it('tells listeners when the list changes', () => {
    const queue = createPromptQueue();
    let told = 0;
    queue.subscribe(() => told++);
    void queue.ask(camera('tab-1'));
    queue.cancelForTab('tab-9');
    queue.cancelForTab('tab-1');
    expect(told).toBe(2);
  });
});
