import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pictureSize } from '../../electron/engines/picture-header';
import { expect, invoke, SITE, test, uiOf } from '../support/app';
import { launchSeeded, rendezvousOf } from '../support/endpoint';
import {
  agent,
  callTool,
  initialize,
  startMcp,
  textOf,
  type ToolResult,
} from '../support/mcp-stdio';

/**
 * The bridge (plan B6, A.10), both its MCP server and its command line, against a real Oriel: one whole journey
 * each, nothing but the protocol on its output, and `launch` ending only its own child. Every process of the
 * bridge gets a temporary folder of the test's own (`TMPDIR`), since the bridge records its launch in
 * `<tmp>/oriel-agent-<uid>/current.json`.
 */

/** The tools of A.10 that this run built: none was cut (the ledger, G3). */
const TOOLS = [
  'tabs_context_mcp',
  'tabs_create_mcp',
  'tabs_close_mcp',
  'navigate',
  'computer',
  'read_page',
  'get_page_text',
  'form_input',
  'javascript_tool',
  'read_console_messages',
  'read_network_requests',
  'resize_window',
  'oriel_windows',
  'oriel_run_command',
  'oriel_context_menu',
  'oriel_dialog',
  'oriel_status',
  'oriel_launch',
  'oriel_quit',
];

/** A temporary folder of the test's own for a bridge: on every system, whichever variable it reads. */
async function ownTmp(): Promise<{
  readonly folder: string;
  readonly env: Record<string, string>;
}> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-bridge-'));
  return { folder, env: { TMPDIR: folder, TEMP: folder, TMP: folder } };
}

/**
 * Removes a bridge's temporary folder, which holds the profile of the Oriel it launched. On Windows `quit` ends that
 * Oriel by `TerminateProcess`, and its helper processes (GPU, network, renderers) let go of the profile's files only
 * as they notice: Windows refuses to delete a file one of them still holds, so the removal waits longer for them.
 */
const removeQuietly = (folder: string): Promise<void> =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** Whether a process answers `kill(pid, 0)`. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code !== 'ESRCH';
  }
}

/** The number in "Opened tab {n}." */
function openedTab(text: string): number {
  const found = /Opened tab (\d+)\./.exec(text);
  expect(found, `a tab was opened: ${text}`).not.toBeNull();
  return Number(found?.[1]);
}

function expectOk(result: ToolResult, what: string): string {
  expect(result.isError ?? false, `${what}: ${textOf(result)}`).toBe(false);
  return textOf(result);
}

