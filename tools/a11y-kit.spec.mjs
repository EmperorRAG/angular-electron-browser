// What the accessibility kit does with a text whose contrast axe leaves unjudged (`judge` in a11y-kit.mjs).
// Each case is a small page in Playwright's Chromium, the browser both gates run in (`npm run setup`).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { axe, failures, launchChromium, surfaces } from './a11y-kit.mjs';

/** 2.84:1 on white: fails the rule for 4.5:1. */
const GREY = '#999';
const FAILS = 'color-contrast (serious) Elements must meet minimum color contrast ratio thresholds';
const WORDS = 'Plenty of words to judge.';

const html = (body, css = '') => `<!doctype html>
<html lang="en">
  <head>
    <title>Case</title>
    <style>
      body { margin: 0; background: #fff; color: #111; font: 16px/1.5 sans-serif; }
      main { padding: 24px; }
      p { margin: 0; }
      .frame { position: relative; }
      .lid { position: absolute; inset: 0; }
      ${css}
    </style>
  </head>
  <body>
    <main>
      <h1>Case</h1>
      ${body}
    </main>
  </body>
</html>`;

/** A text with a box laid over it, as Material lays a ripple over the text of a menu item. */
const under = (lid, colour = '#111') =>
  `<div class="frame"><p id="text" style="color: ${colour}">${WORDS}</p>${lid}</div>`;

let browser;
beforeAll(async () => {
  browser = await launchChromium();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

/** The kit's problems for a page, and what `after` reads from the page once the kit is done with it. */
async function judged(body, { css, skip, after } = {}) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await page.setContent(html(body, css));
    await page.evaluate(() => {
      document.querySelectorAll('[popover]').forEach((surface) => surface.showPopover());
      document.querySelectorAll('[data-scroll]').forEach((box) => {
        box.scrollTop = Number(box.dataset.scroll);
      });
    });
    failures.length = 0;
    await axe(page, 'case', skip);
    const problems = failures.map((line) => line.replace(/^case: /, ''));
    return after ? { problems, read: await page.evaluate(after) } : problems;
  } finally {
    failures.length = 0;
    await page.close();
  }
}

