# Snackbar

Short, after-the-fact feedback with at most one action (“Closed “Tide times” — Undo”). Use Angular Material's `MatSnackBar` directly.

```ts
private readonly snackBar = inject(MatSnackBar);
this.snackBar.open('Closed “Tide times, Hout Bay”', 'Undo').onAction().subscribe(() => tabs.restore());
```

## Rules

- `provideOriel()` sets `duration: 0`, so **snack bars never dismiss themselves** (WCAG 2.2.1 and AAA 2.2.3). Dismiss them from code when the moment has passed, for example on the next navigation.
- Messages are announced politely (`politeness: 'polite'`). Use one sentence with no trailing period, and a verb for the action.
- Never put something only in a snack bar that the person must act on. Use a dialog or prompt instead.
