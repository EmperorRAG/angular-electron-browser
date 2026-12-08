import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { CLEAR_DATA_RANGE_MS, type OriClearDataRequest } from '@oriel/contract';
import { type ClearableProfile, clearBrowsingData } from './clear-data';

const NOW = Date.UTC(2026, 11, 7, 12);
const HOUR = 60 * 60 * 1000;
const SITE_DATA = [
  'backgroundFetch',
  'cache',
  'cookies',
  'fileSystems',
  'indexedDB',
  'localStorage',
  'serviceWorkers',
  'webSQL',
];

type Step =
  | 'history.sites'
  | 'history.clear'
  | 'downloads.forget'
  | 'session.clearData'
  | 'session.clearStorageData'
  | 'session.clearAuthCache'
  | 'session.clearCache'
  | 'favicons.clear';

interface FakeOptions {
  readonly private?: boolean;
  /** What the history says was visited, or why it cannot say. */
  readonly sites?: readonly string[] | Error;
  /** The steps that fail. */
  readonly failing?: readonly Step[];
}

/** A profile that writes down what is asked of it, in order. */
function fakeProfile(options: FakeOptions = {}) {
  const log: [Step, ...unknown[]][] = [];
  const failing = new Set(options.failing ?? []);
  const act = (step: Step, ...args: unknown[]): Promise<void> => {
    log.push([step, ...args]);
    return failing.has(step) ? Promise.reject(new Error(`${step} failed`)) : Promise.resolve();
  };
  const certificateExceptions = new Set(['expired.example']);
  const profile: ClearableProfile = {
    private: options.private ?? false,
    certificateExceptions,
    history: {
      sites(since) {
        log.push(['history.sites', since]);
        const { sites = ['https://visited.example'] } = options;
        return sites instanceof Error ? Promise.reject(sites) : Promise.resolve(sites);
      },
      clear: (since) => act('history.clear', since),
    },
    downloads: {
      forget(since) {
        log.push(['downloads.forget', since]);
        if (failing.has('downloads.forget')) {
          throw new Error('downloads.forget failed');
        }
      },
    },
    favicons: { clear: () => act('favicons.clear') },
    session: {
      clearData: (data) => act('session.clearData', data),
      clearStorageData: (data) => act('session.clearStorageData', data),
      clearAuthCache: () => act('session.clearAuthCache'),
      clearCache: () => act('session.clearCache'),
    },
  };
  return { profile, log, certificateExceptions, steps: () => log.map(([step]) => step) };
}

const request = (
  range: OriClearDataRequest['range'],
  parts: Partial<Omit<OriClearDataRequest, 'range'>>,
): OriClearDataRequest => ({
  range,
  history: false,
  cookies: false,
  cache: false,
  downloads: false,
  ...parts,
});
const everything = { history: true, cookies: true, cache: true, downloads: true };

