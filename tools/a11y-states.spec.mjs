// The window UI's accessibility tables (tools/a11y-states/) prove each state by a selector. A proof that names a
// command's menu item must spell it as the command table does, typographic quotes and all: Playwright folds no
// apostrophe, so `Stop extensions' control` never matches the item `Stop extensions’ control`, the state is never
// reached, and the gate is red in every theme without axe having looked at it.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_IDS, commandSpec } from '@oriel/contract';

const TABLES = new URL('./a11y-states/', import.meta.url);

/** Straight quotes for the typographic ones, so that two spellings of one text compare equal. */
function folded(text) {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

/** Every name a proof gives in quotes: `name="…"`, `aria-label="…"`, `name='…'`, `aria-label='…'`. */
function quotedNames(proof) {
  return [...proof.matchAll(/(?:name|aria-label)=(?:"([^"]*)"|'([^']*)')/g)].map(
    ([, double, single]) => double ?? single,
  );
}

const tables = await Promise.all(
  fs
    .readdirSync(TABLES)
    .filter((file) => file.endsWith('.mjs'))
    .sort()
    .map(async (file) => ({ file, states: (await import(new URL(file, TABLES).href)).STATES })),
);

const LABELS = COMMAND_IDS.map((id) => commandSpec(id).label);

describe('the accessibility tables’ proofs', () => {
  it('include the proof of the Oriel menu under control, by the command’s own label', () => {
    const state = tables
      .find((table) => table.file === 'toolbar.mjs')
      ?.states.find((each) => each.name === 'extensions: Oriel menu while a tab is under control');
    expect(state?.proof).toContain(`role=menuitem[name="${commandSpec('control.stop').label}"]`);
  });

  it('spell every command they name as the command table does', () => {
    const misspelt = tables.flatMap(({ file, states }) =>
      states.flatMap((state) =>
        typeof state.proof !== 'string'
          ? []
          : quotedNames(state.proof)
              .filter((name) => {
                const label = LABELS.find((each) => folded(each) === folded(name));
                return label !== undefined && label !== name;
              })
              .map((name) => `${file}: "${state.name}" names "${name}"`),
      ),
    );
    expect(misspelt).toEqual([]);
  });
});
