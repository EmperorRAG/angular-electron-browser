import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuContent, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { type CommandId, commandSpec } from '@oriel/contract';
import { OriKeys, OriShortcut, OriToolbarAction } from 'oriel-ui';
import { UiCommands } from '../../../commands/ui-commands';
import { BrowserState } from '../../../state/browser-state';
import { shortcutHint } from '../shortcut-hint';
import { tooltipSide } from '../tooltip-side';

let nextId = 0;

const PERCENT = new Intl.NumberFormat('en', { style: 'percent' });

interface MenuEntry {
  readonly id: CommandId;
  readonly icon: string;
  /** What the command needs before it can do anything. */
  readonly needs?: 'closedTab' | 'webPage';
}

/** A menu item as the template draws it. */
interface MenuItem {
  readonly id: CommandId;
  readonly icon: string;
  readonly label: string;
  /** The shortcut to show and announce, or `''`. */
  readonly keys: string;
  readonly available: boolean;
}

/** The menu from top to bottom, a divider between groups. `'zoom'` is the row that steps the zoom. */
const GROUPS: readonly (readonly MenuEntry[] | 'zoom')[] = [
  [
    { id: 'tab.new', icon: 'ori:tab' },
    { id: 'window.new', icon: 'ori:open_in_new' },
    { id: 'window.newPrivate', icon: 'ori:lock' },
  ],
  [
    { id: 'tab.reopen', icon: 'ori:replay', needs: 'closedTab' },
    { id: 'open.history', icon: 'ori:history' },
    { id: 'open.downloads', icon: 'ori:download' },
    { id: 'open.bookmarks', icon: 'ori:bookmark' },
  ],
  'zoom',
  [
    { id: 'page.print', icon: 'ori:description', needs: 'webPage' },
    { id: 'find.open', icon: 'ori:search', needs: 'webPage' },
  ],
  [
    { id: 'data.clear', icon: 'ori:delete' },
    { id: 'open.settings', icon: 'ori:settings' },
  ],
];

/**
 * The Oriel menu, always the last action of the toolbar. Every item runs a command, shows the command's
 * shortcut and announces it (`aria-keyshortcuts`); the zoom row has no room to show its shortcuts beside the
 * items, so their tooltips show them. The zoom row steps the active tab's zoom without closing the menu and says
 * the new percentage. The `menu.open` command opens the menu with focus on its first item.
 *
 * The styles are not encapsulated, because the menu's panel is drawn in an overlay, outside this component's
 * element. Every selector starts with a class of this component.
 */
@Component({
  selector: 'ori-oriel-menu',
  imports: [
    MatDivider,
    MatIcon,
    MatIconButton,
    MatMenu,
    MatMenuContent,
    MatMenuItem,
    MatMenuTrigger,
    MatTooltip,
    OriKeys,
    OriShortcut,
    OriToolbarAction,
  ],
  templateUrl: './oriel-menu.html',
  styleUrl: './oriel-menu.scss',
  encapsulation: ViewEncapsulation.None,
  host: { class: 'ori-oriel-menu-action' },
})
export class OrielMenu {
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly hint = shortcutHint();
  protected readonly side = tooltipSide();
  private readonly ids = nextId++;
  protected readonly zoomLabelId = `ori-oriel-menu-zoom-label-${this.ids}`;
  protected readonly percentId = `ori-oriel-menu-zoom-${this.ids}`;
  protected readonly fullScreenLabel = commandSpec('view.fullscreen').label;

  private readonly trigger = viewChild.required(MatMenuTrigger);
  protected readonly open = signal(false);

  protected readonly menuKeys = computed(() => this.commands.keys('menu.open'));
  protected readonly zoomOutKeys = computed(() => this.commands.keys('zoom.out'));
  protected readonly zoomInKeys = computed(() => this.commands.keys('zoom.in'));
  protected readonly fullScreenKeys = computed(() => this.commands.keys('view.fullscreen'));
  protected readonly zoomOutHint = computed(() => this.hint('zoom.out'));
  protected readonly zoomInHint = computed(() => this.hint('zoom.in'));
  protected readonly fullScreenHint = computed(() => this.hint('view.fullscreen'));

  protected readonly percentText = computed(() =>
    PERCENT.format((this.state.activeTab()?.zoomPercent ?? 100) / 100),
  );

  protected readonly groups = computed<readonly (readonly MenuItem[] | 'zoom')[]>(() => {
    const has = {
      closedTab: this.state.canReopenClosed(),
      webPage: this.state.activeTab()?.content.kind === 'web',
    };
    return GROUPS.map((group) =>
      group === 'zoom'
        ? group
        : group.map(({ id, icon, needs }) => ({
            id,
            icon,
            label: commandSpec(id).label,
            keys: this.commands.keys(id),
            available: !needs || has[needs],
          })),
    );
  });

  private readonly onOpen = this.commands.handle('menu.open', () => {
    const trigger = this.trigger();
    trigger.openMenu();
    // The command comes from a key, so the first item shows the keyboard's focus ring. Opened from code, the
    // menu would focus the item without one.
    trigger.menu?.focusFirstItem('keyboard');
  });

  // The zoom row keeps the menu open, so the menu itself has to say what a step did.
  private readonly sayZoom = effect(() => {
    const percent = this.percentText();
    if (untracked(this.open)) {
      void this.announcer.announce(`Zoom ${percent}`);
    }
  });

  /** An item that is not available stays in the menu and can be focused, so its click still arrives here. */
  protected run(item: MenuItem): void {
    if (item.available) {
      this.commands.run(item.id);
    }
  }

  /** Steps the zoom and keeps the menu open: the menu closes on any click that reaches its panel. */
  protected step(event: Event, id: 'zoom.in' | 'zoom.out'): void {
    event.stopPropagation();
    this.commands.run(id);
  }

  protected fullScreen(): void {
    this.commands.run('view.fullscreen');
  }
}
