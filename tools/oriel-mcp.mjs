// Starts the bridge's MCP server (dist/bridge/oriel-mcp.mjs) for an MCP client: `.mcp.json` names this file, not
// the build, so that a session started before `npm run build` hears why nothing answers.
//
//   node tools/oriel-mcp.mjs
//
// The bundle is found from this file's own place, never from the working folder. Nothing is written to stdout,
// which belongs to the MCP protocol: a missing build is said on stderr, with exit code 1.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const bundle = new URL('../dist/bridge/oriel-mcp.mjs', import.meta.url);

if (existsSync(fileURLToPath(bundle))) {
  await import(bundle.href);
} else {
  process.stderr.write('Run npm run build first: dist/bridge/oriel-mcp.mjs is not there.\n');
  process.exitCode = 1;
}
