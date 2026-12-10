import { describe, expect, it } from 'vitest';
import type { ExtensionItem } from '@oriel/contract';
import { extensionsOf } from './extensions-slice';

const ITEMS: readonly ExtensionItem[] = [
  {
    id: 'claude',
    name: 'Claude',
    version: '1.0.0',
    author: 'Anthropic',
    description: 'Lets Claude use Oriel.',
    origin: 'built-in',
    permissions: ['automation', 'interface', 'endpoint'],
    enabled: true,
    switches: [
      { name: 'interface', on: false },
      { name: 'every-site', on: true },
    ],
    sites: 2,
    status: { kind: 'running' },
    action: null,
  },
];

describe('the extensions slice of a window', () => {
  it('locks a private window, whether or not an extension controls it', () => {
    expect(extensionsOf(ITEMS, { private: true, controlled: true }).locked).toBe('private');
    expect(extensionsOf(ITEMS, { private: true, controlled: false }).locked).toBe('private');
  });

  it('locks a window an extension controls', () => {
    expect(extensionsOf(ITEMS, { private: false, controlled: true }).locked).toBe('controlled');
  });

  it('locks neither a normal window nobody controls', () => {
    expect(extensionsOf(ITEMS, { private: false, controlled: false }).locked).toBeNull();
  });

  it('passes the items through as they are, also in a private window', () => {
    expect(extensionsOf(ITEMS, { private: false, controlled: false }).items).toBe(ITEMS);
    expect(extensionsOf(ITEMS, { private: true, controlled: false }).items).toBe(ITEMS);
  });
});
