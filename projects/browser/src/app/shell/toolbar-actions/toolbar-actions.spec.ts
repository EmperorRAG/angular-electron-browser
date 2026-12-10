import { TestBed } from '@angular/core/testing';
import type { ExtensionItem } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { PromptView } from '../../state/prompt-view';
import {
  action,
  actionNames,
  patchTab,
  renderActions,
  settle,
  showWebPage,
  TAB,
} from './spec-helpers';

/** The buttons a person reaches with Tab: a toolbar has exactly one. */
function tabStops(host: HTMLElement): (string | null)[] {
  return [...host.querySelectorAll('button')]
    .filter((button) => button.tabIndex === 0)
    .map((button) => button.getAttribute('aria-label'));
}

describe('ToolbarActions', () => {
  it('is a named toolbar that holds only the Oriel menu on a page of the browser itself', async () => {
    const fixture = await renderActions();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.getAttribute('role')).toBe('toolbar');
    expect(host.getAttribute('aria-label')).toBe('Browser actions');
    expect(actionNames(fixture)).toEqual(['Oriel menu']);
  });

  it('shows each action while it applies, in a fixed order', async () => {
    const fixture = await renderActions();
    const bridge = mockBridge();
    await showWebPage(fixture);
    await patchTab(fixture, { blockedPopups: 2, zoomPercent: 150 });
    bridge.set('downloads', {
      items: [
        {
          id: 'd1',
          fileName: 'map.zip',
          url: 'https://example.com/map.zip',
          state: 'complete',
          receivedBytes: 10,
          totalBytes: 10,
          startedAt: 0,
          bytesPerSecond: 0,
        },
      ],
    });
    const question = {
      kind: 'permission' as const,
      id: 'p1',
      tabId: TAB,
      origin: 'https://example.com',
      permission: 'camera' as const,
      rememberable: true,
    };
    bridge.set('prompts', { prompts: [question] });
    TestBed.inject(PromptView).putAside(question.id);
    await settle(fixture);

    expect(actionNames(fixture)).toEqual([
      'Show the request from this site',
      'Pop-ups blocked',
      'Zoom: 150%',
      'Bookmark this tab',
      'Downloads',
      'Oriel menu',
    ]);

    await patchTab(fixture, { blockedPopups: 0, zoomPercent: 100 });
    expect(actionNames(fixture)).toEqual([
      'Show the request from this site',
      'Bookmark this tab',
      'Downloads',
      'Oriel menu',
    ]);
  });

  it('labels a private window in words, without a button', async () => {
    const fixture = await renderActions();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.textContent).not.toContain('Private');

    const bridge = mockBridge();
    bridge.set('window', { ...bridge.slice('window'), private: true });
    await settle(fixture);

    const label = host.querySelector('ori-private-label');
    expect(label?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Private window');
    expect(label?.querySelector('button')).toBeNull();
    // The label comes before the Oriel menu, which stays last.
    expect(host.lastElementChild?.tagName).toBe('ORI-ORIEL-MENU');
    expect(host.lastElementChild?.previousElementSibling).toBe(label);
  });

  it('is one Tab stop, and the arrow keys move between its actions', async () => {
    const fixture = await renderActions();
    const host: HTMLElement = fixture.nativeElement;
    await showWebPage(fixture);
    await patchTab(fixture, { zoomPercent: 150 });
    expect(tabStops(host)).toHaveLength(1);

    action(fixture, 'Zoom: 150%').focus();
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle(fixture);
    expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
    expect(tabStops(host)).toEqual(['Bookmark this tab']);
  });

  it('moves focus to the next action when the focused one disappears', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    await patchTab(fixture, { zoomPercent: 150 });
    action(fixture, 'Zoom: 150%').focus();

    await patchTab(fixture, { zoomPercent: 100 });

    expect(actionNames(fixture)).not.toContain('Zoom: 150%');
    expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
  });

  it('moves focus to the action before when the last but one disappears', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    action(fixture, 'Bookmark this tab').focus();

    // The tab leaves the web page: the star goes, and only the Oriel menu is left.
    await mockBridge().invoke('nav:go', { id: TAB, url: 'oriel://settings/' });
    await settle(fixture);

    expect(actionNames(fixture)).toEqual(['Oriel menu']);
    expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
  });

  it('leaves focus alone when an action disappears that did not have it', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    await patchTab(fixture, { zoomPercent: 150 });
    const outside = document.createElement('button');
    document.body.append(outside);
    action(fixture, 'Zoom: 150%').focus();
    outside.focus();
    await settle(fixture);

    await patchTab(fixture, { zoomPercent: 100 });

    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('keeps a Tab stop when the action that was used last disappears', async () => {
    const fixture = await renderActions();
    const host: HTMLElement = fixture.nativeElement;
    await showWebPage(fixture);
    await patchTab(fixture, { zoomPercent: 150 });
    const outside = document.createElement('button');
    document.body.append(outside);
    // Using the zoom button makes it the toolbar's Tab stop; then focus goes elsewhere.
    action(fixture, 'Zoom: 150%').focus();
    await settle(fixture);
    expect(tabStops(host)).toEqual(['Zoom: 150%']);
    outside.focus();
    await settle(fixture);

    await patchTab(fixture, { zoomPercent: 100 });

    expect(tabStops(host)).toHaveLength(1);
    outside.remove();
  });

  describe('the Extensions button', () => {
    const claude: ExtensionItem = {
      id: 'claude',
      name: 'Claude',
      version: '1.0.0',
      author: 'Oriel',
      description: 'Lets programs use Oriel.',
      origin: 'built-in',
      permissions: ['automation'],
      enabled: true,
      switches: [],
      sites: 0,
      status: { kind: 'idle' },
      action: null,
    };

    async function withExtensions(
      fixture: Awaited<ReturnType<typeof renderActions>>,
      items: readonly ExtensionItem[],
    ): Promise<void> {
      mockBridge().set('extensions', { items, locked: null });
      await settle(fixture);
    }

    it('is there only while an extension has something to show, or while its popup is open, after Downloads', async () => {
      const fixture = await renderActions();
      await showWebPage(fixture);
      mockBridge().set('downloads', {
        items: [
          {
            id: 'd1',
            fileName: 'map.zip',
            url: 'https://example.com/map.zip',
            state: 'complete',
            receivedBytes: 10,
            totalBytes: 10,
            startedAt: 0,
            bytesPerSecond: 0,
          },
        ],
      });
      await settle(fixture);
      expect(actionNames(fixture)).toEqual(['Bookmark this tab', 'Downloads', 'Oriel menu']);

      await withExtensions(fixture, [claude]);
      expect(actionNames(fixture)).toEqual([
        'Bookmark this tab',
        'Downloads',
        'Extensions',
        'Oriel menu',
      ]);

      action(fixture, 'Extensions').click();
      await settle(fixture);
      await withExtensions(fixture, [{ ...claude, enabled: false }]);
      expect(actionNames(fixture)).toContain('Extensions');

      document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
      await settle(fixture);
      expect(actionNames(fixture)).toEqual(['Bookmark this tab', 'Downloads', 'Oriel menu']);
    });

    it('passes focus to a neighbour when it goes while it has focus, and the toolbar keeps its Tab stop', async () => {
      const fixture = await renderActions();
      const host: HTMLElement = fixture.nativeElement;
      await showWebPage(fixture);
      await withExtensions(fixture, [claude]);
      action(fixture, 'Extensions').focus();
      await settle(fixture);
      expect(tabStops(host)).toEqual(['Extensions']);

      await withExtensions(fixture, []);

      expect(actionNames(fixture)).toEqual(['Bookmark this tab', 'Oriel menu']);
      expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
      expect(tabStops(host)).toHaveLength(1);
    });
  });
});
