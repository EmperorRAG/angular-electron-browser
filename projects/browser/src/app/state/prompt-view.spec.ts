import { TestBed } from '@angular/core/testing';
import type { Prompt } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { BrowserState } from './browser-state';
import { PromptView } from './prompt-view';

const ask = (id: string, tabId: string): Prompt => ({
  kind: 'permission',
  id,
  tabId,
  origin: 'https://meet.example',
  permission: 'camera',
  rememberable: true,
});

describe('PromptView', () => {
  async function setup(prompts: readonly Prompt[]) {
    await TestBed.inject(BrowserState).load();
    mockBridge().set('prompts', { prompts });
    return TestBed.inject(PromptView);
  }

  it('shows the oldest question of the active tab and leaves other tabs’ alone', async () => {
    const view = await setup([ask('p1', 'elsewhere'), ask('p2', 'mock-1'), ask('p3', 'mock-1')]);

    expect(view.showing()?.id).toBe('p2');
    expect(view.waiting()).toBeNull();
  });

  it('puts a question aside without answering it, and brings it back', async () => {
    const view = await setup([ask('p2', 'mock-1')]);

    view.putAside('p2');
    expect(view.showing()).toBeNull();
    expect(view.waiting()?.id).toBe('p2');
    expect(mockBridge().calls.some((call) => call.channel.startsWith('prompt:'))).toBe(false);

    view.bringBack();
    expect(view.showing()?.id).toBe('p2');
    expect(view.waiting()).toBeNull();
  });

  it('forgets a question that was answered while it was aside', async () => {
    const view = await setup([ask('p2', 'mock-1')]);
    view.putAside('p2');

    mockBridge().set('prompts', { prompts: [] });

    expect(view.showing()).toBeNull();
    expect(view.waiting()).toBeNull();
  });
});