describe('a text under a box that draws nothing', { timeout: 30_000 }, () => {
  it('is judged, and is no problem with enough contrast', async () => {
    expect(await judged(under('<div class="lid"></div>'))).toEqual([]);
  });

  it('is judged, and fails the rule with too little contrast', async () => {
    expect(await judged(under('<div class="lid"></div>', GREY))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is judged under a box inside a box', async () => {
    const lids = '<div class="lid"><div class="lid"><div class="lid"></div></div></div>';
    expect(await judged(under(lids, GREY))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged under a box that holds something drawn elsewhere', async () => {
    // The box is hidden for the moment, and what it holds is not: the note, which waits for a verdict of its
    // own under a second box, gets one in the same round.
    const lid =
      `<div class="lid"><p id="note" style="position: absolute; top: 60px; color: ${GREY}">` +
      'A note below the text.<span class="lid"></span></p></div>';
    expect(await judged(under(lid, GREY))).toEqual([`${FAILS} — #text (2.84:1) | #note (2.84:1)`]);
  });

  it('is judged apart from the text of a scroller that lies over it', async () => {
    // The scroller draws nothing, and is set aside while the first line is judged. Its own line, which waits
    // under a box too, is judged in another round: axe fails on a text whose scroller it cannot see.
    const scroller =
      '<div class="lid" tabindex="0" style="overflow: auto"><div style="height: 24px"></div>' +
      `${under('<div class="lid"></div>', GREY)}<div style="height: 200px"></div></div>`;
    const first = `<p id="first" style="color: ${GREY}">One line.</p>`;
    expect(await judged(`<div class="frame">${first}${scroller}</div>`)).toEqual([
      `${FAILS} — #first (2.84:1) | #text (2.84:1)`,
    ]);
    // So it is when the scroller's line comes first.
    expect(await judged(`<div class="frame">${scroller}${first}</div>`)).toEqual([
      `${FAILS} — #text (2.84:1) | #first (2.84:1)`,
    ]);
  });

  it('leaves the page as it was', async () => {
    const lid = '<div id="lid" class="lid" style="opacity: 1"><span id="inside"></span></div>';
    const { problems, read } = await judged(under(lid), {
      after: () => ({
        hidden: [...document.querySelectorAll('*')].filter(
          (element) => getComputedStyle(element).visibility !== 'visible',
        ).length,
        marked: document.querySelectorAll('[data-gate-judge]').length,
        lid: document.querySelector('#lid').style.cssText,
        inside: document.querySelector('#inside').hasAttribute('style'),
      }),
    });
    expect(problems).toEqual([]);
    expect(read).toEqual({ hidden: 0, marked: 0, lid: 'opacity: 1;', inside: false });
  });
});

describe('a text under something that draws', { timeout: 30_000 }, () => {
  const veil = (more = '') =>
    `<div id="lid" class="lid" style="background: rgb(255 255 255 / 60%); ${more}"></div>`;

  it('is a problem, named with what lies over it', async () => {
    expect(await judged(under(veil()))).toEqual([
      'color-contrast: not judged (under div.lid#lid; axe: bgOverlap) — #text',
    ]);
  });

  it('is a problem under a box that holds text of its own', async () => {
    expect(await judged(under('<div id="lid" class="lid">Other words.</div>'))).toEqual([
      'color-contrast: not judged (under div.lid#lid; axe: bgOverlap) — #text',
    ]);
  });

  it('is a problem under a box that draws with a pseudo-element only', async () => {
    const css = '#lid::before { content: ""; position: absolute; inset: 0; background: #fff9; }';
    expect(await judged(under('<div id="lid" class="lid"></div>'), { css })).toEqual([
      'color-contrast: not judged (under div.lid#lid; axe: bgOverlap) — #text',
    ]);
  });

  it('is judged by axe as if it were in sight under a surface that is fixed', async () => {
    // axe keeps what is fixed apart from the page: to it, nothing fixed lies over a text of the page.
    expect(await judged(under(veil('position: fixed;')))).toEqual([]);
    expect(await judged(under(veil('position: fixed;'), GREY))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is judged by axe as if it were in sight under what another scroller holds', async () => {
    // For what lies over a text, axe looks in the text's own scroller and in the boxes around it, never into
    // another scroller: to it, the block in this one does not lie over the text.
    const block = '<div id="block" style="height: 60px; background: #111"></div>';
    const page = (lid) =>
      `<div class="frame" style="height: 120px"><p id="text">${WORDS}</p>${lid}</div>`;
    const pane = (more = '') =>
      `<div id="pane" class="lid" tabindex="0" style="overflow: auto; ${more}">${block}` +
      '<div style="height: 200px"></div></div>';
    expect(await judged(page(pane()))).toEqual([]);
    // The scroller itself is seen where it draws, and so is the same block in a box that does not scroll.
    expect(await judged(page(pane('background: #eee;')))).toEqual([
      'color-contrast: not judged (under div.lid#pane; axe: bgOverlap) — #text',
    ]);
    expect(await judged(page(`<div class="lid">${block}</div>`))).toEqual([
      'color-contrast: not judged (under div#block; axe: bgOverlap) — #text',
    ]);
  });

  it('is left alone under a bar that is sticky, and judged where its scroller shows it clear', async () => {
    // Two lines are in sight, and the bar lies over the second one. A stride on, that line is the first.
    const page = (position, colour = '#111') =>
      '<div tabindex="0" style="height: 48px; overflow: auto">' +
      `<p>One line.</p><p id="text" style="color: ${colour}">${WORDS}</p><p>More.</p><p>More.</p>` +
      `<div id="bar" style="position: ${position}; bottom: 0; height: 24px; background: #eee"></div>` +
      '</div>';
    expect(await judged(page('sticky'))).toEqual([]);
    expect(await judged(page('sticky', GREY))).toEqual([`${FAILS} — #text (2.84:1)`]);
    // The same bar, drawn in the same place without being sticky, is a problem.
    expect(await judged(page('relative; top: -72px'))).toEqual([
      'color-contrast: not judged (under div#bar; axe: bgOverlap) — #text',
    ]);
  });

  it('is left alone under a surface the gate names', async () => {
    surfaces.push('#lid');
    try {
      expect(await judged(under(veil()))).toEqual([]);
    } finally {
      surfaces.pop();
    }
  });

  it('is a problem when the surface that draws over it is its own', async () => {
    const sheet = `<div style="position: fixed; inset: 80px 24px auto">${under(veil())}</div>`;
    expect(await judged(sheet)).toEqual([
      'color-contrast: not judged (under div.lid#lid; axe: bgOverlap) — #text',
    ]);
  });
});

describe('a text in the top layer', { timeout: 30_000 }, () => {
  // axe orders boxes without the top layer, and so takes a fixed bar that has a z-index to lie over the
  // popover's text.
  const page = (colour) =>
    '<p id="bar" style="position: fixed; z-index: 1; inset: 80px 24px auto; background: #fff">' +
    'Words of a bar.</p>' +
    '<div popover="manual" style="inset: 80px auto auto 24px; margin: 0; border: 0; padding: 0">' +
    `<p id="text" style="color: ${colour}">Option one of the list</p></div>`;

  it('is judged, whatever axe takes to lie over it', async () => {
    expect(await judged(page('#111'))).toEqual([]);
    expect(await judged(page(GREY))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is left alone where a surface that was opened later lies over part of it', async () => {
    // The panel comes before the text in the sheet, so axe takes it for a background that ends halfway down
    // the line. As an open popover it is on top in truth, as a select's panel is over its dialog.
    const sheet = (panel) =>
      '<div popover="manual" style="inset: 80px auto auto 24px; margin: 0; border: 0; padding: 24px; ' +
      'width: 400px; background: #fff">' +
      `<div ${panel} style="position: fixed; inset: 104px auto auto 24px; margin: 0; border: 0; ` +
      'padding: 0; width: 448px; height: 16px; background: #eee"></div>' +
      `<p id="text" style="position: relative">${WORDS}</p></div>`;
    expect(await judged(sheet('popover="manual"'))).toEqual([]);
    // The same box as a part of the sheet is under the text, which then lies on two backgrounds at once.
    expect(await judged(sheet(''))).toEqual([
      'color-contrast: not judged (axe: elmPartiallyObscured) — #text',
    ]);
  });

  it('is judged apart from a text that lies on what axe takes to cover it', async () => {
    // axe takes the card to lie over the popover's text, so the card is set aside while that text is judged.
    // The words on the card are judged while the card is there: 2.82:1 on it, and 4.47:1 without it.
    const card =
      '<div id="card" style="position: fixed; z-index: 1; inset: 200px 24px auto; height: 48px; ' +
      'background: #333"><p id="on-card" style="width: 200px; color: #777">Words on the card.</p>' +
      '<div class="lid"></div></div>';
    const popover =
      '<div popover="manual" style="inset: 200px 24px auto auto; margin: 0; border: 0; padding: 0; ' +
      `width: 240px; height: 48px; background: #fff"><p id="text" style="color: ${GREY}">` +
      'Option one of the list</p></div>';
    expect(await judged(card + popover)).toEqual([`${FAILS} — #on-card (2.82:1) | #text (2.84:1)`]);
    expect(await judged(popover + card)).toEqual([`${FAILS} — #text (2.84:1) | #on-card (2.82:1)`]);
  });
});

describe('an empty field', { timeout: 30_000 }, () => {
  const ENHANCED =
    'color-contrast-enhanced (serious) Elements must meet enhanced color contrast ratio thresholds';
  const bare = (colour) =>
    `<label for="text">Name</label> <input id="text" style="color: ${colour}; background: #fff" />`;
  /** A field with its label resting in it, as Material's label rests in a field without a value. */
  const labelled = ({ colour = '#111', label = '#111', more = '' } = {}) =>
    '<div class="frame" style="width: 80px">' +
    '<input id="text" style="display: block; box-sizing: border-box; width: 80px; height: 40px; ' +
    `margin: 0; border: 1px solid #111; background: #fff; color: ${colour}; font: inherit" />` +
    '<label id="label" for="text" style="position: absolute; inset: 8px 8px auto; line-height: 24px; ' +
    `color: ${label}">Name</label>${more}</div>`;

  it('fails the rule when what is typed in it will have too little contrast', async () => {
    // axe only asks for a test with a value entered.
    expect(await judged(bare('#111'))).toEqual([]);
    expect(await judged(bare(GREY))).toEqual([`${FAILS} — #text (2.84:1, an empty field)`]);
    expect(await judged(bare('#707070'))).toEqual([`${ENHANCED} — #text (4.95:1, an empty field)`]);
  });

  it('is judged by its own colours under the label that rests in it', async () => {
    expect(await judged(labelled())).toEqual([]);
    expect(await judged(labelled({ colour: GREY }))).toEqual([
      `${FAILS} — #text (2.84:1, an empty field)`,
    ]);
  });

  it('waits for the verdict of a label that is itself under something', async () => {
    // The label is judged first, with the box over it set aside. Only then is the label set aside too.
    const more = '<div class="lid"></div>';
    expect(await judged(labelled({ more }))).toEqual([]);
    expect(await judged(labelled({ more, label: GREY }))).toEqual([`${FAILS} — #label (2.84:1)`]);
    expect(await judged(labelled({ more, colour: GREY }))).toEqual([
      `${FAILS} — #text (2.84:1, an empty field)`,
    ]);
  });

  it('is a problem under something that draws a background', async () => {
    const more = '<div id="lid" class="lid" style="background: rgb(255 255 255 / 60%)"></div>';
    expect(await judged(labelled({ more }))).toEqual([
      'color-contrast: not judged (under div.lid#lid; an empty field, and axe cannot tell what is ' +
        'behind it; axe: emptyValue) — #text',
      'color-contrast: not judged (under div.lid#lid; axe: bgOverlap) — #label',
    ]);
  });

  it('is a problem on two backgrounds at once', async () => {
    const box = (overflow) =>
      `<label for="text">Name</label><div style="width: 100px; height: 30px; overflow: ${overflow}; ` +
      'background: #fff"><input id="text" style="display: block; box-sizing: border-box; width: 100px; ' +
      'height: 40px; margin: 0; border: 0; background: transparent" /></div>';
    const css = 'body { background: #eee; }';
    expect(await judged(box('visible'), { css })).toEqual([
      'color-contrast: not judged (an empty field, and axe cannot tell what is behind it; ' +
        'axe: emptyValue) — #text',
    ]);
    // Where the box clips what it holds, axe judges what shows of the field.
    expect(await judged(box('hidden'), { css })).toEqual([]);
  });

  it('is judged where its scroller shows all of it', async () => {
    // Where the scroller rests, the top of the field is scrolled away, and axe cannot tell what is behind it.
    const scroller = (colour) =>
      '<label for="text">Name</label>' +
      '<div tabindex="0" data-scroll="12" style="height: 60px; overflow: auto; background: #fff">' +
      '<input id="text" style="display: block; box-sizing: border-box; width: 100px; height: 40px; ' +
      `margin: 0; border: 0; background: transparent; color: ${colour}" />` +
      '<p>More.</p><p>More.</p><p>More.</p></div>';
    expect(await judged(scroller('#111'))).toEqual([]);
    expect(await judged(scroller(GREY))).toEqual([`${FAILS} — #text (2.84:1, an empty field)`]);
  });
});

describe('a text that a box clips', { timeout: 30_000 }, () => {
  // axe takes a text for one of the page's while one box that clips still holds it, also when another clips
  // it away. So each case has two: an inner one that holds the text, as a list that clips its rows does, and
  // one that shows less of it, as the window's edge does.
  const lid = '<span class="lid"></span>';

  it('is left alone where the box shows its element and none of its text', async () => {
    // The line of "From" is below the outer box's edge. What shows is the top of the row, where the padding of
    // the link is, and axe measures that in place of the text.
    const row = (height) =>
      `<div style="height: ${height}px; overflow: hidden; background: #fff"><div style="overflow: hidden">` +
      '<div style="height: 90px"></div>' +
      `<div id="text" style="display: flex; align-items: baseline; color: ${GREY}">From ` +
      '<a href="#" style="flex: 1; padding: 12px 4px">example.org</a></div></div></div>';
    expect(await judged(row(100))).toEqual([]);
    // With its line in sight the same text is judged.
    expect(await judged(row(140))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged while one of its lines shows', async () => {
    const lines =
      '<div style="height: 20px; overflow: hidden; background: #fff">' +
      '<div class="frame" style="overflow: hidden">' +
      `<p id="text" style="color: ${GREY}">One line.<br />Another line.</p>${lid}</div></div>`;
    expect(await judged(lines)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged where its placing takes it out of the box', async () => {
    // A box clips what is laid out in it. These texts are placed from outside the inner box, so all of each
    // shows, though its line is below that box's edge.
    const text = (placing, popover = '') =>
      `<div id="text" ${popover} style="${placing}; padding-top: 16px; background: #fff; color: ${GREY}">` +
      `${WORDS}${lid}</div>`;
    const absolute =
      '<div class="frame" style="height: 80px; overflow: hidden">' +
      `<div style="height: 30px; overflow: hidden">${text('position: absolute; top: 20px; left: 0')}</div></div>`;
    expect(await judged(absolute)).toEqual([`${FAILS} — #text (2.84:1)`]);
    const fixed =
      '<div style="position: absolute; top: 280px; left: 24px; width: 400px; height: 100px; overflow: hidden">' +
      `<div style="height: 50px; overflow: hidden">${text('position: fixed; top: 320px; left: 24px')}</div></div>`;
    expect(await judged(fixed)).toEqual([`${FAILS} — #text (2.84:1)`]);
    // What is in the top layer is placed in the window, whatever box it is written in: the browser names no
    // box that it is placed in. Its line is below the outer box's edge here, and the inner box, which the
    // outer one cuts off, is only there for axe (see above).
    const popover =
      '<div style="position: absolute; top: 280px; left: 24px; width: 400px; height: 50px; overflow: hidden">' +
      '<div style="position: relative; height: 100px; overflow: hidden">' +
      text('position: absolute; inset: 320px auto auto 24px; margin: 0; border: 0', 'popover') +
      '</div></div>';
    expect(await judged(popover)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged below the fold of a scroller', async () => {
    // What a scroller has scrolled away can be scrolled back: it is a text of the page like any other.
    const scroller =
      '<div tabindex="0" style="height: 60px; overflow: auto; background: #fff">' +
      `<div style="height: 200px"></div>${under('<div class="lid"></div>', GREY)}</div>`;
    expect(await judged(scroller)).toEqual([`${FAILS} — #text (2.84:1)`]);
    // Also while something is open over the page, which keeps the scroller where it is.
    const open = '<div popover="manual" style="inset: 300px auto auto 24px; margin: 0">Open.</div>';
    expect(await judged(scroller + open)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });
});

describe('a text that a scroller has scrolled away', { timeout: 30_000 }, () => {
  // To axe, what lies outside a box that clips is hidden, also where a scroller inside that box can bring it
  // into sight. The window UI is made like that: its page scrolls inside a `body` that clips.
  const NOBODY = (reason) =>
    `color-contrast: not judged (no place of its scroller shows it clear; axe: ${reason}) — #text`;
  const gap = (height, width = 1) =>
    `<div style="flex: none; width: ${width}px; height: ${height}px"></div>`;
  const words = (colour = GREY, more = '') =>
    `<p id="text" style="flex: none; color: ${colour}; ${more}">${WORDS}</p>`;
  /** A scroller of 300 by 120 in a box that clips. */
  const windowed = (content, { more = '', style = '' } = {}) =>
    '<div style="width: 300px; height: 120px; overflow: hidden">' +
    `<div id="scroller" tabindex="0" ${more} style="width: 300px; height: 120px; overflow: auto; ` +
    `background: #fff; ${style}">${content}</div></div>`;
  const stands = () => {
    const scroller = document.querySelector('#scroller');
    return {
      at: [scroller.scrollTop, scroller.scrollLeft],
      moved: scroller.dataset.moved === 'yes',
      marked: document.querySelectorAll('[data-gate-judge]').length,
    };
  };
  const NOTES = 'onscroll="this.dataset.moved = \'yes\'"';
  const bar = (sticks) => `<div style="position: sticky; ${sticks}; background: #eee"></div>`;
  const scrolled = (content, { more = '', height = 206 } = {}) =>
    `<div id="scroller" tabindex="0" ${more} style="height: ${height}px; overflow: auto; ` +
    `background: #fff">${content}</div>`;
  /** A scroller under 80px of something else in a box that clips, as the window UI's page is under its toolbar. */
  const paged = (content, { more, height = 206 } = {}) =>
    `<div style="height: ${height + 80}px; overflow: hidden">${gap(80)}` +
    `${scrolled(content, { more, height })}</div>`;
  /**
   * What the history page holds in a small window, with visits ticked. Across a scroller of 206px a bar of
   * 50px sticks, 65px above the bottom. The line is under the bar where the scroller rests, and a stride on
   * (110px) the scroller's top edge goes through it. A person scrolls it clear.
   */
  const history = (colour = GREY) =>
    gap(98) + words(colour) + gap(300) + bar('bottom: 65px; height: 50px') + gap(49);

  it('is judged, though axe passes it over where the scroller rests', async () => {
    expect(await judged(windowed(gap(400) + words('#111')))).toEqual([]);
    expect(await judged(windowed(gap(400) + words()))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged across as well as down', async () => {
    const row = `<div style="display: flex">${gap(24, 800)}${words(GREY, 'white-space: nowrap')}</div>`;
    expect(await judged(windowed(row))).toEqual([`${FAILS} — #text (2.84:1)`]);
    // In the far corner, which the scroller shows only when it has gone both ways.
    expect(await judged(windowed(gap(400) + row))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged in a scroller that does not start at 0', async () => {
    // This one rests at its bottom, and counts down from there.
    const upwards = windowed(gap(400) + words(), {
      style: 'display: flex; flex-direction: column-reverse',
    });
    expect(await judged(upwards)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged in a scroller inside a scroller', async () => {
    const inner =
      '<div tabindex="0" style="height: 50px; overflow: auto">' + gap(200) + words() + '</div>';
    expect(await judged(windowed(gap(300) + inner))).toEqual([`${FAILS} — #text (2.84:1)`]);
    // And in one that shows only where the outer scroller rests: it is taken through there, before the outer
    // one moves. Further down, the inner scroller is out of sight and its text is not, to axe, which fails on
    // such a text: there the inner one is kept out of the look.
    expect(await judged(windowed(inner + gap(300)))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is a problem of its own when axe fails in a rule', async () => {
    // The page rests like that: the first look takes all of it, and axe judges no contrast at all.
    const inner =
      '<div tabindex="0" style="height: 80px; overflow: auto">' + gap(200) + words() + '</div>';
    const page = windowed(inner + gap(300), { more: 'data-scroll="150"' });
    const problems = await judged(page);
    expect(problems).toHaveLength(3);
    expect(problems).toEqual(
      expect.arrayContaining([
        `${FAILS} — #text (2.84:1)`,
        expect.stringMatching(
          /^color-contrast: axe failed, and judged nothing by this rule .+ — #text$/,
        ),
        expect.stringMatching(
          /^color-contrast-enhanced: axe failed, and judged nothing by this .+ — #text$/,
        ),
      ]),
    );
    // So it is when axe fails in a later look only. This line shows in a scroller that is itself hidden, which
    // axe fails on as well, and it comes into sight a few strides down.
    const unseen =
      '<div tabindex="0" style="height: 50px; overflow: auto; visibility: hidden">' +
      words(GREY, 'visibility: visible') +
      gap(100) +
      '</div>';
    const later = await judged(windowed(gap(400) + unseen));
    expect(later).toHaveLength(2);
    expect(later).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^color-contrast: axe failed, and judged nothing by this rule .+ — #text$/,
        ),
        expect.stringMatching(
          /^color-contrast-enhanced: axe failed, and judged nothing by this .+ — #text$/,
        ),
      ]),
    );
  });

  it('leaves the scroller where it stood', async () => {
    const page = windowed(gap(400) + words(), { more: `data-scroll="36" ${NOTES}` });
    const { problems, read } = await judged(page, { after: stands });
    expect(problems).toEqual([`${FAILS} — #text (2.84:1)`]);
    expect(read).toEqual({ at: [36, 0], moved: true, marked: 0 });
  });

  it('is named once, however many places show it', async () => {
    // The text is in sight where the scroller rests and a stride on.
    expect(await judged(windowed(gap(60) + words() + gap(400)))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is judged at the place that shows its line, when another shows the edge of its element', async () => {
    // Where the scroller rests, the top of the row shows and none of its text (see "a text that a box clips").
    // A stride on, all of it shows.
    const row =
      `<div id="text" style="display: flex; align-items: baseline; color: ${GREY}">From ` +
      '<a href="#" style="flex: 1; padding: 12px 4px">example.org</a></div>';
    expect(await judged(windowed(gap(110) + row + gap(400)))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is no problem where no other place shows it clear, when axe has passed it where the scroller rests', async () => {
    // A bar that sticks takes all of this scroller but its first 30px. The line is clear where the scroller
    // rests, and under the bar or out of sight at every stride and wherever it is looked for.
    const rests = (line) =>
      paged(gap(88) + line + gap(900) + bar('bottom: 0; height: 370px'), {
        more: 'data-scroll="87"',
        height: 400,
      });
    expect(await judged(rests(words('#111')))).toEqual([]);
    // Nor when it was judged there with a box over it set aside.
    expect(await judged(rests(under('<div class="lid"></div>')))).toEqual([]);
  });

  it('is a problem when its scroller cuts it off wherever it stands', async () => {
    // The line begins above the top of what the scroller holds, where no place reaches.
    const page =
      '<div tabindex="0" style="height: 60px; overflow: auto; background: #fff">' +
      words('#111', 'margin-top: -10px') +
      gap(400) +
      '</div>';
    expect(await judged(page)).toEqual([NOBODY('elmPartiallyObscured')]);
  });

  it('is left alone where its scroller clips it away, the way it does not scroll', async () => {
    const row = `<div style="display: flex">${gap(24, 800)}${words(GREY, 'white-space: nowrap')}</div>`;
    const page = windowed(row + gap(400), { more: NOTES, style: 'overflow-x: hidden' });
    const { problems, read } = await judged(page, { after: stands });
    expect(problems).toEqual([]);
    expect(read).toEqual({ at: [0, 0], moved: true, marked: 0 });
  });

  it('is judged with what the page does when it is scrolled', async () => {
    // The page shows its last line once the scroller has reached its end, as a page shows a "back to top".
    const late =
      'onscroll="if (this.scrollTop + this.clientHeight >= this.scrollHeight - 1) ' +
      "document.querySelector('#text').style.visibility = 'visible'\"";
    const page = windowed(gap(400) + words(GREY, 'visibility: hidden'), { more: late });
    expect(await judged(page)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  /** A scroller of 60px with a sticky bar at its top, and a line that begins `at` px down. A stride is 30px. */
  const barred = (bar, at, more = '') =>
    '<div style="width: 300px; height: 60px; overflow: hidden">' +
    `<div tabindex="0" ${more} style="width: 300px; height: 60px; overflow: auto; background: #fff">` +
    `<div id="bar" style="position: sticky; top: 0; height: ${bar}px; background: #eee"></div>` +
    gap(at - bar) +
    words() +
    gap(152) +
    '</div></div>';

  it('is a problem when no place shows it clear', async () => {
    // A bar of 56px leaves 4px: wherever the scroller stands, the bar is over the middle of this line, or the
    // line is out of sight.
    expect(await judged(barred(56, 94))).toEqual([NOBODY('bgOverlap')]);
    // Under a bar of 20px it is clear at one of the strides.
    expect(await judged(barred(20, 94))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged at a stride that shows it clear, and is not looked for then', async () => {
    // Strides of all that the scroller shows would take this line from out of sight to under the bar. A stride
    // is less, so that what one place hides the next one shows: the scroller has stood at its strides only.
    const seen = `onscroll="this.dataset.seen = (this.dataset.seen ?? '') + this.scrollTop + ' '"`;
    const { problems, read } = await judged(barred(20, 124, seen), {
      after: () => document.querySelector('[data-seen]').dataset.seen.trim().split(' ').map(Number),
    });
    expect(problems).toEqual([`${FAILS} — #text (2.84:1)`]);
    expect(read.length).toBeGreaterThan(0);
    expect(read.filter((at) => at % 30 !== 0)).toEqual([]);
  });

  it('is looked for where no stride shows it clear', async () => {
    // With the line in the middle of the scroller the bar is over it still. A quarter of the way down it is
    // clear.
    expect(await judged(paged(history('#111')))).toEqual([]);
    expect(await judged(paged(history()))).toEqual([`${FAILS} — #text (2.84:1)`]);
    // Then the scroller is put back where it stood.
    const { read } = await judged(paged(history(), { more: `data-scroll="8" ${NOTES}` }), {
      after: stands,
    });
    expect(read).toEqual({ at: [8, 0], moved: true, marked: 0 });
  });

  it('is looked for at every eighth of what its scroller shows', async () => {
    // Two bars that stick leave 30px between them, around one eighth of the scroller, and no stride brings
    // the line there.
    for (const eighth of [1, 2, 3, 4, 5, 6, 7]) {
      const clear = (206 * eighth) / 8;
      const content =
        bar(`top: 0; height: ${clear - 15}px`) +
        gap(503) +
        words() +
        gap(300) +
        bar(`bottom: 0; height: ${191 - clear}px`);
      expect(await judged(paged(content)), `at ${eighth} eighths`).toEqual([
        `${FAILS} — #text (2.84:1)`,
      ]);
    }
  });

  it('is looked for with what the page does when it is scrolled', async () => {
    // The page takes contrast from the line while the scroller stands where the line is found, a quarter of
    // the way down: at no stride, and not where the line is looked for first.
    const dims =
      "onscroll=\"document.querySelector('#text').style.color = " +
      "this.scrollTop > 50 && this.scrollTop < 70 ? '#999' : '#111'\"";
    expect(await judged(paged(history('#111'), { more: dims }))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is looked for across as well as down', async () => {
    // A column of 200px sticks at the start of a row that scrolls across. The word is under it at one stride
    // and out of sight at the others.
    const row =
      '<div style="display: flex; width: max-content">' +
      '<div style="flex: none; position: sticky; left: 0; width: 200px; height: 24px; background: #eee">' +
      '</div>' +
      gap(24, 333) +
      `<p id="text" style="flex: none; color: ${GREY}">Words.</p>` +
      gap(24, 900) +
      '</div>';
    expect(await judged(windowed(row))).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is looked for in a scroller inside a scroller', async () => {
    // The same scroller, 100px down in a scroller of 60px that a box clips, and out of sight where the two
    // rest. Each must bring the line into its own sight, the inner one first: the outer one has to bring the
    // place where the line has then come to stand.
    const nested =
      '<div style="height: 60px; overflow: hidden">' +
      '<div id="outer" tabindex="0" data-scroll="24" style="height: 60px; overflow: auto">' +
      gap(100) +
      scrolled(history(), { more: 'data-scroll="8"' }) +
      gap(100) +
      '</div></div>';
    const { problems, read } = await judged(nested, {
      after: () => ['#outer', '#scroller'].map((each) => document.querySelector(each).scrollTop),
    });
    expect(problems).toEqual([`${FAILS} — #text (2.84:1)`]);
    expect(read).toEqual([24, 8]);
  });

  it('is a problem when the page has taken it away before a place showed it clear', async () => {
    // It was there where the scroller rested, under the bar, and nobody judged it.
    const leaves = 'onscroll="document.querySelector(\'#text\')?.remove()"';
    expect(await judged(paged(history('#111'), { more: leaves }))).toEqual([NOBODY('bgOverlap')]);
  });

  it('is left alone where a box that scrolls with it clips it', async () => {
    // No place of the scroller brings this line into sight (see "a text that a box clips").
    const row =
      '<div style="height: 100px; overflow: hidden; background: #fff"><div style="overflow: hidden">' +
      '<div style="height: 90px"></div>' +
      `<div id="text" style="display: flex; align-items: baseline; color: ${GREY}">From ` +
      '<a href="#" style="flex: 1; padding: 12px 4px">example.org</a></div></div></div>';
    expect(await judged(windowed(row + gap(400)))).toEqual([]);
  });

  it('stays where it is while something is open over the page', async () => {
    // What is open may leave when the page under it scrolls, so the page is not scrolled.
    const open = '<div popover="manual" style="inset: 300px auto auto 24px; margin: 0">Open.</div>';
    const page = windowed(gap(400) + words(), { more: NOTES });
    const { problems, read } = await judged(page + open, { after: stands });
    expect(problems).toEqual([]);
    expect(read).toEqual({ at: [0, 0], moved: false, marked: 0 });
    // A scroller in what is open on top is taken through.
    const sheet = `<div popover="manual" style="inset: 300px auto auto 24px; margin: 0">${page}</div>`;
    expect(await judged(sheet)).toEqual([`${FAILS} — #text (2.84:1)`]);
  });
});

describe('a text that nobody can judge', { timeout: 30_000 }, () => {
  it('is a problem behind a pseudo-element that may be its background', async () => {
    const css =
      '.tab { position: relative; display: inline-block; }' +
      '.tab::after { content: ""; position: absolute; inset: 0 0 auto; height: 12px; background: #06c; }';
    expect(await judged('<div class="tab"><span id="text">Tab</span></div>', { css })).toEqual([
      'color-contrast: not judged (axe: pseudoContent) — #text',
    ]);
  });

  it('is a problem on two backgrounds at once', async () => {
    // The second line is half inside the white box.
    const box = (overflow, colour = '#111') =>
      `<div style="height: 40px; overflow: ${overflow}; background: #fff">` +
      `<p>One line.</p><p id="text" style="color: ${colour}">${WORDS}</p></div>`;
    const css = 'body { background: #eee; }';
    expect(await judged(box('visible'), { css })).toEqual([
      'color-contrast: not judged (axe: elmPartiallyObscured) — #text',
    ]);
    // Where the box clips what it holds, axe judges what shows of the line.
    expect(await judged(box('hidden', GREY), { css })).toEqual([`${FAILS} — #text (2.84:1)`]);
  });

  it('is judged where another place of its scroller shows all of it', async () => {
    // Where the scroller rests, the first line is scrolled halfway out at the top, and axe finds no background
    // that holds all of it.
    const scroller = (first) =>
      '<div tabindex="0" data-scroll="12" style="height: 60px; overflow: auto; background: #fff">' +
      `${first}<p>More.</p><p>More.</p><p>More.</p></div>`;
    expect(await judged(scroller(`<p id="text">${WORDS}</p>`))).toEqual([]);
    expect(await judged(scroller(`<p id="text" style="color: ${GREY}">${WORDS}</p>`))).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
    // A text that axe leaves unjudged for another reason is a problem, and is named once.
    const css =
      '.tab { position: relative; }' +
      '.tab::after { content: ""; position: absolute; inset: 0 0 auto; height: 12px; background: #06c; }';
    expect(
      await judged(scroller(`<div class="tab"><span id="text">${WORDS}</span></div>`), { css }),
    ).toEqual(['color-contrast: not judged (axe: pseudoContent) — #text']);
    // So it is where a box clips half of its line, which no place brings back.
    const clipped =
      '<div style="height: 12px; overflow: hidden; background: #fff">' +
      `<div class="tab"><span id="text">${WORDS}</span></div></div>`;
    expect(await judged(clipped, { css })).toEqual([
      'color-contrast: not judged (axe: pseudoContent) — #text',
    ]);
  });

  it('is judged when it is made of symbols only, or of one character', async () => {
    // axe skips the first and holds back on the second.
    expect(await judged(`<p id="text" style="color: ${GREY}">−−−</p>`)).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
    expect(await judged(`<p id="text" style="color: ${GREY}">A</p>`)).toEqual([
      `${FAILS} — #text (2.84:1)`,
    ]);
  });

  it('is not reported when the gate skips the rule', async () => {
    const css =
      '.tab { position: relative; display: inline-block; }' +
      '.tab::after { content: ""; position: absolute; inset: 0 0 auto; height: 12px; background: #06c; }';
    expect(
      await judged('<div class="tab"><span id="text">Tab</span></div>', {
        css,
        skip: ['color-contrast'],
      }),
    ).toEqual([]);
  });
});
