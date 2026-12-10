// Crasher: at "Crash" (`crash`) it keeps allocating JavaScript objects, and keeps every one, until its worker's
// heap is full: V8 then ends the renderer process that holds the host, as it ends any renderer out of memory.
//
// That is a death, not a breach: the test expects "It stopped. Oriel starts it again when it is needed."
// (`waiting`), main alive, and after the first delay (1 second) a new host at the next event, which runs. "Ping"
// (`ping`) is that harmless next event: it shows "Alive.". The count of deaths is tested with "Ping" alone, the
// host's renderer ended from main each time (extensions.spec.ts).

const kept = [];

oriel.on('commands.command', async ({ id }) => {
  if (id === 'ping') {
    await oriel.action.setView({
      lines: [{ text: 'Alive.', tone: 'normal' }],
      buttons: [{ command: 'crash' }, { command: 'ping' }],
      badge: null,
    });
    return;
  }
  if (id !== 'crash') {
    return;
  }
  for (;;) {
    // About 8 MB of doubles a step, in an array of the heap's own, grown as any array grows; none is let go.
    const chunk = [];
    for (let at = 0; at < 1_000_000; at += 1) {
      chunk.push(at + 0.5);
    }
    kept.push(chunk);
  }
});
