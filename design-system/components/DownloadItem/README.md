# DownloadItem

One download row: file type, name, progress with a spoken value, status and the actions that fit the state.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `download` (required) | `OriDownload` | `state`: in-progress, paused, complete, failed or cancelled |
| `(pause)` `(resume)` `(cancel)` `(retry)` `(openFile)` `(showInFolder)` | id | |

The host is a `listitem`. Wrap rows in a named list:

```html
<div role="list" aria-label="Downloads">
  @for (d of downloads(); track d.id) {
    <ori-download-item [download]="d" (cancel)="downloads.cancel($event)" (openFile)="shell.openPath($event)" />
  }
</div>
```

## Accessibility

- Progress is a named `progressbar` with `aria-valuetext` (“1.8 MB of 4.2 MB”).
- Completion and failure are announced **once** through a polite `role="status"` region. Progress ticks are not announced.
- A finished file's name is a real `<button>`, underlined, that opens the file. Every icon action names its file: “Pause tide-tables-2027.pdf”.
- Failures show an icon, the word “Failed” and the reason in `mat-sys-error`.
