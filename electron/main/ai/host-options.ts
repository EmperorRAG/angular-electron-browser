/**
 * What the AI host is started with: its arguments, its environment, its working folder, where it prints and,
 * on a Mac, whom the system holds it to be.
 *
 * The host runs native code over text that pages send, so each of the five is a safeguard, and they are decided
 * here, where a test reads them. Pure: it is told the system, the browser's environment and the browser's
 * program, and `host-parts.ts` hands the answer to Electron as it is.
 */
import path from 'node:path';
import { SCRIPTED_ENGINE_ARGUMENT } from '../../ai-host/protocol';

export interface HostStartFacts {
  /** The system the browser runs on, as Node names it (`process.platform`). */
  readonly platform: string;
  /** The browser's own environment (`process.env`). */
  readonly environment: Readonly<Record<string, string | undefined>>;
  /** The browser's own program (`process.execPath`). */
  readonly program: string;
  /**
   * Start the host with the engine that answers by rule. Only an unpackaged Oriel may ask for it
   * (`app/services.ts`), and a host that runs from a packaged one takes no notice.
   */
  readonly scripted: boolean;
}

export interface HostStart {
  readonly args: string[];
  readonly options: {
    readonly serviceName: string;
    readonly env: Record<string, string>;
    readonly cwd: string;
    readonly stdio: ('ignore' | 'inherit')[];
    /** A Mac only (Electron has it for no other system): the host answers to the system for itself. */
    readonly disclaim?: true;
  };
}

/** The variables the host is started with: where temporary files go, and what Windows cannot do without. */
const keptOn = (platform: string): readonly string[] =>
  platform === 'win32' ? ['SystemRoot', 'windir', 'TEMP', 'TMP'] : ['TMPDIR'];

/**
 * The host's environment: a few variables by name. The host has no use for whatever else the browser was
 * started with: tokens, a proxy's password, the paths of a shell, a library to load first. It is never empty,
 * because Electron hands a process that is given an empty environment the browser's whole one.
 */
function hostEnvironment(facts: HostStartFacts): Record<string, string> {
  const environment: Record<string, string> = { ORIEL_AI_HOST: '1' };
  for (const name of keptOn(facts.platform)) {
    const value = facts.environment[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  return environment;
}

export function hostStart(facts: HostStartFacts): HostStart {
  const paths = facts.platform === 'win32' ? path.win32 : path.posix;
  return {
    args: facts.scripted ? [SCRIPTED_ENGINE_ARGUMENT] : [],
    options: {
      serviceName: 'Oriel AI',
      env: hostEnvironment(facts),
      // Beside Oriel's own program, wherever Oriel was started from. Windows looks for a library that native
      // code names without a folder in the working folder too, and that folder may be a download's.
      cwd: paths.dirname(facts.program),
      // The host has nowhere to print. It prints nothing of its own, but the engine's library and the runtime
      // do when something fails, and what they print may quote a page. (To read it while working on the
      // host, let the last of these be 'inherit' for the time.)
      stdio: ['ignore', 'ignore', 'ignore'],
      // To macOS a helper process is the app that started it: what the person allowed Oriel (the camera, the
      // microphone, a folder) the system would let the host use as well. The host needs none of it, and its
      // native code reads what pages send, so it is started as a program of its own, which was allowed nothing.
      ...(facts.platform === 'darwin' ? { disclaim: true as const } : {}),
    },
  };
}
