// What the accessibility gates share: tools/a11y.mjs (the previews) and tools/a11y-browser.mjs (the browser's
// window UI). A gate brings its own pages and tables. The kit brings the browser, axe, the page listeners, the
// open-state runner, the two keyboard contracts, the list of problems and the summary.
//
//   import { axe, checkState, failures, finish, launchChromium, settle, watchPage } from './a11y-kit.mjs';
//
// axe tags: wcag2a, wcag2aa, wcag2aaa, wcag21a, wcag21aa, wcag22aa and best-practice. A gate names the rules it
// skips with each call. A text whose contrast axe leaves unjudged is judged again or is a problem (`judge`
// below). Automated checks find a subset of problems; they don't replace testing with VoiceOver or NVDA.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

export const AXE = fs.readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
);
export const TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
];

/** How often a state is tried, each time on a freshly opened page, before it counts as not reached. */
const STATE_ATTEMPTS = 2;

/** Every problem the gate has found, one line each. */
export const failures = [];

/** The states that were reached on the second try only. They are not problems, but they must not stay hidden. */
const retried = [];

/** Playwright's Chromium, or the browser at CHROME_PATH. */
export function launchChromium() {
  return chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  );
}

/** Turns the page's errors, HTTP statuses from 400 up and console errors into problems. */
export function watchPage(page, label) {
  page.on('pageerror', (e) => failures.push(`${label}: page error: ${e.message}`));
  page.on(
    'response',
    (r) => r.status() >= 400 && failures.push(`${label}: HTTP ${r.status()} for ${r.url()}`),
  );
  page.on('console', (m) => {
    // Failed requests are reported with their URL by the response listener above.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      failures.push(`${label}: console error: ${m.text()}`);
    }
  });
}

/**
 * Takes the pointer off the page. Headless Chromium on Linux starts every page with the pointer at 0,0 and sends
 * the page a real mouseover there; on macOS it has no pointer at all. Whatever opens under that pointer counts as
 * hovered: a tooltip shown for keyboard focus is attached at 0,0 for an instant, and Material closes it again as
 * soon as the pointer "leaves" it. Outside the viewport nothing is hovered, on every platform.
 */
export async function parkPointer(page) {
  await page.mouse.move(-1, -1);
}

/** Lets a freshly opened page settle, with the pointer parked. Call it once the page has rendered. */
export async function settle(page) {
  await parkPointer(page); // whatever the pointer hovered gets the wait to let go
  await page.waitForTimeout(500);
  await parkPointer(page); // and again, in case Chromium's own mouseover arrived late
}

/**
 * Surfaces that open over other things without being fixed or sticky: selectors. A text that lies under one of
 * them is out of sight, or behind a state layer, for as long as it is open, and its contrast is not judged
 * then. A gate adds its own: `surfaces.push('ori-prompt-layer')`.
 *
 * - `.ori-omnibox__popup`: the address bar's suggestions, over whatever is under the address bar.
 * - `.mat-button-toggle-focus-overlay`: Material's state layer over the label of a button toggle while the
 *   toggle has keyboard focus (12% of `on-surface`). The label is judged without focus. Under the layer the
 *   label of a checked toggle has less than 7:1, as labels have under the state layers of buttons, which axe
 *   does not see at all (design-system/accessibility.md, "Not claimed as AAA").
 */
export const surfaces = ['.ori-omnibox__popup', '.mat-button-toggle-focus-overlay'];

/**
 * Runs in the page: axe on the document as it is, and then the texts whose contrast axe left unjudged.
 *
 * axe gives up on a text's contrast when another element lies over it, also one that draws nothing, and calls
 * the text "incomplete", which fails nothing. Angular Material lays such boxes over its own text (the ripple of
 * a menu item, the outline of a form field), so by itself axe judges neither, and an empty layer over a whole
 * page once hid every text of that page from the gate. Here no text is left like that:
 *
 * - Boxes over a text that draw nothing are set aside (hidden for the moment), and axe judges the text again.
 * - axe orders boxes without the top layer. A box that it takes to be over a text in an open popover or modal
 *   dialog, while it is in truth under it, is set aside as well.
 * - A text field without a value has no text that anything could cover. The label that rests in it is set
 *   aside too, and the field's own colours are judged. They are the colours of what will be typed: too little
 *   contrast there fails the rule, where axe only asks for a test with a value entered.
 * - A text under something that does draw is left alone when that is a surface that opens over other things:
 *   a bar that is sticky, a fixed surface over the text of another one (a select's panel over its dialog), or
 *   one that `surfaces` names. Under anything else it is a problem. To axe, nothing that is fixed lies over a
 *   text of the page: it keeps the two apart, and judges such a text as if it were in sight.
 * - A text that a scroller or a clipping box cuts off is left alone where it stands: part of it is out of
 *   sight. Where a box that clips shows none of a text's lines and yet a part of its element, axe measures
 *   that part in place of the text, and what it finds there says nothing of the text: such a text is left
 *   alone before anything else is asked of it.
 * - Any other text that cannot be judged is a problem, with axe's reason for it.
 *
 * Nothing that is set aside may be the background of a text that is judged meanwhile, or its scroller, and a
 * box that waits for a verdict of its own is not hidden before it has one: such a text is judged in a later
 * round. After every round the page is put back as it was.
 *
 * What a scroller holds past its edge is a text of the page like any other, and axe passes it over wherever a
 * box around the scroller clips, as the window UI's `body` does: to axe, what lies outside such a box is
 * hidden. So every scroller is taken through its length, a stride at a time, both ways where it scrolls both
 * ways, and at each place its texts are judged as above. Then it is put back where it stood. While a popover
 * or a modal dialog is open, only the scrollers inside the topmost one are moved: whatever is open may leave
 * when something under it scrolls.
 *
 * A text that one place leaves alone because of where the scroller stands is owed a verdict from another
 * place: the scroller cuts it off there, a box around the scroller hides it, or a bar that is sticky lies over
 * it. A text that no stride judges is looked for: it is brought to the middle of what its scrollers show, and
 * then to six more places up and down from there. If none of them judges it, it is a problem. What scrolling
 * cannot bring into sight stays left alone: a text that a box inside the scroller clips, and one under a
 * surface that does not move with what is scrolled.
 *
 * A rule that axe fails in is a problem too: it has judged nothing, in whatever look it failed. One failure
 * of axe's own is mended first, and axe asked again (see `teach`).
 *
 * Returns plain data: `violations`, one entry per violated rule, `unjudged`, one line per text that nobody
 * judged, and `failed`, one entry per rule that axe failed in. A text is named once, however many places of
 * its scroller show it.
 */
