import type { Page } from '@playwright/test';
import type { TabContent } from '@oriel/contract';
import { expect, invoke, pageByUrl, slice, test } from '../support/app';
import { type SelfSignedSite, startSelfSignedSite } from '../support/self-signed-site';

let site: SelfSignedSite;

test.beforeAll(async () => {
  site = await startSelfSignedSite();
});

test.afterAll(async () => {
  await site.close();
});

const warning = (ui: Page) =>
  ui.getByRole('heading', { level: 1, name: 'Your connection is not private' });

/** What the tab on show has in its page area. */
async function contentOf(ui: Page): Promise<TabContent | undefined> {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === activeId)?.content;
}

/** Sends the tab on show to an address of the site, and returns the tab's id. */
async function go(ui: Page, url: string): Promise<string> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url });
  return activeId ?? '';
}

test.describe('a site whose certificate cannot be verified', () => {
  test('is stopped with a warning, and loads only when the person chooses to go on', async ({
    app,
    ui,
  }) => {
    const before = site.requests();
    const id = await go(ui, site.url);

    await expect(warning(ui)).toBeVisible();
    expect(await contentOf(ui)).toEqual({
      kind: 'certificate',
      error: expect.stringMatching(/^ERR_CERT_[A-Z_]+$/),
      host: site.host,
      failedUrl: site.url,
      passable: true,
    });

    // A yes that names another address than the warning's is no yes.
    await invoke(ui, 'nav:proceed', { id, failedUrl: 'https://other.example/' });
    await invoke(ui, 'nav:proceed', { id, failedUrl: `${site.url}other` });
    expect((await contentOf(ui))?.kind).toBe('certificate');
    // Nothing was asked of the site, and nothing sent to it.
    expect(site.requests()).toBe(before);

    // The way on is behind "Advanced".
    const onward = ui.getByRole('button', { name: `Continue to ${site.host} (unsafe)` });
    await expect(onward).toHaveCount(0);
    await ui.getByRole('button', { name: 'Advanced' }).click();
    await onward.click();

    const page = await pageByUrl(app, site.url);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Behind the warning');
    await expect.poll(() => contentOf(ui)).toEqual({ kind: 'web' });
    await expect(warning(ui)).toHaveCount(0);

    // The choice holds for the site's other pages, in this tab and in another.
    await go(ui, `${site.url}tides`);
    await expect(
      (await pageByUrl(app, `${site.url}tides`)).getByRole('heading', { level: 1 }),
    ).toHaveText('Behind the warning');
    await invoke(ui, 'tab:new', { url: `${site.url}charts` });
    await expect(
      (await pageByUrl(app, `${site.url}charts`)).getByRole('heading', { level: 1 }),
    ).toHaveText('Behind the warning');
  });

  test('is asked about again when it shows another certificate', async ({ app, ui }) => {
    const id = await go(ui, site.url);
    await expect(warning(ui)).toBeVisible();
    await invoke(ui, 'nav:proceed', { id, failedUrl: site.url });
    await pageByUrl(app, site.url);
    await expect.poll(() => contentOf(ui)).toEqual({ kind: 'web' });

    await site.renew();
    await go(ui, `${site.url}tides`);

    await expect(warning(ui)).toBeVisible();
    expect(await contentOf(ui)).toMatchObject({
      kind: 'certificate',
      failedUrl: `${site.url}tides`,
      passable: true,
    });
  });

  test('“Go back” leaves the warning for the page before it', async ({ ui }) => {
    await go(ui, site.url);
    await expect(warning(ui)).toBeVisible();

    await ui.getByRole('button', { name: 'Go back' }).click();

    await expect(warning(ui)).toHaveCount(0);
    await expect.poll(() => contentOf(ui)).toMatchObject({ kind: 'internal', page: 'newtab' });
    await expect(ui.getByRole('tab')).toHaveCount(1);
  });
});
