// A test extension loaded from a folder with the permission storage: one button keeps more than an extension may,
// the other a little.

function show(text) {
  return oriel.action.setView({
    lines: [{ text, tone: 'normal' }],
    buttons: [{ command: 'fill' }, { command: 'small' }],
    badge: null,
  });
}

async function keep(items) {
  try {
    await oriel.storage.set(items);
    await show('storage: ok');
  } catch (failure) {
    await show(`storage: ${failure.error}`);
  }
}

await show('storage: not tried');

oriel.on('commands.command', async ({ id }) => {
  if (id === 'fill') {
    await keep({ big: 'x'.repeat(1_100_000) });
  } else if (id === 'small') {
    await keep({ a: 1 });
  }
});
