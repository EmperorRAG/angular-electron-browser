// Packages the production build as a desktop app for this platform and architecture, hardens it and starts it
// once: release/Oriel-<platform>-<arch>/ (Oriel.app on macOS, Oriel.exe on Windows, Oriel on Linux).
//
//   npm run build && node tools/package.mjs    build, package, check, then start the packaged app once
//   node tools/package.mjs --no-smoke          the same without the start (Linux without a display)
//
//   1. Stages dist/app/: the two Electron bundles, the window UI and a generated package.json. Nothing else
//      ships: main.js is one bundle that requires only `electron`, so the app has no node_modules.
//   2. Stops if a staged file contains zone.js or the mock bridge, or is or links a source map.
//   3. Packages dist/app/ as an asar archive with @electron/packager, from the Electron zip that
//      `npx install-electron` cached, and checks that the archive holds the staged files and nothing else.
//   4. Flips the Electron fuses (https://www.electronjs.org/docs/latest/tutorial/fuses), signs ad hoc on macOS,
//      then reads the fuses and the signature back.
//   5. Starts the packaged app with ORIEL_SMOKE=1 on a throwaway profile and waits for the UI's first render.
//
// Nothing here signs with an identity, notarises or uploads: the result is for testing, not for release.
// Exits 1 on any failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  flipFuses,
  FuseState,
  FuseV1Options,
  FuseVersion,
  getCurrentFuseWire,
} from '@electron/fuses';
import { packager } from '@electron/packager';

const require = createRequire(import.meta.url);

// Every path below is relative to the workspace root, wherever the script is started from.
process.chdir(path.resolve(import.meta.dirname, '..'));

const UI_BUILD = 'dist/browser';
const ELECTRON_BUILD = 'dist/electron';
const BUNDLES = ['main.js', 'preload.js'];
const STAGE = 'dist/app';
const OUT = 'release';

const PRODUCT_NAME = 'Oriel';
// Placeholders: the owner replaces both before the first real release.
const BUNDLE_ID = 'dev.oriel.browser';
const COMPANY_NAME = 'Oriel';
/** Where Finder files a web browser; Safari declares the same category. */
const MAC_CATEGORY = 'public.app-category.productivity';

const MAC = process.platform === 'darwin';
const WINDOWS = process.platform === 'win32';
const LINUX = process.platform === 'linux';

/** Files an operating system drops into folders. They are not part of the build. */
const OS_CLUTTER = new Set(['.DS_Store', 'Thumbs.db']);
/** The marker tools/bundle.mjs looks for: zoneless is enforced. */
const ZONE_JS = /__zone_symbol__|Zone\.__symbol__/;
/** Set by projects/browser/src/main.mock.ts: the UI built to run without Electron. */
const MOCK_BRIDGE = '__orielMock';
/** How the last line of a bundle starts when it was built with a source map. */
const SOURCE_MAP_LINK = /^\/[/*]# sourceMappingURL=/;

/** How a fuse reads in a binary, in the words of the summary. */
const FUSE_STATES = {
  [FuseState.ENABLE]: 'on',
  [FuseState.DISABLE]: 'off',
  [FuseState.REMOVED]: 'removed',
};

const SMOKE_OK = 'oriel:smoke:ok';
/** The app gives up by itself after 20 seconds (electron/main/main.ts). This catches one that hangs. */
const SMOKE_GUARD_MS = 40_000;

function fail(message) {
  console.error(`package: ${message}`);
  process.exit(1);
}

const list = (problems) => `\n- ${problems.join('\n- ')}`;
const mib = (bytes) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Why a step that another package does went wrong: its message and the causes behind it. "fetch failed" alone
 * does not say that the download of Electron could not reach its server.
 */
function reason(error) {
  const messages = [];
  for (let at = error; at instanceof Error; at = at.cause) {
    messages.push(at.message || at.code || at.name);
  }
  return messages.join(': ') || String(error);
}

function readArguments(args) {
  const unknown = args.filter((arg) => arg !== '--no-smoke');
  if (unknown.length) {
    fail(`unknown argument ${unknown.join(' ')}. Usage: node tools/package.mjs [--no-smoke]`);
  }
  return { smoke: !args.includes('--no-smoke') };
}

/** Says so before any work is done, not once everything else has passed. */
function checkDisplay() {
  if (LINUX && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    fail(
      'the smoke start needs a display, and DISPLAY and WAYLAND_DISPLAY are both unset. ' +
        'Run under `xvfb-run -a`, or pass --no-smoke to skip the start.',
    );
  }
}

/** The production build must be there, and it must not be what `npm start` leaves behind. */
function checkBuild() {
  const needed = [`${UI_BUILD}/index.html`, ...BUNDLES.map((name) => `${ELECTRON_BUILD}/${name}`)];
  const missing = needed.filter((file) => !fs.existsSync(file));
  if (missing.length) {
    fail(`${missing.join(', ')} not found. Run \`npm run build\` first.`);
  }
  const maps = fs.readdirSync(ELECTRON_BUILD).filter((name) => name.endsWith('.map'));
  if (maps.length) {
    fail(
      `${ELECTRON_BUILD} holds source maps (${maps.join(', ')}): it is a development build, or one left ` +
        `them behind. Delete ${ELECTRON_BUILD} and run \`npm run build\`.`,
    );
  }
}

/**
 * Calls `visit(file, entry)` for everything under `dir` that is not a folder. Links are not followed: a
 * recursive `readdir` follows them, and would count each framework of a macOS app several times.
 */
function walk(dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(file, visit);
    } else {
      visit(file, entry);
    }
  }
}

