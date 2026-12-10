import {
  app,
  type NativeImage,
  nativeImage,
  type Session,
  shell,
  type WebContents,
} from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import path from 'node:path';
import type { NoticeEvent, OrielPlatform } from '@oriel/contract';
import { type AiService, createAi, type OwnModelParts } from '../ai/ai';
import { addedRecords } from '../ai/ai-document';
import {
  CATALOGUE,
  type CatalogueModel,
  readCatalogue,
  readShipped,
  type ShippedModel,
} from '../ai/catalogue';
import { createHostParts } from '../ai/host-parts';
import { pickDoubtful } from '../ai/check-rules';
import { loadLimitOf, pingEveryOf } from '../ai/host-supervisor';
import { createModelLines } from '../ai/job-line';
import { createModelStore } from '../ai/model-store';
import { BROWSER_HOP, languageHop } from '../ai/hop-identity';
import { createNetHop } from '../ai/net-hop';
import { cloneFor, readModelHead, sweepOwnFiles } from '../ai/own-files';
import { createOwnStore } from '../ai/own-store';
import { createShippedStore } from '../ai/shipped-store';
import { createBookmarksStore } from '../bookmarks/bookmarks-store';
import { createDownloads } from '../downloads/downloads';
import { existingFolder, fileExists, freeBytes, markAsDownloaded } from '../downloads/files';
import { createFavicons, type Favicons } from '../favicons/favicons';
import { createNoHistory } from '../history/history-store';
import { openHistory } from '../history/open-history';
import { GLOBAL_TIMERS } from '../ipc/throttle';
import { createAutomation } from '../automation/automation';
import { automationHandlers } from '../automation/automation-ops';
import { type ImageKit, RESIZE_QUALITY } from '../automation/capture';
import type { Picture } from '../automation/doors';
import type { Endpoint } from '../endpoint/endpoint';
import { createEndpointApi } from '../endpoint/endpoint-api';
import { createNodeEndpoint } from '../endpoint/endpoint-node';
import { createActionApi } from '../extensions/api-action';
import { createStorageApi } from '../extensions/api-storage';
import {
  type BuiltIn,
  type BuiltInsDeps,
  readBuiltIns,
  readBuiltInFiles,
} from '../extensions/built-ins';
import {
  createExtensions,
  type ExtensionRun,
  type ExtensionsDeps,
  type ExtensionsInside,
} from '../extensions/extensions';
import {
  changeExtensionsDocument,
  readExtensionsDocument,
} from '../extensions/extensions-document';
import { readExtensionFolder } from '../extensions/folder-read';
import { LOADED_FOLDER } from '../extensions/folder-types';
import { createHostClient } from '../extensions/host-client';
import { openExtensionHost } from '../extensions/host-view';
import { createInstalledStore } from '../extensions/installed-store';
import { MANIFEST_LIMITS, readManifest } from '../extensions/manifest';
import { programQuestion } from '../extensions/questions';
import type { Ask, ExtensionsService } from '../extensions/types';
import { createCredits } from '../licences/credits';
import { createLicences } from '../licences/licences';
import {
  BUILT_IN_EXTENSIONS_ROOT,
  isPackaged,
  licenceFilesFor,
  SHIPPED_MODELS_LIST,
  shippedModelsFolder,
} from '../paths';
import { createMemoryStorage } from '../persistence/memory-storage';
import { createPermissions } from '../permissions/permissions';
import { createExternalOpener } from '../prompts/external';
import { createPromptQueue } from '../prompts/prompt-queue';
import type { Ai, Profile, Services, Storage, TabOwner } from '../services';
import { watchCookiePolicy } from '../sessions/cookie-policy';
import { createBrowsingSession, createUiSession } from '../sessions/sessions';
import { createSettingsStore } from '../settings/settings-store';
import { createEngineClient } from '../translation/engine-client';
import { readEngineBinary, scriptedEngineAsked } from '../translation/engine-pin';
import { openEngineView, openReaderView } from '../translation/engine-view';
import { languageCatalogue } from '../translation/language-source';
import { createPacks } from '../translation/pack-store';
import { createPageScript } from '../translation/page-runner';
import { createPageSource } from '../translation/page-source';
import { createPictureFetch } from '../translation/pictures/picture-fetch';
import { createPictures } from '../translation/pictures/pictures';
import { createReaderClient } from '../translation/pictures/reader-client';
import { readReaderBinary } from '../translation/pictures/reader-pin';
import { readerCatalogue } from '../translation/pictures/reader-source';
import { createReaders } from '../translation/pictures/reader-store';
import { createTranslation } from '../translation/translation';
import { alwaysTranslate } from '../translation/translation-document';

