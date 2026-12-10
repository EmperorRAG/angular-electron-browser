/**
 * What a request of the window UI may do while an extension controls its window (`ControlState.window`), and
 * what a command may do, whoever pressed. Every request is classed here: one that is in no class does not compile.
 * Pure: `registerInvokeHandlers` and the command runner read it, and main alone enforces it.
 */
import type { InvokeArg, InvokeChannel } from './channels';
import type { CommandId } from './commands';
import { schemeOf } from './navigation';

/**
 * free: it goes through. person-only: refused. vouched: main asks the person first, in a box of the system's;
 * a seeded run asks nothing. leaves: as vouched; a seeded run refuses it.
 */
export type Reach = 'free' | 'person-only' | 'vouched' | 'leaves';

type ReachTable = { readonly [K in InvokeChannel]: Reach | ((arg: InvokeArg<K>) => Reach) };

/**
 * The settings whose change is vouched whatever the value: where a search or the home page goes, and which
 * model runs. Read with `Object.hasOwn` on the guarded patch, so that a key sent without a value still counts.
 */
const VOUCHED_SETTINGS = ['homepage', 'searchEngine', 'customSearchUrl', 'aiModel'] as const;

/**
 * A page of this computer, which no extension may see or touch (the plan's "Never" list): only the person opens one
 * in a window an extension controls. Read as the one address policy reads a scheme (`schemeOf`), so that what this
 * calls no `file:` address is no `file:` address to the tab controller either.
 */
const opensFile = (url: string | undefined): Reach =>
  url !== undefined && schemeOf(url) === 'file' ? 'person-only' : 'free';

export const REACH: ReachTable = {
  'state:get': 'free',
  'ui:ready': 'free',
  'app:info': 'free',
  'layout:insets': 'free',
  'layout:overlay': 'free',
  'layout:drawn': 'free',
  'focus:page': 'free',
  'tab:new': (request) => opensFile(request?.url),
  'tab:close': 'free',
  'tab:activate': 'free',
  'tab:move': 'free',
  'tab:pin': 'free',
  'tab:mute': 'free',
  'tab:duplicate': 'free',
  'tab:reopen': 'free',
  'nav:go': ({ url }) => opensFile(url),
  'nav:back': 'free',
  'nav:forward': 'free',
  'nav:reload': 'free',
  'nav:stop': 'free',
  'nav:proceed': 'vouched',
  'find:open': 'free',
  'find:query': 'free',
  'find:step': 'free',
  'find:close': 'free',
  'popup:open': 'free',
  'translation:translate': 'free',
  'translation:show-original': 'free',
  // Vouched only when this press would fetch files, which the pictures service alone knows: its handler asks
  // the service and then goes through the vouching itself (main's side). The table cannot see that here.
  'pictures:translate': 'free',
  'bookmarks:add': 'free',
  'bookmarks:add-folder': 'free',
  'bookmarks:update': 'free',
  'bookmarks:move': 'free',
  'bookmarks:remove': 'free',
  'bookmarks:undo-remove': 'free',
  'downloads:pause': 'free',
  'downloads:resume': 'free',
  'downloads:cancel': 'free',
  'downloads:retry': 'free',
  'downloads:open': 'leaves',
  'downloads:show': 'leaves',
  'downloads:remove': 'free',
  'downloads:clear': 'free',
  'prompt:permission': ({ allow }) => (allow ? 'vouched' : 'free'),
  'prompt:sign-in': 'vouched',
  'prompt:external': ({ allow }) => (allow ? 'leaves' : 'free'),
  'prompt:cancel': 'free',
  'permissions:set': ({ setting }) => (setting === 'block' ? 'free' : 'vouched'),
  'permissions:clear': 'vouched',
  'site:clear-data': 'vouched',
  'settings:set': (patch) =>
    VOUCHED_SETTINGS.some((name) => Object.hasOwn(patch, name)) ||
    (Object.hasOwn(patch, 'blockThirdPartyCookies') && patch.blockThirdPartyCookies === false) ||
    (Object.hasOwn(patch, 'onDeviceAi') && patch.onDeviceAi === true) ||
    (Object.hasOwn(patch, 'translationCheck') && patch.translationCheck === true)
      ? 'vouched'
      : 'free',
  'settings:reset': 'vouched',
  'history:query': 'free',
  'history:remove': 'vouched',
  'history:index': 'free',
  'data:clear': 'vouched',
  'ai:download': 'vouched',
  'ai:cancel': 'free',
  'ai:remove': 'vouched',
  'ai:restart': 'free',
  'ai:add-file': 'person-only',
  'languages:download': 'vouched',
  'languages:cancel': 'free',
  'languages:remove': 'vouched',
  'languages:always': 'free',
  'readers:download': 'vouched',
  'readers:cancel': 'free',
  'readers:remove': 'vouched',
  'licences:list': 'free',
  'licences:text': 'free',
  'licences:credits': 'free',
  // A command's own class is `reachOfCommand`'s, which the command runner checks for every command whoever
  // pressed (the menu, a key, this request, automation). Classed here too, a vouched command run from the UI
  // would be asked about twice.
  'command:run': 'free',
  'extensions:enable': 'person-only',
  'extensions:switch': 'person-only',
  'extensions:forget-sites': 'person-only',
  'extensions:restart': 'person-only',
  'extensions:command': 'free',
  'extensions:load': 'person-only',
  'extensions:remove': 'person-only',
  'control:stop': 'free',
  'control:take-back': 'free',
  'control:hand-over': 'person-only',
  'control:allow-again': 'person-only',
};

/**
 * The class of one request, read from its guarded argument where the table says it depends on it. A name that is
 * not the table's own (`toString`, a name of `Object.prototype`, which only a cast lets in) is `person-only`: no
 * request is classed by what the prototype holds.
 */
export function reachOf<K extends InvokeChannel>(channel: K, arg: InvokeArg<K>): Reach {
  if (!Object.hasOwn(REACH, channel)) {
    return 'person-only';
  }
  const reach = REACH[channel] as Reach | ((arg: InvokeArg<K>) => Reach);
  return typeof reach === 'function' ? reach(arg) : reach;
}

/**
 * The commands that are not `free`. A command missing here is `free`, while a channel missing from `REACH` does
 * not compile: a command only opens or moves things (a tab, a page of Oriel's, a dialog), and whatever would
 * change the profile from there is a channel of its own, classed above (`data.clear` opens the dialog whose
 * `data:clear` is vouched; `window.newPrivate` opens a window that no extension ever sees). The few commands
 * that act at once on what the person holds are classed here.
 */
const COMMAND_REACH: { readonly [K in CommandId]?: Reach } = {
  'app.quit': 'vouched',
  'window.close': 'vouched',
  'view.devtools': 'vouched',
  'page.print': 'leaves',
  'view.fullscreen': 'leaves',
};

/** The class of a command, whoever pressed: `control.stop` and `open.extensions` among the `free` ones. */
export function reachOfCommand(id: CommandId): Reach {
  return Object.hasOwn(COMMAND_REACH, id) ? (COMMAND_REACH[id] ?? 'free') : 'free';
}
