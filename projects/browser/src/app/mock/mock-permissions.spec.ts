import type { Prompt } from '@oriel/contract';
import { createMockBridge } from './mock-bridge';

const TIDES = 'https://tides.example';
const question = {
  kind: 'permission',
  id: 'p1',
  tabId: 'mock-1',
  origin: TIDES,
  permission: 'location',
  rememberable: true,
} as const satisfies Prompt;

describe('the mock bridge and the answers a site was given', () => {
  it('keeps an answer for a website, and forgets it with "ask"', async () => {
    const mock = createMockBridge();
    await mock.invoke('permissions:set', { origin: TIDES, permission: 'camera', setting: 'block' });
    expect(mock.slice('sitePermissions').sites).toEqual([
      { origin: TIDES, grants: { camera: 'block' } },
    ]);
    await mock.invoke('permissions:set', { origin: TIDES, permission: 'camera', setting: 'ask' });
    expect(mock.slice('sitePermissions').sites).toEqual([]);
  });

  it('keeps no answer for a page opened from a file, as the main process keeps none', async () => {
    const mock = createMockBridge();
    await mock.invoke('permissions:set', {
      origin: 'file://',
      permission: 'camera',
      setting: 'allow',
    });
    expect(mock.slice('sitePermissions').sites).toEqual([]);
  });

  it('keeps the answer to a question when the person asks for that', async () => {
    const mock = createMockBridge();
    mock.set('prompts', { prompts: [question] });
    await mock.invoke('prompt:permission', { id: 'p1', allow: true, remember: true });
    expect(mock.slice('prompts').prompts).toEqual([]);
    expect(mock.slice('sitePermissions').sites).toEqual([
      { origin: TIDES, grants: { location: 'allow' } },
    ]);
  });

  it('keeps no answer to a question that offered no remembering, whatever is sent', async () => {
    const mock = createMockBridge();
    mock.set('prompts', { prompts: [{ ...question, rememberable: false }] });
    await mock.invoke('prompt:permission', { id: 'p1', allow: true, remember: true });
    expect(mock.slice('prompts').prompts).toEqual([]);
    expect(mock.slice('sitePermissions').sites).toEqual([]);
  });
});