export interface ServicesDeps {
  /** Where everything that outlives a run is kept. */
  readonly storage: Storage;
  /** Which tab a page belongs to. The windows know; they are made after the services. */
  readonly ownerOf: (contents: WebContents) => TabOwner | undefined;
  /** Tells the person something. With `isPrivate`, only in a window of that profile. */
  readonly notify: (notice: NoticeEvent, isPrivate?: boolean) => void;
  /**
   * The extensions of this run: what the three variables only an unpackaged Oriel takes say
   * (`extensionRun`, read once in `main.ts`), and the built-ins, read before the services
   * (`builtInExtensions`).
   */
  readonly extensions: { readonly run: ExtensionRun; readonly builtIns: readonly BuiltIn[] };
  readonly platform: OrielPlatform;
  /** The windows, as automation and the endpoint reach them. Read late: the windows look the services up too. */
  readonly windows: ServicesWindows;
}

/** What the services need of the windows (`main.ts` answers from the window manager). Never a private window. */
export interface ServicesWindows {
  /**
   * Opens a tab of automation's in a normal window, the given one or the one the person used last, through its tab
   * controller (and so the address policy), and answers its id: `null` for a private window, one that is not there,
   * an address that is not `http:` or `https:`, or no normal window at all. It focuses no window.
   */
  openTab(windowId: string | null, url: string, background: boolean): string | null;
  /**
   * Opens the tab controller's own new tab (the one the person's new-tab command opens, which shows no web page) in
   * a normal window, as `openTab` does, and answers its id; `null` as for `openTab`. It focuses no window.
   */
  openEmpty(windowId: string | null, background: boolean): string | null;
  /** The normal window the person used last, as automation names it, or `null`. */
  lastWindow(): string | null;
  /** A question in a box of the system's on the normal window used last; `null` (nobody answered) when there is none. */
  readonly ask: Ask;
  /** How automation names the window that shows a page (`String(base.id)`), or `undefined`. */
  windowIdOf(contents: WebContents): string | undefined;
}

/** The most a built-in's file may hold, its index and manifest among them (P1's reader holds those to less). */
const BUILT_IN_FILE_BYTES = MANIFEST_LIMITS.fileBytes;

/**
 * Reads a built-in extension's files, which in a package lie inside the archive (Electron's `fs` reads it, its
 * `lstat` too). A link, a folder or a file past the most a built-in's file may hold is refused before a byte of it
 * is read, and one that grew past that since is refused after; P1's reader then holds each to its pin.
 */
export const BUILT_IN_FILES: BuiltInsDeps = {
  async read(file) {
    const found = await lstat(file);
    if (!found.isFile() || found.size > BUILT_IN_FILE_BYTES) {
      throw new Error('That is not a file a built-in extension may hold.');
    }
    const bytes = await readFile(file);
    if (bytes.byteLength > BUILT_IN_FILE_BYTES) {
      throw new Error('That is not a file a built-in extension may hold.');
    }
    return bytes;
  },
};

/**
 * The built-in extensions of this run, each held to the index the build wrote: the archive's own, then, only
 * in an unpackaged Oriel that names one (`ORIEL_EXTENSION_FIXTURES`), the tests' folder, read by the same rules.
 * An index that cannot be read gives none of its extensions.
 */
