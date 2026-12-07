import { CdkConnectedOverlay, type ConnectedPosition } from '@angular/cdk/overlay';
import {
  afterNextRender,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  untracked,
  viewChild,
} from '@angular/core';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { Confirm } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { siteFacts } from './site-facts';
import { SiteInfoPanel } from './site-info-panel';

/** Under the start of the address bar. The panel keeps its own small gap below the bar. */
const POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top' },
];

/**
 * Site information: what the connection to the site is, what the site may do, and what can be done about the
 * site. A popup under the start of the address bar, on the CDK overlay, so the window UI is raised above the
 * page while it is open. It is not modal: Escape, a click outside it, and keyboard focus moving elsewhere in
 * the window all close it. It also closes when the tab shows another site, because it would no longer be true.
 */
@Component({
  selector: 'ori-site-info',
  imports: [CdkConnectedOverlay, SiteInfoPanel],
  template: `
    @if (opened(); as popup) {
      <ng-template
        cdkConnectedOverlay
        cdkConnectedOverlayFlexibleDimensions
        [cdkConnectedOverlayOrigin]="popup.origin"
        [cdkConnectedOverlayOpen]="popup.key === facts().key"
        [cdkConnectedOverlayPositions]="positions"
        [cdkConnectedOverlayViewportMargin]="12"
        [cdkConnectedOverlayMinWidth]="240"
        [cdkConnectedOverlayMinHeight]="120"
        (overlayOutsideClick)="close()"
        (detach)="closed()"
      >
        <ori-site-info-panel
          #panel
          [facts]="facts()"
          (dismiss)="close()"
          (clearData)="clearData()"
          (openSettings)="openSettings()"
        />
      </ng-template>
    }
  `,
  host: { '(document:focusin)': 'focusMoved($event)' },
})
export class SiteInfo {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  /** Whether the popup shows. The address bar's lock opens it; closing it sets this back to `false`. */
  readonly open = model(false);
  /** The address bar: the popup opens under its start. */
  readonly anchor = input<HTMLElement | null>(null);

  private readonly panel = viewChild('panel', { read: ElementRef<HTMLElement> });

  protected readonly positions = POSITIONS;
  protected readonly facts = computed(() => siteFacts(this.state.activeTab()));

  /**
   * What the popup was opened about and the button it hangs from, both as they were when it opened; `null`
   * while it is closed. When the tab comes to show something else the keys differ, and the popup goes.
   */
  protected readonly opened = computed(() => {
    // Only opening and closing are followed: the button and the key are read once, at the moment it opens.
    const origin = this.open() ? untracked(() => this.button()) : null;
    return origin ? { origin, key: untracked(() => this.facts().key) } : null;
  });

  /**
   * While the popup is open: keyboard focus that lands anywhere else in the window closes it. The person has
   * moved on, and what they went to (the address bar's suggestions, say) may need the room.
   */
  protected focusMoved(event: Event): void {
    const popup = this.opened();
    const to = event.target;
    if (!popup || !(to instanceof Node)) {
      return;
    }
    const inPanel = this.panel()?.nativeElement.contains(to) ?? false;
    if (!inPanel && !popup.origin.contains(to)) {
      this.open.set(false); // focus is where the person put it, and stays there
    }
  }

  /**
   * The site-information button of the address bar. The address bar does not hand it out, and makes a new one
   * when the connection changes kind, so it is looked up each time it is needed.
   */
  private button(): HTMLElement | null {
    const anchor = this.anchor();
    return anchor?.querySelector<HTMLElement>('button') ?? anchor;
  }

  /** Closes the popup from here. Focus goes back to the button first, while it is known where focus was. */
  protected close(): void {
    this.returnFocus();
    this.open.set(false);
  }

  /** The overlay closed itself: Escape was pressed, or the tab shows something else now. */
  protected closed(): void {
    this.open.set(false);
    // After the render that is under way: the address bar may be drawing a new button for the new page.
    afterNextRender(() => this.returnFocus(), { injector: this.injector });
  }

  /** Focus that is in the popup, or nowhere because the popup took it along, goes to the button. */
  private returnFocus(): void {
    const active = this.document.activeElement;
    const inPanel = this.panel()?.nativeElement.contains(active) ?? false;
    if (!active || active === this.document.body || inPanel) {
      this.button()?.focus();
    }
  }

  protected openSettings(): void {
    this.close();
    this.commands.run('open.settings');
  }

  protected clearData(): void {
    const { origin, subject, clearing } = this.facts();
    if (origin) {
      // The question is a dialog of its own. The popup closes first, so that the dialog gives focus back to
      // the address bar and not to a button that is gone.
      this.close();
      void this.clear(origin, subject, clearing);
    }
  }

  private async clear(origin: string, subject: string, clearing: string): Promise<void> {
    const confirmed = await this.confirm.ask({
      title: 'Clear cookies and site data?',
      message: `${clearing} It cannot be undone.`,
      confirm: 'Clear data',
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      await this.bridge.invoke('site:clear-data', { origin });
      this.notifier.show({ message: `Cookies and site data cleared for ${subject}` });
    } catch {
      this.notifier.show({
        message: `Cookies and site data for ${subject} were not cleared. Try again.`,
      });
    }
  }
}
