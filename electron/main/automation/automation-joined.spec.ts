/**
 * The automation service over the real modules it is made of (`refs.ts`, `hit.ts`, `input.ts`, `chords.ts`,
 * `outline.ts`, `capture.ts`, …): what the joining of the parts must keep, found at the seam of the wiring (a table of
 * references that reads its window's documents as it is made). No module is mocked here, nor in
 * `automation.spec.ts` and `automation-ops.spec.ts`.
 */
import { NO_CONTROL } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { automationRig } from '../../testing/automation-fakes';
import { createAutomation } from './automation';

describe('the automation service over its real parts', () => {
  it('takes a window’s door, whose reference table reads its documents as it is made', async () => {
    // The rig hands the service its window `w1` as it is made: the table of references reads the window's
    // documents at once, before the window's entry is there.
    const rig = automationRig(createAutomation, {
      granted: { claude: ['automation', 'interface'] },
    });
    expect(rig.automation.control('w1')).toEqual(NO_CONTROL);
    expect(await rig.call('targets', {})).toEqual({
      ok: true,
      value: {
        tabs: [],
        windows: [
          { window: 'w1', size: { width: 1000, height: 700 }, interface: true, controlled: false },
        ],
        stopped: false,
      },
    });
  });

  it('lists a tab handed to the extension, and gives it back', async () => {
    const rig = automationRig(createAutomation);
    rig.addTab('t1', { url: 'https://example.com/' });
    rig.extensions.sites.set('claude https://example.com', 'allow');
    rig.automation.handOver('t1', 'claude');
    expect(rig.automation.controlled('t1')).toBe(true);
    expect(await rig.call('targets', {})).toMatchObject({
      ok: true,
      value: { tabs: [{ tab: 't1', how: 'handed', site: 'allow' }] },
    });
    rig.automation.takeBack('t1');
    await rig.clock.advance(0);
    expect(rig.automation.controlled('t1')).toBe(false);
    expect(rig.automation.control('w1')).toEqual(NO_CONTROL);
  });
});