export function builtInExtensions(run: ExtensionRun): Promise<readonly BuiltIn[]> {
  const folders = [BUILT_IN_EXTENSIONS_ROOT, ...(run.fixtures === null ? [] : [run.fixtures])];
  return readBuiltIns(BUILT_IN_FILES, folders).catch(() => []);
}

/** A picture's bytes as `nativeImage` takes them: a `Buffer` over a copy, so that nothing else shares them. */
function imageOf(picture: Picture): NativeImage {
  return nativeImage.createFromBitmap(Buffer.from(picture.bitmap), {
    width: picture.width,
    height: picture.height,
    scaleFactor: 1,
  });
}

/**
 * Main's picture tools for automation's captures (`capture.ts`'s `ImageKit`), over `nativeImage`. A picture's
 * `scale` is its pixels for each DIP of what it shows: a resize keeps what it shows, so the scale follows the width.
 * A bitmap that comes back of another length than its sides say is refused.
 */
export const NATIVE_IMAGES: ImageKit = {
  resize(picture, size) {
    const bitmap = imageOf(picture)
      .resize({ width: size.width, height: size.height, quality: RESIZE_QUALITY })
      .toBitmap();
    if (bitmap.length !== size.width * size.height * 4) {
      throw new RangeError('The resized picture is not as large as it was asked to be.');
    }
    return {
      bitmap: new Uint8Array(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
      width: size.width,
      height: size.height,
      scale: picture.width > 0 ? (picture.scale * size.width) / picture.width : picture.scale,
    };
  },
  jpeg: (picture, quality) => new Uint8Array(imageOf(picture).toJPEG(quality)),
  png: (picture) => new Uint8Array(imageOf(picture).toPNG()),
};

/** The endpoint where Oriel keeps nothing on disk: it has no folder for its document, so it never listens. */
const NO_ENDPOINT: Endpoint = {
  sync: () => Promise.resolve(),
  ended: () => undefined,
  forget: () => undefined,
  send: () => 'gone',
  end: () => undefined,
  close: () => Promise.resolve(),
};

/**
 * Asks for a site's icon. A page names the address, and the main process asks for it: no page is behind the
 * request, so the network would take it for the browser's own and send the site's cookies along, whatever the
 * person chose about third-party cookies. An icon needs none. It is asked for without cookies and without a
 * saved sign-in, and what it tries to set is not kept.
 */
function fetchIcon(session: Session, url: string, signal: AbortSignal): Promise<Response> {
  return session.fetch(url, { signal, credentials: 'omit' });
}

/** The largest catalogue file read: a handful of models is a few kilobytes. */
const MAX_CATALOGUE_BYTES = 64 * 1024;

/**
 * The models on offer, and whether they came from a test catalogue. An unpackaged Oriel (development and the
 * end-to-end tests) reads its catalogue from the file `ORIEL_AI_CATALOGUE` names when there is one, so that a test
 * fetches a small model from the fixture site, over plain http to this computer.
 *
 * A packaged Oriel ignores the variable. Its own catalogue pins each model to one file at one address, and that
 * pin is what makes gigabytes from a third party fit to hand to native code. Whoever can set a variable for the
 * app (a launcher, a shortcut, another program) could otherwise name any file on any server, and Oriel would
 * fetch it and load it as the model.
 *
 * A test catalogue that cannot be read offers no model rather than the real ones: a test must never fetch
 * gigabytes.
 */
function modelCatalogue(): { readonly models: readonly CatalogueModel[]; readonly test: boolean } {
  const file = isPackaged(app.isPackaged) ? undefined : process.env['ORIEL_AI_CATALOGUE'];
  if (!file) {
    return { models: CATALOGUE, test: false };
  }
  try {
    if (statSync(file).size <= MAX_CATALOGUE_BYTES) {
      const models = readCatalogue(JSON.parse(readFileSync(file, 'utf8')));
      if (models) {
        return { models, test: true };
      }
    }
  } catch {
    // Not there, not JSON: no catalogue either way.
  }
  console.error(
    'Oriel: ORIEL_AI_CATALOGUE names no catalogue that can be read. No model is offered.',
  );
  return { models: [], test: true };
}

/**
 * The models that came with this copy of Oriel, in the order the package listed them. Only a package has any:
 * the list is as good as the archive it is read from, and Electron checks the archive of a packaged app alone.
 * A list that cannot be read offers none of its models; the catalogue's are still there to fetch.
 */
export function shippedModels(): readonly ShippedModel[] {
  if (!isPackaged(app.isPackaged) || !existsSync(SHIPPED_MODELS_LIST)) {
    return [];
  }
  try {
    if (statSync(SHIPPED_MODELS_LIST).size <= MAX_CATALOGUE_BYTES) {
      const models = readShipped(JSON.parse(readFileSync(SHIPPED_MODELS_LIST, 'utf8')));
      if (models) {
        return models;
      }
    }
  } catch {
    // Not JSON: no list either way.
  }
  console.error('Oriel: the list of the models that came with it cannot be read. None is offered.');
  return [];
}

/** The largest list of licences read: every text of every part comes to a few hundred kilobytes. */
const MAX_LICENCES_BYTES = 4 * 1024 * 1024;

/**
 * The list of licences as the build wrote it, parsed and nothing more: `licences/licences.ts` decides what of it
 * is a list. `undefined` when there is none to read, as in a checkout that was never built.
 */
function licencesFile(file: string): unknown {
  try {
    if (statSync(file).size <= MAX_LICENCES_BYTES) {
      return JSON.parse(readFileSync(file, 'utf8')) as unknown;
    }
  } catch {
    // Not there, not JSON: no list either way.
  }
  return undefined;
}

/** Call once, after the app is ready. */
export function createServices(deps: ServicesDeps): Services {
  const { storage } = deps;
  const settingsFile = storage.file('settings');
  const settings = createSettingsStore({
    saved: settingsFile.read(),
    save: (value) => settingsFile.write(value),
  });
  const bookmarksFile = storage.file('bookmarks');
  const bookmarks = createBookmarksStore({
    saved: bookmarksFile.read(),
    save: (items) => bookmarksFile.write(items),
  });
  const prompts = createPromptQueue();
  const catalogue = modelCatalogue();
  const storageFolder = storage.folder;
  // One file is fetched at a time and one is hashed at a time, whichever models they belong to.
  const lines = createModelLines();
  /** What the model files a person adds need of the disk, with their copies kept in `folder`. */
  const ownModels = (folder: string): OwnModelParts => {
    const record = storage.file('ai');
    const memoryBytes = totalmem();
    const clone = cloneFor(process.platform);
    return {
      listed: () => addedRecords(record).list(),
      sweep: (listed) => sweepOwnFiles(folder, listed),
      files: (model, adding) =>
        createOwnStore({ model, folder, record, memoryBytes, adding, freeBytes, clone, lines }),
      head: (source) => readModelHead(source, memoryBytes),
      nameOf: (source) => path.basename(source),
      chance: () => randomBytes(4),
    };
  };
  // The translation service asks the model to check sentences: it is handed `check`, which `Ai` does not show.
  const ai: Ai & Pick<AiService<Session>, 'check'> = createAi({
    totalMemory: totalmem(),
    catalogue: catalogue.models,
    // Without a folder on the disk there is nowhere to keep gigabytes: no model is fetched.
    files:
      storageFolder === null
        ? null
        : (model) =>
            createModelStore({
              model,
              folder: path.join(storageFolder, 'models'),
              record: storage.file('ai'),
              hop: createNetHop(BROWSER_HOP),
              rule: { loopbackHttp: catalogue.test },
              freeBytes,
              lines,
            }),
    shipped: {
      models: shippedModels(),
      files: (model) =>
        createShippedStore({
          model,
          folder: shippedModelsFolder(),
          record: storage.file('ai'),
          lines,
        }),
    },
    // And without one there is nowhere to keep a copy of a file the person adds.
    own: storageFolder === null ? undefined : ownModels(path.join(storageFolder, 'models')),
    chosen: {
      get: () => settings.get().aiModel,
      subscribe: (listener) => settings.subscribe((value) => listener(value.aiModel)),
    },
    unchoose: () => void settings.set({ aiModel: '' }),
    enabled: {
      get: () => settings.get().onDeviceAi,
      subscribe: (listener) => settings.subscribe((value) => listener(value.onDeviceAi)),
    },
    checking: () => settings.get().translationCheck,
    // Late: the automation service is made after the model's, and is asked only once a page calls.
    controlled: (tabId) => automation.controlled(tabId),
    host: createHostParts({
      ownerOf: deps.ownerOf,
      // The engine that answers by rule is for the end-to-end tests. A packaged Oriel never asks for it: whoever
      // can set a variable for the app could otherwise have every site answered by a script.
      scripted: !isPackaged(app.isPackaged) && process.env['ORIEL_AI_ENGINE'] === 'scripted',
      // The tests of the watch on a hung host ask for a shorter time between its questions. A packaged Oriel
      // keeps the usual one.
      pingEveryMs: pingEveryOf(
        isPackaged(app.isPackaged) ? undefined : process.env['ORIEL_AI_PING_MS'],
      ),
      // The test of a load that never ends asks for less than the usual ten minutes. A packaged Oriel keeps
      // those. The variable is main's own: the host is started with a list of variables that has no such one.
      loadLimitMs: loadLimitOf(
        isPackaged(app.isPackaged) ? undefined : process.env['ORIEL_AI_LOAD_LIMIT_MS'],
      ),
    }),
  });
  // Only an unpackaged Oriel takes the folder a test names: `licenceFilesFor` says why.
  const licenceFiles = licenceFilesFor(
    isPackaged(app.isPackaged),
    process.env['ORIEL_LICENCES_DIR'],
  );
  const licences = createLicences({
    read: () => licencesFile(licenceFiles.list),
    creditsUrl: createCredits(licenceFiles).url,
  });
  // Page translation. Languages' files are fetched only where Oriel keeps things on disk, and only when the
  // person asks; the engine that answers by rule is for the end-to-end tests, and a packaged Oriel never takes
  // it (`scriptedEngineAsked`).
  const languages = languageCatalogue();
  const translationFile = storage.file('translation');
  const packs = createPacks({
    pairs: languages.pairs,
    folder: storageFolder === null ? null : path.join(storageFolder, 'translation'),
    record: translationFile,
    // Mozilla's server refuses a client that names itself as Chrome does: language files are asked for under
    // Oriel's own name and version, in a session of their own (`hop-identity.ts`).
    hop: createNetHop(languageHop(app.getVersion())),
    rule: { loopbackHttp: languages.test },
    freeBytes,
  });
  const scripted = scriptedEngineAsked(isPackaged(app.isPackaged), process.env);
  // One engine and one page script for both: a picture's lines are translated as a page's text is, and the
  // calls to a tab's page go through the translation service's turn for that tab.
  const engine = createEngineClient({
    open: openEngineView,
    wasm: () => readEngineBinary({ scripted }),
    files: (from) => packs.files(from),
    timers: GLOBAL_TIMERS,
  });
  const script = createPageScript({ source: createPageSource(), timers: GLOBAL_TIMERS });
  const translation = createTranslation({
    settings: {
      offer: () => settings.get().translationOffer,
      check: () => settings.get().translationCheck,
    },
    packs,
    engine,
    script,
    check: ai.check,
    doubtful: pickDoubtful,
    always: alwaysTranslate(translationFile),
    timers: GLOBAL_TIMERS,
    // A document's token: unguessable, and never the same twice.
    token: () => randomBytes(16).toString('hex'),
  });
  // The text in pictures. The readers' files are fetched only where Oriel keeps things on disk, and only when
  // the person asks; only an unpackaged Oriel reads the tests' catalogue (`reader-source.ts`), and only with it
  // may a file or a picture come over plain http from this computer. The reader that answers by rule goes with
  // the engine's (`scripted`).
  const pictureCatalogue = readerCatalogue();
  const pictureRule = { loopbackHttp: pictureCatalogue.test };
  const readers = createReaders({
    specs: pictureCatalogue.specs,
    folder: storageFolder === null ? null : path.join(storageFolder, 'pictures'),
    record: storage.file('pictures'),
    hop: createNetHop(BROWSER_HOP),
    rule: pictureRule,
    freeBytes,
  });
  const pictures = createPictures({
    pageOf: (tabId) => translation.pageOf(tabId),
    script,
    readers,
    packs,
    reader: createReaderClient({
      open: openReaderView,
      wasm: () => readReaderBinary({ scripted }),
      files: (from) => readers.files(from),
      timers: GLOBAL_TIMERS,
    }),
    engine,
    sites: translation.sites,
    // A picture the page may not read is fetched again outside Chromium's network stack, which goes round no
    // proxy: where the profile's session would send the address through one, nothing is fetched. It is sent
    // as the tabs send theirs (`app.userAgentFallback`, set before anything loads).
    fetch: createPictureFetch({
      rule: pictureRule,
      direct: (url) =>
        services
          .profile(false)
          .session.resolveProxy(url)
          .then((answer) => answer.trim() === 'DIRECT'),
      userAgent: app.userAgentFallback,
    }),
    timers: GLOBAL_TIMERS,
  });
  let normal: Profile | undefined;
  let privateProfile: Profile | undefined;
  // An icon's key says nothing of the profile it was fetched in: look where it can be.
  const uiSession = createUiSession(
    async (key) => (await favicons.read(key)) ?? (await privateProfile?.favicons.read(key)) ?? null,
  );
  // The normal profile's icons exist before the profile does: the bookmarks of any window show them.
  const favicons: Favicons = createFavicons({
    request: (url, signal) => fetchIcon(services.profile(false).session, url, signal),
    folder: storage.folder === null ? null : path.join(storage.folder, 'favicons'),
    sites: storage.file('favicon-sites'),
  });

  /**
   * Who controls the page that started a download (U8's `controlledBy`): the extension that holds its tab, or that
   * controls the window that shows it. `null` for what is no page of a tab, and for a page nobody controls.
   */
  const controlledBy = (contents: unknown): { name: string; what: 'tab' | 'window' } | null => {
    if (contents === null || contents === undefined) {
      return null;
    }
    const page = contents as WebContents;
    const tab = deps.ownerOf(page);
    const windowId = deps.windows.windowIdOf(page);
    if (!tab || windowId === undefined || !automation.controlled(tab.tabId)) {
      return null;
    }
    const state = automation.control(windowId);
    const held = state.tabs[tab.tabId]?.holder;
    if (held) {
      return { name: held.name, what: 'tab' };
    }
    if (state.window) {
      return { name: state.window.name, what: 'window' };
    }
    // A document an extension's script ran in stays under its control after the tab was released.
    const scripted = automation.scriptedBy(tab.tabId);
    return scripted === null ? null : { name: scripted, what: 'tab' };
  };

  /** A download refused under control goes on its tab's list, which `targets` returns; nothing for no page or tab. */
  const refusedIn = (contents: unknown): void => {
    if (contents === null || contents === undefined) {
      return;
    }
    const tab = deps.ownerOf(contents as WebContents);
    if (tab) {
      automation.downloadRefused(tab.tabId);
    }
  };

  // A private profile is given no storage: what it learns is gone with its last window. No extension sees one, so
  // neither its permissions nor its downloads are told of control.
  function createProfile(isPrivate: boolean): Profile {
    const session = createBrowsingSession(isPrivate);
    watchCookiePolicy(session, settings);
    const control = isPrivate
      ? {}
      : {
          controlledBy,
          // A seeded run keeps a controlled tab's downloads (`ORIEL_AUTOMATION_SEED`, unpackaged only).
          seeded: run.seeded,
          // A refused download goes on the list of what the tab's page asked and was refused (A.7).
          refusedIn,
        };
    const downloads = createDownloads({
      ...control,
      folder: () => existingFolder(app.getPath('downloads')),
      openPath: (file) => shell.openPath(file),
      showItemInFolder: (file) => shell.showItemInFolder(file),
      exists: fileExists,
      freeBytes,
      // A private window's files are marked too. The mark holds no address, and nothing else is recorded.
      mark: (file) => markAsDownloaded(file, app.getName()),
      // News of a download names its file: it is told in a window of the profile that downloaded it.
      notify: (notice) => deps.notify(notice, isPrivate),
      file: isPrivate ? null : storage.file('downloads'),
    });
    downloads.watch(session);
    const permissions = createPermissions({
      prompts,
      file: isPrivate ? null : storage.file('permissions'),
      private: isPrivate,
      // In a tab under an extension's control a kept allow is not used, and nothing is kept (A.7).
      // There the whole screen and the pointer lock are refused, and a refused screen goes on the tab's list.
      ...(isPrivate
        ? {}
        : {
            controlled: (tabId: string) => automation.controlled(tabId),
            screenRefused: (tabId: string) => void automation.pageFullscreen(tabId),
          }),
    });
    permissions.watch(session, deps.ownerOf);
    // The profile's pages may reach the model, each by what this profile's person allows its site.
    ai.attach({ session, permissions });
    return {
      private: isPrivate,
      session,
      history: isPrivate ? createNoHistory() : openHistory(storage),
      downloads,
      permissions,
      favicons: isPrivate
        ? createFavicons({
            request: (url, signal) => fetchIcon(session, url, signal),
            folder: null,
          })
        : favicons,
      certificateExceptions: new Set(),
    };
  }

  // Extensions. What the person allowed each is kept in `extensions.json`, but in a seeded run, which reads and
  // writes nothing. A host is given the very bytes its index pins, read anew at each start.
  const { run, builtIns } = deps.extensions;
  const extensionsFile = storage.file('extensions');
  // Where extensions keep their data (`storage`): the profile's storage, but in a seeded run, which writes nothing.
  const extensionData: Storage = run.seeded ? createMemoryStorage() : storage;
  const openHost: ExtensionsDeps['open'] = async (id, served) => {
    // One loaded from a folder comes with the bytes of its copy that were just read against its pins.
    if (served !== null) {
      return openExtensionHost(id, served);
    }
    const builtIn = builtIns.find(({ manifest }) => manifest.id === id);
    const files = builtIn === undefined ? null : await readBuiltInFiles(BUILT_IN_FILES, builtIn);
    if (files === null) {
      throw new Error(`The files of the extension ${id} are not as its index pins them.`);
    }
    return openExtensionHost(id, files);
  };
  // The action API and the service need each other: the service is made first, and looked up late.
  const action = createActionApi({
    manifestOf: (id) => extensions.manifestOf(id),
    setView: (id, view) => extensions.setView(id, view),
    timers: GLOBAL_TIMERS,
  });
  const extensions: ExtensionsService & ExtensionsInside = createExtensions({
    builtIns,
    record: run.seeded
      ? null
      : {
          load: () => readExtensionsDocument(extensionsFile.read()),
          save: (document) => changeExtensionsDocument(extensionsFile, () => document),
        },
    seeded: run.seeded,
    open: openHost,
    // Part C: Oriel's copies of the extensions the person loads from a folder, in `extensions/` of the storage
    // folder. A seeded run keeps none (it writes nothing), and a profile without a folder neither.
    folders: {
      store:
        storageFolder === null || run.seeded
          ? null
          : createInstalledStore({
              folder: path.join(storageFolder, LOADED_FOLDER),
              judge: (value) => readManifest(value, 'folder'),
            }),
      readFolder: (folder) => readExtensionFolder(folder, (value) => readManifest(value, 'folder')),
      dropData: (id) => extensionData.remove(`ext-${id}`),
    },
    client: createHostClient,
    handlers: () => handlers,
    // An extension's host ended, or it went off: its control ends first, then its programs at the endpoint.
    ended: (id) => {
      automation.ended(id);
      endpoint.ended(id);
    },
    // Part C: new code under an id, or none, or its sites taken back: no answer for this run passes on.
    forgotten: (id, what) => {
      automation.forget(id);
      if (what === 'code') {
        endpoint.forget(id);
      }
    },
    timers: GLOBAL_TIMERS,
  });
  // What extensions control: one service for every normal window, which hands it its doors.
  const automation = createAutomation({
    extensions,
    openTab: (windowId, url, background) => deps.windows.openTab(windowId, url, background),
    openEmpty: (windowId, background) => deps.windows.openEmpty(windowId, background),
    lastWindow: () => deps.windows.lastWindow(),
    image: NATIVE_IMAGES,
    platform: deps.platform,
    seeded: run.seeded,
    timers: GLOBAL_TIMERS,
    now: Date.now,
  });
  // Programs on this computer, for the extensions that hold `endpoint`. It needs a folder for its document; it
  // listens only while an extension listens, and asks the person on the normal window used last.
  const endpoint: Endpoint =
    storageFolder === null
      ? NO_ENDPOINT
      : createNodeEndpoint({
          folder: storageFolder,
          identity: {
            pid: process.pid,
            packaged: isPackaged(app.isPackaged),
            version: app.getVersion(),
          },
          seeded: run.seeded,
          extensions,
          ask: (question, signal) => deps.windows.ask(question, signal),
          question: programQuestion,
          timers: GLOBAL_TIMERS,
        });
  const handlers = {
    action,
    // An extension's data is one document of its own, `ext-<id>`; a seeded run keeps it in memory alone.
    storage: createStorageApi({ file: (id) => extensionData.file(`ext-${id}`) }),
    automation: automationHandlers(automation),
    endpoint: createEndpointApi({ endpoint }),
  };
  // Listens or stops as the extensions that listen change. A failure is the endpoint's own to say (its one line).
  const sync = (): void => void endpoint.sync().catch(() => undefined);
  const stopSyncing = extensions.subscribe(sync);
  sync();

  const services: Services = {
    settings,
    bookmarks,
    prompts,
    ai,
    translation,
    pictures,
    favicons,
    licences,
    extensions,
    automation,
    endpoint,
    storage,
    uiSession,
    notify: deps.notify,
    openExternal: createExternalOpener({ prompts, notify: deps.notify }),
    profile(isPrivate) {
      if (isPrivate) {
        privateProfile ??= createProfile(true);
        return privateProfile;
      }
      normal ??= createProfile(false);
      return normal;
    },
    endPrivateBrowsing() {
      const ended = privateProfile;
      privateProfile = undefined;
      if (ended) {
        // A download that went on would write its file with no window left to show it, or to stop it.
        for (const download of ended.downloads.get().items) {
          if (download.state === 'in-progress' || download.state === 'paused') {
            ended.downloads.cancel(download.id);
          }
        }
        ended.history.close();
        // Whatever its pages said to the model is over with them, and so is every answer given once.
        ai.detach(ended.session);
        void ended.session.clearStorageData().catch(() => undefined);
        void ended.session.clearCache().catch(() => undefined);
      }
    },
    close() {
      // Extensions' control ends first, and their hosts with it. The endpoint has closed already, at quit's
      // hold (`main.ts`).
      stopSyncing();
      automation.close();
      extensions.close();
      // Every translation stops first, so that none asks the model or the engine for anything more: the
      // pictures' before the pages', since a run of theirs reaches its page and the engine through page
      // translation. Then the views end, and the downloads of files stop.
      pictures.close();
      translation.close();
      // A download in progress stops; what has arrived stays for the next run to go on from. The process that
      // runs the model ends.
      ai.close();
      // Closing the database folds its log into the one file, which is all that is left behind.
      normal?.history.close();
      privateProfile?.history.close();
    },
  };
  return services;
}
