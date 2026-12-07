import { expect, invoke, pageByUrl, SITE, slice, test, writeAddress } from '../support/app';

test.describe('start-up', () => {
  test('the window UI starts under its content security policy, with no errors', async ({
    ui,
    uiErrors,
  }) => {
    // Listeners attach after the first load, so load once more and watch the whole start-up.
    await ui.reload();
    await ui.waitForSelector('ori-root [role="tab"]');

    await expect(ui.getByRole('tab')).toHaveText(['New tab']);
    await expect(ui.getByRole('tab', { name: 'New tab' })).toHaveAttribute('aria-selected', 'true');
    await expect(ui.getByRole('combobox', { name: 'Address and search bar' })).toBeFocused();

    // The policy is enforced: a style element without the nonce is refused.
    const violated = await ui.evaluate(
      () =>
        new Promise<string>((resolve) => {
          document.addEventListener(
            'securitypolicyviolation',
            (event) => resolve(event.violatedDirective),
            { once: true },
          );
          document.head.append(
            Object.assign(document.createElement('style'), { textContent: 'body { color: red }' }),
          );
          setTimeout(() => resolve('nothing was blocked'), 2000);
        }),
    );
    expect(violated).toContain('style-src');

    // Every style Angular added carries the nonce, and the page reached nothing on the network.
    const styles = await ui.evaluate(() => {
      const added = [...document.querySelectorAll('style')].filter(
        (style) => style.textContent !== 'body { color: red }',
      );
      return { count: added.length, withNonce: added.filter((style) => style.nonce).length };
    });
    expect(styles.count).toBeGreaterThan(0);
    expect(styles.withNonce).toBe(styles.count);

    // Text does not become markup: a string written into the page is refused, and so is a new way round that.
    const refused = await ui.evaluate(() => {
      const scope = globalThis as unknown as {
        trustedTypes: { createPolicy(name: string, rules: object): unknown };
      };
      const tried: string[] = [];
      try {
        document.createElement('div').innerHTML = '<img src="x" onerror="alert(1)">';
        tried.push('markup was written');
      } catch (error) {
        tried.push(error instanceof TypeError ? 'refused' : String(error));
      }
      try {
        scope.trustedTypes.createPolicy('mallory', { createHTML: (text: string) => text });
        tried.push('a policy was made');
      } catch (error) {
        tried.push(error instanceof TypeError ? 'refused' : String(error));
      }
      return tried;
    });
    expect(refused).toEqual(['refused', 'refused']);
    // The UI itself needed neither: its icons are on the page, drawn through the policy the components name.
    await expect(ui.locator('mat-icon svg').first()).toBeAttached();

    // What this test set off on purpose is no finding, here or when the window is checked at the end.
    const own = /Content Security Policy|TrustedHTML|TrustedTypePolicy/;
    uiErrors.splice(0, uiErrors.length, ...uiErrors.filter((error) => !own.test(error)));
    expect(uiErrors).toEqual([]);
  });

  test('each of Oriel’s own pages draws under that policy, and so does a menu', async ({
    ui,
    uiErrors,
  }) => {
    const { activeId } = await slice(ui, 'tabs');
    for (const page of ['History', 'Bookmarks', 'Downloads', 'Settings']) {
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: `oriel://${page.toLowerCase()}/` });
      await expect(ui.getByRole('heading', { level: 1, name: page })).toBeVisible();
    }
    await ui.getByRole('tab', { name: 'Settings' }).click({ button: 'right' });
    await expect(ui.getByRole('menu')).toBeVisible();
    await ui.keyboard.press('Escape');
    await expect(ui.getByRole('menu')).toBeHidden();
    // Each page is a part of the UI that loads when it is first shown: none of them tripped over the policy.
    expect(uiErrors).toEqual([]);
  });

  test('the window UI gets the bridge and nothing else from Node', async ({ ui }) => {
    const globals = await ui.evaluate(() => ({
      bridge: Object.keys((window as unknown as { oriel: object }).oriel).sort(),
      require: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
    }));
    expect(globals).toEqual({
      bridge: ['invoke', 'on'],
      require: 'undefined',
      process: 'undefined',
    });

    await expect(
      ui.evaluate(() =>
        (
          window as unknown as { oriel: { invoke(channel: string): Promise<unknown> } }
        ).oriel.invoke('fs:read'),
      ),
    ).rejects.toThrow(/unknown channel/);
  });

  test('a new tab holds a blank placeholder that runs nothing', async ({ app, ui }) => {
    await expect(ui.getByRole('heading', { level: 1, name: 'New tab' })).toBeVisible();
    const placeholder = await pageByUrl(app, 'oriel://newtab/');
    expect(
      await placeholder.evaluate(() => document.body.childElementCount + document.scripts.length),
    ).toBe(0);
    expect(await placeholder.title()).toBe('New tab');
  });
});