/** Every file under `dir`: its path from `dir`, with forward slashes, and its bytes. */
function readFiles(dir) {
  const files = new Map();
  walk(dir, (file, entry) => {
    if (!entry.isFile()) {
      fail(`${file} is neither a file nor a folder. Only plain files are packaged.`);
    }
    files.set(path.relative(dir, file).split(path.sep).join('/'), fs.readFileSync(file));
  });
  return files;
}

function sizeOf(dir) {
  let bytes = 0;
  walk(dir, (file, entry) => {
    bytes += entry.isFile() ? fs.statSync(file).size : 0;
  });
  return bytes;
}

/**
 * Builds dist/app/ in the shape electron/main/paths.ts expects: electron/main.js finds the UI at ../browser and
 * the preload beside itself. Returns the staged files.
 */
function stage(manifest) {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(`${STAGE}/electron`, { recursive: true });
  for (const name of BUNDLES) {
    fs.copyFileSync(`${ELECTRON_BUILD}/${name}`, `${STAGE}/electron/${name}`);
  }
  fs.cpSync(UI_BUILD, `${STAGE}/browser`, {
    recursive: true,
    filter: (source) => !OS_CLUTTER.has(path.basename(source)),
  });
  // No dependencies and no scripts. Written the way @electron/packager rewrites it, so that the packaged copy
  // is this file, byte for byte.
  const appManifest = {
    name: 'oriel',
    productName: PRODUCT_NAME,
    version: manifest.version,
    description: manifest.description,
    main: 'electron/main.js',
  };
  fs.writeFileSync(`${STAGE}/package.json`, `${JSON.stringify(appManifest, null, 2)}\n`);
  return readFiles(STAGE);
}

function checkStaged(staged) {
  const problems = [];
  for (const [file, bytes] of staged) {
    const text = bytes.toString('latin1');
    const lastLine = text.slice(text.trimEnd().lastIndexOf('\n') + 1);
    if (ZONE_JS.test(text)) {
      problems.push(`${file} contains zone.js: zoneless is enforced`);
    }
    if (text.includes(MOCK_BRIDGE)) {
      problems.push(
        `${file} contains the mock bridge (${MOCK_BRIDGE}), which stands in for Electron`,
      );
    }
    if (file.endsWith('.map')) {
      problems.push(`${file} is a source map: run \`npm run build\` for a production build`);
    } else if (SOURCE_MAP_LINK.test(lastLine)) {
      problems.push(`${file} links a source map: run \`npm run build\` for a production build`);
    }
  }
  if (problems.length) {
    fail(`the files staged in ${STAGE} must not ship.${list(problems)}`);
  }
}

