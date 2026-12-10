import { EXTENSION_PERMISSIONS } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from './api-types';

describe('the permissions an extension may hold', () => {
  it('are the same list for the host as for the contract', () => {
    expect([...PERMISSIONS]).toEqual([...EXTENSION_PERMISSIONS]);
  });
});
