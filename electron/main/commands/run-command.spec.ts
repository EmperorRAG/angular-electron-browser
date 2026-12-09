import { describe, expect, it, vi } from 'vitest';
import type { Services } from '../services';
import type { OrielWindow } from '../windows/window';
import type { WindowManager } from '../windows/window-manager';
import { createCommandRunner } from './run-command';

/** A window whose tab on show is `active`, over services that record what they are asked. */
function setUp(active: string | null) {
  const translation = { showOriginal: vi.fn() };
  const pictures = { showOriginal: vi.fn() };
  const run = createCommandRunner({
    services: { translation, pictures } as unknown as Services,
    windows: {} as WindowManager,
    quit: vi.fn(),
  });
  const window = {
    tabs: { leaveFullscreen: () => false, activeId: () => active },
    sendCommand: vi.fn(),
  } as unknown as OrielWindow;
  return { run, window, translation, pictures };
}

describe('"Show original"', () => {
  it('puts back both the text and the pictures of the tab on show', () => {
    const { run, window, translation, pictures } = setUp('tab-1');
    run('page.showOriginal', window, 'page');
    expect(translation.showOriginal).toHaveBeenCalledExactlyOnceWith('tab-1');
    expect(pictures.showOriginal).toHaveBeenCalledExactlyOnceWith('tab-1');
  });

  it('asks neither service when no tab is on show', () => {
    const { run, window, translation, pictures } = setUp(null);
    run('page.showOriginal', window, 'ui');
    expect(translation.showOriginal).not.toHaveBeenCalled();
    expect(pictures.showOriginal).not.toHaveBeenCalled();
  });
});
