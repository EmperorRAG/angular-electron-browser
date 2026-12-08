import { describe, expect, it } from 'vitest';
import type { SitePermissionsState } from '@oriel/contract';
import {
  type AiFacts,
  planAi,
  RESTART_DELAYS_MS,
  RESTART_WINDOW_MS,
  restartDelay,
  revokedSites,
} from './ai-policy';

const TIDES = 'https://tides.example';

/** A page of a site, in its own tab, with the feature on and the model ready, that nobody has answered yet. */
const facts = (over: Partial<AiFacts> = {}): AiFacts => ({
  op: 'create',
  enabled: true,
  ready: true,
  callerOrigin: TIDES,
  frameOrigin: TIDES,
  tabUrl: `${TIDES}/tables?port=north`,
  remembered: undefined,
  answered: undefined,
  struck: false,
  ...over,
});

describe('planAi', () => {
  it('asks the person when a site that has no answer starts a conversation', () => {
    expect(planAi(facts())).toEqual({ action: 'ask', origin: TIDES });
  });

  it('tells a site that has no answer that the model is there, without asking', () => {
    expect(planAi(facts({ op: 'availability' }))).toEqual({ action: 'allow' });
  });

  it('allows what the person allowed, kept or for this document', () => {
    expect(planAi(facts({ remembered: 'allow' }))).toEqual({ action: 'allow' });
    expect(planAi(facts({ answered: 'allow' }))).toEqual({ action: 'allow' });
    expect(planAi(facts({ op: 'availability', remembered: 'allow' }))).toEqual({ action: 'allow' });
  });

  it('refuses what the person blocked, and says that there is no model', () => {
    for (const op of ['availability', 'create'] as const) {
      expect(planAi(facts({ op, remembered: 'block' }))).toEqual({ action: 'refuse' });
      expect(planAi(facts({ op, answered: 'block' }))).toEqual({ action: 'refuse' });
    }
  });

  it('takes the answer that was kept over the one given once', () => {
    expect(planAi(facts({ remembered: 'block', answered: 'allow' }))).toEqual({ action: 'refuse' });
    expect(planAi(facts({ remembered: 'allow', answered: 'block' }))).toEqual({ action: 'allow' });
  });

  it('refuses everybody while the feature is off or the model is not ready', () => {
    for (const op of ['availability', 'create'] as const) {
      expect(planAi(facts({ op, enabled: false, remembered: 'allow' }))).toEqual({
        action: 'refuse',
      });
      expect(planAi(facts({ op, ready: false, remembered: 'allow' }))).toEqual({
        action: 'refuse',
      });
    }
  });

  it('refuses a site the host died for too often, whatever the person allowed', () => {
    expect(planAi(facts({ struck: true, remembered: 'allow' }))).toEqual({ action: 'refuse' });
    expect(planAi(facts({ op: 'availability', struck: true }))).toEqual({ action: 'refuse' });
  });

  it('refuses a page that is not a tab', () => {
    expect(planAi(facts({ tabUrl: undefined, remembered: 'allow' }))).toEqual({ action: 'refuse' });
  });

  it('refuses a frame of another site than the tab’s', () => {
    const widget = 'https://widget.example';
    // The frame says who it is, and it is not the tab's site.
    expect(
      planAi(facts({ callerOrigin: widget, frameOrigin: widget, remembered: 'allow' })),
    ).toEqual({ action: 'refuse' });
    // The host names the tab's site, and the frame Chromium knows is of another.
    expect(planAi(facts({ frameOrigin: widget, remembered: 'allow' }))).toEqual({
      action: 'refuse',
    });
    // The other way round.
    expect(planAi(facts({ callerOrigin: widget, remembered: 'allow' }))).toEqual({
      action: 'refuse',
    });
  });

  it('refuses when Chromium knows no such frame, or one without an origin of its own', () => {
    for (const frameOrigin of [undefined, null, 7, 'null', '']) {
      expect(planAi(facts({ frameOrigin, remembered: 'allow' })), String(frameOrigin)).toEqual({
        action: 'refuse',
      });
    }
  });

  it('refuses a site that a permission cannot be given to', () => {
    for (const origin of ['http://tides.example', 'null', 'oriel://settings', 'data:text/html,x']) {
      expect(
        planAi(
          facts({
            callerOrigin: origin,
            frameOrigin: origin,
            tabUrl: origin,
            remembered: 'allow',
          }),
        ),
        origin,
      ).toEqual({ action: 'refuse' });
    }
  });

  it('takes a page on this computer as a site', () => {
    expect(
      planAi(
        facts({
          callerOrigin: 'http://localhost:4200',
          frameOrigin: 'http://localhost:4200',
          tabUrl: 'http://localhost:4200/demo',
        }),
      ),
    ).toEqual({ action: 'ask', origin: 'http://localhost:4200' });
  });

  it('refuses a local file, whatever was answered for one: every file on the disk is one site', () => {
    const file = {
      callerOrigin: 'file://',
      frameOrigin: 'file://',
      tabUrl: 'file:///Users/x/a.html',
    };
    for (const op of ['availability', 'create'] as const) {
      expect(planAi(facts({ ...file, op })), op).toEqual({ action: 'refuse' });
      // A yes that one file was given would be every other file's yes as well.
      expect(planAi(facts({ ...file, op, remembered: 'allow' })), op).toEqual({ action: 'refuse' });
      expect(planAi(facts({ ...file, op, answered: 'allow' })), op).toEqual({ action: 'refuse' });
    }
  });

  it('reads an origin however Chromium writes it', () => {
    expect(planAi(facts({ callerOrigin: `${TIDES}/`, frameOrigin: `${TIDES}/` }))).toEqual({
      action: 'ask',
      origin: TIDES,
    });
  });
});

