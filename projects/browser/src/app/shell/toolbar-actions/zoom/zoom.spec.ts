import {
  action,
  actionNames,
  callsTo,
  overlay,
  overlayButton,
  patchTab,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
} from '../spec-helpers';

async function renderZoomed(percent: number) {
  const fixture = await renderActions();
  await showWebPage(fixture);
  await patchTab(fixture, { zoomPercent: percent });
  return fixture;
}

const status = (): string | undefined => overlay('[role="status"]')?.textContent?.trim();

describe('ZoomAction', () => {
  it('shows the percentage, and its name holds the text it shows', async () => {
    const fixture = await renderZoomed(125);
    const button = action(fixture, 'Zoom: 125%');
    expect(button.textContent?.trim()).toBe('125%');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(overlay('[role="dialog"]')).toBeNull();
  });

  it('opens a popup that steps the zoom, says the percentage and stays open', async () => {
    const fixture = await renderZoomed(125);
    action(fixture, 'Zoom: 125%').click();
    await settle(fixture);

    const popup = overlay('[role="dialog"]');
    expect(popup?.getAttribute('aria-label')).toBe('Zoom');
    expect(popup?.getAttribute('aria-modal')).toBe('true');
    expect(status()).toBe('125%');
    expect(overlayButton('Zoom out').getAttribute('aria-keyshortcuts')).toBe('Control+-');
    expect(overlayButton('Zoom in').getAttribute('aria-keyshortcuts')).toBe('Control+=');
    expect(overlayButton('Reset').getAttribute('aria-keyshortcuts')).toBe('Control+0');

    overlayButton('Zoom in').click();
    await settle(fixture);
    expect(status()).toBe('135%');
    expect(action(fixture, 'Zoom: 135%').getAttribute('aria-expanded')).toBe('true');

    overlayButton('Zoom out').click();
    await settle(fixture);
    overlayButton('Zoom out').click();
    await settle(fixture);
    expect(status()).toBe('115%');
    expect(overlay('[role="dialog"]')).not.toBeNull();
    expect(callsTo('command:run')).toEqual([
      { id: 'zoom.in' },
      { id: 'zoom.out' },
      { id: 'zoom.out' },
    ]);
  });

  it('shows each shortcut under its button, and has it read out once', async () => {
    const fixture = await renderZoomed(125);
    action(fixture, 'Zoom: 125%').click();
    await settle(fixture);

    for (const [name, keys] of [
      ['Zoom out', 'Ctrl+-'],
      ['Zoom in', 'Ctrl+='],
      ['Reset', 'Ctrl+0'],
    ]) {
      const button = overlayButton(name);
      const hint = button.nextElementSibling;
      expect(hint?.tagName, name).toBe('KBD');
      expect(hint?.textContent?.trim(), name).toBe(keys);
      // For the eye only: the button announces the shortcut itself.
      expect(hint?.getAttribute('aria-hidden'), name).toBe('true');
      expect(button.getAttribute('aria-keyshortcuts'), name).toBeTruthy();
      // A tooltip with the shortcut in it would be a description: the name and the shortcut, heard again.
      expect(button.getAttribute('aria-describedby'), name).toBeNull();
    }
  });

  it('closes on Escape and on a click outside, and gives focus back to its button', async () => {
    const fixture = await renderZoomed(125);
    const button = action(fixture, 'Zoom: 125%');
    button.focus();
    button.click();
    await settle(fixture);

    pressEscape();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);

    button.click();
    await settle(fixture);
    overlay('.cdk-overlay-backdrop')?.click();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps its button at 100% while the popup is open, then passes focus on', async () => {
    const fixture = await renderZoomed(110);
    const button = action(fixture, 'Zoom: 110%');
    button.focus();
    button.click();
    await settle(fixture);

    overlayButton('Zoom out').click();
    await settle(fixture);
    expect(status()).toBe('100%');
    expect(actionNames(fixture)).toContain('Zoom: 100%');

    pressEscape();
    await settle(fixture);
    expect(actionNames(fixture)).toEqual(['Bookmark this tab', 'Oriel menu']);
    expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
  });

  it('resets the zoom and closes', async () => {
    const fixture = await renderZoomed(150);
    const button = action(fixture, 'Zoom: 150%');
    button.focus();
    button.click();
    await settle(fixture);

    overlayButton('Reset').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([{ id: 'zoom.reset' }]);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(actionNames(fixture)).toEqual(['Bookmark this tab', 'Oriel menu']);
    expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
  });
});
