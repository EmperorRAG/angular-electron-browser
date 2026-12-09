import type { OriPermissionKind, PermissionSetting, SitePermissionsState } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  keepsAnswersFor,
  NO_SITE_PERMISSIONS,
  readSitePermissions,
  settingOf,
  withoutSite,
  withSetting,
} from './site-permissions';

const MEET = 'https://meet.example';
const MAPS = 'https://maps.example';

/** A state built the way the store builds it: one remembered answer after another. */
function remembered(
  ...answers: readonly (readonly [string, OriPermissionKind, PermissionSetting])[]
): SitePermissionsState {
  return answers.reduce(
    (state, [origin, permission, setting]) => withSetting(state, origin, permission, setting),
    NO_SITE_PERMISSIONS,
  );
}

describe('keepsAnswersFor', () => {
  it('keeps answers for a site that came over https, and for a page on this computer', () => {
    for (const origin of [MEET, 'https://meet.example:8443', 'http://localhost:4200']) {
      expect(keepsAnswersFor(origin), origin).toBe(true);
    }
  });

  it('keeps none for a page opened from a file: its origin is every file on this computer', () => {
    expect(keepsAnswersFor('file://')).toBe(false);
  });

  it('keeps none for whoever may hold no permission at all', () => {
    for (const origin of ['http://meet.example', 'oriel://settings', 'null', '', 'meet.example']) {
      expect(keepsAnswersFor(origin), origin).toBe(false);
    }
  });
});

describe('withSetting', () => {
  it('remembers an answer for a site', () => {
    const state = withSetting(NO_SITE_PERMISSIONS, MEET, 'camera', 'allow');
    expect(state).toEqual({ sites: [{ origin: MEET, grants: { camera: 'allow' } }] });
    expect(settingOf(state, MEET, 'camera')).toBe('allow');
    expect(settingOf(state, MEET, 'microphone')).toBeUndefined();
    expect(settingOf(state, MAPS, 'camera')).toBeUndefined();
  });

  it('keeps a site’s answers together and changes one without touching the rest', () => {
    const state = remembered(
      [MEET, 'microphone', 'allow'],
      [MEET, 'camera', 'allow'],
      [MEET, 'camera', 'block'],
    );
    expect(state).toEqual({
      sites: [{ origin: MEET, grants: { camera: 'block', microphone: 'allow' } }],
    });
    // The kinds are written in one order, whatever order they were answered in.
    expect(Object.keys(state.sites[0]?.grants ?? {})).toEqual(['camera', 'microphone']);
  });

  it('lists sites by origin, the same way everywhere', () => {
    const state = remembered(
      ['https://zoo.example', 'location', 'allow'],
      ['http://localhost:4200', 'notifications', 'block'],
      ['https://Zoo.example:8443', 'location', 'block'],
      ['https://xn--bcher-kva.example', 'clipboard', 'allow'],
      [MEET, 'camera', 'allow'],
    );
    expect(state.sites.map((site) => site.origin)).toEqual([
      'http://localhost:4200',
      'https://meet.example',
      'https://xn--bcher-kva.example',
      'https://zoo.example',
      'https://zoo.example:8443',
    ]);
  });

  it('stores an answer under the origin of whatever address it is given', () => {
    expect(
      withSetting(NO_SITE_PERMISSIONS, 'https://meet.example/room/42?x#y', 'camera', 'allow'),
    ).toEqual({ sites: [{ origin: MEET, grants: { camera: 'allow' } }] });
    expect(
      withSetting(NO_SITE_PERMISSIONS, 'HTTPS://MEET.EXAMPLE:443/', 'camera', 'allow'),
    ).toEqual({ sites: [{ origin: MEET, grants: { camera: 'allow' } }] });
  });

  it('forgets an answer with `ask`, and the site with its last answer', () => {
    const both = remembered([MEET, 'camera', 'allow'], [MEET, 'microphone', 'block']);
    const one = withSetting(both, MEET, 'camera', 'ask');
    expect(one).toEqual({ sites: [{ origin: MEET, grants: { microphone: 'block' } }] });
    expect(withSetting(one, MEET, 'microphone', 'ask')).toEqual({ sites: [] });
  });

  it('returns the very same state when nothing changes', () => {
    const state = remembered([MEET, 'camera', 'allow']);
    expect(withSetting(state, MEET, 'camera', 'allow')).toBe(state);
    expect(withSetting(state, `${MEET}/`, 'camera', 'allow')).toBe(state);
    expect(withSetting(state, MEET, 'microphone', 'ask')).toBe(state);
    expect(withSetting(state, MAPS, 'camera', 'ask')).toBe(state);
  });

  it('remembers nothing for a site that can hold no permission', () => {
    const state = remembered([MEET, 'camera', 'allow']);
    for (const origin of [
      'http://meet.example',
      'http://192.168.1.10',
      'oriel://settings',
      'about:blank',
      'null',
      '',
      'meet.example',
      `https://${'a'.repeat(2100)}.example`,
    ]) {
      expect(withSetting(state, origin, 'camera', 'allow'), origin.slice(0, 40)).toBe(state);
      expect(withSetting(state, origin, 'camera', 'block'), origin.slice(0, 40)).toBe(state);
    }
  });

  it('remembers nothing for a page opened from a file, by any of its addresses', () => {
    const state = remembered([MEET, 'camera', 'allow']);
    for (const origin of [
      'file://',
      'file:///',
      'file:///Users/someone/page.html',
      'file:///C:/Users/someone/page.html',
      'FILE:///Users/someone/page.html',
      'blob:file:///2f1c',
    ]) {
      expect(withSetting(state, origin, 'camera', 'allow'), origin).toBe(state);
      expect(withSetting(state, origin, 'camera', 'block'), origin).toBe(state);
      expect(withSetting(NO_SITE_PERMISSIONS, origin, 'camera', 'allow'), origin).toBe(
        NO_SITE_PERMISSIONS,
      );
    }
  });

  it('remembers nothing under a name that is no kind of permission', () => {
    const state = remembered([MEET, 'camera', 'allow']);
    for (const name of ['screen', '__proto__', 'constructor', 'toString', '']) {
      expect(withSetting(state, MEET, name as OriPermissionKind, 'allow'), name).toBe(state);
    }
    expect(Object.keys(state.sites[0]?.grants ?? {})).toEqual(['camera']);
  });

  it('never changes the state it was given', () => {
    const state = remembered([MEET, 'camera', 'allow']);
    const copy = structuredClone(state);
    withSetting(state, MEET, 'camera', 'block');
    withSetting(state, MAPS, 'location', 'allow');
    withSetting(state, MEET, 'camera', 'ask');
    expect(state).toEqual(copy);
  });
});

