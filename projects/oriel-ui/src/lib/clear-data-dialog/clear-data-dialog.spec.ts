import { TestKey } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSelectHarness } from '@angular/material/select/testing';
import { OriClearDataRequest } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriClearDataDialog } from './clear-data-dialog';

/** The page the dialog opens over. */
@Component({ template: '' })
class Page {}

/** Opens the dialog as an app does, and collects what it closes with. */
async function open() {
  TestBed.configureTestingModule({
    providers: [provideOriel(), { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  const fixture = TestBed.createComponent(Page);
  const ref = TestBed.inject(MatDialog).open<OriClearDataDialog, void, OriClearDataRequest>(OriClearDataDialog);
  const closed: (OriClearDataRequest | undefined)[] = [];
  ref.afterClosed().subscribe((request) => closed.push(request));
  await fixture.whenStable();
  const container = document.querySelector<HTMLElement>('mat-dialog-container')!;
  const button = (name: string) =>
    [...container.querySelectorAll('button')].find((each) => each.textContent?.trim() === name)!;
  return {
    closed,
    container,
    button,
    settle: () => fixture.whenStable(),
    timeRange: () => TestbedHarnessEnvironment.documentRootLoader(fixture).getHarness(MatSelectHarness),
  };
}

describe('OriClearDataDialog', () => {
  afterEach(() => TestBed.inject(MatDialog).closeAll());

  it('leaves its title, content and actions in Material’s dialog column: neither host nor form draws a box', async () => {
    const { container } = await open();
    const host = container.querySelector('ori-clear-data-dialog')!;
    const formElement = container.querySelector('form.ori-clear-data')!;

    expect(getComputedStyle(host).display).toBe('contents');
    expect(getComputedStyle(formElement).display).toBe('contents');
    // The three parts Material lays out: a title, content that scrolls, and actions.
    expect(formElement.querySelector(':scope > [mat-dialog-title]')).not.toBeNull();
    expect(formElement.querySelector(':scope > mat-dialog-content')).not.toBeNull();
    expect(formElement.querySelector(':scope > mat-dialog-actions')).not.toBeNull();
  });

  it('submits its form: "Clear data" closes the dialog with what was chosen', async () => {
    const { closed, button, settle } = await open();

    button('Clear data').click();
    await settle();

    expect(closed).toEqual([{ range: 'hour', history: true, cookies: true, cache: true, downloads: false }]);
  });

  it('closes with nothing on Cancel', async () => {
    const { closed, button, settle } = await open();

    button('Cancel').click();
    await settle();

    expect(closed).toEqual([undefined]);
  });

  it('opens "Time range" on an arrow key, and does not choose the next range with it', async () => {
    const { closed, button, settle, timeRange } = await open();
    const list = await timeRange();

    await (await list.host()).sendKeys(TestKey.DOWN_ARROW);
    await settle();

    expect(await list.isOpen()).toBe(true);
    expect(await list.getValueText()).toBe('Last hour');

    await (await list.host()).sendKeys(TestKey.ESCAPE);
    button('Clear data').click();
    await settle();
    expect(closed[0]?.range).toBe('hour');
  });

  it('asks for at least one kind of data, and keeps "Clear data" from clearing nothing', async () => {
    const { closed, container, button, settle } = await open();
    for (const name of ['Browsing history', 'Cookies and site data', 'Cached images and files']) {
      const box = [...container.querySelectorAll('mat-checkbox')].find((each) => each.textContent?.includes(name));
      box?.querySelector('input')?.click();
    }
    await settle();

    expect(container.querySelector('[role=alert]')?.textContent?.trim()).toBe('Choose at least one kind of data to clear.');
    expect(button('Clear data').getAttribute('aria-disabled')).toBe('true');
    button('Clear data').click();
    await settle();
    expect(closed).toEqual([]);
  });
});
