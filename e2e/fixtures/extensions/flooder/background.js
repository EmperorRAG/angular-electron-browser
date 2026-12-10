// Flooder: at "Flood" (`flood`) it posts messages to its host's page as fast as it can, in a loop, without
// waiting for any answer: well-formed calls of `action.setView`, raw through `self.postMessage`, numbered from 1
// by a counter of its own (it makes no call through `oriel`, so the runtime's numbering never meets it).
//
// The host's page lets 400 messages through at once and 200 a second after that, and main holds a host to 32
// open calls: either way Oriel ends the host and marks the extension broken for the run, "flood". The test
// expects "Oriel stopped it: it sent too many messages.", no host left, and main alive (extensions.spec.ts).

const view = { lines: [{ text: 'Flooding.', tone: 'normal' }], buttons: [], badge: null };

oriel.on('commands.command', ({ id }) => {
  if (id !== 'flood') {
    return;
  }
  for (let n = 1; n <= 100_000; n += 1) {
    self.postMessage({ type: 'call', n, api: 'action', op: 'setView', args: view });
  }
});