describe('revokedSites', () => {
  const HARBOUR = 'https://harbour.example';
  const state = (
    ...sites: readonly (readonly [string, SitePermissionsState['sites'][number]['grants']])[]
  ): SitePermissionsState => ({ sites: sites.map(([origin, grants]) => ({ origin, grants })) });

  it('names a site whose yes was taken back, blocked or forgotten', () => {
    const before = state(
      [TIDES, { 'language-model': 'allow' }],
      [HARBOUR, { 'language-model': 'allow' }],
    );
    expect(
      revokedSites(
        before,
        state([TIDES, { 'language-model': 'block' }], [HARBOUR, { 'language-model': 'allow' }]),
      ),
    ).toEqual([TIDES]);
    expect(revokedSites(before, state([HARBOUR, { 'language-model': 'allow' }]))).toEqual([TIDES]);
    expect(revokedSites(before, state())).toEqual([TIDES, HARBOUR]);
  });

  it('names a site that is newly blocked, and one whose no was forgotten', () => {
    expect(revokedSites(state(), state([TIDES, { 'language-model': 'block' }]))).toEqual([TIDES]);
    expect(revokedSites(state([TIDES, { 'language-model': 'block' }]), state())).toEqual([TIDES]);
  });

  it('names no site that is allowed now, and none whose answer is as it was', () => {
    const allowed = state([TIDES, { 'language-model': 'allow' }]);
    expect(revokedSites(state(), allowed)).toEqual([]);
    expect(revokedSites(state([TIDES, { 'language-model': 'block' }]), allowed)).toEqual([]);
    expect(revokedSites(allowed, allowed)).toEqual([]);
    expect(revokedSites(state(), state())).toEqual([]);
  });

  it('looks at this permission and no other', () => {
    expect(
      revokedSites(
        state([TIDES, { camera: 'allow', 'language-model': 'allow' }]),
        state([TIDES, { camera: 'block', 'language-model': 'allow' }]),
      ),
    ).toEqual([]);
    expect(revokedSites(state([TIDES, { camera: 'allow' }]), state())).toEqual([]);
  });
});

describe('restartDelay', () => {
  const now = 1_000_000_000;

  it('waits longer each time the host dies', () => {
    expect(restartDelay([now], now)).toBe(RESTART_DELAYS_MS[0]);
    expect(restartDelay([now - 2_000, now], now)).toBe(RESTART_DELAYS_MS[1]);
    expect(restartDelay([now - 9_000, now - 2_000, now], now)).toBe(RESTART_DELAYS_MS[2]);
  });

  it('gives up when it died once more than it may in the window', () => {
    expect(restartDelay([now - 60_000, now - 9_000, now - 2_000, now], now)).toBeNull();
  });

  it('forgets a death that is longer ago than the window', () => {
    const old = now - RESTART_WINDOW_MS;
    expect(restartDelay([old, old, old, now], now)).toBe(RESTART_DELAYS_MS[0]);
    expect(restartDelay([old + 1, now - 9_000, now - 2_000, now], now)).toBeNull();
  });

  it('starts again at once when it is asked about no death at all', () => {
    expect(restartDelay([], now)).toBe(RESTART_DELAYS_MS[0]);
  });
});
