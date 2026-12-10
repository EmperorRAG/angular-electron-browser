/**
 * `host.js`: Oriel's classic script in the extension host's page (`oriel://ext-host/host.html`). It waits for
 * main's port and keeps it, starts the extension's module worker (`runtime.js`) at `start`, and relays between
 * the two: to the worker after `isToHost`; to main only after a check for no ports, a token bucket, `isFromHost`
 * and the size (plan A.4).
 *
 * Lead commit: a placeholder. P2 writes it.
 */
export {};