/** Returns the folder the app was written to: release/Oriel-<platform>-<arch>. */
async function pack(manifest, electronVersion) {
  const [folder] = await packager({
    dir: STAGE,
    out: OUT,
    overwrite: true,
    name: PRODUCT_NAME,
    appVersion: manifest.version,
    platform: process.platform,
    arch: process.arch,
    electronVersion,
    asar: true,
    // The same cache and checksums as `npx install-electron` (node_modules/electron/install.js): the zip it
    // downloaded is found again and checked against the hashes pinned in the electron package, offline.
    download: {
      cacheRoot: process.env.electron_config_cache,
      checksums: require('electron/checksums.json'),
    },
    appBundleId: BUNDLE_ID,
    appCategoryType: MAC_CATEGORY,
    // On Windows, without a company name, the packager looks for an `author` in every package.json from
    // dist/app up to the root of the disk, and fails when it finds none.
    win32metadata: { CompanyName: COMPANY_NAME },
  }).catch((error) => fail(`@electron/packager could not package ${STAGE}. ${reason(error)}`));
  if (!folder) {
    fail(`@electron/packager built nothing for ${process.platform} ${process.arch}.`);
  }
  return folder;
}

/** Where @electron/packager puts things inside `folder`. */
function layout(folder) {
  if (MAC) {
    const app = path.join(folder, `${PRODUCT_NAME}.app`);
    return {
      app,
      binary: path.join(app, 'Contents', 'MacOS', PRODUCT_NAME),
      archive: path.join(app, 'Contents', 'Resources', 'app.asar'),
      plist: path.join(app, 'Contents', 'Info.plist'),
    };
  }
  return {
    app: folder,
    binary: path.join(folder, WINDOWS ? `${PRODUCT_NAME}.exe` : PRODUCT_NAME),
    archive: path.join(folder, 'resources', 'app.asar'),
  };
}

/**
 * Reads an asar archive without the tool that wrote it: the SHA-256 of its header, which is what Electron's
 * integrity validation starts from, and the bytes of every file. The format is two Chromium pickles, then the
 * files end to end:
 *
 *   uint32 4 · uint32 header size · uint32 payload size · uint32 JSON length · JSON · padding · files
 *
 * The JSON is a tree of folders (`files`). A file's entry gives its `size` and its `offset` from the end of the
 * header; a link, or a file kept outside the archive, has no offset and is returned as `null`.
 */
function readArchive(archive) {
  const data = fs.readFileSync(archive);
  const [four, headerSize, , jsonLength] = [0, 4, 8, 12].map((at) =>
    data.length < 16 ? 0 : data.readUInt32LE(at),
  );
  if (four !== 4 || 16 + jsonLength > 8 + headerSize || 8 + headerSize > data.length) {
    fail(`${archive} is not an asar archive.`);
  }
  const header = data.subarray(16, 16 + jsonLength);
  const files = new Map();
  const collect = (folder, prefix) => {
    for (const [name, entry] of Object.entries(folder.files)) {
      if (entry.files) {
        collect(entry, `${prefix}${name}/`);
      } else if (typeof entry.offset === 'string') {
        const start = 8 + headerSize + Number(entry.offset);
        files.set(prefix + name, data.subarray(start, start + entry.size));
      } else {
        files.set(prefix + name, null);
      }
    }
  };
  collect(JSON.parse(header.toString('utf8')), '');
  return { bytes: data.length, headerHash: sha256(header), files };
}

/** The archive must hold the staged files, byte for byte, and nothing else. */
function checkArchive(archive, staged, name) {
  const problems = [];
  for (const [file, bytes] of staged) {
    if (!archive.files.has(file)) {
      problems.push(`${file} is missing`);
    } else if (!archive.files.get(file)?.equals(bytes)) {
      problems.push(`${file} is not the staged file`);
    }
  }
  for (const file of archive.files.keys()) {
    if (!staged.has(file)) {
      problems.push(`${file} was not staged`);
    }
    if (file.split('/').includes('node_modules')) {
      problems.push(`${file} is in node_modules: the app must need none`);
    }
  }
  if (problems.length) {
    fail(`${name} does not hold exactly the files of ${STAGE}.${list(problems)}`);
  }
}

