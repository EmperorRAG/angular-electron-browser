// Unpermitted: it asks for no permission, and at "Try" (`try`) calls what it was not granted:
//
// 1. `automation.targets` with `{}`: an operation of a namespace it holds no permission for;
// 2. `nothing.there`: an operation of no namespace at all, which the runtime's `oriel` cannot even name;
// 3. `action.setView` with 13 lines, one more than a view may hold.
//
// Then it shows what main answered to each, one line each, with `action.setView`. Main answers each and the host
// lives: the test expects the lines "automation.targets: permission", "nothing.there: unknown" and
// "action.setView: arguments", the status "Running" and one host (extensions.spec.ts).
//
// Every call is made raw, through `self.postMessage`, with a counter of its own from 1, and every answer is read
// from the `result` messages themselves: a call of no namespace cannot be made through `oriel`, and a raw call
// beside the runtime's own would meet its numbering (main holds every call to the last one's number + 1). The
// runtime ignores a result whose number it did not give.

let last = 0;
const waiting = new Map();

self.addEventListener('message', ({ data }) => {
  if (data && data.type === 'result' && waiting.has(data.n)) {
    const settle = waiting.get(data.n);
    waiting.delete(data.n);
    settle(data.ok ? 'ok' : data.error);
  }
});

const call = (api, op, args) =>
  new Promise((settle) => {
    last += 1;
    waiting.set(last, settle);
    self.postMessage({ type: 'call', n: last, api, op, args });
  });

const line = (text) => ({ text, tone: 'normal' });

oriel.on('commands.command', async ({ id }) => {
  if (id !== 'try') {
    return;
  }
  const targets = await call('automation', 'targets', {});
  const nothing = await call('nothing', 'there', {});
  const thirteen = await call('action', 'setView', {
    lines: Array.from({ length: 13 }, (_, at) => line(`Line ${at + 1}.`)),
    buttons: [],
    badge: null,
  });
  await call('action', 'setView', {
    lines: [
      line(`automation.targets: ${targets}`),
      line(`nothing.there: ${nothing}`),
      line(`action.setView: ${thirteen}`),
    ],
    buttons: [{ command: 'try' }],
    badge: null,
  });
});