test('the MCP server runs one journey against a running Oriel', async ({ profile }) => {
  test.setTimeout(120_000);
  const app = await launchSeeded(profile);
  const tmp = await ownTmp();
  const userData = path.join(profile, 'data');
  const mcp = startMcp({ ORIEL_PROFILE: userData, ...tmp.env });
  try {
    await rendezvousOf(profile);

    const init = await initialize(mcp);
    expect(init.result).toMatchObject({
      serverInfo: { name: 'oriel' },
      capabilities: { tools: expect.any(Object) },
    });

    const listed = (await mcp.request('tools/list')).result as {
      tools: { name: string; inputSchema: { type?: unknown; additionalProperties?: unknown } }[];
    };
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([...TOOLS].sort());
    for (const tool of listed.tools) {
      expect(tool.inputSchema, `${tool.name} allows no unknown property`).toMatchObject({
        type: 'object',
        additionalProperties: false,
      });
    }

    const tab = openedTab(
      expectOk(await callTool(mcp, 'tabs_create_mcp', { url: `${SITE}/form` }), 'tabs_create_mcp'),
    );
    const went = expectOk(
      await callTool(mcp, 'navigate', { tabId: tab, url: `${SITE}/hello` }),
      'navigate',
    );
    expect(went).toContain(`Tab ${tab} is at`);
    expect(went).toContain('/hello');

    const shot = await callTool(mcp, 'computer', { action: 'screenshot', tabId: tab });
    expectOk(shot, 'screenshot');
    const images = shot.content.filter((part) => part.type === 'image');
    expect(images).toHaveLength(1);
    const image = images[0];
    expect(image?.type === 'image' && image.mimeType).toBe('image/jpeg');
    const bytes = Buffer.from(image?.type === 'image' ? image.data : '', 'base64');
    const size = pictureSize(bytes);
    expect(size, 'the data is a picture').toMatchObject({ mime: 'image/jpeg' });
    expect(Math.max(size?.width ?? Infinity, size?.height ?? Infinity)).toBeLessThanOrEqual(1_568);
    expect(textOf(shot)).toContain(`${size?.width}×${size?.height} pixels`);
    expect(textOf(shot)).toMatch(/one of the view's points is [\d.]+ pixels of this picture/);

    expect(expectOk(await callTool(mcp, 'read_page', { tabId: tab }), 'read_page')).not.toBe('');
    expect(
      expectOk(await callTool(mcp, 'get_page_text', { tabId: tab }), 'get_page_text'),
    ).toContain('A plain page.');

    // Arguments the schema refuses: an error that says what was wrong and what to do next (A.10: "Errors are
    // results marked isError whose text says what to do next"), and the server goes on. What to do next is to
    // call again with the keys the tool takes: the text names them and says to call again. Soft, so that the
    // rest of the journey is still tried when the words fall short.
    const unknownKey = await callTool(mcp, 'tabs_close_mcp', { tabId: tab, nope: 1 });
    expect(unknownKey.isError).toBe(true);
    expect(textOf(unknownKey)).toContain('tabs_close_mcp');
    expect(textOf(unknownKey)).toContain('nope');
    expect.soft(textOf(unknownKey), 'it names the key the tool takes').toMatch(/\btabId\b/);
    expect.soft(textOf(unknownKey), 'it says to call again').toMatch(/\bcall\b[^.]*\bagain\b/i);
    const wrongType = await callTool(mcp, 'navigate', { tabId: 'one', url: `${SITE}/hello` });
    expect(wrongType.isError).toBe(true);
    expect(textOf(wrongType)).toContain('navigate');
    expect(textOf(wrongType)).toContain('tabId');
    expect.soft(textOf(wrongType), 'it says to call again').toMatch(/\bcall\b[^.]*\bagain\b/i);

    expect(expectOk(await callTool(mcp, 'tabs_close_mcp', { tabId: tab }), 'tabs_close_mcp')).toBe(
      `Closed tab ${tab}.`,
    );

    const status = expectOk(await callTool(mcp, 'oriel_status', {}), 'oriel_status');
    expect(status).toContain(`Profile: the folder ${userData} (${userData}).`);
    expect(status).toContain('Connected: yes.');
    expect(status).toContain(`pid ${await app.evaluate(() => process.pid)}`);

    expect(mcp.exited(), 'the server lives').toBe(false);
    for (const line of mcp.stdoutLines()) {
      expect(
        () => JSON.parse(line) as unknown,
        `stdout holds only JSON-RPC: ${line}`,
      ).not.toThrow();
      expect(JSON.parse(line) as unknown).toMatchObject({ jsonrpc: '2.0' });
    }
    // One answer for each of the eleven requests above, at least.
    expect(mcp.stdoutLines().length).toBeGreaterThanOrEqual(11);
  } finally {
    const byItself = await mcp.close();
    await app.close();
    await removeQuietly(tmp.folder);
    expect(byItself, 'the server exits when its stdin closes').toBe(true);
    expect(mcp.stdoutRest(), 'nothing after the last message on stdout').toBe('');
  }
});

test('the MCP server without an Oriel says so, and still answers the protocol', async () => {
  const tmp = await ownTmp();
  const empty = await mkdtemp(path.join(os.tmpdir(), 'oriel-no-oriel-'));
  const mcp = startMcp({ ORIEL_PROFILE: empty, ...tmp.env });
  try {
    expect((await initialize(mcp)).result).toMatchObject({ serverInfo: { name: 'oriel' } });
    const listed = (await mcp.request('tools/list')).result as { tools: unknown[] };
    expect(listed.tools).toHaveLength(TOOLS.length);

    const status = await callTool(mcp, 'oriel_status', {});
    expect(status.isError).toBe(true);
    expect(textOf(status)).toContain('Oriel is not running');
    const tabs = await callTool(mcp, 'tabs_context_mcp', {});
    expect(tabs.isError).toBe(true);
    expect(textOf(tabs)).toContain('Oriel is not running');

    for (const line of mcp.stdoutLines()) {
      expect(JSON.parse(line) as unknown).toMatchObject({ jsonrpc: '2.0' });
    }
  } finally {
    expect(await mcp.close(), 'the server exits when its stdin closes').toBe(true);
    expect(mcp.stdoutRest(), 'nothing after the last message on stdout').toBe('');
    await removeQuietly(tmp.folder);
    await removeQuietly(empty);
  }
});

/** The frontmost application on macOS: its serial number and its pid (`lsappinfo`). */
function frontmost(): { readonly asn: string; readonly pid: number } {
  const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim();
  const info = execFileSync('lsappinfo', ['info', '-only', 'pid', asn], { encoding: 'utf8' });
  return { asn, pid: Number(/"pid"=(\d+)/.exec(info)?.[1] ?? -1) };
}

/** Whether the screen is locked (macOS): what a launch's focus can be checked against is then the login window. */
function screenLocked(): boolean {
  try {
    return execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8' }).includes(
      '<key>CGSSessionScreenIsLocked</key>\n\t\t\t<true/>',
    );
  } catch {
    return false;
  }
}

