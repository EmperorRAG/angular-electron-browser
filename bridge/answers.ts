/**
 * What the bridge answers a client: the Claude extension's answer (`FromClaude`) as an MCP tool result, and the
 * bridge's own failures, every one of them an `isError` result whose text says what to do next. All of the bridge's
 * own words are here, so that a spec reads each of them. No text carries the token, a page's words, or anything of
 * endpoint.json but the profile's folder.
 */
import type { FromClaude } from '../extensions/claude/claude-protocol';

/** One part of an MCP tool result. */
export type Content =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

/** An MCP tool result, as `registerTool`'s handler returns it. */
export interface ToolResult {
  [key: string]: unknown;
  readonly content: Content[];
  readonly isError?: true;
}

/**
 * What a tool's run comes to: its result, and why it failed when it did. `connect`: the bridge could not reach an
 * Oriel that let it in (the command line's exit code 3); `tool`: anything else that failed (exit code 1).
 */
export interface Outcome {
  readonly result: ToolResult;
  readonly failed: 'tool' | 'connect' | null;
}

/** The extension's answer, its parts in order; an error with its code. */
export function resultOf(answer: FromClaude): ToolResult {
  if (answer.op === 'error') {
    return {
      isError: true,
      content: [{ type: 'text', text: `${answer.message} (${answer.code})` }],
    };
  }
  return {
    content: answer.content.map((part): Content =>
      part.type === 'text'
        ? { type: 'text', text: part.text }
        : { type: 'image', data: part.data, mimeType: part.mime },
    ),
  };
}

export const done = (text: string): Outcome => ({
  result: { content: [{ type: 'text', text }] },
  failed: null,
});

export const failure = (text: string, failed: 'tool' | 'connect' = 'tool'): Outcome => ({
  result: { isError: true, content: [{ type: 'text', text }] },
  failed,
});

/** An answer of the extension's as an outcome: an `error` is a tool's failure. */
export const outcomeOf = (answer: FromClaude): Outcome => ({
  result: resultOf(answer),
  failed: answer.op === 'error' ? 'tool' : null,
});

/**
 * The bridge's own texts. `{profile}` is the folder of the profile in question (the `userData` of that Oriel).
 * The ones the brief gives are kept word for word; where one says nothing of what to do next, a second sentence
 * says it.
 */
