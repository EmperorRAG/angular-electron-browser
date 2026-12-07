import {
  action,
  actionNames,
  callsTo,
  overlay,
  overlayButton,
  patchTab,
  renderActions,
  settle,
  showWebPage,
  TAB,
} from '../spec-helpers';

async function renderBlocked(count: number) {
  const fixture = await renderActions();
  await showWebPage(fixture);
  await patchTab(fixture, { blockedPopups: count });
  return fixture;
}

describe('BlockedPopups', () => {
  it('opens a menu that is described by how many pop-ups were blocked', async () => {
    const fixture = await renderBlocked(3);
    const button = action(fixture, 'Pop-ups blocked');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');

    button.click();
    await settle(fixture);

    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = overlay('[role="menu"]');
    expect(menu?.getAttribute('aria-label')).toBe('Pop-ups blocked');
    const count = document.getElementById(menu?.getAttribute('aria-describedby') ?? '');
    expect(count?.textContent?.trim()).toBe('3 pop-ups were blocked');
  });

  it('counts one pop-up in the singular', async () => {
    const fixture = await renderBlocked(1);
    action(fixture, 'Pop-ups blocked').click();
    await settle(fixture);
    expect(overlay('[role="menu"]')?.textContent).toContain('1 pop-up was blocked');
  });

  it('opens the blocked pop-up of this tab, then goes and passes focus on', async () => {
    const fixture = await renderBlocked(2);
    const button = action(fixture, 'Pop-ups blocked');
    button.focus();
    button.click();
    await settle(fixture);

    overlayButton('Open the blocked pop-up').click();
    await settle(fixture);

    expect(callsTo('popup:open')).toEqual([{ id: TAB }]);
    // The mock opens the pop-up in a new tab and has no more of them: the button is gone.
    await expect.poll(() => actionNames(fixture)).not.toContain('Pop-ups blocked');
    expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
  });
});
