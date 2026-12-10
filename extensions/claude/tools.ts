/**
 * Each tool as `oriel.automation` operations (plan A.7, A.10), and its answer as `Part`s. Every text that comes from
 * a page is framed as the page's own (`page-content.ts`); every failure becomes a code and a message a model can act
 * on (`errors.ts`). A session sees only its own tabs.
 *
 * Pure: imports only its own folder. `oriel` and the timers come in as deps.
 */
import type { ErrorCode, Part } from './claude-protocol';
import { FAILED, failureOf, type Failure, type Place } from './errors';
import { FITS, pointOf, regionOf, type Frame, type FrameKey, type Size } from './frames';
import { chordsOf, type PointerModifier } from './keys';
import { address, clean, cutTo, framed, framedMenu, quoted, type Where } from './page-content';
import type { Refusal, Session, Sessions, TabHow, Timers } from './sessions';
import type { ComputerAction, PlaceArg, TargetArg, ToolArgs } from './tool-args';
import type { ClaudeView } from './view';

/** A tab or a window, as main names it. */
export type Target = { readonly tab: string } | { readonly window: string };
export type At = { readonly x: number; readonly y: number } | { readonly ref: string };

/**
 * The part of `oriel` (`oriel.d.ts`) the extension uses. `background.ts` hands it the real one, whose types are
 * checked against this shape there; the specs hand it fakes. Answers are read as strangers' data.
 */
export interface ClaudeOriel {
  readonly automation: {
    targets(args: Readonly<Record<string, never>>): Promise<unknown>;
    /** Without `url`: the person's own new tab, which shows no web page. */
    open(args: { readonly url?: string }): Promise<unknown>;
    close(args: { readonly tab: string }): Promise<unknown>;
    release(args: { readonly tab: string }): Promise<unknown>;
    navigate(args: {
      readonly tab: string;
      readonly url?: string;
      readonly step?: 'back' | 'forward' | 'reload';
    }): Promise<unknown>;
    capture(args: {
      readonly target: Target;
      readonly region?: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      };
      readonly fit: { readonly maxEdge: number; readonly maxTokens: number };
      readonly format: 'jpeg' | 'png';
      readonly quality?: number;
    }): Promise<unknown>;
    pointer(args: {
      readonly target: Target;
      readonly action: 'move' | 'click' | 'drag';
      readonly at: At;
      readonly from?: At;
      readonly button?: 'left' | 'right' | 'middle';
      readonly clicks?: 1 | 2 | 3;
      readonly modifiers?: readonly PointerModifier[];
    }): Promise<unknown>;
    keys(args: { readonly target: Target; readonly chords: readonly string[] }): Promise<unknown>;
    text(args: { readonly target: Target; readonly text: string }): Promise<unknown>;
    scroll(args: {
      readonly target: Target;
      readonly at: At;
      readonly dx: number;
      readonly dy: number;
    }): Promise<unknown>;
    reveal(args: { readonly target: Target; readonly ref: string }): Promise<unknown>;
    tree(args: {
      readonly target: Target;
      readonly filter: 'all' | 'interactive';
      readonly depth: number;
      readonly from?: string;
      readonly maxChars: number;
    }): Promise<unknown>;
    pageText(args: { readonly tab: string; readonly maxChars: number }): Promise<unknown>;
    setValue(args: {
      readonly target: Target;
      readonly ref: string;
      readonly value: string | boolean | number;
    }): Promise<unknown>;
    evaluate(args: {
      readonly tab: string;
      readonly code: string;
      readonly timeoutMs: number;
    }): Promise<unknown>;
    console(args: { readonly target: Target; readonly clear: boolean }): Promise<unknown>;
    requests(args: { readonly tab: string; readonly clear: boolean }): Promise<unknown>;
    dialog(args: { readonly tab: string }): Promise<unknown>;
    menu(args: {
      readonly target: Target;
      readonly at?: At;
      readonly choose?: number;
    }): Promise<unknown>;
    command(args: { readonly window: string; readonly id: string }): Promise<unknown>;
    resize(args: {
      readonly window: string;
      readonly width: number;
      readonly height: number;
    }): Promise<unknown>;
  };
  readonly endpoint: {
    send(args: { readonly client: string; readonly data: unknown }): Promise<unknown>;
    end(args: { readonly client: string }): Promise<unknown>;
  };
  readonly action: {
    setView(args: ClaudeView): Promise<unknown>;
  };
  on(
    name: 'endpoint.connected' | 'endpoint.message' | 'endpoint.gone' | 'automation.changed',
    listener: (data: unknown) => unknown,
  ): void;
}

export type Outcome =
  | { readonly ok: true; readonly content: readonly Part[] }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string };

/** One call as the tools see it: whether it was cancelled, and a hook to stop waiting when it is. */
export interface CallHandle {
  cancelled(): boolean;
  onCancel(stop: () => void): void;
}

/** Runs one call of `oriel` when the gate lets it: the host may hold only so many calls open. */
export type Gate = <T>(run: () => Promise<T>) => Promise<T>;

export interface ToolsDeps {
  readonly oriel: ClaudeOriel;
  readonly sessions: Sessions;
  readonly timers: Timers;
  readonly gate: Gate;
}

export interface Tools {
  run(session: Session, args: ToolArgs, call: CallHandle): Promise<Outcome>;
  /** `automation.changed`: the cached targets are stale. */
  changed(): void;
}