/**
 * Whether the packager recorded the hash of the archive's header where Electron looks for it: in Info.plist on
 * macOS, in a resource of the executable on Windows. With the integrity fuse on, Electron compares the archive
 * with that record at start-up, and an app without a matching record does not start.
 */
function integrityIsRecorded(target, headerHash) {
  if (MAC) {
    const args = ['-extract', 'ElectronAsarIntegrity', 'json', '-o', '-', target.plist];
    const plutil = spawnSync('/usr/bin/plutil', args, { encoding: 'utf8' });
    const record = plutil.status === 0 ? JSON.parse(plutil.stdout)['Resources/app.asar'] : null;
    return record?.algorithm === 'SHA256' && record.hash === headerHash;
  }
  const record = [{ file: 'resources\\app.asar', alg: 'SHA256', value: headerHash }];
  return fs.readFileSync(target.binary).includes(JSON.stringify(record));
}

/**
 * Every fuse of Electron 45, in wire order, with the state the packaged app must have and, where the state is
 * not the hardened one, the reason. `integrity` is whether Electron can validate the archive on this platform.
 */
function fusePlan(integrity) {
  return [
    [FuseV1Options.RunAsNode, false],
    // Stays off for now. It needs a real signing identity: the key lives in the operating system's key store,
    // and with an ad hoc signature a change of signature can lock people out of their cookies. It is also one
    // way: turning it off again makes the cookie store unreadable.
    [FuseV1Options.EnableCookieEncryption, false, 'needs a real signing identity'],
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable, false],
    [FuseV1Options.EnableNodeCliInspectArguments, false],
    integrity
      ? [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, true]
      : [
          FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
          false,
          'Electron validates the archive on macOS and Windows only',
        ],
    [FuseV1Options.OnlyLoadAppFromAsar, true],
    // Electron's defaults, stated because every fuse must be: Oriel ships no V8 snapshot of its own for the
    // main process, and WebAssembly keeps its trap-based bounds checks, the fast kind.
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot, false],
    [FuseV1Options.GrantFileProtocolExtraPrivileges, false],
    [FuseV1Options.WasmTrapHandlers, true],
  ];
}

async function flip(binary, plan) {
  await flipFuses(binary, {
    version: FuseVersion.V1,
    // A fuse that a later Electron adds must be decided here before the app can be packaged again.
    strictlyRequireAllFuses: true,
    // Flipping changes the binary, and macOS on Apple silicon runs no binary whose signature is broken.
    resetAdHocDarwinSignature: MAC,
    ...Object.fromEntries(plan),
  }).catch((error) =>
    fail(`@electron/fuses could not flip the fuses of ${binary}. ${reason(error)}`),
  );
}

/** Reads the fuses back from the packaged binary. Returns one `{ name, on, note }` per fuse. */
async function readFuses(binary, plan) {
  const wire = await getCurrentFuseWire(binary).catch((error) =>
    fail(`@electron/fuses could not read the fuses of ${binary}. ${reason(error)}`),
  );
  const found = (fuse) => FUSE_STATES[wire[fuse]] ?? 'missing';
  const problems = plan
    .filter(([fuse, on]) => wire[fuse] !== (on ? FuseState.ENABLE : FuseState.DISABLE))
    .map(([fuse, on]) => `${FuseV1Options[fuse]} is ${found(fuse)}, not ${on ? 'on' : 'off'}`);
  const count = Object.keys(wire).length - 1; // every key but `version`
  if (count !== plan.length) {
    problems.push(`the binary has ${count} fuses, the plan has ${plan.length}`);
  }
  if (problems.length) {
    fail(`the fuses of ${binary} are not the ones asked for.${list(problems)}`);
  }
  return plan.map(([fuse, on, note]) => ({ name: FuseV1Options[fuse], on, note }));
}

function checkSignature(app) {
  const args = ['--verify', '--deep', '--strict', app];
  const codesign = spawnSync('/usr/bin/codesign', args, { encoding: 'utf8' });
  if (codesign.status !== 0) {
    fail(`codesign does not accept ${app}.\n${codesign.stderr || codesign.error?.message}`);
  }
}

