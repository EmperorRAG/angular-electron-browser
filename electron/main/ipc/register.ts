import type { IpcMainInvokeEvent, WebContents } from 'electron';
import {
  INVOKE_CHANNELS,
  INVOKE_GUARDS,
  type InvokeArg,
  type InvokeChannel,
  type InvokeResult,
  SHELL_URL,
} from '@oriel/contract';

export type InvokeHandlers = {
  readonly [K in InvokeChannel]: (arg: InvokeArg<K>) => InvokeResult<K> | Promise<InvokeResult<K>>;
};

/** Only the window UI's own document may call: the top frame of the UI view, still at `oriel://chrome/`. */
export function isWindowUi(frame: { readonly url: string } | null, mainFrame: unknown): boolean {
  // `new URL('oriel://chrome/').origin` is "null" in Node, so compare the address itself.
  return frame !== null && frame === mainFrame && frame.url.startsWith(SHELL_URL);
}

/**
 * Registers every channel of the contract on the UI view's own `ipc`, which no other web contents can reach.
 * Each call is checked twice more before a handler runs: who sent it, and whether its argument has the right shape.
 */
export function registerInvokeHandlers(ui: WebContents, handlers: InvokeHandlers): void {
  for (const channel of INVOKE_CHANNELS) {
    const guard: (value: unknown) => boolean = INVOKE_GUARDS[channel];
    const handler = handlers[channel] as (arg: unknown) => unknown;
    ui.ipc.handle(channel, (event: IpcMainInvokeEvent, arg: unknown) => {
      if (!isWindowUi(event.senderFrame, ui.mainFrame)) {
        throw new Error(`${channel}: refused, the sender is not the window UI`);
      }
      if (!guard(arg)) {
        throw new Error(`${channel}: refused, the argument is not valid`);
      }
      return handler(arg);
    });
  }
}
