import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import {
  Component,
  computed,
  ElementRef,
  inject,
  model,
  type Signal,
  signal,
  viewChild,
} from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { OriToolbarAction } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { UiCommands } from '../../../commands/ui-commands';
import { DAMAGED_WORDS } from '../../../pages/extensions/folder-words';
import { ActionViewPart } from '../../../shared/action-view';
import { ListFocus } from '../../../shared/list-focus';
import { BrowserState } from '../../../state/browser-state';
import { TOOLBAR_POPUP, ToolbarPopup } from '../popup/popup';
import { tooltipSide } from '../tooltip-side';
import {
  type ExtensionSection,
  type ExtensionsRows,
  extensionsRows,
  tabsWords,
} from './extensions-rows';

let nextId = 0;

/**
 * The Extensions popup's rows for this window, from the browser's state. Call it in a field initialiser: the
 * toolbar asks it whether the button applies, and the button what to draw.
 */
export function extensionsRowsOf(): Signal<ExtensionsRows> {
  const state = inject(BrowserState);
  return computed(() => {
    const tab = state.activeTab();
    return extensionsRows({
      extensions: state.extensions(),
      control: state.control(),
      private: state.window().private,
      tab: tab ? { id: tab.id, web: tab.content.kind === 'web' } : null,
    });
  });
}

/**
 * The Extensions button and its popup. Each extension that has something to show here gets a section under a
 * heading Oriel writes, its name: Oriel's own rows for its control of this window, then the extension's view
 * (lines and buttons Oriel draws, never markup) in a box of its own, so that the view cannot pass for the rows. Whatever changes what an extension may do (handing it a tab,
 * letting it continue) only asks the main process, which asks the person in a box of the system's first; the
 * popup stays open and shows the answer as the state changes.
 *
 * While an extension holds a tab of this window or its interface, a dot on the button says so, and the button's
 * name says who and what.
 */
@Component({
  selector: 'ori-extensions-action',
  imports: [
    ActionViewPart,
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    ListFocus,
    MatButton,
    MatIcon,
    MatIconButton,
    OriToolbarAction,
    ToolbarPopup,
  ],
  templateUrl: './extensions-action.html',
  styleUrl: './extensions-action.scss',
})
export class ExtensionsAction {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  protected readonly side = tooltipSide();
  protected readonly popup = TOOLBAR_POPUP;
  protected readonly titleId = `ori-extensions-popup-title-${nextId++}`;

  /**
   * The popup is open, or has closed and not yet given focus back to the button. The toolbar keeps the button
   * for that long, also when nothing is left to show: the popup hangs from it and focus returns to it.
   */
  readonly showing = model(false);

  protected readonly open = signal(false);
  protected readonly rows = extensionsRowsOf();
  protected readonly sections = computed(() => this.rows().sections);

  /**
   * Where focus goes from a section that has gone: the heading of the next one, else "Manage extensions". Made
   * anew for each list of sections, so that it still knows the list the gone one was in.
   */
  protected readonly after = computed(() => {
    const ids = this.sections().map((section) => section.id);
    return (id: string): readonly string[] => {
      const at = ids.indexOf(id);
      return at < 0 ? [] : ids.slice(at + 1);
    };
  });
  /** "Manage extensions": where focus goes when no section is left to take it. */
  protected readonly manageButton = viewChild('manageExtensions', {
    read: ElementRef<HTMLElement>,
  });

  /** `1 tab`, `2 tabs`, after `{name} is using`. */
  protected readonly tabs = tabsWords;
  /** A loaded extension whose copy is not as pinned: the Extensions page's own words. */
  protected readonly damagedWords = DAMAGED_WORDS;

  protected headingId(index: number): string {
    return `${this.titleId}-${index}`;
  }

  protected show(): void {
    this.showing.set(true);
    this.open.set(true);
  }

  /** The overlay has closed, whatever closed it, and focus is back on the button. */
  protected closed(): void {
    this.open.set(false);
    this.showing.set(false);
  }

  protected command(section: ExtensionSection, command: string): void {
    void this.bridge.invoke('extensions:command', { id: section.id, command });
  }

  /** Asks main to hand the tab on show to the extension. Main asks the person before anything changes. */
  protected handOver(section: ExtensionSection): void {
    const tab = this.state.activeTab();
    if (!tab || !this.current(section)?.handOver) {
      return;
    }
    void this.bridge.invoke('control:hand-over', { tabId: tab.id, extensionId: section.id });
  }

  protected stop(section: ExtensionSection): void {
    void this.bridge.invoke('control:stop', { extensionId: section.id });
  }

  /** Asks main to let a stopped extension continue. Main asks the person first. */
  protected allowAgain(section: ExtensionSection): void {
    if (!this.current(section)?.canContinue) {
      return;
    }
    void this.bridge.invoke('control:allow-again', { extensionId: section.id });
  }

  protected manage(): void {
    this.commands.run('open.extensions');
    this.open.set(false);
  }

  /**
   * The section as the state has it now. A request that changes what an extension may do goes only while the
   * state still offers it: never from a private window, nor from one an extension controls.
   */
  private current(section: ExtensionSection): ExtensionSection | undefined {
    return this.sections().find((each) => each.id === section.id);
  }
}
