# AppMenu

The browser's main menu: a Material menu where every command shows its shortcut and announces it.

```html
<button matIconButton aria-label="Oriel menu" [matMenuTriggerFor]="menu"><mat-icon svgIcon="ori:more_vert" aria-hidden="true" /></button>
<mat-menu #menu="matMenu">
  <button mat-menu-item [oriShortcut]="'Mod+T'" oriShortcutScope="none" (click)="tabs.open()">
    <mat-icon svgIcon="ori:tab" aria-hidden="true" />
    <span>New tab</span>
    <kbd class="ori-menu-shortcut" aria-hidden="true">{{ 'Mod+T' | oriKeys }}</kbd>
  </button>
</mat-menu>
```

## Rules

- `oriShortcutScope="none"` only **announces** the shortcut (`aria-keyshortcuts`). Register the real handler once, globally, with `oriShortcut` or an Electron accelerator.
- Hide the visible hint from assistive technology (`aria-hidden="true"`) so the shortcut isn't read twice. `.ori-menu-shortcut` right-aligns it in monospace, in the muted text colour. While its item is hovered or focused the hint takes the item's own text colour: on the item's state layer the muted colour falls short of 7:1.
- Group commands with `mat-divider`. Labels are sentence case and start with a verb or noun, with no ellipsis unless a dialog follows.
