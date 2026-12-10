import type { ActionView } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import type { ViewRequest } from '../../extension-host/api-core';
import { createActionApi, VIEW_INTERVAL_MS } from './api-action';
import type { ExtensionManifest } from './manifest';

const MANIFEST: ExtensionManifest = {
  oriel: 1,
  id: 'sample',
  name: 'Sample',
  version: '1.0.0',
  author: 'Oriel',
  description: 'A sample.',
  permissions: [],
  background: 'background.js',
  files: ['background.js'],
  action: { title: 'Sample', icon: 'extension' },
  commands: [
    { id: 'open-panel', title: 'Open the panel' },
    { id: 'stop', title: 'Stop' },
  ],
};

function setup(
  manifests: Readonly<Record<string, ExtensionManifest>> = { sample: MANIFEST },
  fails = false,
) {
  let now = 0;
  const waiting = new Map<number, { at: number; run: () => void }>();
  let handles = 0;
  const views: { id: string; view: ActionView }[] = [];
  const api = createActionApi({
    manifestOf: (id) => manifests[id] ?? null,
    setView: (id, view) => {
      views.push({ id, view });
      if (fails) {
        throw new Error('main’s own fault');
      }
    },
    timers: {
      now: () => now,
      setTimeout: (run, ms) => {
        handles += 1;
        waiting.set(handles, { at: now + ms, run });
        return handles;
      },
      clearTimeout: (handle) => {
        waiting.delete(handle as number);
      },
    },
  });
  const set = (args: unknown, id = 'sample') =>
    api.setView(args as ViewRequest, { id, signal: new AbortController().signal });
  return {
    set,
    views,
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const next = [...waiting]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = until;
    },
  };
}

const view = (text: string, buttons: readonly string[] = []): ViewRequest => ({
  lines: [{ text, tone: 'normal' }],
  buttons: buttons.map((command) => ({ command })),
  badge: null,
});

describe('createActionApi', () => {
  it('labels the buttons with the manifest’s titles', () => {
    const host = setup();
    expect(host.set(view('Ready', ['stop', 'open-panel']))).toEqual({ ok: true, value: null });
    expect(host.views).toEqual([
      {
        id: 'sample',
        view: {
          lines: [{ text: 'Ready', tone: 'normal' }],
          buttons: [
            { command: 'stop', label: 'Stop' },
            { command: 'open-panel', label: 'Open the panel' },
          ],
          badge: null,
        },
      },
    ]);
  });

  it('keeps each line’s tone and the badge', () => {
    const host = setup();
    host.set({
      lines: [
        { text: 'a', tone: 'normal' },
        { text: 'b', tone: 'muted' },
        { text: 'c', tone: 'warning' },
      ],
      buttons: [],
      badge: '12+',
    });
    expect(host.views[0]?.view).toEqual({
      lines: [
        { text: 'a', tone: 'normal' },
        { text: 'b', tone: 'muted' },
        { text: 'c', tone: 'warning' },
      ],
      buttons: [],
      badge: '12+',
    });
  });

  it('answers arguments for a button naming a command the manifest does not declare', () => {
    const host = setup();
    expect(host.set(view('x', ['delete-everything']))).toEqual({ ok: false, error: 'arguments' });
    expect(host.views).toEqual([]);
  });

  it('answers arguments for a view its guard refuses', () => {
    const host = setup();
    expect(host.set({ lines: ['bare'], buttons: [], badge: null })).toEqual({
      ok: false,
      error: 'arguments',
    });
    expect(host.views).toEqual([]);
  });

  it('answers failed for an extension without an action, or without a manifest', () => {
    const host = setup({ sample: { ...MANIFEST, action: null } });
    expect(host.set(view('x'))).toEqual({ ok: false, error: 'failed' });
    expect(host.set(view('x'), 'other')).toEqual({ ok: false, error: 'failed' });
    expect(host.views).toEqual([]);
  });

  it('lets nothing a failing setView throws escape, the trailing view’s timer included', () => {
    const host = setup({ sample: MANIFEST }, true);
    expect(host.set(view('One'))).toEqual({ ok: true, value: null });
    expect(host.set(view('Two'))).toEqual({ ok: true, value: null });
    expect(() => {
      host.advance(VIEW_INTERVAL_MS);
    }).not.toThrow();
    expect(host.views.map(({ view: shown }) => shown.lines[0]?.text)).toEqual(['One', 'Two']);
  });

  it('passes at most one view in 100 ms for each extension, and never loses the last', () => {
    const host = setup({ sample: MANIFEST, other: { ...MANIFEST, id: 'other' } });
    host.set(view('1'));
    host.set(view('2'));
    host.set(view('3'));
    host.set(view('a'), 'other');
    expect(host.views.map(({ id, view }) => `${id}:${view.lines[0]?.text}`)).toEqual([
      'sample:1',
      'other:a',
    ]);
    host.advance(VIEW_INTERVAL_MS - 1);
    expect(host.views).toHaveLength(2);
    host.advance(1);
    expect(host.views.map(({ id, view }) => `${id}:${view.lines[0]?.text}`)).toEqual([
      'sample:1',
      'other:a',
      'sample:3',
    ]);
    host.advance(VIEW_INTERVAL_MS * 5);
    expect(host.views).toHaveLength(3);
    host.set(view('4'));
    expect(host.views.at(-1)?.view.lines[0]?.text).toBe('4');
  });
});
