# Snackbar

Short, after-the-fact feedback with at most one action (“Closed “Tide times” — Undo”). Open `OriNotice` in Angular Material's `MatSnackBar`. It shows the message, the action if there is one, then “Dismiss”.

```ts
private readonly snackBar = inject(MatSnackBar);
const notice = this.snackBar.openFromComponent<OriNotice, OriNoticeData>(OriNotice, {
  data: { message: 'Closed “Tide times, Hout Bay”', action: 'Undo' },
});
notice.onAction().subscribe(() => tabs.restore());
```

`OriNoticeData` is `{ message: string; action?: string }`. The action calls `dismissWithAction()`, and “Dismiss” and Escape call `dismiss()`. So `afterDismissed()` says which the person chose: `{ dismissedByAction }`. When you dismiss a notice from code, unsubscribe first, or your own dismissal reads as the person's.

## Rules

- `provideOriel()` sets `duration: 0`, so **snack bars never dismiss themselves** (WCAG 2.2.1 and AAA 2.2.3). Dismiss them from code when the moment has passed, for example on the next navigation.
- Messages are announced politely (`politeness: 'polite'`). Use one sentence with no trailing period, and a verb for the action.
- Never put something only in a snack bar that the person must act on. Use a dialog or prompt instead.

## Accessibility

- Every notice can be sent off. “Dismiss” is a text button, in words: an icon would need a tooltip. Escape dismisses while focus is in the notice.
- When the person acts or dismisses with focus in the notice, focus goes back to where it came from. If that has gone, focus is let go. It is never left on a button that is about to leave.
- The snack bar is drawn in the inverse colours, where the primary focus ring all but disappears (1.1 to 1.4 to 1). `component-overrides()` draws its buttons' ring in `mat-sys-inverse-primary`, at least 7:1 on `mat-sys-inverse-surface` in all four themes.
- A long word in the message breaks, so a file name or an address never pushes the buttons out of sight.
