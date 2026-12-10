// A test extension loaded from a folder: it shows how many notes it keeps, and its button adds one.
import { keepCount, readCount } from './count.js';

let count = await readCount();

function show() {
  return oriel.action.setView({
    lines: [{ text: `Notes kept: ${count}`, tone: 'normal' }],
    buttons: [{ command: 'add' }],
    badge: null,
  });
}

await show();

oriel.on('commands.command', async ({ id }) => {
  if (id === 'add') {
    count += 1;
    await keepCount(count);
    await show();
  }
});
