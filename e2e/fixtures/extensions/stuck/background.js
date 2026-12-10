// Stuck: its script never finishes loading, so its host never says `ready`. Its one command, "Start" (`start`),
// is only there to be its first event: an extension without a command has no event to start its host with.
//
// Main waits 30 seconds (`HOST_LIMITS.startMs`), then ends the host and marks the extension broken for the run,
// "start". The test expects "Starting…" first, then "Oriel stopped it: it did not start within 30 seconds.", no
// host left, and main alive (extensions.spec.ts).

for (;;) {
  // Nothing: the worker's thread is held here for good.
}