/**
 * Starts the packaged app the way a person would, on a profile of its own. With ORIEL_SMOKE=1 the app prints
 * `oriel:smoke:ok` once the window UI has rendered for the first time, then quits.
 */
function smokeStart(binary) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'oriel-package-'));
  const started = Date.now();
  const run = spawnSync(path.resolve(binary), [], {
    encoding: 'utf8',
    timeout: SMOKE_GUARD_MS,
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      ORIEL_SMOKE: '1',
      ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
      ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
    },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  removeProfile(profile);

  const stdout = run.stdout ?? '';
  if (run.status === 0 && stdout.split(/\r?\n/).includes(SMOKE_OK)) {
    return `${SMOKE_OK} after ${seconds} s`;
  }
  const output = [stdout, run.stderr ?? '']
    .map((stream) => stream.trim().slice(-2000))
    .filter(Boolean);
  fail(
    `the packaged app did not pass its smoke start: ${smokeFailure(run, seconds)}.` +
      (output.length ? `\n${output.join('\n')}` : ' It printed nothing.'),
  );
}

/** The app's helper processes may hold the profile for a moment after it has quit. */
function removeProfile(profile) {
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    // Not a reason to fail: the profile is a throwaway in the temp folder.
    console.warn(`package: could not remove ${profile}. ${reason(error)}`);
  }
}

function smokeFailure(run, seconds) {
  if (run.error?.code === 'ETIMEDOUT') {
    return `no answer within ${SMOKE_GUARD_MS / 1000} seconds`;
  }
  if (run.error) {
    return run.error.message;
  }
  if (run.signal) {
    return `killed by ${run.signal}`;
  }
  return `exit code ${run.status} after ${seconds} s, without ${SMOKE_OK}`;
}

function printSummary({ manifest, electronVersion, target, archive, fuses, smoke }) {
  const row = (label, value) => console.log(`  ${label.padEnd(13)}${value}`);
  const widest = Math.max(...fuses.map((fuse) => fuse.name.length));
  console.log(
    `\n${PRODUCT_NAME} ${manifest.version} for ${process.platform} ${process.arch}, Electron ${electronVersion}`,
  );
  row('App', target.app);
  row(
    'Size',
    `${mib(sizeOf(target.app))}; app.asar ${mib(archive.bytes)}, ${archive.files.size} files`,
  );
  row('Signature', MAC ? 'ad hoc, accepted by codesign --verify --deep --strict' : 'none');
  fuses.forEach(({ name, on, note }, index) => {
    const state = `${name.padEnd(widest)}  ${on ? 'on' : 'off'}`;
    row(index ? '' : 'Fuses', note ? `${state}  (${note})` : state);
  });
  row('Smoke start', smoke);
}

const options = readArguments(process.argv.slice(2));
if (!MAC && !WINDOWS && !LINUX) {
  fail(`Oriel is packaged on macOS, Windows and Linux, not on ${process.platform}.`);
}
if (options.smoke) {
  checkDisplay();
}
checkBuild();
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const electronVersion = require('electron/package.json').version;

const staged = stage(manifest);
checkStaged(staged);
console.log(`Staged ${staged.size} files in ${STAGE}: no zone.js, no mock bridge, no source maps.`);

const target = layout(await pack(manifest, electronVersion));
const archive = readArchive(target.archive);
checkArchive(archive, staged, target.archive);
// Electron validates the archive on macOS and Windows only; there, the packager must have recorded its hash.
const integrity = !LINUX;
if (integrity && !integrityIsRecorded(target, archive.headerHash)) {
  fail(
    `@electron/packager recorded no integrity hash that matches ${target.archive}. ` +
      'With the integrity fuse on, the app would not start; without it, the archive is not validated.',
  );
}
console.log(`Packaged ${target.archive}: the staged files and nothing else.`);

const plan = fusePlan(integrity);
await flip(target.binary, plan);
const fuses = await readFuses(target.binary, plan);
if (MAC) {
  checkSignature(target.app);
}
console.log(`Flipped and read back ${fuses.length} fuses${MAC ? ', signed ad hoc' : ''}.`);

const smoke = options.smoke ? smokeStart(target.binary) : 'skipped (--no-smoke)';
printSummary({ manifest, electronVersion, target, archive, fuses, smoke });
