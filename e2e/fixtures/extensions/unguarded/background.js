// Unguarded: each of its commands sends its host's page one thing that no extension may send, raw through
// `self.postMessage`. It makes no call through `oriel` at all, so the one call number it uses, 1, is the first
// main sees from this host, and only `twice` repeats it.
//
// - `minus`: a call numbered -1 (the page's guard refuses its shape).
// - `extra`: a call with a key the protocol does not name (the page's guard refuses its shape).
// - `port`: a well-formed call that carries a transferred `MessagePort` (the page refuses any port).
// - `twice`: two well-formed calls that both say 1 (main's client refuses a number out of order).
// - `done`: a `done` for an event main never sent (main's client refuses it).
// - `huge`: one call of more than 9,000,000 UTF-16 units (the page measures every message).
//
// Each ends the host and marks the extension broken for the run, "message". The test expects "Oriel stopped it:
// it sent a message no extension may send.", no host left, and main alive, for each of the six on a fresh app
// (extensions.spec.ts).

const view = { lines: [{ text: 'A call.', tone: 'normal' }], buttons: [], badge: null };
const call = (n) => ({ type: 'call', n, api: 'action', op: 'setView', args: view });

oriel.on('commands.command', ({ id }) => {
  switch (id) {
    case 'minus':
      self.postMessage(call(-1));
      break;
    case 'extra':
      self.postMessage({ ...call(1), extra: true });
      break;
    case 'port': {
      const { port1 } = new MessageChannel();
      self.postMessage(call(1), [port1]);
      break;
    }
    case 'twice':
      self.postMessage(call(1));
      self.postMessage(call(1));
      break;
    case 'done':
      self.postMessage({ type: 'done', e: 999_999 });
      break;
    case 'huge':
      self.postMessage({
        type: 'call',
        n: 1,
        api: 'action',
        op: 'setView',
        args: {
          lines: [{ text: 'x'.repeat(9_000_001), tone: 'normal' }],
          buttons: [],
          badge: null,
        },
      });
      break;
  }
});