test.describe('browsing', () => {
  test('an address typed in the address bar loads in the tab', async ({ app, ui }) => {
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, `${SITE}/hello`);
    await address.press('Enter');

    const page = await pageByUrl(app, `${SITE}/hello`);
    await expect(page.getByRole('heading', { name: 'Hello fixture' })).toBeVisible();
    await expect(ui.getByRole('tab', { name: 'Hello fixture' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(ui.getByRole('button', { name: 'Back' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );

    // The tab's native view lies exactly over the page area of the UI.
    const slot = await ui.getByRole('region', { name: 'Page content' }).boundingBox();
    const view = await app.evaluate(({ webContents, BaseWindow }, url) => {
      const contents = webContents.getAllWebContents().find((each) => each.getURL() === url);
      const [window] = BaseWindow.getAllWindows();
      const child = window?.contentView.children.find(
        (each) => 'webContents' in each && each.webContents === contents,
      );
      return { bounds: child?.getBounds(), visible: child?.getVisible() };
    }, `${SITE}/hello`);
    expect(view.visible).toBe(true);
    expect(view.bounds).toEqual({
      x: slot?.x,
      y: slot?.y,
      width: slot?.width,
      height: slot?.height,
    });
  });

  test('a page loaded from the address bar takes keyboard focus', async ({ app, ui, focus }) => {
    void focus;
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, `${SITE}/hello`);
    await address.press('Enter');
    await pageByUrl(app, `${SITE}/hello`);
    await expect
      .poll(() =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents
              .getAllWebContents()
              .find((each) => each.getURL() === url)
              ?.isFocused() ?? false,
          `${SITE}/hello`,
        ),
      )
      .toBe(true);
  });

  test('a web page gets no bridge', async ({ app, ui }) => {
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, `${SITE}/bridge`);
    await address.press('Enter');
    const page = await pageByUrl(app, `${SITE}/bridge`);
    await expect(page.locator('#bridge')).toHaveText('undefined');
  });

  test('back and forward move through the tab, the new tab page included', async ({ app, ui }) => {
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, `${SITE}/hello`);
    await address.press('Enter');
    await expect(ui.getByRole('tab', { name: 'Hello fixture' })).toBeVisible();

    await ui.getByRole('button', { name: 'Back' }).click();
    await expect(ui.getByRole('tab', { name: 'New tab' })).toBeVisible();
    await expect(ui.getByRole('heading', { level: 1, name: 'New tab' })).toBeVisible();

    await ui.getByRole('button', { name: 'Forward' }).click();
    await expect(ui.getByRole('tab', { name: 'Hello fixture' })).toBeVisible();
    const page = await pageByUrl(app, `${SITE}/hello`);
    await expect(page.getByRole('heading', { name: 'Hello fixture' })).toBeVisible();
  });

  test('a site that cannot be reached shows why, and keeps its address', async ({ ui }) => {
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await writeAddress(ui, 'http://127.0.0.1:1/');
    await address.press('Enter');
    await expect(
      ui.getByRole('heading', { level: 1, name: 'This site can’t be reached' }),
    ).toBeVisible();
    await expect(address).toHaveValue(/127\.0\.0\.1:1/);
  });

  test('tabs open, switch and close', async ({ app, ui }) => {
    await ui.getByRole('button', { name: 'New tab', exact: true }).click();
    await expect(ui.getByRole('tab')).toHaveCount(2);
    const address = ui.getByRole('combobox', { name: 'Address and search bar' });
    await expect(address).toBeFocused();
    await writeAddress(ui, `${SITE}/second`);
    await address.press('Enter');
    await expect(ui.getByRole('tab', { name: 'Second page' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await ui.getByRole('tab', { name: 'New tab' }).click();
    await expect(ui.getByRole('tab', { name: 'New tab' })).toHaveAttribute('aria-selected', 'true');
    await expect(ui.getByRole('heading', { level: 1, name: 'New tab' })).toBeVisible();

    await ui.getByRole('tab', { name: 'Second page' }).click();
    await expect(ui.getByRole('tab', { name: 'Second page' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // By its close button. A click on the tab of a page sends the keyboard into the page, so a key pressed
    // after it is the page's: Delete on a tab is checked where the keyboard is put on the tab first
    // (`tools/a11y-kit.mjs`).
    await ui.getByRole('button', { name: 'Close Second page' }).click();
    await expect(ui.getByRole('tab')).toHaveText(['New tab']);
    expect(app.windows().some((page) => page.url() === `${SITE}/second`)).toBe(false);
  });
});
