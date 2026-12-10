// Sample: the extension a person meets first. It does nothing to Oriel but show a view in the toolbar's
// Extensions popup, through the API as an extension is meant to call it.
//
// - As it loads: one line, "Ready.".
// - "Say hello" (`greet`): the lines "Hello from the sample." and `<b>not bold</b>` (muted), which Oriel must draw
//   as text and never as markup, the buttons "Say hello" and "Count", and the badge "1".
// - "Count" (`count`): the badge counts up, one a press.
//
// The test expects its whole journey (extensions.spec.ts): turned on after main's question, started by its first
// event, its view drawn as Oriel's own text, its badge counted, and its host ended when it is turned off.

let count = 0;

const show = () =>
  oriel.action.setView({
    lines: [
      { text: 'Hello from the sample.', tone: 'normal' },
      { text: '<b>not bold</b>', tone: 'muted' },
    ],
    buttons: [{ command: 'greet' }, { command: 'count' }],
    badge: String(count),
  });

oriel.on('commands.command', async ({ id }) => {
  if (id === 'greet') {
    count = 1;
    await show();
  } else if (id === 'count') {
    count += 1;
    await show();
  }
});

await oriel.action.setView({
  lines: [{ text: 'Ready.', tone: 'normal' }],
  buttons: [],
  badge: null,
});
