/**
 * The bridge's MCP server over stdio (`serveStdio(createServer)`), built to `dist/bridge/oriel-mcp.mjs` and started
 * by `tools/oriel-mcp.mjs`. Nothing but the protocol goes to stdout: diagnostics go to stderr, and say nothing of a
 * page or a token. When the client closes stdin, the server and the link to Oriel close too (AM-9), or the process
 * would stay alive on Oriel's socket.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { PERSON_WAIT_MS } from './link';
import { createServer, nodeBridge, profileFrom } from './server';

let client = { name: 'mcp-client', version: '' };
const bridge = nodeBridge(
  {
    choice: profileFrom(undefined),
    session: `mcp-${randomBytes(4).toString('hex')}`,
    personWaitMs: PERSON_WAIT_MS.server,
    client: () => client,
  },
  fileURLToPath(new URL('../..', import.meta.url)),
);

const handle = serveStdio(
  () =>
    createServer(bridge, (seen) => {
      client = seen;
    }),
  { onerror: (error) => process.stderr.write(`oriel-mcp: ${error.message}\n`) },
);

process.stdin.once('close', () => {
  void handle.close();
  bridge.close();
});