describe('withoutSite', () => {
  const state = remembered([MEET, 'camera', 'allow'], [MAPS, 'location', 'block']);

  it('forgets one site', () => {
    expect(withoutSite(state, MEET)).toEqual({
      sites: [{ origin: MAPS, grants: { location: 'block' } }],
    });
    expect(withoutSite(state, `${MAPS}/directions`)).toEqual({
      sites: [{ origin: MEET, grants: { camera: 'allow' } }],
    });
  });

  it('forgets every site when no origin is given', () => {
    expect(withoutSite(state)).toEqual({ sites: [] });
    expect(withoutSite(state, undefined)).toEqual({ sites: [] });
  });

  it('forgets nothing for an origin that names no listed site: it never means everything', () => {
    for (const origin of [
      'https://other.example',
      '',
      'null',
      'not an origin',
      'http://meet.example',
      'file://',
      'file:///Users/someone/page.html',
    ]) {
      expect(withoutSite(state, origin), origin).toBe(state);
    }
    expect(withoutSite(NO_SITE_PERMISSIONS)).toBe(NO_SITE_PERMISSIONS);
  });
});

describe('readSitePermissions', () => {
  it('reads back what was saved', () => {
    const state = remembered(
      [MEET, 'camera', 'allow'],
      [MEET, 'microphone', 'block'],
      ['http://localhost:4200', 'clipboard', 'block'],
    );
    expect(readSitePermissions(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('keeps the answer about the model on this computer like any other', () => {
    const state = remembered(
      [MEET, 'language-model', 'allow'],
      [MEET, 'camera', 'block'],
      [MAPS, 'language-model', 'block'],
    );
    expect(settingOf(state, MEET, 'language-model')).toBe('allow');
    expect(settingOf(state, MAPS, 'language-model')).toBe('block');
    // It is written after the kinds a page asks Chromium for.
    expect(Object.keys(state.sites[1]?.grants ?? {})).toEqual(['camera', 'language-model']);
    expect(readSitePermissions(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(withSetting(state, MAPS, 'language-model', 'ask')).toEqual({
      sites: [{ origin: MEET, grants: { camera: 'block', 'language-model': 'allow' } }],
    });
  });

  it('reads nothing from a document that is not one', () => {
    for (const saved of [
      undefined,
      null,
      '',
      'sites',
      0,
      true,
      [],
      [{ origin: MEET, grants: { camera: 'allow' } }],
      {},
      { sites: null },
      { sites: {} },
      { sites: 'https://meet.example' },
      { site: [{ origin: MEET, grants: { camera: 'allow' } }] },
    ]) {
      expect(readSitePermissions(saved), JSON.stringify(saved)).toEqual({ sites: [] });
    }
  });

  it('drops entries that are not sites', () => {
    const saved = {
      sites: [
        null,
        7,
        'https://meet.example',
        [],
        [MEET, { camera: 'allow' }],
        {},
        { origin: MEET },
        { origin: MEET, grants: null },
        { origin: MEET, grants: ['allow'] },
        { origin: MEET, grants: 'allow' },
        { grants: { camera: 'allow' } },
        { origin: 7, grants: { camera: 'allow' } },
        { origin: [MEET], grants: { camera: 'allow' } },
        { origin: MAPS, grants: { location: 'block' } },
      ],
    };
    expect(readSitePermissions(saved)).toEqual({
      sites: [{ origin: MAPS, grants: { location: 'block' } }],
    });
  });

  it('drops origins it would not have written itself', () => {
    const grants = { camera: 'allow' };
    const saved = {
      sites: [
        { origin: 'https://meet.example/', grants },
        { origin: 'HTTPS://MEET.EXAMPLE', grants },
        { origin: ' https://meet.example', grants },
        { origin: 'https://meet.example:443', grants },
        { origin: 'https://meet.example/room', grants },
        { origin: 'https://user:secret@meet.example', grants },
        { origin: 'http://meet.example', grants },
        { origin: 'http://192.168.1.10', grants },
        { origin: 'file:///', grants },
        { origin: 'file:///Users/someone/page.html', grants },
        { origin: 'oriel://settings', grants },
        { origin: 'blob:https://meet.example/2f1c', grants },
        { origin: 'null', grants },
        { origin: '*', grants },
        { origin: '', grants },
        { origin: `https://${'a'.repeat(2100)}.example`, grants },
        { origin: 'file://', grants },
        { origin: 'http://[::1]:3000', grants },
      ],
    };
    expect(readSitePermissions(saved)).toEqual({
      sites: [{ origin: 'http://[::1]:3000', grants }],
    });
  });

  it('drops what an earlier Oriel kept for local files', () => {
    const saved = {
      sites: [
        { origin: 'file://', grants: { camera: 'allow', location: 'block' } },
        { origin: MAPS, grants: { location: 'allow' } },
      ],
    };
    expect(readSitePermissions(saved)).toEqual({
      sites: [{ origin: MAPS, grants: { location: 'allow' } }],
    });
    expect(readSitePermissions({ sites: [saved.sites[0]] })).toBe(NO_SITE_PERMISSIONS);
  });

  it('drops kinds and answers it does not know, and a site left with none', () => {
    const saved = {
      sites: [
        {
          origin: MEET,
          grants: {
            camera: 'allow',
            microphone: 'ALLOW',
            location: true,
            notifications: 'ask',
            clipboard: ['allow'],
            screen: 'allow',
            usb: 'allow',
          },
          extra: 'ignored',
        },
        { origin: MAPS, grants: { location: 'granted', midi: 'allow' } },
        { origin: 'https://empty.example', grants: {} },
      ],
      version: 99,
    };
    expect(readSitePermissions(saved)).toEqual({
      sites: [{ origin: MEET, grants: { camera: 'allow' } }],
    });
  });

  it('keeps the first entry of a site that is listed twice', () => {
    const saved = {
      sites: [
        { origin: MEET, grants: { camera: 'block' } },
        { origin: MEET, grants: { camera: 'allow', microphone: 'allow' } },
      ],
    };
    expect(readSitePermissions(saved)).toEqual({
      sites: [{ origin: MEET, grants: { camera: 'block' } }],
    });
  });

  it('sorts what it reads', () => {
    const saved = {
      sites: [
        { origin: 'https://zoo.example', grants: { camera: 'allow' } },
        { origin: 'https://apple.example', grants: { camera: 'allow' } },
      ],
    };
    expect(readSitePermissions(saved).sites.map((site) => site.origin)).toEqual([
      'https://apple.example',
      'https://zoo.example',
    ]);
  });

  it('is not fooled by a document that reaches for the prototype', () => {
    const saved: unknown = JSON.parse(
      `{"sites":[{"origin":"${MEET}","grants":{"__proto__":{"camera":"allow"},"constructor":"allow"}},` +
        `{"origin":"${MAPS}","grants":{"location":"allow"},"__proto__":{"origin":"https://evil.example"}}],` +
        `"__proto__":{"sites":[]}}`,
    );
    const state = readSitePermissions(saved);
    expect(state).toEqual({ sites: [{ origin: MAPS, grants: { location: 'allow' } }] });
    expect(settingOf(state, MEET, 'camera')).toBeUndefined();
    expect(({} as Record<string, unknown>)['camera']).toBeUndefined();
  });

  it('gives grants that hold nothing but their own answers', () => {
    const state = readSitePermissions({ sites: [{ origin: MEET, grants: { camera: 'allow' } }] });
    expect(Object.keys(state.sites[0]?.grants ?? {})).toEqual(['camera']);
  });
});