async function judge({ tags, surfaces }) {
  const CONTRAST = ['color-contrast', 'color-contrast-enhanced'];
  /** axe's word for a text field without a value whose colours it did not pass. */
  const EMPTY_FIELD = 'emptyValue';
  /** Reasons that say something lies over the text, or that axe could not tell what is behind it. */
  const OVERLAP = ['bgOverlap', 'elmPartiallyObscured', 'elmPartiallyObscuring', EMPTY_FIELD];
  const REPLACED = /^(img|svg|canvas|video|picture|input|textarea|select|iframe|object|embed)$/;
  const HTML = 'http://www.w3.org/1999/xhtml';
  const { axe } = window;
  // axe skips a text made of symbols only, such as a minus sign, and holds back its verdict on a text of one
  // character. Here it judges both like any other text.
  const checks = Object.fromEntries(
    CONTRAST.map((id) => [id, { options: { ignoreUnicode: false, ignoreLength: true } }]),
  );

  const targetOf = (node) => (node.target ?? []).join(' ');
  const dataOf = (node) => node.any[0]?.data ?? {};
  const reasonOf = (node) => dataOf(node).messageKey ?? 'no reason given';
  /** An empty field whose colours axe could tell, and did not pass: a failure, though axe does not call it one. */
  const failsEmpty = (node) => reasonOf(node) === EMPTY_FIELD && dataOf(node).bgColor !== undefined;
  const why = (said) =>
    said.reason === EMPTY_FIELD
      ? `an empty field, and axe cannot tell what is behind it; axe: ${EMPTY_FIELD}`
      : `axe: ${said.reason}`;
  const describe = (element) =>
    [element.localName, ...[...element.classList].slice(0, 2)].join('.') +
    (element.id ? `#${element.id}` : '');
  const entry = (rule, nodes) => ({
    id: rule.id,
    impact: rule.impact ?? 'serious',
    help: rule.help,
    targets: nodes.map((node) => {
      const ratio = CONTRAST.includes(rule.id) ? dataOf(node).contrastRatio : undefined;
      const empty = reasonOf(node) === EMPTY_FIELD ? ', an empty field' : '';
      return ratio ? `${targetOf(node)} (${ratio}:1${empty})` : targetOf(node);
    }),
  });

  /**
   * The rules that axe failed in: rule → its line. A rule that throws on one element judges none, and axe
   * calls that "incomplete", with the one element as its only node.
   */
  const broken = new Map();
  const failed = (rules) => {
    for (const rule of rules.filter((each) => each.error !== undefined && !broken.has(each.id))) {
      const at = rule.nodes.map(targetOf).filter((target) => target !== '');
      broken.set(
        rule.id,
        `axe failed, and judged nothing by this rule (${rule.error.message})` +
          (at.length > 0 ? ` — ${at.join(' | ')}` : ''),
      );
    }
  };
  /**
   * Mends one failure of axe's own. For a text in a scroller, axe asks what lies at the scroller's middle,
   * also where a box that clips keeps that point out of sight. It keeps the elements it can see in a grid of
   * cells, and when the point lies past the last of them it fails, and judges nothing by the rule. Here its
   * grid learns to answer with the nearest cell: whatever holds the point has a part there, the scroller first
   * of all.
   */
  const teach = () => {
    axe.setup(document);
    try {
      axe.commons.dom.createGrid();
      const root = axe.utils.getNodeFromTree(document.documentElement)?._grid;
      const size = axe.constants?.gridSize;
      if (typeof root?.getCellFromPoint !== 'function' || !(size > 0)) {
        return; // not the axe this was written for: its failure stays a problem
      }
      const grid = Object.getPrototypeOf(root);
      const cellAt = grid.getCellFromPoint;
      const nearest = (point, from, to) =>
        Math.min(Math.max(Math.floor(point / size), from), to) * size;
      grid.getCellFromPoint = function ({ x, y }) {
        const { left, right, top, bottom } = this.boundaries ?? {};
        return cellAt.call(
          this,
          this.boundaries ? { x: nearest(x, left, right), y: nearest(y, top, bottom) } : { x, y },
        );
      };
    } finally {
      axe.teardown();
    }
  };
  let taught = false;
  /** axe. Where it fails in a rule for the first time, its grid is taught (see `teach`) and it is asked again. */
  const ask = async (context, options) => {
    let found = await axe.run(context, options);
    if (!taught && found.incomplete.some((rule) => rule.error !== undefined)) {
      taught = true;
      teach();
      found = await axe.run(context, options);
    }
    failed(found.incomplete);
    return found;
  };
  /** axe on the contrast rules alone, for another look at some part of the page. */
  const contrastOf = (context, more = {}) =>
    ask(context, {
      runOnly: { type: 'rule', values: CONTRAST },
      elementRef: true,
      checks,
      ...more,
    });
  const first = await ask(document, {
    runOnly: { type: 'tag', values: tags },
    resultTypes: ['violations', 'incomplete'],
    elementRef: true,
    checks,
  });
  const violations = [];
  /** The texts whose contrast axe has judged in some look: it passed them, or they fail. */
  const judged = new Set();
  /**
   * Notes what a look passed. Only the first of the two rules says so: the enhanced one also passes a text
   * that it leaves to the other, which is every text below 4.5:1 and every text axe could not measure.
   */
  const pass = (rules) =>
    rules
      .filter((rule) => rule.id === CONTRAST[0])
      .forEach((rule) => rule.nodes.forEach((node) => judged.add(node.element)));
  /** Rule → the elements that fail it. */
  const failing = new Map();
  /**
   * What a look finds goes into the rule's own entry: one entry per violated rule, and in it each element
   * once, also when a later look finds it again.
   */
  const add = (rule, nodes) => {
    if (CONTRAST.includes(rule.id)) {
      nodes.forEach((node) => judged.add(node.element));
    }
    const known = failing.get(rule.id) ?? new Set();
    failing.set(rule.id, known);
    const fresh = nodes.filter((node) => !known.has(node.element));
    fresh.forEach((node) => known.add(node.element));
    if (fresh.length === 0) {
      return;
    }
    const found = entry(rule, fresh);
    const listed = violations.find((violation) => violation.id === found.id);
    if (listed) {
      listed.targets.push(...found.targets);
    } else {
      violations.push(found);
    }
  };
  first.violations.forEach((rule) => add(rule, rule.nodes));
  /** The texts that nobody judged: text → its line. */
  const left = new Map();
  const leave = (text, line) => {
    if (!left.has(text)) {
      left.set(text, line);
    }
  };

  /**
   * Sorts the texts that axe held back on: an empty field with too little contrast fails its rule, and the
   * rest wait for a verdict. Returns the waiting ones: element → its selector and axe's reason.
   */
  const sift = (rules, mine = () => true) => {
    const open = new Map();
    for (const rule of rules.filter((found) => CONTRAST.includes(found.id) && !found.error)) {
      const nodes = rule.nodes.filter((node) => mine(node.element));
      const failing = nodes.filter(failsEmpty);
      if (failing.length > 0) {
        add(rule, failing);
      }
      for (const node of nodes.filter((held) => !failsEmpty(held) && !open.has(held.element))) {
        open.set(node.element, { target: targetOf(node), reason: reasonOf(node) });
      }
    }
    return open;
  };

  /** What is hidden for the moment: element → the `visibility` its own style attribute had. */
  const touched = new Map();
  const show = (element, value) => {
    if (!touched.has(element)) {
      touched.set(element, [
        element.style.getPropertyValue('visibility'),
        element.style.getPropertyPriority('visibility'),
      ]);
    }
    element.style.setProperty('visibility', value, 'important');
  };
  const aside = new Set();
  /** Hides one box, and no element inside it: what is in it stays where axe can see it. */
  const setAside = (cover) => {
    if (aside.has(cover)) {
      return;
    }
    const inside = [...cover.children].filter(
      (child) => !aside.has(child) && getComputedStyle(child).visibility === 'visible',
    );
    aside.add(cover);
    show(cover, 'hidden');
    inside.forEach((child) => show(child, 'visible'));
  };
  const putBack = () => {
    for (const [element, [value, priority]] of touched) {
      element.style.setProperty('visibility', value, priority);
      if (element.getAttribute('style') === '') {
        element.removeAttribute('style');
      }
    }
    touched.clear();
    aside.clear();
  };

  /** Whether a box draws a background of its own, with a pseudo-element too, or is a picture or a control. */
  const paints = (element) => {
    const draws = (style) =>
      axe.commons.color.getOwnBackgroundColor(style).alpha !== 0 ||
      style.backgroundImage !== 'none';
    const pseudo = (which) => {
      const style = getComputedStyle(element, which);
      return style.content !== 'none' && style.display !== 'none' && draws(style);
    };
    return (
      draws(getComputedStyle(element)) ||
      pseudo('::before') ||
      pseudo('::after') ||
      REPLACED.test(element.localName) ||
      element.namespaceURI !== HTML
    );
  };
  const holdsText = (element) =>
    [...element.childNodes].some(
      (child) => child.nodeType === Node.TEXT_NODE && child.nodeValue.trim() !== '',
    );
  /** The open popover or modal dialog an element is in: what is in the top layer lies over all the rest. */
  const layerOf = (element) => element.closest(':popover-open, :modal');
  /**
   * Whether a box lies over a text in truth. Within one layer axe's own order stands (`axeSays`). Across
   * layers the top layer wins, and of two layers the one that was opened later: from inside the other, or
   * else later in the document.
   */
  const liesOver = (box, text, axeSays) => {
    const [mine, its] = [layerOf(text), layerOf(box)];
    if (mine === its) {
      return axeSays;
    }
    if (mine === null || its === null) {
      return mine === null;
    }
    if (mine.contains(its) || its.contains(mine)) {
      return mine.contains(its);
    }
    return (mine.compareDocumentPosition(its) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  };

  const scrolls = (overflow) => overflow === 'auto' || overflow === 'scroll';
  /** How much more a box holds than it shows, down and across: 0 where it does not scroll that way. */
  const reach = (box) => {
    const { overflowX, overflowY } = getComputedStyle(box);
    return [
      scrolls(overflowY) ? box.scrollHeight - box.clientHeight : 0,
      scrolls(overflowX) ? box.scrollWidth - box.clientWidth : 0,
    ];
  };
  // What is open over the page: of two layers the one that was opened later is on top (see `liesOver`).
  const topmost = [...document.querySelectorAll(':popover-open, :modal')].reduce(
    (top, layer) => (top === null || liesOver(layer, top, false) ? layer : top),
    null,
  );
  /** The scrollers that are taken through their length: each holds more than it shows. */
  const scrollers = [...document.querySelectorAll('*')].filter(
    (box) => (topmost === null || topmost.contains(box)) && reach(box).some((more) => more > 1),
  );
  /** The scroller a box is in, of those above. */
  const holderOf = (box) => {
    for (let at = box.parentElement; at !== null; at = at.parentElement) {
      if (scrollers.includes(at)) {
        return at;
      }
    }
    return null;
  };
  /**
   * Whether another place of a scroller changes how a text stands to a box: the box is the scroller or is
   * around it, or it is a bar that sticks in it. A box inside the scroller moves with the text.
   */
  const shifts = (box, text) =>
    scrollers.some(
      (scroller) =>
        scroller.contains(text) &&
        (box.contains(scroller) ||
          (scroller.contains(box) && getComputedStyle(box).position === 'sticky')),
    );
  /** The texts that a look left for another place of their scroller: text → its line, should no look judge it. */
  const later = new Map();
  /** Leaves a text for another place, where one of the boxes that are in its way here may be out of it. */
  const putOff = (text, said, boxes) => {
    if (!later.has(text) && boxes.some((box) => shifts(box, text))) {
      later.set(
        text,
        `not judged (no place of its scroller shows it clear; ${why(said)}) — ${said.target}`,
      );
    }
  };

  /**
   * The surface that opens over a text with this box: one the gate names, or one that is fixed or sticky.
   * `null` where the box belongs to no such surface, or to the text's own.
   */
  const surfaceOver = (cover, text) => {
    let surface = surfaces === '' ? null : cover.closest(surfaces);
    for (let at = cover; at !== null && surface === null; at = at.parentElement) {
      if (['fixed', 'sticky'].includes(getComputedStyle(at).position)) {
        surface = at;
      }
    }
    return surface !== null && !surface.contains(text) ? surface : null;
  };
  /** Where the text itself is: the lines of an element's own text, or the box of a field. */
  const linesOf = (text) => {
    if (REPLACED.test(text.localName)) {
      return [text.getBoundingClientRect()];
    }
    const range = document.createRange();
    return [...text.childNodes]
      .filter((child) => child.nodeType === Node.TEXT_NODE && child.nodeValue.trim() !== '')
      .flatMap((child) => {
        range.selectNodeContents(child);
        return [...range.getClientRects()];
      })
      .filter((line) => line.width >= 1 && line.height >= 1);
  };
  /**
   * The boxes that keep all of a text out of sight: each of its lines lies wholly outside a box that clips
   * what it holds and does not scroll it. None where a line shows. Only a box that an element is laid out in
   * clips it: what is placed absolutely is clipped by the box it is placed in and by nothing in between, and
   * what is fixed or in the top layer by nothing at all. The top layer needs no word of its own here: what is
   * in it is fixed, or placed absolutely in no box at all (it has no `offsetParent`).
   */
  const hiddenBy = (text) => {
    const lines = linesOf(text);
    const gone = new Set();
    const by = new Set();
    const clips = (overflow) => overflow === 'hidden' || overflow === 'clip';
    for (let at = text; at !== null;) {
      const { position } = getComputedStyle(at);
      if (position === 'fixed') {
        break;
      }
      const holder = position === 'absolute' ? at.offsetParent : at.parentElement;
      if (holder === null) {
        break;
      }
      const { overflowX, overflowY } = getComputedStyle(holder);
      const box = holder.getBoundingClientRect();
      for (const line of lines) {
        if (
          (clips(overflowX) && (line.right <= box.left || line.left >= box.right)) ||
          (clips(overflowY) && (line.bottom <= box.top || line.top >= box.bottom))
        ) {
          gone.add(line);
          by.add(holder);
        }
      }
      at = holder;
    }
    return lines.length > 0 && gone.size === lines.length ? [...by] : [];
  };
  /** The boxes that cut a text off: each scrolls or clips what it holds, and part of a line is outside it. */
  const cutBy = (text) => {
    const lines = linesOf(text);
    const outside = (box) =>
      lines.some(
        (line) =>
          line.top < box.top ||
          line.bottom > box.bottom ||
          line.left < box.left ||
          line.right > box.right,
      );
    const boxes = [];
    for (let at = text.parentElement; at !== null; at = at.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(at);
      if (
        (overflowX !== 'visible' || overflowY !== 'visible') &&
        outside(at.getBoundingClientRect())
      ) {
        boxes.push(at);
      }
    }
    return boxes;
  };
  /**
   * Where a text stands among the boxes at its place, from axe's stacks (top first): `above`, what axe takes
   * to lie over it and what therefore keeps axe from judging it; `behind`, what axe takes it to lie on; and
   * `over`, what lies over it in truth.
   */
  const look = (text) => {
    const [above, behind, over] = [new Set(), new Set(), new Set()];
    for (const stack of axe.commons.dom.getTextElementStack(text)) {
      const at = stack.indexOf(text); // -1 where this line of the text is clipped away
      stack.forEach((box, index) => {
        if (at < 0) {
          return;
        }
        if (box === text) {
          return;
        }
        if (box.contains(text)) {
          behind.add(box); // what holds the text is what it lies on
          return;
        }
        (index < at ? above : behind).add(box);
        if (liesOver(box, text, index < at)) {
          over.add(box);
        }
      });
    }
    return { above, behind, over };
  };
  /** The last word on a text with nothing in its way that axe still does not judge. */
  const settle = (text, said) => {
    const cut = cutBy(text);
    if (OVERLAP.includes(said.reason) && cut.length > 0) {
      putOff(text, said, cut);
      return; // part of it is out of sight: nothing to judge here
    }
    leave(text, `not judged (${why(said)}) — ${said.target}`);
  };

  /** Gives every text that axe held back on its verdict, or its line among the texts nobody judged. */
  const rounds = async (incomplete) => {
    let waiting = sift(incomplete);
    while (waiting.size > 0) {
      // 1. What lies over each waiting text, and what it lies on.
      const plans = new Map();
      axe.setup(document);
      try {
        for (const [text, said] of waiting) {
          const hidden = hiddenBy(text);
          if (hidden.length > 0) {
            putOff(text, said, hidden);
            continue; // axe has measured something else than this text: nothing to judge here
          }
          const { above, behind, over } = look(text);
          // Over an empty field a text counts for nothing: it is the label, which leaves once something is typed.
          const emptyField = said.reason === EMPTY_FIELD;
          const drawing = [...over].filter((box) => paints(box) || (!emptyField && holdsText(box)));
          const opened = drawing.map((box) => surfaceOver(box, text));
          const stranger = drawing.find((box, index) => opened[index] === null);
          if (stranger) {
            leave(text, `not judged (under ${describe(stranger)}; ${why(said)}) — ${said.target}`);
          } else if (drawing.length > 0) {
            putOff(text, said, opened); // under an open surface: nothing to judge here
          } else if (above.size > 0) {
            plans.set(text, { said, above, behind });
          } else {
            settle(text, said);
          }
        }
      } finally {
        axe.teardown();
      }

      // 2. The texts of this round. One waits for a later round when a box over it waits for a verdict of its
      // own, or when a box that is set aside in this round is the background of another text of the round, or
      // its scroller: axe fails on a text whose scroller it cannot see.
      const again = new Map();
      const hide = new Set();
      const backgrounds = new Set();
      const missed = (box) => paints(box) || reach(box).some((more) => more > 0);
      waiting = new Map();
      for (const [text, plan] of plans) {
        const clashes =
          [...plan.above].some((box) => plans.has(box) || (backgrounds.has(box) && missed(box))) ||
          [...plan.behind].some((box) => hide.has(box) && missed(box));
        if (clashes) {
          waiting.set(text, plan.said);
        } else {
          plan.above.forEach((box) => hide.add(box));
          plan.behind.forEach((box) => backgrounds.add(box));
          again.set(text, plan);
        }
      }
      if (again.size === 0) {
        // Texts that only wait for one another: none of them can be judged.
        waiting.forEach((said, text) => leave(text, `not judged (${why(said)}) — ${said.target}`));
        break;
      }

      // 3. axe once more, on those texts alone, with what is in their way set aside.
      let second;
      try {
        hide.forEach(setAside);
        again.forEach((_, text) => text.setAttribute('data-gate-judge', ''));
        second = await contrastOf('[data-gate-judge]');
      } finally {
        again.forEach((_, text) => text.removeAttribute('data-gate-judge'));
        putBack();
      }

      // 4. The verdicts. A text that axe still holds back on gets its last word.
      const answered = new Set();
      for (const kind of ['passes', 'violations']) {
        for (const rule of second[kind]) {
          const mine = rule.nodes.filter((node) => again.has(node.element));
          mine.forEach((node) => answered.add(node.element));
          if (kind === 'violations' && mine.length > 0) {
            add(rule, mine);
          }
        }
      }
      pass(second.passes);
      const open = sift(second.incomplete, (element) => again.has(element));
      for (const [text, plan] of again) {
        if (open.has(text)) {
          settle(text, open.get(text));
        } else if (
          !answered.has(text) &&
          !second.incomplete.some((rule) => rule.nodes.some((node) => node.element === text))
        ) {
          leave(text, `not judged (no verdict when axe judged it again) — ${plan.said.target}`);
        }
      }
    }
  };
  await rounds(first.incomplete);

  /** Farther than any scroller goes: a scroller that is sent there stops at its end. */
  const FAR = 10_000_000;
  /**
   * Where a scroller stands, and its two ends each way. The ends are asked of the scroller itself: not every
   * scroller starts at 0. A way that it does not scroll is left where it stands, also where a script could
   * move it.
   */
  const span = (scroller) => {
    const { overflowX, overflowY } = getComputedStyle(scroller);
    const rest = [scroller.scrollTop, scroller.scrollLeft];
    const endAt = (far) => {
      scroller.scrollTo({
        top: scrolls(overflowY) ? far : rest[0],
        left: scrolls(overflowX) ? far : rest[1],
        behavior: 'instant',
      });
      return [scroller.scrollTop, scroller.scrollLeft];
    };
    const [from, to] = [endAt(-FAR), endAt(FAR)];
    scroller.scrollTo({ top: rest[0], left: rest[1], behavior: 'instant' });
    return { rest, from, to };
  };
  /**
   * The places a scroller is taken to, one way: each a stride on from the last, and its far end. A stride is
   * less than what the scroller shows, so that a line which one place cuts off is whole at the next.
   */
  const places = (from, to, shows) => {
    const stride = Math.max(1, shows - Math.min(96, shows / 2));
    const all = [];
    for (let at = from; at < to; at += stride) {
      all.push(at);
    }
    return [...all, to];
  };
  /** Two frames: what the page does when something scrolls has then been drawn. */
  const drawn = () =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const moveTo = async (scroller, top, left) => {
    scroller.scrollTo({ top, left, behavior: 'instant' });
    await drawn();
  };
  const overlap = (a, b) =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  /**
   * The scrollers in a box that axe takes to be out of sight: each lies outside a box around it that clips
   * both ways. A text in such a scroller may still lie inside that box, where the scroller would show it if it
   * were in sight itself. axe fails on that text, and then judges nothing at all. So these scrollers are kept
   * out of a look: what they hold is judged at a place that shows them.
   */
  const lost = (box) =>
    [...box.querySelectorAll('*')].filter((each) => {
      if (!reach(each).some((more) => more > 0)) {
        return false;
      }
      const whole = (side) => Math.trunc(side); // axe compares whole pixels
      const rect = each.getBoundingClientRect();
      for (let at = each.parentElement; at !== null; at = at.parentElement) {
        const clip = at.getBoundingClientRect();
        if (
          getComputedStyle(at).overflow === 'hidden' &&
          !(
            whole(rect.left) < whole(clip.right) &&
            whole(rect.right) > whole(clip.left) &&
            whole(rect.top) < whole(clip.bottom) &&
            whole(rect.bottom) > whole(clip.top)
          )
        ) {
          return true;
        }
      }
      return false;
    });
  /** axe on the contrast rules, for what a box holds where its scrollers stand. */
  const lookAt = async (box, more) => {
    const found = await contrastOf({ include: [box], exclude: lost(box) }, more);
    pass(found.passes);
    return found;
  };
  /** Judges what a box holds where its scrollers stand: what fails, and the texts that axe holds back on. */
  const judgeAt = async (box) => {
    const found = await lookAt(box, { resultTypes: ['passes', 'violations', 'incomplete'] });
    found.violations.forEach((rule) => add(rule, rule.nodes));
    await rounds(found.incomplete);
  };
  /**
   * Takes one scroller through its length and judges what each place shows, then puts it back. The scrollers
   * inside it are taken through wherever it stands, each while a part of it shows.
   */
  const through = async (scroller) => {
    const { rest, from, to } = span(scroller);
    const inner = scrollers.filter((each) => holderOf(each) === scroller);
    const inside = async () => {
      for (const each of inner) {
        if (overlap(each.getBoundingClientRect(), scroller.getBoundingClientRect())) {
          await through(each);
        }
      }
    };
    const along = (way, shows) =>
      to[way] - from[way] > 1 ? places(from[way], to[way], shows) : [rest[way]];
    const stops = along(0, scroller.clientHeight)
      .flatMap((top) => along(1, scroller.clientWidth).map((left) => [top, left]))
      .filter(([top, left]) => Math.abs(top - rest[0]) >= 1 || Math.abs(left - rest[1]) >= 1);
    await inside();
    try {
      for (const [top, left] of stops) {
        await moveTo(scroller, top, left);
        await judgeAt(scroller);
        await inside();
      }
    } finally {
      await moveTo(scroller, ...rest);
    }
  };
  for (const scroller of scrollers.filter((each) => holderOf(each) === null)) {
    // The first look named what fails and what axe held back on. What it passed where the scroller rests is
    // asked now: a text that another place leaves alone may have its verdict from here.
    await lookAt(scroller, { resultTypes: ['passes'], selectors: false });
    await through(scroller);
  }

  /**
   * Where a text is looked for when no stride has shown it clear: its middle at so much of what each of its
   * scrollers shows, from the middle outwards. A bar that sticks in a scroller can take more of it than a
   * stride leaves over, and a text may then stand clear only between two strides.
   */
  const PARTS = [1 / 2, 1 / 4, 3 / 4, 1 / 8, 3 / 8, 5 / 8, 7 / 8];
  /** Moves a scroller so that the middle of a text comes to stand at a part of what the scroller shows. */
  const bring = (scroller, text, part) => {
    const lines = linesOf(text);
    if (lines.length === 0) {
      return;
    }
    const { overflowX, overflowY } = getComputedStyle(scroller);
    const box = scroller.getBoundingClientRect();
    const middle = (from, to) =>
      (Math.min(...lines.map((line) => line[from])) + Math.max(...lines.map((line) => line[to]))) /
      2;
    const down = box.top + scroller.clientTop + scroller.clientHeight * part;
    const across = box.left + scroller.clientLeft + scroller.clientWidth * part;
    scroller.scrollTo({
      top: scroller.scrollTop + (scrolls(overflowY) ? middle('top', 'bottom') - down : 0),
      left: scroller.scrollLeft + (scrolls(overflowX) ? middle('left', 'right') - across : 0),
      behavior: 'instant',
    });
  };
  /**
   * Looks for a place that shows a text clear, and judges it there. Its scrollers are moved from the innermost
   * outwards: each brings into its own sight what the one inside it shows. Then they are put back.
   */
  const seek = async (text) => {
    const mine = scrollers.filter((scroller) => scroller.contains(text)).reverse();
    const rests = mine.map((scroller) => [scroller, [scroller.scrollTop, scroller.scrollLeft]]);
    try {
      for (const part of PARTS) {
        mine.forEach((scroller) => bring(scroller, text, part));
        await drawn();
        await judgeAt(text);
        if (judged.has(text) || left.has(text)) {
          break;
        }
      }
    } finally {
      rests.forEach(([scroller, rest]) =>
        scroller.scrollTo({ top: rest[0], left: rest[1], behavior: 'instant' }),
      );
      await drawn();
    }
  };
  // What a look left for another place is owed a verdict from one. A text that no stride has judged is looked
  // for, and without a verdict then, nobody judged it.
  for (const [text, line] of later) {
    if (!judged.has(text) && !left.has(text) && text.isConnected) {
      await seek(text);
    }
    if (!judged.has(text)) {
      leave(text, line);
    }
  }
  return {
    violations,
    unjudged: [...left.values()],
    failed: [...broken].map(([id, line]) => ({ id, line })),
  };
}

/**
 * Runs axe on the page as it is. Returns one line per violated rule, without the rules in `skip`, one line per
 * text whose contrast could not be judged, and one line per rule that axe failed in (see `judge`).
 */
async function violations(page, skip) {
  await page.addScriptTag({ content: AXE });
  const found = await page.evaluate(judge, { tags: TAGS, surfaces: surfaces.join(', ') });
  return [
    ...found.violations
      .filter((v) => !skip.includes(v.id))
      .map((v) => `${v.id} (${v.impact}) ${v.help} — ${v.targets.slice(0, 3).join(' | ')}`),
    ...(skip.includes('color-contrast')
      ? []
      : found.unjudged.map((text) => `color-contrast: ${text}`)),
    ...found.failed
      .filter((rule) => !skip.includes(rule.id))
      .map((rule) => `${rule.id}: ${rule.line}`),
  ];
}

/** Runs axe on the page as it is. Every violated rule is a problem, except the rules in `skip`. */
export async function axe(page, label, skip = []) {
  for (const violation of await violations(page, skip)) {
    failures.push(`${label}: ${violation}`);
  }
}

/**
 * One open-state run: opens a page, runs the steps, waits for the proof that the state was reached, and runs axe
 * while the state shows. The proof must still be there after axe has run: a state that came and went was not
 * measured. A state that is not reached is tried once more on a freshly opened page before it is a problem, and
 * it is one run however many tries it took. `finish` names the states that needed the second try.
 *
 * `open()` returns a page that is ready (see `settle`); `steps(page)` may be left out; `proof` is a selector.
 */
export async function checkState({ label, open, steps, proof, skip = [] }) {
  let reason = '';
  for (let attempt = 1; attempt <= STATE_ATTEMPTS; attempt++) {
    let page;
    try {
      page = await open();
      await steps?.(page);
      await page.waitForSelector(proof, { state: 'visible', timeout: 3_000 });
      await page.waitForTimeout(400); // let enter animations finish before measuring contrast
      const found = await violations(page, skip);
      if (!(await page.locator(proof).first().isVisible())) {
        throw new Error(`${proof} was gone again before axe had finished`);
      }
      failures.push(...found.map((violation) => `${label}: ${violation}`));
      if (attempt > 1) retried.push(`${label} (first try: ${reason})`);
      return;
    } catch (e) {
      reason = e.message.split('\n')[0];
    } finally {
      await page?.close();
    }
  }
  failures.push(`${label}: state not reached (${reason})`);
}

const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      role: el?.getAttribute('role'),
      label: el?.getAttribute('aria-label') ?? '',
      selected: el?.getAttribute('aria-selected'),
      inToolbar: !!el?.closest('[role=toolbar]'),
    };
  });
