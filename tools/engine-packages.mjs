// The packages the AI host's engine needs to run on this system, as package-lock.json names them. Two tools go
// by this one list: tools/package.mjs stages these packages beside the host, and tools/licences.mjs lists the
// licence of each, so the licences page names exactly what a package made on this system ships.
import fs from 'node:fs';
import path from 'node:path';

/** The library the AI host runs models with (tools/electron-build.mjs leaves it out of the host's bundle). */
export const ENGINE = 'node_modules/node-llama-cpp';
/** Where the library's native builds are installed, one package for each system and graphics card. */
export const ENGINE_BUILDS = 'node_modules/@node-llama-cpp';
/**
 * The build Oriel ships for each system: Metal on Apple silicon, the processor everywhere else
 * (electron/ai-host/engine-llama.ts asks for no other). `undefined` for a system Oriel ships no build for.
 */
export const ENGINE_BUILD = {
  'darwin-arm64': 'mac-arm64-metal',
  'darwin-x64': 'mac-x64',
  'linux-arm64': 'linux-arm64',
  'linux-x64': 'linux-x64',
  'win32-arm64': 'win-arm64',
  'win32-x64': 'win-x64',
}[`${process.platform}-${process.arch}`];
/**
 * Packages with a native file of their own that nothing in Oriel loads: the library's downloader copies files
 * with them, and Oriel fetches models itself.
 */
const NOT_STAGED_PACKAGES = /^node_modules\/@reflink\/reflink-/;
/**
 * How package-lock.json names an installed package: `node_modules/<name>`, and that once more for each package
 * nested in another. A name begins with a letter or a digit, after its scope's `@` when it has one, so no part
 * of such a path is `.` or `..`: it names a folder inside node_modules and nowhere else.
 */
const PACKAGE_NAME = '(?:@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*';
const PACKAGE_PLACE = new RegExp(
  `^node_modules/${PACKAGE_NAME}(?:/node_modules/${PACKAGE_NAME})*$`,
);
/**
 * Where every package of the engine comes from. Its entry in package-lock.json says so, with the SHA-512 of
 * the tarball it was unpacked from.
 */
const REGISTRY = 'https://registry.npmjs.org/';
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;

const list = (problems) => `\n- ${problems.join('\n- ')}`;

/**
 * What is wrong with an entry of package-lock.json as the name of something to copy into the app, or `null`.
 * The lock file decides which folders are staged, and a change to it is long and easily waved through. So an
 * entry is read as a stranger's: a place that could lead out of node_modules, a link to a folder elsewhere, and
 * a package that did not come from the registry under a hash each stop the packaging.
 */
function lockProblem(at, entry) {
  if (!PACKAGE_PLACE.test(at)) {
    return `${JSON.stringify(at)} is no package's place in node_modules`;
  }
  if (entry.link) {
    return `${at} is a link to another folder in package-lock.json`;
  }
  if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith(REGISTRY)) {
    return `${at} does not come from ${REGISTRY} in package-lock.json`;
  }
  if (typeof entry.integrity !== 'string' || !INTEGRITY.test(entry.integrity)) {
    return `${at} has no SHA-512 in package-lock.json`;
  }
  return null;
}

/**
 * Whether an installed package's folder is the folder its path names, with no link anywhere on the way to it
 * from the workspace: what a link leads to is not what package-lock.json vouches for.
 */
function isOwnFolder(root, at) {
  return fs.realpathSync(path.join(root, at)) === path.join(fs.realpathSync(root), at);
}

/**
 * The packages the engine's library needs to run, itself included, as paths in node_modules from `root` (the
 * workspace): what package-lock.json says it depends on, and they on others, found the way Node finds a
 * package. Of the library's native builds only `build`'s is kept, this system's unless another is named. A
 * package that is optional and not installed here is for another system; any other package that is missing,
 * and an entry of the lock file that `lockProblem` finds fault with, is a problem. Throws an error that names
 * every problem; the tools say it in their own words.
 */
export function enginePackages({ root = '.', build = ENGINE_BUILD } = {}) {
  if (!build) {
    throw new Error(
      `the engine has no build that Oriel ships for ${process.platform} ${process.arch}.`,
    );
  }
  const { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  /** Where `name` is found from the package at `from`: nearest first, as `require` looks. */
  const find = (from, name) => {
    for (let at = from; ; at = at.slice(0, at.lastIndexOf('/node_modules/'))) {
      const candidate = `${at}/node_modules/${name}`;
      if (packages[candidate]) {
        return candidate;
      }
      if (!at.includes('/node_modules/')) {
        return packages[`node_modules/${name}`] ? `node_modules/${name}` : null;
      }
    }
  };
  const wanted = `${ENGINE_BUILDS}/${build}`;
  const found = new Set();
  const problems = [];
  const visit = (at, optional) => {
    if (found.has(at) || NOT_STAGED_PACKAGES.test(at)) {
      return;
    }
    if (at.startsWith(`${ENGINE_BUILDS}/`) && at !== wanted) {
      return;
    }
    const entry = packages[at];
    const wrong = lockProblem(at, entry);
    if (wrong) {
      problems.push(wrong);
      return;
    }
    if (!fs.existsSync(path.join(root, at, 'package.json'))) {
      if (!optional && !entry.optional) {
        problems.push(`${at} is not installed`);
      }
      return;
    }
    if (!isOwnFolder(root, at)) {
      problems.push(`${at} is reached through a link`);
      return;
    }
    if (entry.dev) {
      problems.push(`${at} is a development dependency in package-lock.json`);
    }
    found.add(at);
    const needs = [
      ...Object.keys(entry.dependencies ?? {}).map((name) => [name, false]),
      ...Object.keys(entry.optionalDependencies ?? {}).map((name) => [name, true]),
      // A peer is somebody else's to install. One that is marked optional is not needed to run.
      ...Object.keys(entry.peerDependencies ?? {})
        .filter((name) => !entry.peerDependenciesMeta?.[name]?.optional)
        .map((name) => [name, false]),
    ];
    for (const [name, mayBeAbsent] of needs) {
      const next = find(at, name);
      if (next) {
        visit(next, mayBeAbsent);
      } else if (!mayBeAbsent) {
        problems.push(`${at} needs ${name}, which package-lock.json does not hold`);
      }
    }
  };
  if (!packages?.[ENGINE]) {
    throw new Error(`package-lock.json does not hold ${ENGINE}. Run \`npm ci\`.`);
  }
  visit(ENGINE, false);
  if (!found.has(wanted)) {
    problems.push(`${wanted}, the engine's native build for this system, is not installed`);
  }
  if (problems.length) {
    throw new Error(`the engine's packages cannot be staged. Run \`npm ci\`.${list(problems)}`);
  }
  return [...found].sort();
}
