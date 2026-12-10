/**
 * What a request of the window UI may do while an extension controls its window (`ControlState.window`), and
 * what a command may do, whoever pressed. Every request is classed here: one that is in no class does not compile.
 * Pure: `registerInvokeHandlers` and the command runner read it, and main alone enforces it.
 */
import type { InvokeArg, InvokeChannel } from './channels';
import type { CommandId } from './commands';

/**
 * free: it goes through. person-only: refused. vouched: main asks the person first, in a box of the system's;
 * a seeded run asks nothing. leaves: as vouched; a seeded run refuses it.
 */
export type Reach = 'free' | 'person-only' | 'vouched' | 'leaves';

type ReachTable = { readonly [K in InvokeChannel]: Reach | ((arg: InvokeArg<K>) => Reach) };

export const REACH: ReachTable = {
  'state:get': 'free',
  'ui:ready': 'free',
  'app:info': 'free',
  'layout:insets': 'free',
  'layout:overlay': 'free',
  'layout:drawn': 'free',
  'focus:page': 'free',
  'tab:new': 'free',
  'tab:close': 'free',
  'tab:activate': 'free',
  'tab:move': 'free',
  'tab:pin': 'free',
  'tab:mute': 'free',
  'tab:duplicate': 'free',
  'tab:reopen': 'free',
  'nav:go': 'free',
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
  // Vouched when it would fetch files: the handler asks the pictures service, which alone knows.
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
    patch.homepage !== undefined ||
    patch.searchEngine !== undefined ||
    patch.customSearchUrl !== undefined ||
    patch.aiModel !== undefined ||
    patch.blockThirdPartyCookies === false ||
    patch.onDeviceAi === true ||
    patch.translationCheck === true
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
  // A command's own reach is `reachOfCommand`'s, checked by the command runner whoever pressed.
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

export function reachOf<K extends InvokeChannel>(channel: K, arg: InvokeArg<K>): Reach {
  const reach = REACH[channel] as Reach | ((arg: InvokeArg<K>) => Reach);
  return typeof reach === 'function' ? reach(arg) : reach;
}

const COMMAND_REACH: Partial<Readonly<Record<CommandId, Reach>>> = {
  'app.quit': 'vouched',
  'window.close': 'vouched',
  'view.devtools': 'vouched',
  'page.print': 'leaves',
  'view.fullscreen': 'leaves',
};

export function reachOfCommand(id: CommandId): Reach {
  return COMMAND_REACH[id] ?? 'free';
}
