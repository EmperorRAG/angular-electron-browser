import { OverlayKeyboardDispatcher } from '@angular/cdk/overlay';
import { Component, inject, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { overlayKindOf, OverlayWatch, provideOverlayWatch } from './overlay-watch';
import { Raise } from './raise';

@Component({
  imports: [MatMenu, MatMenuItem, MatMenuTrigger, MatTooltip],
  template: `
    <button type="button" [matMenuTriggerFor]="menu" matTooltip="More to do">More</button>
    <mat-menu #menu="matMenu">
      <button mat-menu-item type="button">Reload</button>
    </mat-menu>
  `,
})
class Host {
  readonly trigger = viewChild.required(MatMenuTrigger);
  readonly tooltip = viewChild.required(MatTooltip);
  readonly snackBar = inject(MatSnackBar);
}

describe('overlayKindOf', () => {
  const pane = (html: string, className = ''): HTMLElement => {
    const element = document.createElement('div');
    element.className = `cdk-overlay-pane ${className}`;
    element.innerHTML = html;
    return element;
  };

  it('knows a tooltip, a snack bar and everything else apart', () => {
    expect(overlayKindOf(pane('<mat-tooltip-component></mat-tooltip-component>'))).toBe('hint');
    expect(overlayKindOf(pane('', 'mat-mdc-tooltip-panel'))).toBe('hint');
    expect(overlayKindOf(pane('<mat-snack-bar-container></mat-snack-bar-container>'))).toBe(
      'docked',
    );
    expect(overlayKindOf(pane('<div class="mat-mdc-menu-panel"></div>'))).toBe('popup');
    expect(overlayKindOf(pane('<mat-dialog-container></mat-dialog-container>'))).toBe('popup');
  });
});

describe('OverlayWatch', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideOverlayWatch()] }));

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return fixture;
  }

  it('stands in for the keyboard dispatcher of the CDK', () => {
    expect(TestBed.inject(OverlayKeyboardDispatcher)).toBe(TestBed.inject(OverlayWatch));
  });

  it('raises the window UI while a menu is open, and marks it to wait for the raise', async () => {
    const fixture = await render();
    const raise = TestBed.inject(Raise);
    const watch = TestBed.inject(OverlayWatch);

    fixture.componentInstance.trigger().openMenu();
    await fixture.whenStable();

    expect(watch.open()).toBe(true);
    expect(raise.held()).toBe(true);
    const panel = document.querySelector('.mat-mdc-menu-panel');
    expect(panel?.closest('.ori-raises')).not.toBeNull();

    fixture.componentInstance.trigger().closeMenu();
    await fixture.whenStable();
    await expect.poll(() => watch.open()).toBe(false);
    expect(raise.held()).toBe(false);
  });

  it('leaves the page on top for a tooltip and for a snack bar', async () => {
    const fixture = await render();
    const raise = TestBed.inject(Raise);
    const watch = TestBed.inject(OverlayWatch);

    fixture.componentInstance.tooltip().show(0);
    await fixture.whenStable();
    await expect.poll(() => document.querySelector('mat-tooltip-component')).not.toBeNull();
    expect(raise.held()).toBe(false);

    const snackBar = fixture.componentInstance.snackBar.open('Bookmark removed', 'Undo');
    await fixture.whenStable();
    expect(document.querySelector('mat-snack-bar-container')).not.toBeNull();
    expect(raise.held()).toBe(false);
    expect(watch.open()).toBe(false);

    snackBar.dismiss();
    fixture.componentInstance.tooltip().hide(0);
    await fixture.whenStable();
  });
});
