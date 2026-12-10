// Thrower: its script throws as it loads. Its one command, "Start" (`start`), is only there to be its first
// event, which starts its host.
//
// The runtime's import of the script fails and says so, and main ends the host and marks the extension broken for
// the run, "script". The test expects "Its script failed as it started.", no host left, and main alive
// (extensions.spec.ts).

throw new Error('at load');