/** Points a step of `scroll_amount` moves. */
export const SCROLL_STEP = 100;
/** The time a script may run (`evaluate`), and the most characters of its JSON answered. */
export const EVALUATE = { timeoutMs: 30_000, result: 50_000 } as const;
/** A picture's format and quality. */
export const PICTURE = { format: 'jpeg', quality: 80 } as const;
/** The most entries of a list main answers that are read. */
const READ_LIMIT = 10_000;
/** The most characters of a log's lines answered: 500 entries of 2,000 characters, and their labels. */
const LOG_CHARS = 1_100_000;
/** A main id of a tab or a window. */
const MAIN_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const ONLY_WEB = 'Claude in Oriel opens only http and https addresses.';

// ---------------------------------------------------------------------------------------------------------------
// Reading main's answers. Main is Oriel's own, but its answers are read as data: nothing here throws on a shape.

function own(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

function stringOf(value: unknown, key: string): string | null {
  const found = own(value, key);
  return typeof found === 'string' ? found : null;
}

function numberOf(value: unknown, key: string): number | null {
  const found = own(value, key);
  return typeof found === 'number' && Number.isFinite(found) ? found : null;
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? (value as readonly unknown[]).slice(0, READ_LIMIT) : [];
}

function sizeOf(value: unknown): Size | null {
  const width = numberOf(value, 'width');
  const height = numberOf(value, 'height');
  return width === null || height === null ? null : { width, height };
}

function idOf(value: unknown, key: string): string | null {
  const id = stringOf(value, key);
  return id !== null && MAIN_ID.test(id) ? id : null;
}

interface TabInfo {
  readonly tab: string;
  readonly window: string | null;
  readonly url: string;
  readonly title: string;
  readonly how: TabHow;
  readonly onShow: boolean;
  readonly size: Size | null;
}

interface WindowInfo {
  readonly window: string;
  readonly size: Size | null;
  readonly interface: boolean;
  readonly controlled: boolean;
}

interface TargetsView {
  readonly tabs: ReadonlyMap<string, TabInfo>;
  readonly windows: ReadonlyMap<string, WindowInfo>;
  readonly stopped: boolean;
}

function readTargets(value: unknown): { view: TargetsView; refused: Map<string, Refusal[]> } {
  const tabs = new Map<string, TabInfo>();
  const windows = new Map<string, WindowInfo>();
  const refused = new Map<string, Refusal[]>();
  for (const entry of listOf(own(value, 'tabs'))) {
    const tab = idOf(entry, 'tab');
    if (tab === null) {
      continue;
    }
    tabs.set(tab, {
      tab,
      window: idOf(entry, 'window'),
      url: stringOf(entry, 'url') ?? '',
      title: stringOf(entry, 'title') ?? '',
      how: own(entry, 'how') === 'handed' ? 'handed' : 'opened',
      onShow: own(entry, 'onShow') === true,
      size: sizeOf(own(entry, 'size')),
    });
    const asked = listOf(own(entry, 'refused'))
      .map((each) => stringOf(each, 'what'))
      .filter((what): what is string => what !== null)
      .map((what): Refusal => ({ what }));
    if (asked.length > 0) {
      refused.set(tab, asked);
    }
  }
  for (const entry of listOf(own(value, 'windows'))) {
    const window = idOf(entry, 'window');
    if (window === null) {
      continue;
    }
    windows.set(window, {
      window,
      size: sizeOf(own(entry, 'size')),
      interface: own(entry, 'interface') === true,
      controlled: own(entry, 'controlled') === true,
    });
  }
  return { view: { tabs, windows, stopped: own(value, 'stopped') === true }, refused };
}

// ---------------------------------------------------------------------------------------------------------------
// Addresses.

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** The host of an address, for a message; null when it has none. */
export function hostOf(url: string): string | null {
  const match = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#]*)/.exec(url);
  const host = match?.[1] ?? '';
  return host === '' ? null : cutTo(clean(host), 253);
}

/**
 * An address a model gave, as one Oriel may open: without a scheme it gets `https://`; any scheme but `http:` and
 * `https:` is refused here, before main refuses it too. `host:port` is no scheme.
 */
export function webAddress(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed === '') {
    return null;
  }
  const scheme = SCHEME.exec(trimmed);
  const hostAndPort = /^[^/:?#]+:\d/.test(trimmed);
  if (scheme === null || hostAndPort) {
    return `https://${trimmed.replace(/^\/\//, '')}`;
  }
  const name = (scheme[1] ?? '').toLowerCase();
  return name === 'http' || name === 'https' ? trimmed : null;
}

// ---------------------------------------------------------------------------------------------------------------

/** A failure on its way out of a tool, thrown inside this module only. */
interface Thrown {
  readonly failure: Failure;
}

function isThrown(value: unknown): value is Thrown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, 'failure');
}

/** A cancelled call's end: its answer is never sent, so its words are only for the record. */
const CANCELLED: Thrown = { failure: { code: 'invalid', message: 'The call was cancelled.' } };

function fail(code: ErrorCode, message: string): never {
  const thrown: Thrown = { failure: { code, message } };
  throw thrown;
}

