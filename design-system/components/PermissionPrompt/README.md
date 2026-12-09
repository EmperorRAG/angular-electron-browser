# PermissionPrompt

A site asking for a capability (camera, microphone, location, notifications, clipboard, the AI model on this computer). It is a non-modal dialog with Block and Allow at equal weight and an optional “Remember this decision”.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `origin` (required) | `string` | shown as its host, exactly: “meet.example wants to”, “www.meet.example wants to”. `www.` is not dropped: it is another site, with an answer of its own. Text that is no web address is shown as it is, for an asker without a host: “This file wants to” |
| `permission` (required) | `OriPermissionKind` | sets the icon and the sentence |
| `rememberable` | `boolean` | show the checkbox (default `true`) |
| `[(remember)]` | `boolean` | |
| `(decided)` | `OriPermissionDecision` | `{ permission, allow, remember }` |
| `(dismissed)` | `void` | Escape or ×: no decision |

```html
<ori-permission-prompt [origin]="request.origin" [permission]="request.kind" (decided)="answer(request, $event)" (dismissed)="defer(request)" />
```

## Accessibility

- `role="dialog"` with `aria-labelledby` (the heading) and `aria-describedby` (the request). It does not take focus when it appears. Move focus to it from the shell (the host has `tabindex="-1"`) or announce it.
- Escape dismisses. Block and Allow are both outlined: the prompt must not nudge.
