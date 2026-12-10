/**
 * Main's shapes for extensions (plan A.6): the question a box of the system's puts, the service the rest of main
 * asks, the link to a host and the client that reads it, and the handlers main fills for every operation of the
 * API table. Pure: no `electron` here.
 */
import type {
  ExtensionAnswer,
  ExtensionItem,
  ExtensionPermission,
  ExtensionSwitch,
} from '@oriel/contract';
import type { ApiName, ArgsOf, EventName, OpName } from '../../extension-host/api-table';
import type { Answer, ToHost } from '../../extension-host/ext-protocol';
import type { JsonValue } from '../../extension-host/json-value';
import type { Store } from '../store';

export type { Answer, ApiName, ArgsOf, EventName, JsonValue, OpName, ToHost };

/** A question in a box of the system's. The second button, `no`, is the default. */
export interface Question {
  readonly message: string;
  readonly detail: string;
  readonly yes: string;
  readonly no: string;
  readonly checkbox?: string;
}

/** Puts a question; `null` when nobody answered (the window went, the box was dismissed through `signal`). */
export interface Ask {
  (
    question: Question,
    signal?: AbortSignal,
  ): Promise<{ readonly yes: boolean; readonly checked: boolean } | null>;
}

export interface ExtensionsService extends Store<readonly ExtensionItem[]> {
  enable(id: string, on: boolean, ask: Ask): Promise<ExtensionAnswer>;
  setSwitch(id: string, name: ExtensionSwitch, on: boolean, ask: Ask): Promise<ExtensionAnswer>;
  forgetSites(id: string): void;
  restart(id: string): void;
  command(id: string, command: string): void;
  /** An event to an extension that is on, its host started if needed. */
  deliver(id: string, name: EventName, data: JsonValue): Promise<'sent' | 'busy' | 'off'>;
  /** Keeps its host from its idle end until the returned function is called (a connection, a control session). */
  hold(id: string): () => void;
  name(id: string): string;
  /** On, granted, and for `interface` switched on now. */
  holds(id: string, permission: ExtensionPermission): boolean;
  /** `allow` for all while `every-site` is on. */
  site(id: string, origin: string): 'allow' | 'block' | 'ask';
  keepSite(id: string, origin: string, setting: 'allow' | 'block'): void;
  /** Which extensions listen at the endpoint now: on, and holding `endpoint`. */
  listening(): readonly string[];
  close(): void;
}

/** Main's end of one host's message port. */
export interface HostLink {
  post(message: ToHost): void;
  listen(heard: (data: unknown, ports: number) => void): void;
  readonly gone: Promise<void>;
  end(): void;
}

/** One running host, as main talks to it (`host-client.ts`): it never trusts a message. */
export interface HostClient {
  event(name: EventName, data: JsonValue): 'sent' | 'busy';
  hold(): () => void;
  end(): void;
}

export type NamespaceHandlers<N extends ApiName> = {
  readonly [O in OpName<N>]: (
    args: ArgsOf<N, O>,
    caller: { readonly id: string; readonly signal: AbortSignal },
  ) => Promise<Answer> | Answer;
};

export type ApiHandlers = { readonly [N in ApiName]: NamespaceHandlers<N> };