function text(words: string): Part {
  return { type: 'text', text: words };
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** A target resolved for one session: main's target, the model's number, and the frame's key. */
interface Resolved {
  readonly target: Target;
  readonly place: Place;
  readonly key: FrameKey;
  readonly label: string;
  /** Main's id of the tab, or of the window. */
  readonly id: string;
}

export function createTools(deps: ToolsDeps): Tools {
  const { oriel, sessions, gate } = deps;
  let cached: Promise<TargetsView> | null = null;

  function changed(): void {
    cached = null;
  }

  /** `targets`, cached until `automation.changed` unless `fresh`. Every answer's refusals are kept to be said. */
  function targets(fresh: boolean): Promise<TargetsView> {
    if (!fresh && cached !== null) {
      return cached;
    }
    const mark = sessions.mark();
    const asking = gate(() => oriel.automation.targets({})).then((answer) => {
      const { view, refused } = readTargets(answer);
      for (const [tab, list] of refused) {
        sessions.noteRefused(tab, list);
      }
      sessions.sync(new Set(view.tabs.keys()), mark);
      for (const tab of view.tabs.values()) {
        sessions.numberOf('tab', tab.tab);
        if (tab.window !== null) {
          sessions.numberOf('window', tab.window);
        }
      }
      for (const window of view.windows.keys()) {
        sessions.numberOf('window', window);
      }
      return view;
    });
    const answered = asking.catch((error: unknown) => {
      if (cached === answered) {
        cached = null;
      }
      throw thrownOf(error, { op: 'targets', where: null, site: null, ref: null });
    });
    cached = answered;
    return answered;
  }

  function thrownOf(error: unknown, context: Parameters<typeof failureOf>[1]): Thrown {
    return isThrown(error) ? error : { failure: failureOf(error, context) };
  }

  /**
   * Runs one operation; a failure becomes a code and a message, and a tab that is gone leaves the session. An
   * operation of a call that was cancelled never starts: neither before it waits for the gate nor when the gate lets
   * it run.
   */
  async function attempt<T>(
    call: CallHandle,
    session: Session,
    op: string,
    resolved: Resolved | null,
    run: () => Promise<T>,
    extra: { readonly site?: string | null; readonly ref?: string | null } = {},
  ): Promise<T> {
    if (call.cancelled()) {
      throw CANCELLED;
    }
    try {
      return await gate(() => (call.cancelled() ? Promise.reject(CANCELLED) : run()));
    } catch (error) {
      if (error === CANCELLED || call.cancelled()) {
        throw CANCELLED;
      }
      const site =
        extra.site !== undefined
          ? extra.site
          : resolved !== null && 'tab' in resolved.target
            ? await siteOf(resolved.id)
            : null;
      const thrown = thrownOf(error, {
        op,
        where: resolved?.place ?? null,
        site,
        ref: extra.ref ?? null,
      });
      if (thrown.failure.code === 'gone' && resolved !== null && 'tab' in resolved.target) {
        sessions.leave(session, resolved.id);
        changed();
      }
      throw thrown;
    }
  }

  async function siteOf(tab: string): Promise<string | null> {
    try {
      const info = cached === null ? undefined : (await cached).tabs.get(tab);
      return info === undefined ? null : hostOf(info.url);
    } catch {
      return null;
    }
  }

  function resolveTab(session: Session, n: number): Resolved {
    const id = sessions.idOf('tab', n);
    if (id === null || sessions.howOf(session, id) === null) {
      fail(
        'not-yours',
        `Tab ${n} is not one of this session's tabs; call tabs_context_mcp to see them.`,
      );
    }
    return {
      target: { tab: id },
      place: { kind: 'tab', n },
      key: `tab:${id}`,
      label: `tab ${n}`,
      id,
    };
  }

  function resolveWindow(n: number): Resolved {
    const id = sessions.idOf('window', n);
    if (id === null) {
      fail('not-yours', `Window ${n} is not one Claude may see; call oriel_windows.`);
    }
    return {
      target: { window: id },
      place: { kind: 'window', n },
      key: `window:${id}`,
      label: `window ${n}`,
      id,
    };
  }

  function resolve(session: Session, target: TargetArg): Resolved {
    return target.kind === 'tab' ? resolveTab(session, target.n) : resolveWindow(target.n);
  }

  /** The view's size now, as `targets` says it (asked anew); null when nothing says. */
  async function sizeNow(resolved: Resolved): Promise<Size | null> {
    const view = await targets(true);
    return 'tab' in resolved.target
      ? (view.tabs.get(resolved.id)?.size ?? null)
      : (view.windows.get(resolved.id)?.size ?? null);
  }

  async function whereOf(resolved: Resolved): Promise<Where> {
    if ('window' in resolved.target) {
      return { label: resolved.label, url: null };
    }
    try {
      const info = (await targets(false)).tabs.get(resolved.id);
      return { label: resolved.label, url: info?.url ?? null };
    } catch {
      return { label: resolved.label, url: null };
    }
  }

  /** What a tab's page asked and was refused, said once, as lines of the extension's own. */
  function refusals(n: number, tab: string): string[] {
    return sessions
      .takeRefused(tab)
      .map(
        (refusal) =>
          `While Claude used tab ${n}, its page asked for ${quoted(refusal.what, 40)}, and Oriel refused it.`,
      );
  }

  /** Appends what the target tab's page was refused, if anything, to an answer about it. */
  function withRefusals(resolved: Resolved, parts: readonly Part[]): readonly Part[] {
    if (!('tab' in resolved.target)) {
      return parts;
    }
    const lines = refusals(resolved.place.n, resolved.id);
    return lines.length === 0 ? parts : [...parts, text(lines.join('\n'))];
  }

  async function at(
    session: Session,
    resolved: Resolved,
    place: PlaceArg,
  ): Promise<{ readonly at: At; readonly said: string }> {
    if ('ref' in place) {
      return { at: { ref: place.ref }, said: place.ref };
    }
    const now = await sizeNow(resolved);
    const point = pointOf(
      sessions.frame(session, resolved.key),
      resolved.label,
      now,
      place.coordinate,
    );
    if (!point.ok) {
      fail(point.code, point.message);
    }
    return {
      at: point.value,
      said: `(${place.coordinate[0]}, ${place.coordinate[1]})`,
    };
  }

  function readFrame(
    answer: unknown,
  ): Frame & { mime: 'image/jpeg' | 'image/png'; data: string; notes: string[] } {
    const mime = own(answer, 'mime');
    const data = stringOf(answer, 'data');
    const width = numberOf(answer, 'width');
    const height = numberOf(answer, 'height');
    const viewport = sizeOf(own(answer, 'viewport'));
    const scale = numberOf(answer, 'scale');
    if (
      (mime !== 'image/jpeg' && mime !== 'image/png') ||
      data === null ||
      width === null ||
      height === null ||
      viewport === null ||
      scale === null ||
      !(scale > 0)
    ) {
      fail(FAILED.code, FAILED.message);
    }
    const written = own(answer, 'notes');
    const notes = (typeof written === 'string' ? [written] : listOf(written))
      .filter((note): note is string => typeof note === 'string')
      .slice(0, 8)
      .map((note) => cutTo(clean(note), 300));
    return { mime, data, width, height, viewport, scale, notes };
  }

  async function computer(
    session: Session,
    resolved: Resolved,
    step: ComputerAction,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const target = resolved.target;
    const kind = resolved.place.kind;
    switch (step.action) {
      case 'screenshot': {
        const answer = await attempt(call, session, 'capture', resolved, () =>
          oriel.automation.capture({ target, fit: FITS[step.detail], ...PICTURE }),
        );
        const picture = readFrame(answer);
        sessions.keepFrame(session, resolved.key, {
          width: picture.width,
          height: picture.height,
          viewport: picture.viewport,
          scale: picture.scale,
        });
        const said = [
          `Screenshot of ${resolved.label}: ${picture.width}×${picture.height} pixels; one of the view's points is ${round(picture.scale)} pixels of this picture. Coordinates you give for this ${kind} are read in this picture.`,
          ...picture.notes,
        ].join('\n');
        return [{ type: 'image', mime: picture.mime, data: picture.data }, text(said)];
      }
      case 'zoom': {
        const now = await sizeNow(resolved);
        const region = regionOf(
          sessions.frame(session, resolved.key),
          resolved.label,
          now,
          step.region,
        );
        if (!region.ok) {
          fail(region.code, region.message);
        }
        const answer = await attempt(call, session, 'capture', resolved, () =>
          oriel.automation.capture({
            target,
            region: region.value,
            fit: FITS[step.detail],
            ...PICTURE,
          }),
        );
        const picture = readFrame(answer);
        const [x0, y0, x1, y1] = step.region;
        const said = [
          `Zoomed into (${x0}, ${y0}) to (${x1}, ${y1}) of the last screenshot of ${resolved.label}: ${picture.width}×${picture.height} pixels. Coordinates you give are still read in the last screenshot, not in this picture.`,
          ...picture.notes,
        ].join('\n');
        return [{ type: 'image', mime: picture.mime, data: picture.data }, text(said)];
      }
      case 'left_click':
      case 'right_click':
      case 'double_click':
      case 'triple_click':
      case 'hover': {
        const where = await at(session, resolved, step.at);
        const ref = 'ref' in step.at ? step.at.ref : null;
        const modifiers = step.modifiers.length > 0 ? { modifiers: step.modifiers } : {};
        const press =
          step.action === 'hover'
            ? ({ target, action: 'move', at: where.at, ...modifiers } as const)
            : ({
                target,
                action: 'click',
                at: where.at,
                button: step.action === 'right_click' ? 'right' : 'left',
                clicks: step.action === 'double_click' ? 2 : step.action === 'triple_click' ? 3 : 1,
                ...modifiers,
              } as const);
        const answer = await attempt(
          call,
          session,
          'pointer',
          resolved,
          () => oriel.automation.pointer(press),
          {
            ref,
          },
        );
        const said = {
          left_click: `Clicked ${ref === null ? 'at ' : ''}${where.said}`,
          right_click: `Right-clicked ${ref === null ? 'at ' : ''}${where.said}`,
          double_click: `Double-clicked ${ref === null ? 'at ' : ''}${where.said}`,
          triple_click: `Triple-clicked ${ref === null ? 'at ' : ''}${where.said}`,
          hover: `Moved the pointer to ${where.said}`,
        }[step.action];
        const lines = [`${said} in ${resolved.label}.`];
        const covered = stringOf(answer, 'covered');
        if (covered !== null) {
          lines.push(`It was covered by ${quoted(covered)}.`);
        }
        if (own(answer, 'reached') === 'ui') {
          lines.push("The press reached Oriel's own interface, not the page.");
        }
        return [text(lines.join('\n'))];
      }
      case 'left_click_drag': {
        const from = await at(session, resolved, { coordinate: step.from });
        const to = await at(session, resolved, { coordinate: step.to });
        const modifiers = step.modifiers.length > 0 ? { modifiers: step.modifiers } : {};
        await attempt(call, session, 'pointer', resolved, () =>
          oriel.automation.pointer({
            target,
            action: 'drag',
            from: from.at,
            at: to.at,
            button: 'left',
            ...modifiers,
          }),
        );
        return [text(`Dragged from ${from.said} to ${to.said} in ${resolved.label}.`)];
      }
      case 'type':
        await attempt(call, session, 'text', resolved, () =>
          oriel.automation.text({ target, text: step.text }),
        );
        return [text(`Typed ${[...step.text].length} characters in ${resolved.label}.`)];
      case 'key': {
        const read = chordsOf(step.text);
        if ('refused' in read) {
          fail(read.code, read.refused);
        }
        const answer = await attempt(call, session, 'keys', resolved, () =>
          oriel.automation.keys({ target, chords: read.chords }),
        );
        const lines = [`Pressed ${read.chords.join(' ')} in ${resolved.label}.`];
        for (const entry of listOf(own(answer, 'commands')).slice(0, 50)) {
          const chord = stringOf(entry, 'chord');
          const id = stringOf(entry, 'id');
          if (chord === null || id === null) {
            continue;
          }
          const name = cutTo(clean(id), 64);
          lines.push(
            own(entry, 'ran') === true
              ? `${cutTo(clean(chord), 40)} ran Oriel's command ${name}.`
              : `${cutTo(clean(chord), 40)} is Oriel's command ${name}, which did not run.`,
          );
        }
        return [text(lines.join('\n'))];
      }
      case 'scroll': {
        const where = await at(session, resolved, step.at);
        const distance = SCROLL_STEP * step.amount;
        const dx =
          step.direction === 'right' ? distance : step.direction === 'left' ? -distance : 0;
        const dy = step.direction === 'down' ? distance : step.direction === 'up' ? -distance : 0;
        await attempt(
          call,
          session,
          'scroll',
          resolved,
          () => oriel.automation.scroll({ target, at: where.at, dx, dy }),
          { ref: 'ref' in step.at ? step.at.ref : null },
        );
        return [
          text(
            `Scrolled ${step.direction} by ${distance} points at ${where.said} in ${resolved.label}.`,
          ),
        ];
      }
      case 'scroll_to':
        await attempt(
          call,
          session,
          'reveal',
          resolved,
          () => oriel.automation.reveal({ target, ref: step.ref }),
          { ref: step.ref },
        );
        return [text(`Scrolled ${step.ref} into view in ${resolved.label}.`)];
      case 'wait':
        await new Promise<void>((done) => {
          const handle = deps.timers.setTimeout(done, step.duration * 1_000);
          call.onCancel(() => {
            deps.timers.clearTimeout(handle);
            done();
          });
        });
        return [text(`Waited ${step.duration} seconds.`)];
    }
  }

  function tabLine(info: TabInfo): string {
    const n = sessions.numberOf('tab', info.tab);
    const about = [
      ...(info.window === null ? [] : [`window ${sessions.numberOf('window', info.window)}`]),
      ...(info.onShow ? ['on show'] : []),
    ];
    const said = about.length === 0 ? '' : ` (${about.join(', ')})`;
    return `tab ${n}${said}: ${quoted(info.title)} ${address(info.url)}`;
  }

  async function tabsContext(
    session: Session,
    createIfEmpty: boolean,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const view = await targets(true);
    if (view.stopped) {
      fail(
        'stopped',
        failureOf({ error: 'stopped' }, { op: 'targets', where: null, site: null, ref: null })
          .message,
      );
    }
    // A tab is the session's when it opened it (its `open` answered it), or when the person handed it over and no
    // other session has claimed it. An `opened` tab that no session holds (one opened while another session's
    // `open` still waits, a page's popup, or a tab of a host that ended) is claimed by none.
    const mine: TabInfo[] = [];
    for (const info of view.tabs.values()) {
      const owner = sessions.ownerOf(info.tab);
      if (
        owner === session.name ||
        (owner === null && info.how === 'handed' && sessions.adopt(session, info.tab, 'handed'))
      ) {
        mine.push(info);
      }
    }
    if (mine.length === 0 && createIfEmpty) {
      // An empty tab, opened as tabs_create_mcp opens one without an address, and then listed.
      const { tab } = await openTab(session, null, call);
      const opened = (await targets(true)).tabs.get(tab);
      if (opened !== undefined) {
        mine.push(opened);
      }
    }
    if (mine.length === 0) {
      return [
        text(
          'This session has no tabs. Open one with tabs_create_mcp, or ask the person to hand one over to Claude in Oriel.',
        ),
      ];
    }
    mine.sort((a, b) => sessions.numberOf('tab', a.tab) - sessions.numberOf('tab', b.tab));
    const lines = mine.map((info) => tabLine(info));
    const refused = mine.flatMap((info) => refusals(sessions.numberOf('tab', info.tab), info.tab));
    return [text([...lines, ...refused].join('\n'))];
  }

  async function windowsOf(session: Session): Promise<readonly Part[]> {
    const view = await targets(true);
    if (view.windows.size === 0) {
      return [text('Oriel has no window Claude may see.')];
    }
    const paragraphs = [...view.windows.values()]
      .sort((a, b) => sessions.numberOf('window', a.window) - sessions.numberOf('window', b.window))
      .map((window) => {
        const n = sessions.numberOf('window', window.window);
        const size =
          window.size === null ? '' : `: ${window.size.width}×${window.size.height} points`;
        const lines = [
          `window ${n}${size}.`,
          window.interface
            ? "Claude may control this window's own interface (windowId)."
            : "Claude may not control this window's own interface: the person has not turned that on.",
        ];
        if (window.controlled) {
          lines.push('Claude controls its interface now.');
        }
        for (const info of view.tabs.values()) {
          if (info.window === window.window && sessions.ownerOf(info.tab) === session.name) {
            lines.push(`  ${tabLine(info)}`);
          }
        }
        return lines.join('\n');
      });
    return [text(paragraphs.join('\n\n'))];
  }

  async function navigate(
    session: Session,
    n: number,
    url: string,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolveTab(session, n);
    const tab = resolved.id;
    let answer: unknown;
    if (url === 'back' || url === 'forward') {
      answer = await attempt(call, session, 'navigate', resolved, () =>
        oriel.automation.navigate({ tab, step: url }),
      );
    } else {
      const web = webAddress(url);
      if (web === null) {
        fail('not-allowed', ONLY_WEB);
      }
      answer = await attempt(
        call,
        session,
        'navigate',
        resolved,
        () => oriel.automation.navigate({ tab, url: web }),
        { site: hostOf(web) },
      );
    }
    changed();
    let finalUrl = stringOf(answer, 'url');
    let title = stringOf(answer, 'title');
    if (finalUrl === null || title === null) {
      const info = (await targets(true)).tabs.get(tab);
      finalUrl = finalUrl ?? info?.url ?? '';
      title = title ?? info?.title ?? '';
    }
    const lines = [`Tab ${n} is at ${address(finalUrl)}, titled ${quoted(title)}.`];
    if (own(answer, 'settled') === false) {
      lines.push('The page had not finished loading.');
    }
    return withRefusals(resolved, [text(lines.join('\n'))]);
  }

  /**
   * Opens a tab for the session, at a web address or, without one, the person's own new tab (which shows no web
   * page), and adopts it: main's answer, the tab's id and its number.
   */
  async function openTab(
    session: Session,
    url: string | null,
    call: CallHandle,
  ): Promise<{ readonly answer: unknown; readonly tab: string; readonly n: number }> {
    let answer: unknown;
    if (url === null) {
      answer = await attempt(call, session, 'open', null, () => oriel.automation.open({}), {
        site: null,
      });
    } else {
      const web = webAddress(url);
      if (web === null) {
        fail('not-allowed', ONLY_WEB);
      }
      answer = await attempt(
        call,
        session,
        'open',
        null,
        () => oriel.automation.open({ url: web }),
        {
          site: hostOf(web),
        },
      );
    }
    changed();
    const tab = idOf(answer, 'tab');
    if (tab === null) {
      fail(FAILED.code, FAILED.message);
    }
    const n = sessions.numberOf('tab', tab);
    if (!sessions.adopt(session, tab, 'opened')) {
      // Another session holds the tab main answered: it is not this session's to say it opened.
      fail(FAILED.code, FAILED.message);
    }
    return { answer, tab, n };
  }

  async function create(
    session: Session,
    url: string | null,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const { answer, n } = await openTab(session, url, call);
    // Main answers an address only when the person took the new tab to an allowed site while the call waited.
    if (url === null && own(answer, 'url') === '') {
      return [text(`Opened tab ${n}. It is empty: navigate it to an address.`)];
    }
    const lines = [`Opened tab ${n}.`];
    if (own(answer, 'settled') === false) {
      lines.push('The page had not finished loading.');
    }
    return [text(lines.join('\n'))];
  }

  async function closeTab(session: Session, n: number, call: CallHandle): Promise<readonly Part[]> {
    const resolved = resolveTab(session, n);
    const tab = resolved.id;
    const handed = sessions.howOf(session, tab) === 'handed';
    let answer: unknown;
    try {
      answer = await attempt(call, session, handed ? 'release' : 'close', resolved, () =>
        handed ? oriel.automation.release({ tab }) : oriel.automation.close({ tab }),
      );
    } finally {
      sessions.leave(session, tab);
      changed();
    }
    if (handed) {
      return [
        text(`Tab ${n} was handed back to the person; Claude closes only the tabs it opened.`),
      ];
    }
    // Main leaves a window's last tab open, as the person's: closing it would close the window.
    return [
      text(
        own(answer, 'closed') === false
          ? `Tab ${n} was the last tab of its window, so Oriel left it open and gave it to the person; only the person closes a window.`
          : `Closed tab ${n}.`,
      ),
    ];
  }

  function cutLines(entries: readonly string[], pattern: RegExp | null, limit: number): string[] {
    const kept = pattern === null ? [...entries] : entries.filter((line) => pattern.test(line));
    return kept.slice(-limit);
  }

  function compiled(pattern: string | null): RegExp | null {
    if (pattern === null) {
      return null;
    }
    try {
      return new RegExp(pattern);
    } catch {
      return fail('arguments', `pattern ${JSON.stringify(pattern)} is not a regular expression.`);
    }
  }

  function entriesOf(answer: unknown): readonly unknown[] {
    return Array.isArray(answer) ? listOf(answer) : listOf(own(answer, 'entries'));
  }

  async function logs(
    session: Session,
    args: Extract<ToolArgs, { tool: 'read_console_messages' | 'read_network_requests' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolveTab(session, args.tabId);
    const pattern = compiled(args.pattern);
    const tab = resolved.id;
    const isConsole = args.tool === 'read_console_messages';
    const answer = isConsole
      ? await attempt(call, session, 'console', resolved, () =>
          oriel.automation.console({ target: { tab }, clear: args.clear }),
        )
      : await attempt(call, session, 'requests', resolved, () =>
          oriel.automation.requests({ tab, clear: args.clear }),
        );
    const lines = entriesOf(answer).map((entry): string => {
      if (typeof entry === 'string') {
        return entry;
      }
      if (isConsole) {
        const level = stringOf(entry, 'level') ?? 'log';
        return `${cutTo(level, 16)}: ${stringOf(entry, 'text') ?? stringOf(entry, 'message') ?? ''}`;
      }
      const status = numberOf(entry, 'status');
      return [
        cutTo(stringOf(entry, 'method') ?? '', 16),
        status === null ? '-' : String(status),
        cutTo(stringOf(entry, 'kind') ?? '', 32),
        stringOf(entry, 'url') ?? stringOf(entry, 'address') ?? '',
      ].join(' ');
    });
    const cleaned = lines.map((line) => clean(line).replace(/\n/g, ' '));
    const kept = cutLines(cleaned, pattern, args.limit);
    const what = isConsole ? 'console messages' : 'network requests';
    if (kept.length === 0) {
      const matching = pattern === null ? '' : ' matching the pattern';
      // Oriel records a tab's requests from the first call that reads them on, not before.
      const began =
        !isConsole && own(answer, 'began') === true
          ? ` Oriel began recording its network requests with this call, so none before it are known; load the page again or let it fetch, then call again.`
          : '';
      return withRefusals(resolved, [text(`Tab ${args.tabId} has no ${what}${matching}.${began}`)]);
    }
    const where = await whereOf(resolved);
    const body = framed(kept.join('\n'), where, LOG_CHARS);
    return withRefusals(resolved, [
      text(`The last ${kept.length} ${what} of tab ${args.tabId}:\n${body}`),
    ]);
  }

  async function readPage(
    session: Session,
    args: Extract<ToolArgs, { tool: 'read_page' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolve(session, args.target);
    const from = args.refId === null ? {} : { from: args.refId };
    const answer = await attempt(
      call,
      session,
      'tree',
      resolved,
      () =>
        oriel.automation.tree({
          target: resolved.target,
          filter: args.filter,
          depth: args.depth,
          maxChars: args.maxChars,
          ...from,
        }),
      { ref: args.refId },
    );
    const outline = stringOf(answer, 'outline') ?? '';
    const where = await whereOf(resolved);
    const lines = [framed(outline, where, args.maxChars)];
    if (own(answer, 'truncated') === true) {
      lines.push(
        'The outline was cut. Read a part of it with ref_id, or ask for less with a smaller depth or the interactive filter.',
      );
    }
    return withRefusals(resolved, [text(lines.join('\n'))]);
  }

  async function pageText(
    session: Session,
    args: Extract<ToolArgs, { tool: 'get_page_text' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolveTab(session, args.tabId);
    const answer = await attempt(call, session, 'pageText', resolved, () =>
      oriel.automation.pageText({ tab: resolved.id, maxChars: args.maxChars }),
    );
    const body = typeof answer === 'string' ? answer : (stringOf(answer, 'text') ?? '');
    const url = stringOf(answer, 'url');
    const where = url === null ? await whereOf(resolved) : { label: resolved.label, url };
    const lines = [framed(body, where, args.maxChars)];
    if (own(answer, 'truncated') === true) {
      lines.push(`The page's text was cut at ${args.maxChars} characters.`);
    }
    return withRefusals(resolved, [text(lines.join('\n'))]);
  }

  async function formInput(
    session: Session,
    args: Extract<ToolArgs, { tool: 'form_input' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolve(session, args.target);
    const answer = await attempt(
      call,
      session,
      'setValue',
      resolved,
      () =>
        oriel.automation.setValue({ target: resolved.target, ref: args.ref, value: args.value }),
      { ref: args.ref },
    );
    const value = own(answer, 'value');
    const read =
      typeof value === 'string'
        ? quoted(value)
        : typeof value === 'boolean' || typeof value === 'number'
          ? String(value)
          : null;
    return withRefusals(resolved, [
      text(
        read === null
          ? `Set ${args.ref} in ${resolved.label}.`
          : `Set ${args.ref} in ${resolved.label}; it now reads ${read}.`,
      ),
    ]);
  }

  async function evaluate(
    session: Session,
    args: Extract<ToolArgs, { tool: 'javascript_tool' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolveTab(session, args.tabId);
    const answer = await attempt(call, session, 'evaluate', resolved, () =>
      oriel.automation.evaluate({
        tab: resolved.id,
        code: args.text,
        timeoutMs: EVALUATE.timeoutMs,
      }),
    );
    const where = await whereOf(resolved);
    const exception = stringOf(answer, 'exception');
    if (exception !== null) {
      return withRefusals(resolved, [
        text(`The script threw in tab ${args.tabId}:\n${framed(exception, where, 2_000)}`),
      ]);
    }
    // The automation service answers `{ result: <the value's JSON text, cut at 50,000>, truncated }`: the text is
    // framed as it is, never written as JSON a second time. Any other shape is not an answer of the service's.
    const json = stringOf(answer, 'result');
    if (json === null) {
      fail(FAILED.code, FAILED.message);
    }
    const lines = [
      `The script's result in tab ${args.tabId}, as JSON:`,
      framed(json, where, EVALUATE.result),
    ];
    if (own(answer, 'truncated') === true) {
      lines.push(`The result was cut at ${EVALUATE.result} characters.`);
    }
    return withRefusals(resolved, [text(lines.join('\n'))]);
  }

  async function resizeWindow(
    session: Session,
    args: Extract<ToolArgs, { tool: 'resize_window' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    let resolved: Resolved;
    if (args.target.kind === 'tab') {
      const tab = resolveTab(session, args.target.n);
      const info = (await targets(true)).tabs.get(tab.id);
      if (info === undefined || info.window === null) {
        fail('gone', `Tab ${args.target.n} is closed.`);
      }
      resolved = resolveWindow(sessions.numberOf('window', info.window));
    } else {
      resolved = resolveWindow(args.target.n);
    }
    const answer = await attempt(call, session, 'resize', resolved, () =>
      oriel.automation.resize({ window: resolved.id, width: args.width, height: args.height }),
    );
    changed();
    const size = sizeOf(answer) ?? { width: args.width, height: args.height };
    return [
      text(`${resolved.label.replace(/^w/, 'W')} is now ${size.width}×${size.height} points.`),
    ];
  }

  async function contextMenu(
    session: Session,
    args: Extract<ToolArgs, { tool: 'oriel_context_menu' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolve(session, args.target);
    const place = args.at === null ? null : await at(session, resolved, args.at);
    const ref = args.at !== null && 'ref' in args.at ? args.at.ref : null;
    const answer = await attempt(
      call,
      session,
      'menu',
      resolved,
      () =>
        oriel.automation.menu({
          target: resolved.target,
          ...(place === null ? {} : { at: place.at }),
          ...(args.choose === null ? {} : { choose: args.choose }),
        }),
      { ref },
    );
    const items = listOf(own(answer, 'items')).slice(0, 200);
    if (args.choose !== null) {
      const chosen = items.find((item) => numberOf(item, 'index') === args.choose);
      const label = chosen === undefined ? null : stringOf(chosen, 'label');
      return withRefusals(resolved, [
        text(
          label === null
            ? `Chose item ${args.choose} of the menu in ${resolved.label}.`
            : `Chose item ${args.choose} of the menu in ${resolved.label}: ${quoted(label)}.`,
        ),
      ]);
    }
    if (items.length === 0) {
      const covered = stringOf(answer, 'covered');
      return withRefusals(resolved, [
        text(
          covered !== null
            ? `No menu is open in ${resolved.label}. It was covered by ${quoted(covered)}.`
            : own(answer, 'drawn') === 'ui'
              ? `The press reached Oriel's own interface in ${resolved.label}; no menu of the page was offered.`
              : `No menu is open in ${resolved.label}.`,
        ),
      ]);
    }
    const lines = items.map((item) => {
      const index = numberOf(item, 'index') ?? -1;
      const label = stringOf(item, 'label') ?? '';
      const disabled = own(item, 'enabled') === false ? ', disabled' : '';
      return `${index}: ${quoted(label)}${disabled}`;
    });
    const where = await whereOf(resolved);
    return withRefusals(resolved, [
      text(
        `The menu's items in ${resolved.label}; choose one with choose alone, without coordinate or ref:\n${framedMenu(lines.join('\n'), where, 20_000)}`,
      ),
    ]);
  }

  async function dialog(session: Session, n: number, call: CallHandle): Promise<readonly Part[]> {
    const resolved = resolveTab(session, n);
    const answer = await attempt(call, session, 'dialog', resolved, () =>
      oriel.automation.dialog({ tab: resolved.id }),
    );
    const type = own(answer, 'type');
    if (answer === null || typeof type !== 'string') {
      return withRefusals(resolved, [text(`No dialog is open in tab ${n}.`)]);
    }
    const kind = ['alert', 'confirm', 'prompt', 'beforeunload'].includes(type) ? type : 'unknown';
    const open = own(answer, 'open') === true;
    const where = await whereOf(resolved);
    const lead = open
      ? `A ${kind} dialog of the page is open in tab ${n}; only the person can answer it. Its message:`
      : `The page in tab ${n} opened a ${kind} dialog, which is closed now. Its message:`;
    return withRefusals(resolved, [
      text(`${lead}\n${framed(stringOf(answer, 'message') ?? '', where, 2_000)}`),
    ]);
  }

  async function runCommand(
    session: Session,
    args: Extract<ToolArgs, { tool: 'oriel_run_command' }>,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    const resolved = resolveWindow(args.windowId);
    await attempt(call, session, 'command', resolved, () =>
      oriel.automation.command({ window: resolved.id, id: args.command }),
    );
    changed();
    return [text(`Ran Oriel's command ${args.command} in window ${args.windowId}.`)];
  }

  async function dispatch(
    session: Session,
    args: ToolArgs,
    call: CallHandle,
  ): Promise<readonly Part[]> {
    switch (args.tool) {
      case 'tabs_context_mcp':
        return tabsContext(session, args.createIfEmpty, call);
      case 'tabs_create_mcp':
        return create(session, args.url, call);
      case 'tabs_close_mcp':
        return closeTab(session, args.tabId, call);
      case 'navigate':
        return navigate(session, args.tabId, args.url, call);
      case 'computer': {
        const resolved = resolve(session, args.target);
        return withRefusals(resolved, await computer(session, resolved, args.do, call));
      }
      case 'read_page':
        return readPage(session, args, call);
      case 'get_page_text':
        return pageText(session, args, call);
      case 'form_input':
        return formInput(session, args, call);
      case 'javascript_tool':
        return evaluate(session, args, call);
      case 'read_console_messages':
      case 'read_network_requests':
        return logs(session, args, call);
      case 'resize_window':
        return resizeWindow(session, args, call);
      case 'oriel_windows':
        return windowsOf(session);
      case 'oriel_run_command':
        return runCommand(session, args, call);
      case 'oriel_context_menu':
        return contextMenu(session, args, call);
      case 'oriel_dialog':
        return dialog(session, args.tabId, call);
    }
  }

  return {
    changed,
    async run(session, args, call) {
      try {
        return { ok: true, content: await dispatch(session, args, call) };
      } catch (error) {
        const failure = isThrown(error) ? error.failure : FAILED;
        return { ok: false, code: failure.code, message: failure.message };
      }
    },
  };
}