describe('clearBrowsingData', () => {
  let errors: MockInstance<typeof console.error>;
  const quiet = (): void => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('all time', () => {
    it('clears every part whole, and every site with it', async () => {
      const fake = fakeProfile();
      await clearBrowsingData(request('all', everything), fake.profile, NOW);
      expect(fake.log).toEqual([
        ['history.clear', 0],
        ['downloads.forget', 0],
        ['session.clearStorageData', undefined],
        ['session.clearAuthCache'],
        ['session.clearCache'],
        ['favicons.clear'],
      ]);
      expect(fake.certificateExceptions.size).toBe(0);
    });

    it('clears cookies, sign-ins and certificate decisions, and asks the history nothing', async () => {
      const fake = fakeProfile();
      await clearBrowsingData(request('all', { cookies: true }), fake.profile, NOW);
      expect(fake.steps()).toEqual(['session.clearStorageData', 'session.clearAuthCache']);
      expect(fake.certificateExceptions.size).toBe(0);
    });
  });

  describe('a range', () => {
    it.each(['hour', 'day', 'week', 'month'] as const)(
      'clears history and downloads from the start of the last %s on',
      async (range) => {
        const fake = fakeProfile();
        await clearBrowsingData(
          request(range, { history: true, downloads: true }),
          fake.profile,
          NOW,
        );
        const since = NOW - CLEAR_DATA_RANGE_MS[range];
        expect(fake.log).toEqual([
          ['history.clear', since],
          ['downloads.forget', since],
          ['favicons.clear'],
        ]);
      },
    );

    it('reads the sites visited before the history is cleared, and clears their storage', async () => {
      const fake = fakeProfile({ sites: ['https://a.example', 'http://b.example:8080'] });
      await clearBrowsingData(request('hour', everything), fake.profile, NOW);
      expect(fake.log).toEqual([
        ['history.sites', NOW - HOUR],
        ['history.clear', NOW - HOUR],
        ['downloads.forget', NOW - HOUR],
        [
          'session.clearData',
          { dataTypes: SITE_DATA, origins: ['https://a.example', 'http://b.example:8080'] },
        ],
        ['session.clearCache'],
        ['favicons.clear'],
      ]);
    });

    it('leaves sign-ins, certificate decisions and the other sites alone', async () => {
      const fake = fakeProfile();
      await clearBrowsingData(request('day', { cookies: true }), fake.profile, NOW);
      expect(fake.steps()).toEqual(['history.sites', 'session.clearData']);
      expect(fake.certificateExceptions).toEqual(new Set(['expired.example']));
    });

    it('clears no storage when no site was visited', async () => {
      const fake = fakeProfile({ sites: [] });
      await clearBrowsingData(request('hour', { cookies: true }), fake.profile, NOW);
      expect(fake.steps()).toEqual(['history.sites']);
    });

    it('clears the storage of nothing but a site on the web, whatever the history says', async () => {
      const fake = fakeProfile({
        sites: [
          'https://a.example',
          'https://a.example/inbox',
          'javascript:alert(1)',
          'chrome://settings',
          'file://',
          'null',
          '',
          '*',
          ' https://b.example',
        ],
      });
      await clearBrowsingData(request('week', { cookies: true }), fake.profile, NOW);
      expect(fake.log.at(-1)).toEqual([
        'session.clearData',
        { dataTypes: SITE_DATA, origins: ['https://a.example'] },
      ]);

      const hostile = fakeProfile({ sites: ['javascript:alert(1)', 'https://a.example/x'] });
      await clearBrowsingData(request('week', { cookies: true }), hostile.profile, NOW);
      expect(hostile.steps()).toEqual(['history.sites']);
    });

    it('clears all of a private profile’s site data, which no history names', async () => {
      const fake = fakeProfile({ private: true });
      await clearBrowsingData(request('hour', { cookies: true }), fake.profile, NOW);
      expect(fake.steps()).toEqual(['session.clearStorageData', 'session.clearAuthCache']);
      expect(fake.certificateExceptions.size).toBe(0);
    });

    it('counts the range back from the time it is asked when no time is given', async () => {
      vi.useFakeTimers({ now: NOW });
      const fake = fakeProfile();
      await clearBrowsingData(request('hour', { history: true }), fake.profile);
      expect(fake.log[0]).toEqual(['history.clear', NOW - HOUR]);
    });
  });

  describe('the cache and site icons', () => {
    it('clears the whole cache whatever the range', async () => {
      const fake = fakeProfile();
      await clearBrowsingData(request('hour', { cache: true }), fake.profile, NOW);
      expect(fake.steps()).toEqual(['session.clearCache', 'favicons.clear']);
    });

    it.each([
      ['history', { history: true }, true],
      ['the cache', { cache: true }, true],
      ['cookies', { cookies: true }, false],
      ['downloads', { downloads: true }, false],
    ] as const)('clears the site icons with %s: %s', async (_what, parts, cleared) => {
      for (const range of ['hour', 'all'] as const) {
        const fake = fakeProfile();
        await clearBrowsingData(request(range, parts), fake.profile, NOW);
        expect(fake.steps().includes('favicons.clear')).toBe(cleared);
      }
    });
  });

  describe('a part that fails', () => {
    it('does not stop the others, and is named when it is all over', async () => {
      quiet();
      const fake = fakeProfile({ failing: ['history.clear', 'session.clearCache'] });
      await expect(
        clearBrowsingData(request('hour', everything), fake.profile, NOW),
      ).rejects.toThrow(
        'Some browsing data could not be cleared: browsing history, cached images and files. Try again.',
      );
      expect(fake.steps()).toEqual([
        'history.sites',
        'history.clear',
        'downloads.forget',
        'session.clearData',
        'session.clearCache',
        'favicons.clear',
      ]);
      expect(errors).toHaveBeenCalledTimes(2);
      expect(errors.mock.calls.map((call) => call[0])).toEqual([
        'Oriel: browsing history could not be cleared.',
        'Oriel: cached images and files could not be cleared.',
      ]);
    });

    it('fails the cookies alone when the history cannot say which sites were visited', async () => {
      quiet();
      const fake = fakeProfile({ sites: new Error('History could not be read. Try again.') });
      await expect(
        clearBrowsingData(request('hour', { history: true, cookies: true }), fake.profile, NOW),
      ).rejects.toThrow(
        'Some browsing data could not be cleared: cookies and site data. Try again.',
      );
      expect(fake.steps()).toEqual(['history.sites', 'history.clear', 'favicons.clear']);
    });

    it('still clears sign-ins and certificate decisions when the storage cannot be cleared', async () => {
      quiet();
      const fake = fakeProfile({ failing: ['session.clearStorageData'] });
      await expect(
        clearBrowsingData(request('all', { cookies: true }), fake.profile, NOW),
      ).rejects.toThrow('cookies and site data');
      expect(fake.steps()).toEqual(['session.clearStorageData', 'session.clearAuthCache']);
      expect(fake.certificateExceptions.size).toBe(0);
    });

    it('counts a part that throws at once as one that failed', async () => {
      quiet();
      const fake = fakeProfile({ failing: ['downloads.forget', 'favicons.clear'] });
      await expect(
        clearBrowsingData(request('day', { downloads: true, history: true }), fake.profile, NOW),
      ).rejects.toThrow(
        'Some browsing data could not be cleared: download history, site icons. Try again.',
      );
      expect(fake.steps()).toEqual(['history.clear', 'downloads.forget', 'favicons.clear']);
    });
  });

  it('does nothing when nothing is asked for', async () => {
    const fake = fakeProfile();
    await clearBrowsingData(request('all', {}), fake.profile, NOW);
    expect(fake.log).toEqual([]);
    expect(fake.certificateExceptions.size).toBe(1);
  });
});
