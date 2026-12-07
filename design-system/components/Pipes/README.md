# Pipes

Three standalone, pure pipes for the things a browser shows all day.

| Pipe | Example | Result |
| --- | --- | --- |
| `oriDisplayUrl` | `{{ 'https://www.docs.example/guide?tab=forms' \| oriDisplayUrl }}` | `docs.example/guide?tab=forms` |
| `oriDisplayUrl: 'host'` | `{{ url \| oriDisplayUrl: 'host' }}` | `docs.example` |
| `oriBytes` | `{{ 4200000 \| oriBytes }}` | `4.2 MB` (locale-aware, `LOCALE_ID`) |
| `oriKeys` | `{{ 'Mod+Shift+T' \| oriKeys }}` | `Ctrl+Shift+T` / `⇧⌘T` |

## Rules

- `oriDisplayUrl` is for display only. Always navigate, copy and compare with the real URL. Non-HTTP(S) URLs are shown unchanged, so a `file:` or `javascript:` URL is never disguised.
- Import only the pipes a template uses.