export const SAY = {
  // rendezvous.ts: which Oriel, and its documents.
  noLaunch:
    'No Oriel was launched by the bridge. Call oriel_launch first, or set ORIEL_PROFILE to default (your own Oriel) or to a profile folder.',
  notListening: (profile: string) =>
    `Oriel is not running with the Claude extension listening in ${profile}. Start Oriel and turn on Claude in its Extensions page, or call oriel_launch.`,
  notPlain: (profile: string) =>
    `Oriel's endpoint.json in ${profile} is a link or not a plain file, so the bridge does not use it. Quit Oriel and start it again.`,
  othersMayRead: (profile: string) =>
    `Oriel's endpoint.json in ${profile} may be read by others, or is not yours, so the bridge does not use it. Quit Oriel and start it again.`,
  tooLarge: (profile: string) =>
    `Oriel's endpoint.json in ${profile} is larger than Oriel writes it, so the bridge does not use it. Quit Oriel and start it again.`,
  notJson: (profile: string) =>
    `Oriel's endpoint.json in ${profile} is not JSON, so the bridge does not use it. Quit Oriel and start it again.`,
  notRendezvous: (profile: string) =>
    `Oriel's endpoint.json in ${profile} is not one this bridge reads. Run npm run build again, then restart Oriel.`,
  unreadable: (profile: string) =>
    `The bridge could not read Oriel's endpoint.json in ${profile}. Check that the folder is yours, then call again.`,
  socketNotYours:
    'The socket Oriel names is not in a folder of yours, so the bridge does not use it. Quit Oriel and start it again.',
  pipeNotOriels:
    'The pipe Oriel names is not one that Oriel makes, so the bridge does not use it. Quit Oriel and start it again.',
  dead: 'Oriel is not running (its last run did not quit cleanly). Start it again.',
  agentFolder: (folder: string) =>
    `The bridge's own folder ${folder} is not a private folder of yours, so the bridge does not use it. Remove it, then call again.`,
  currentUnsafe: (folder: string) =>
    `The bridge's record current.json in ${folder} may be read by others, is not yours or is not one the bridge wrote. Remove it, then call oriel_launch again.`,

  // link.ts: the endpoint's client.
  cannotConnect: (profile: string) =>
    `The bridge could not connect to the socket that Oriel names in ${profile}. Start Oriel again, then call again.`,
  noWelcome: 'Oriel did not greet the bridge within 10 seconds. Restart Oriel, then call again.',
  impostor: (profile: string) =>
    `Something that is not Oriel answered at Oriel's socket, so the bridge stopped. Check endpoint.json in ${profile}.`,
  asking:
    'Oriel is asking the person whether this program may connect; ask them to answer in Oriel, then call again.',
  refused: {
    token: "Oriel refused the bridge's proof; restart Oriel, then call again.",
    extension:
      "The Claude extension is not on in Oriel. Ask the person to turn it on in Oriel's Extensions page, then call again.",
    person:
      'The person did not allow this program in Oriel. Ask them whether you may connect before you call again.',
    paused:
      'The person said no to this program less than 30 seconds ago; ask them before you call again.',
    busy: 'Oriel is asking the person about another program; call again in a moment.',
    full: 'Oriel has as many programs connected as it takes; close another first.',
    version: 'This bridge and this Oriel do not speak the same version; run npm run build again.',
  },
  ended: {
    'extension-off':
      "The Claude extension was turned off in Oriel. Ask the person to turn it on in Oriel's Extensions page, then call again.",
    'host-ended': 'The Claude extension stopped in Oriel; call again to start it.',
    quitting: 'Oriel quit. Start it again, or call oriel_launch, then call again.',
    'too-large':
      'A message was too large for Oriel. Ask for less (a smaller part of the page), then call again.',
    'slow-reader': 'Oriel ended the connection because the bridge read too slowly. Call again.',
    broken: 'Oriel ended the connection. Call again; the bridge connects anew.',
  },
  lost: 'The connection to Oriel was lost. Call again; the bridge connects anew.',
  closed: 'The bridge closed its connection to Oriel. Call again to connect anew.',
  oversized:
    'Oriel sent a message too large for the bridge. Ask for less (a smaller part of the page), then call again.',
  garbled:
    'Oriel sent a line the bridge does not read, so the bridge closed the connection. Run npm run build again, then call again.',
  argumentsTooLarge: "That call's arguments are too large for Oriel. Send less, then call again.",
  helloTooLarge:
    "The bridge's greeting was too large for Oriel's endpoint. Run npm run build again, then call again.",
  timedOut: (seconds: number) =>
    `Oriel did not answer within ${seconds} seconds. Call oriel_status to see whether Oriel is there, then call again.`,
  unreadAnswer:
    "Oriel's answer was not one the bridge reads. Run npm run build again, then call again.",
  cancelled: 'The call was cancelled.',

  // launch.ts: a development Oriel on a throwaway profile.
  notRepository:
    "The bridge is not in Oriel's repository. Run it from there, as node dist/bridge/oriel-agent.mjs, after npm run build.",
  noBuild: 'Run npm run build first.',
  running: (pid: number) =>
    `An Oriel launched by the bridge is running (pid ${pid}); call oriel_quit first.`,
  didNotStart: (profile: string, tail: string) =>
    `Oriel did not start; the last lines of ${profile}/oriel.log say why:\n${tail}\nMend what they say, then call oriel_launch again.`,
  startTimedOut: (profile: string, tail: string, seconds = 60) =>
    `Oriel did not start within ${seconds} seconds, so the bridge ended it; the last lines of ${profile}/oriel.log say why:\n${tail}\nMend what they say, then call oriel_launch again.`,
  noFixtures: (profile: string, tail: string) =>
    `The fixture site did not start, so Oriel was not started; the last lines of ${profile}/fixture.log say why:\n${tail}\nMend what they say, then call oriel_launch again.`,
  badFixtures:
    'The fixture site answered with files the bridge does not read, so Oriel was not started. Run npm run build again, then call oriel_launch again.',
  cannotLaunch: (why: string) =>
    `The bridge could not start Oriel (${why}). Run npm run build again, then call oriel_launch again.`,
  launchCancelled:
    'The launch was cancelled, so the bridge ended what it had started. Call oriel_launch again when you want an Oriel.',
  launchedThenCancelled:
    'The call was cancelled after Oriel started, so the bridge opened no address and sized no window; Oriel stays running. Call oriel_quit to end it.',
  launchOutOfTime:
    "Oriel started, but oriel_launch's 90 seconds ran out before the bridge had opened the address and sized the window. Call tabs_create_mcp and resize_window yourself.",
  noWindowToSize:
    'The bridge found no window to size; call oriel_windows, then resize_window with its windowId.',
  notTied: (pid: number, userData: string, current: string) =>
    `The bridge cannot tell that pid ${pid} is still the Oriel it launched: its endpoint.json in ${userData} is gone or names another process (Claude may be off in it), so the bridge ended nothing. Quit that Oriel in its window, or turn Claude on in its Extensions page and call oriel_quit again; if pid ${pid} is no longer Oriel, remove ${current}, then call oriel_launch.`,
  gone: 'The Oriel the bridge launched is no longer running.',
  nothingToQuit: 'No Oriel was launched by the bridge, so there is nothing to quit.',

  // agent.ts: the command line.
  shotsFolder: (folder: string) =>
    `The bridge's folder for pictures ${folder} is not a private folder of yours, so no picture was written. Remove it, or give --out, then call again.`,

  // The bridge itself.
  unexpected:
    'The bridge failed unexpectedly. Call again; if it fails again, run npm run build again.',
} as const;

/** The longest a bridge's own text grows with a log's last lines in it. */
export const TAIL_LINES = 20;
