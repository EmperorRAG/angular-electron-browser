// A test extension loaded from a folder without the permission storage: its button tries to keep data anyway.

function show(text) {
  return oriel.action.setView({
    lines: [{ text, tone: 'normal' }],
    buttons: [{ command: 'try' }],
    badge: null,
  });
}

await show('storage: not tried');

oriel.on('commands.command', async ({ id }) => {
  if (id === 'try') {
    try {
      await oriel.storage.set({ a: 1 });
      await show('storage: ok');
    } catch (failure) {
      await show(`storage: ${failure.error}`);
    }
  }
});
