/**
 * Runtime checks for everything the window UI sends. The main process trusts no argument until its guard has
 * passed: the UI is our own code, but a renderer is never a trust boundary we rely on.
 *
 * A guard checks shape and size only. What a value means (does this tab exist, may this address load, is this
 * origin real) is for the handler, which knows the state.
 */
import type { InvokeChannel } from './channels';
import { isCommandId } from './commands';
import { EXTENSION_SWITCHES, isExtensionCommand, isExtensionId } from './extensions';
import { MAX_HISTORY_PAGE, MAX_HISTORY_QUERY_LENGTH } from './history';
import { CLEAR_DATA_RANGES, PERMISSION_KINDS } from './kinds';
import { DEFAULT_SETTINGS, type SettingName, SETTING_NAMES } from './settings';
import { isLanguageCode } from './translation';

/** Chromium refuses longer addresses. */
export const MAX_URL_LENGTH = 2 * 1024 * 1024;
/** Titles and search text. */
export const MAX_TEXT_LENGTH = 1024;
/**
 * A user name or a password for a server's sign-in. Longer than other text: a token used as a password runs to
 * a few thousand characters. The sign-in card holds the person to the same length, so no answer is refused here
 * that the card let through.
 */
export const MAX_CREDENTIAL_LENGTH = 4096;
export const MAX_ORIGIN_LENGTH = 2048;
/** How many ids one request may name. */
export const MAX_IDS = 1000;
const MAX_INSET = 100_000;

export type Guard = (value: unknown) => boolean;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Text cut to a length a guard lets through: at most `max` UTF-16 units, the measure the guards use, and cut
 * between two characters as a person counts them, never inside one. For text the window UI passes on and did
 * not write, like the title of a page, which can be any length.
 */
