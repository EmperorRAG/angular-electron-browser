# DownloadItem

One download row: file type, name, progress with a spoken value, status and the actions that fit the state.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `download` (required) | `OriDownload` | `state`: in-progress, paused, complete, failed or cancelled |
| `announce` | `boolean` | default `true`. Set it to `false` where another list on show says the same news. |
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
- A row says only a change it sees. A row drawn with its download already finished says nothing, so a list that opens is not read out.
- Each row has one primary button: Pause, Resume, Show in folder or Retry. It is the same element in every state (`.ori-download-item__primary`), so focus stays on it when the state changes.
- Cancel shows while the download runs. When it leaves with focus on it, focus moves to the primary button.
- A finished file's name is a real `<button>`, underlined, that opens the file. Every icon action names its file: “Pause tide-tables-2027.pdf”.
- Failures show an icon, the word “Failed” and the reason in `mat-sys-error`.