const tabLabels = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=tab]')].map((t) => t.getAttribute('aria-label')),
  );

/**
 * The tab strip's keyboard contract (WAI-ARIA 1.2 tabs): 9 checks, each reported through `expect(label, ok)`.
 * The page must be open with at least three tabs, and its next Tab stop must be the tab strip.
 */
export async function tabStripContract(page, expect) {
  expect(
    'the tab list holds only tabs (ARIA 1.2: tabs have presentational children)',
    await page.evaluate(() =>
      [...document.querySelector('[role=tablist]').children].every(
        (c) => c.getAttribute('role') === 'tab',
      ),
    ),
  );
  expect(
    'close buttons sit outside the tab list',
    await page.evaluate(() =>
      [...document.querySelectorAll('.ori-tab-strip__close')].every(
        (b) => !b.closest('[role=tablist]'),
      ),
    ),
  );
  expect(
    'the tab list is one tab stop (roving tabindex)',
    await page.evaluate(
      () =>
        [...document.querySelectorAll('[role=tab]')].filter((t) => t.tabIndex === 0).length === 1,
    ),
  );
  await page.keyboard.press('Tab');
  const first = await focused(page);
  expect('Tab lands on the selected tab', first.role === 'tab' && first.selected === 'true');
  await page.keyboard.press('ArrowRight');
  const next = await focused(page);
  expect(
    'ArrowRight moves focus to the next tab',
    next.role === 'tab' && next.label !== first.label,
  );
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  expect('Enter selects the focused tab', (await focused(page)).selected === 'true');
  const order = await tabLabels(page);
  await page.keyboard.press('Control+Shift+PageDown');
  await page.waitForTimeout(200);
  const moved = await tabLabels(page);
  const label = (await focused(page)).label;
  expect(
    'Ctrl+Shift+PageDown moves the focused tab one place right',
    moved.indexOf(label) === order.indexOf(label) + 1,
  );
  // Back to where it was, and right again. A strip that lets go of the focus when it moves a tab fails here:
  // the second press then goes nowhere.
  await page.keyboard.press('Control+Shift+PageUp');
  await page.waitForTimeout(200);
  const back = await tabLabels(page);
  const afterBack = await focused(page);
  await page.keyboard.press('Control+Shift+PageDown');
  await page.waitForTimeout(200);
  const again = await tabLabels(page);
  const afterAgain = await focused(page);
  expect(
    'Ctrl+Shift+PageUp moves it back and focus stays on it, so the next press moves it again',
    afterBack.role === 'tab' &&
      afterBack.label === label &&
      back.indexOf(label) === order.indexOf(label) &&
      afterAgain.role === 'tab' &&
      afterAgain.label === label &&
      again.indexOf(label) === moved.indexOf(label),
  );
  const before = moved.length;
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  expect(
    'Delete closes the focused tab and focus stays on a tab',
    (await tabLabels(page)).length === before - 1 && (await focused(page)).role === 'tab',
  );
}

/**
 * The navigation toolbar's keyboard contract: 3 checks, each reported through `expect(label, ok)`.
 * The page must be open, and its next Tab stop must be the toolbar.
 */
export async function toolbarContract(page, expect) {
  expect(
    'every aria-keyshortcuts value is filled in',
    await page.evaluate(() =>
      [...document.querySelectorAll('[aria-keyshortcuts]')].every(
        (e) => e.getAttribute('aria-keyshortcuts').trim().length > 0,
      ),
    ),
  );
  await page.keyboard.press('Tab');
  const first = await focused(page);
  expect('Tab enters the toolbar', first.inToolbar);
  await page.keyboard.press('ArrowRight');
  const next = await focused(page);
  expect('ArrowRight moves within the toolbar', next.inToolbar && next.label !== first.label);
}

/**
 * Prints the summary line, then the problems (and exits 1) or "No problems found." States that needed a second
 * try are named on stderr first: the run still passes, and a state that keeps turning up there is worth a look.
 */
export function finish(summary) {
  console.log(summary);
  if (retried.length) {
    console.error(`${retried.length} state(s) needed a second try:\n- ${retried.join('\n- ')}`);
  }
  if (failures.length) {
    console.error(`${failures.length} problem(s):\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No problems found.');
}