/**
 * The names of a process's environment, read from the process itself: `ps -E` on macOS, `/proc/<pid>/environ` on
 * Linux. `null` where the system gives a test no way (Windows): there the allow-list is held by the bridge's unit
 * test (`bridge/launch.spec.ts`, `orielEnvironment`) alone.
 */
async function environmentOf(pid: number): Promise<string[] | null> {
  if (process.platform === 'linux') {
    const text = await readFile(`/proc/${pid}/environ`, 'utf8');
    return text
      .split('\0')
      .filter((entry) => entry !== '')
      .map((entry) => entry.slice(0, entry.indexOf('=')));
  }
  if (process.platform === 'darwin') {
    const command = execFileSync('ps', ['-wwE', '-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
    });
    return [...command.matchAll(/(?:^|\s)([A-Za-z_][A-Za-z0-9_]*)=/g)].map(
      (found) => found[1] ?? '',
    );
  }
  return null;
}

/**
 * The processes of this user whose environment says their profile is under `folder` (`ORIEL_USER_DATA_DIR`): what a
 * launch under the test's own temporary folder started, found when its record cannot be read. Only macOS and Linux
 * let a test read that; elsewhere none is found.
 */
async function launchedUnder(folder: string): Promise<number[]> {
  const mark = `ORIEL_USER_DATA_DIR=${folder}${path.sep}`;
  if (process.platform === 'darwin') {
    const listed = execFileSync('ps', ['-A', '-wwE', '-o', 'pid=,command='], { encoding: 'utf8' });
    return listed
      .split('\n')
      .filter((line) => line.includes(mark))
      .map((line) => Number.parseInt(line.trim(), 10))
      .filter((pid) => Number.isInteger(pid) && pid !== process.pid);
  }
  if (process.platform === 'linux') {
    const found: number[] = [];
    for (const name of await readdir('/proc')) {
      const pid = Number(name);
      if (!Number.isInteger(pid) || pid === process.pid) {
        continue;
      }
      try {
        if (
          (await readFile(`/proc/${name}/environ`, 'utf8'))
            .split('\0')
            .some((e) => e.startsWith(mark))
        ) {
          found.push(pid);
        }
      } catch {
        // Another user's, or gone.
      }
    }
    return found;
  }
  return [];
}

/**
 * What a launched Oriel's environment may hold (A.10), and what may be added to it before Oriel's own code runs; on
 * Linux also where its display is (`PASSED_ON_LINUX_DISPLAY` in `bridge/launch.ts`), without which it opens no
 * window.
 */
const ALLOWED = new Set([
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'ORIEL_USER_DATA_DIR',
  'ORIEL_DOWNLOADS_DIR',
  'ORIEL_AUTOMATION_SEED',
  'ORIEL_START_BEHIND',
  ...(process.platform === 'linux'
    ? ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']
    : []),
]);

