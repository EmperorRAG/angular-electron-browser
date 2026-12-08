import { TestBed } from '@angular/core/testing';
import type { Prompt } from '@oriel/contract';
import { mockBridge } from '../../../../testing/mock';
import { PromptView } from '../../../state/prompt-view';
import { action, actionNames, renderActions, settle, TAB } from '../spec-helpers';

const PERMISSION: Prompt = {
  kind: 'permission',
  id: 'p1',
  tabId: TAB,
  origin: 'https://example.com',
  permission: 'location',
  rememberable: true,
};
const SIGN_IN: Prompt = {
  kind: 'signIn',
  id: 'p2',
  tabId: TAB,
  host: 'example.com:443',
  realm: 'Staff',
  proxy: false,
  insecure: false,
  retry: false,
  username: '',
};
const EXTERNAL: Prompt = {
  kind: 'external',
  id: 'p3',
  tabId: TAB,
  origin: 'https://example.com',
  scheme: 'mailto',
  url: 'mailto:crew@example.com',
};

/** The page asks, and the person puts the question aside without answering it. */
async function askAndPutAside(prompt: Prompt) {
  const fixture = await renderActions();
  mockBridge().set('prompts', { prompts: [prompt] });
  await settle(fixture);
  TestBed.inject(PromptView).putAside(prompt.id);
  await settle(fixture);
  return fixture;
}

describe('WaitingQuestion', () => {
  it('is not there while the question is on show', async () => {
    const fixture = await renderActions();
    mockBridge().set('prompts', { prompts: [PERMISSION] });
    await settle(fixture);
    expect(actionNames(fixture)).toEqual(['Oriel menu']);
  });

  it.each([
    [PERMISSION, 'Show the request from this site', 'location_on'],
    [SIGN_IN, 'Show the sign-in request', 'account_circle'],
    [EXTERNAL, 'Show the request to open another app', 'open_in_new'],
  ])('says what waits: %#', async (prompt, name, icon) => {
    const fixture = await askAndPutAside(prompt);
    expect(actionNames(fixture)).toEqual([name, 'Oriel menu']);
    const shown = action(fixture, name).querySelector('mat-icon');
    expect(shown?.getAttribute('data-mat-icon-name')).toBe(icon);
    expect(shown?.getAttribute('aria-hidden')).toBe('true');
  });

  it('brings the question back, and passes focus on when it goes', async () => {
    const fixture = await askAndPutAside(PERMISSION);
    const view = TestBed.inject(PromptView);
    const button = action(fixture, 'Show the request from this site');
    button.focus();

    button.click();
    await settle(fixture);

    expect(view.showing()).toEqual(PERMISSION);
    expect(view.waiting()).toBeNull();
    expect(actionNames(fixture)).toEqual(['Oriel menu']);
    expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
  });
});