export function fitText(value: string, max = MAX_TEXT_LENGTH): string {
  if (value.length <= max) {
    return value;
  }
  let end = 0;
  for (const { index, segment } of graphemes.segment(value)) {
    if (index + segment.length > max) {
      break;
    }
    end = index + segment.length;
  }
  if (end > 0) {
    return value.slice(0, end);
  }
  // One "character" longer than the whole allowance (a letter under a pile of marks): cut by units, but not
  // between the two halves of a code point.
  const first = value.charCodeAt(max - 1);
  return value.slice(0, first >= 0xd800 && first <= 0xdbff ? max - 1 : max);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const nothing: Guard = (value) => value === undefined;
const flag: Guard = (value) => typeof value === 'boolean';
const id: Guard = (value) => typeof value === 'string' && value.length > 0 && value.length <= 64;
const url: Guard = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_URL_LENGTH;
const origin: Guard = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ORIGIN_LENGTH;
const distance: Guard = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_INSET;
const index: Guard = (value) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_INSET;
const time: Guard = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count: Guard = (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Text that may be empty. */
function text(max = MAX_TEXT_LENGTH): Guard {
  return (value) => typeof value === 'string' && value.length <= max;
}

function oneOf(allowed: readonly string[]): Guard {
  return (value) => typeof value === 'string' && allowed.includes(value);
}

function optional(guard: Guard): Guard {
  return (value) => value === undefined || guard(value);
}

function nullable(guard: Guard): Guard {
  return (value) => value === null || guard(value);
}

function listOf(guard: Guard, max: number): Guard {
  return (value) => Array.isArray(value) && value.length <= max && value.every(guard);
}

function within(min: number, max: number): Guard {
  return (value) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** An object with exactly these keys (optional ones may be absent) and nothing else. */
function shape(fields: Readonly<Record<string, Guard>>): Guard {
  const names = Object.keys(fields);
  return (value) =>
    isRecord(value) &&
    Object.keys(value).every((key) => names.includes(key)) &&
    names.every((name) => fields[name]?.(value[name]) === true);
}

/** Any subset of the settings, each field of the type its default has. The handler checks the values. */
const settingsPatch: Guard = (value) =>
  isRecord(value) &&
  Object.keys(value).every(
    (key) =>
      (SETTING_NAMES as readonly string[]).includes(key) &&
      typeof value[key] === typeof DEFAULT_SETTINGS[key as SettingName] &&
      (typeof value[key] !== 'string' || (value[key] as string).length <= MAX_ORIGIN_LENGTH),
  );

const tabRef = shape({ id });
const itemRef = shape({ id });
const languageRef = shape({ from: isLanguageCode });

export const INVOKE_GUARDS: Readonly<Record<InvokeChannel, Guard>> = {
  'state:get': nothing,
  'ui:ready': nothing,
  'app:info': nothing,

  'layout:insets': shape({ top: distance, right: distance, bottom: distance, left: distance }),
  'layout:overlay': shape({ open: flag, modal: optional(flag) }),
  'layout:drawn': shape({ change: count }),
  'focus:page': nothing,

  'tab:new': optional(
    shape({ url: optional(url), background: optional(flag), afterId: optional(id) }),
  ),
  'tab:close': tabRef,
  'tab:activate': tabRef,
  'tab:move': shape({ id, toIndex: index }),
  'tab:pin': shape({ id, pinned: flag }),
  'tab:mute': shape({ id, muted: flag }),
  'tab:duplicate': tabRef,
  'tab:reopen': nothing,

  'nav:go': shape({ id, url, typed: optional(flag) }),
  'nav:back': tabRef,
  'nav:forward': tabRef,
  'nav:reload': tabRef,
  'nav:stop': tabRef,
  'nav:proceed': shape({ id, failedUrl: url }),

  'find:open': tabRef,
  'find:query': shape({ id, query: text() }),
  'find:step': shape({ id, forward: flag }),
  'find:close': tabRef,

  'popup:open': tabRef,

  'translation:translate': shape({ id, from: isLanguageCode }),
  'translation:show-original': tabRef,
  'pictures:translate': shape({ id, from: isLanguageCode }),

  'bookmarks:add': shape({
    title: text(),
    url,
    parentId: optional(id),
    index: optional(index),
  }),
  'bookmarks:add-folder': shape({ title: text(), parentId: optional(id), index: optional(index) }),
  'bookmarks:update': shape({ id, title: optional(text()), url: optional(url) }),
  'bookmarks:move': shape({ id, parentId: nullable(id), index }),
  'bookmarks:remove': itemRef,
  'bookmarks:undo-remove': itemRef,

  'downloads:pause': itemRef,
  'downloads:resume': itemRef,
  'downloads:cancel': itemRef,
  'downloads:retry': itemRef,
  'downloads:open': itemRef,
  'downloads:show': itemRef,
  'downloads:remove': itemRef,
  'downloads:clear': nothing,

  'prompt:permission': shape({ id, allow: flag, remember: flag }),
  'prompt:sign-in': shape({
    id,
    username: text(MAX_CREDENTIAL_LENGTH),
    password: text(MAX_CREDENTIAL_LENGTH),
  }),
  'prompt:external': shape({ id, allow: flag }),
  'prompt:cancel': itemRef,

  'permissions:set': shape({
    origin,
    permission: oneOf(PERMISSION_KINDS),
    setting: oneOf(['allow', 'block', 'ask']),
  }),
  'permissions:clear': optional(shape({ origin: optional(origin) })),
  'site:clear-data': shape({ origin }),

  'settings:set': settingsPatch,
  'settings:reset': nothing,

  'history:query': shape({
    text: text(MAX_HISTORY_QUERY_LENGTH),
    after: optional(shape({ visitedAt: time, id })),
    limit: within(1, MAX_HISTORY_PAGE),
  }),
  'history:remove': shape({ ids: listOf(id, MAX_IDS) }),
  'history:index': nothing,

  'data:clear': shape({
    range: oneOf(CLEAR_DATA_RANGES),
    history: flag,
    cookies: flag,
    cache: flag,
    downloads: flag,
  }),

  'ai:download': itemRef,
  'ai:cancel': itemRef,
  'ai:remove': itemRef,
  'ai:restart': itemRef,
  'ai:add-file': nothing,

  'languages:download': languageRef,
  'languages:cancel': languageRef,
  'languages:remove': languageRef,
  'languages:always': shape({ from: isLanguageCode, always: flag }),

  'readers:download': languageRef,
  'readers:cancel': languageRef,
  'readers:remove': languageRef,

  'licences:list': nothing,
  'licences:text': itemRef,
  'licences:credits': nothing,

  'command:run': shape({ id: isCommandId }),

  'extensions:enable': shape({ id: isExtensionId, on: flag }),
  'extensions:switch': shape({ id: isExtensionId, name: oneOf(EXTENSION_SWITCHES), on: flag }),
  'extensions:forget-sites': shape({ id: isExtensionId }),
  'extensions:restart': shape({ id: isExtensionId }),
  'extensions:command': shape({ id: isExtensionId, command: isExtensionCommand }),
  'extensions:load': nothing,
  'extensions:remove': shape({ id: isExtensionId }),

  'control:stop': optional(shape({ extensionId: optional(isExtensionId) })),
  'control:take-back': shape({ tabId: id }),
  'control:hand-over': shape({ tabId: id, extensionId: isExtensionId }),
  'control:allow-again': shape({ extensionId: isExtensionId }),
};