test('the command line runs one journey from launch to quit, and quit ends only its own Oriel', async ({
  profile,
}) => {
  test.setTimeout(180_000);
  // The Oriel that Playwright launched, beside the one the bridge launches.
  const beside = await launchSeeded(profile);
  const tmp = await ownTmp();
  const env = { ...tmp.env, ORIEL_TEST_SECRET: '1' };
  const uid = process.getuid?.() ?? null;
  const agentFolder = path.join(tmp.folder, `oriel-agent-${uid === null ? 'w' : String(uid)}`);
  const currentFile = path.join(agentFolder, 'current.json');
  let launched: number | null = null;
  try {
    const ui = await uiOf(beside);
    const locked = process.platform === 'darwin' && screenLocked();
    const before = process.platform === 'darwin' ? frontmost() : null;

    // The bound is above the launch's own whole limit (90 s, `LAUNCH_LIMITS.wholeMs`), so that a launch that fails
    // ends its own child before the bound ends the launch.
    const launch = await agent(['launch'], env, 120_000);
    expect(launch.code, `launch: ${launch.stdout}${launch.stderr}`).toBe(0);
    const record = JSON.parse(await readFile(currentFile, 'utf8')) as {
      pid: number;
      profile: string;
      userData: string;
    };
    launched = record.pid;
    if (process.platform !== 'win32') {
      expect((await stat(currentFile)).mode & 0o777, 'current.json is 0600').toBe(0o600);
    }
    expect(launch.stdout).toContain(`Oriel started (pid ${record.pid})`);
    expect(path.dirname(record.profile)).toBe(agentFolder);
    expect(path.basename(record.profile)).toMatch(/^profile-/);
    expect(record.userData).toBe(path.join(record.profile, 'data'));
    expect(record.profile).not.toBe(profile);
    expect(
      JSON.parse(await readFile(path.join(record.userData, 'oriel', 'endpoint.json'), 'utf8')),
    ).toMatchObject({ pid: record.pid });

    // It did not take the keyboard as it opened: the frontmost application is the one it was.
    if (before !== null) {
      const after = frontmost();
      expect(after.asn, 'the frontmost application did not change').toBe(before.asn);
      expect(after.pid).not.toBe(record.pid);
      test.info().annotations.push({
        type: 'keyboard',
        description: locked
          ? 'The screen was locked: the frontmost application was the login window before and after, which shows only that the launch did not unlock or take it.'
          : 'The screen was unlocked: the frontmost application was the same before and after the launch.',
      });
    }

    // Its environment is the allow-list alone; what the command line was given goes no further.
    const names = await environmentOf(record.pid);
    if (names !== null) {
      expect(names).not.toContain('ORIEL_TEST_SECRET');
      expect(names.filter((name) => !ALLOWED.has(name))).toEqual([]);
      for (const needed of [
        'ORIEL_USER_DATA_DIR',
        'ORIEL_DOWNLOADS_DIR',
        'ORIEL_AUTOMATION_SEED',
        'ORIEL_START_BEHIND',
      ]) {
        expect(names).toContain(needed);
      }
    }

    const opened = await agent(['tabs_create_mcp', JSON.stringify({ url: `${SITE}/hello` })], env);
    expect(opened.code, opened.stdout + opened.stderr).toBe(0);
    const tab = openedTab(opened.stdout);

    const shots = path.join(tmp.folder, 'shots');
    const shot = await agent(
      ['computer', JSON.stringify({ action: 'screenshot', tabId: tab }), '--out', shots],
      env,
    );
    if (shot.code !== 0) {
      // What the next reader needs: the tabs as the command line lists them right after, ids and addresses.
      const listed = await agent(['tabs_context_mcp', '{}'], env);
      expect(
        shot.code,
        `${shot.stdout}${shot.stderr}\nThe tabs right after (exit ${String(listed.code)}):\n${listed.stdout}${listed.stderr}`,
      ).toBe(0);
    }
    const files = (await readdir(shots)).filter((name) => name !== '.DS_Store');
    expect(files).toHaveLength(1);
    const file = path.join(shots, files[0] ?? '');
    expect(shot.stdout).toContain(file);
    const head = (await readFile(file)).subarray(0, 8);
    const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const png = head.toString('latin1', 1, 4) === 'PNG';
    expect(jpeg || png, 'the file is a JPEG or a PNG by its first bytes').toBe(true);

    const outline = await agent(
      ['read_page', JSON.stringify({ tabId: tab, filter: 'interactive' })],
      env,
    );
    expect(outline.code, outline.stdout + outline.stderr).toBe(0);
    expect(outline.stdout.trim()).not.toBe('');

    const bad = await agent(['tabs_create_mcp', '{"url":'], env);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('are not JSON');
    expect(bad.stderr).toContain('Usage:');

    const quit = await agent(['quit'], env);
    expect(quit.code, quit.stdout + quit.stderr).toBe(0);
    expect(quit.stdout).toContain(`Oriel (pid ${record.pid}) quit.`);
    await expect.poll(() => alive(record.pid), { timeout: 15_000 }).toBe(false);
    launched = null;

    // The Oriel beside it is untouched.
    expect(alive(beside.process().pid ?? -1)).toBe(true);
    expect(await invoke(ui, 'state:get')).toHaveProperty('extensions');
  } finally {
    // Whatever went wrong, the Oriel this test had launched is ended by its pid: from its record, or found by its
    // profile under the test's own folder when no record was read.
    const left = launched !== null ? [launched] : await launchedUnder(agentFolder);
    for (const pid of left) {
      if (alive(pid)) {
        process.kill(pid, 'SIGKILL');
      }
    }
    await beside.close();
    await removeQuietly(tmp.folder);
  }
});
