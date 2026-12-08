/**
 * Names for downloaded files. A server suggests the name, so it is treated as hostile text: it must not leave the
 * downloads folder, hide what the file is, or be a name that some file system refuses. Pure: whether a name is
 * taken is asked of the caller.
 */

/** The longest name ext4, APFS and NTFS all take: 255 bytes of UTF-8 (NTFS counts UTF-16 units, which are fewer). */
const MAX_NAME_BYTES = 255;
const DEFAULT_NAME = 'download';
/** After this many numbered names are all taken, `taken` is saying yes to everything. */
const MAX_NUMBERED_NAMES = 10_000;

// Half of a surrogate pair on its own cannot be written as UTF-8.
const LONE_SURROGATE = /\p{Surrogate}/gu;
// Marks that reorder the text around them: "evil[RLO]gnp.exe" is shown as "evilexe.png".
const BIDI_CONTROLS = /\p{Bidi_Control}/gu;
// Control characters (C0, DEL, C1) and the two Unicode line breaks.
const CONTROL_RUN = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
/** Characters Windows keeps for itself. The colon also starts an NTFS data stream ("file.txt:hidden"). */
const RESERVED_CHARACTERS = /[<>:"|?*]/g;
const PATH_SEPARATOR = /[\\/]/;
// A leading dot hides the file on macOS and Linux; Windows drops dots and spaces from the end of a name.
const DOTS_AND_SPACES_AT_THE_ENDS = /^[.\s]+|[.\s]+$/g;
const DOTS_AND_SPACES_AT_THE_END = /[.\s]+$/;
/**
 * Device names Windows reserves in every folder, whatever follows the first dot ("NUL.tar.gz" is NUL). The list
 * is Microsoft's ("Naming Files, Paths, and Namespaces"), with the superscript digits it names, and the two
 * console names `CreateFile` also keeps.
 */
const RESERVED_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])$/i;
/** Files that change how Windows shows a folder when they sit in it. */
const SHELL_FILE = /^(?:desktop\.ini|thumbs\.db)$/i;

const EXTENSION = /\.[\p{L}\p{N}_$~+-]{1,16}$/u;
/** Extensions that wrap another file, whose own extension belongs with them: `.tar.gz`, `.csv.bz2`. */
const COMPRESSION = /^\.(?:gz|bz2?|xz|z|zst|lz4?|lzma|br)$/i;
const INNER_EXTENSION = /\.[a-z][a-z0-9]{0,7}$/i;

/**
 * Extensions of files that run code, change the system, or reach for another computer when they are opened.
 * HTML, SVG and PDF are not here (they open in a sandbox), and neither are archives (opening one runs nothing).
 *
 * The window UI asks before it opens one of these. That question is the UI's alone: the main process opens what
 * the UI asks for. What still stands between such a file and the person when the question is not asked is the
 * system's own check of a file that came from the internet (see `quarantine.ts`).
 */
const RISKY_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows: programs, installers and Control Panel items
  ...['exe', 'com', 'scr', 'pif', 'cpl', 'msc', 'msi', 'msp', 'mst', 'msix', 'msixbundle'],
  ...['appx', 'appxbundle', 'appinstaller', 'application', 'appref-ms', 'gadget'],
  // Windows: scripts and what runs them
  ...['bat', 'cmd', 'ps1', 'ps1xml', 'ps2', 'ps2xml', 'psc1', 'psc2', 'psd1', 'psm1'],
  ...['vb', 'vbe', 'vbs', 'js', 'jse', 'ws', 'wsc', 'wsf', 'wsh', 'hta', 'sct'],
  // Windows: shortcuts, registry and shell files that start something else
  ...['lnk', 'url', 'website', 'scf', 'reg', 'chm', 'hlp', 'settingcontent-ms', 'diagcab'],
  ...['appcontent-ms', 'diagcfg', 'diagpkg', 'xbap', 'vsto', 'msu', 'ppkg'],
  // Windows: files that connect to another computer, or look something up on one, as they open
  ...['rdp', 'library-ms', 'search-ms', 'searchconnector-ms', 'theme', 'themepack'],
  ...['deskthemepack', 'iqy', 'slk'],
  // Java
  ...['jar', 'jnlp'],
  // macOS
  ...['app', 'command', 'tool', 'terminal', 'workflow', 'action', 'scpt', 'scptd', 'applescript'],
  ...['pkg', 'mpkg', 'prefpane', 'xip', 'shortcut', 'wflow', 'mobileconfig'],
  // macOS: locations the Finder keeps as files, which open whatever address is in them
  ...['inetloc', 'fileloc', 'webloc', 'ftploc', 'afploc', 'mailloc'],
  // Linux, and shell scripts anywhere
  ...['desktop', 'appimage', 'run', 'deb', 'rpm', 'snap', 'flatpak', 'flatpakref'],
  ...['flatpakrepo', 'sh', 'bash', 'zsh', 'csh', 'tcsh', 'ksh', 'fish'],
  // Scripts that their interpreter runs on a double click
  ...['py', 'pyc', 'pyw', 'pyz', 'pyzw', 'pl', 'rb'],
  // Office files that carry macros or add-ins
  ...[
    'docm',
    'dotm',
    'xlsm',
    'xltm',
    'xlam',
    'xlsb',
    'xll',
    'pptm',
    'potm',
    'ppam',
    'ppsm',
    'sldm',
  ],
  ...['accdb', 'accde', 'accdr', 'accda', 'mdb', 'mde', 'mda', 'mdz', 'ade', 'adp'],
  // Disk images: they mount with one click, and what is inside is not marked as downloaded
  ...['iso', 'img', 'vhd', 'vhdx', 'dmg', 'dmgpart', 'sparseimage', 'cdr', 'toast', 'udif', 'smi'],
]);

/**
 * A file name that is safe to create in the downloads folder on Windows, macOS and Linux.
 *
 * - Only the last part of a path is the name: `../../.ssh/config` is `config`.
 * - Control characters become one space, marks that reorder text are removed, and `<>:"|?*` become `_`.
 * - Dots and spaces are cut from both ends: no hidden file, and nothing Windows would silently rename.
 * - A Windows device name (`CON`, `NUL.txt`, `COM1.tar.gz` …), `desktop.ini` and `thumbs.db` get a `_` in front.
 * - The name is in NFC and at most 255 bytes of UTF-8: a longer one is cut before its extension.
 * - When nothing usable is left the name is `fallback`, made safe in the same way, and failing that `download`.
 */
export function safeFileName(suggested: string, fallback: string = DEFAULT_NAME): string {
  return usableName(suggested) || usableName(fallback) || DEFAULT_NAME;
}

/**
 * `report.txt` → `report (1).txt` → `report (2).txt` …: the first candidate `taken` does not hold.
 *
 * The number goes before the extension, and a compound extension such as `.tar.gz` stays in one piece. No
 * candidate is longer than 255 bytes: the name is cut to make room for the number. Throws a `RangeError` when
 * ten thousand candidates in a row are taken.
 */
export function uniqueFileName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) {
    return name;
  }
  const { stem, extension } = splitName(name);
  for (let count = 1; count <= MAX_NUMBERED_NAMES; count += 1) {
    const ending = ` (${count})${extension}`;
    const candidate = `${clipped(stem, MAX_NAME_BYTES - utf8Length(ending))}${ending}`;
    if (!taken(candidate)) {
      return candidate;
    }
  }
  throw new RangeError(`No free file name after ${MAX_NUMBERED_NAMES} tries.`);
}

/**
 * File types that can run code when opened (by extension): the browser asks before it opens one of these.
 *
 * The extension is what follows the last dot, in any case. Dots and spaces after it do not count, because Windows
 * drops them: `setup.exe.` runs as `setup.exe`. A name with no extension is not risky.
 */
export function isRiskyFileType(name: string): boolean {
  const kept = name.replace(DOTS_AND_SPACES_AT_THE_END, '');
  const dot = kept.lastIndexOf('.');
  return dot !== -1 && RISKY_EXTENSIONS.has(kept.slice(dot + 1).toLowerCase());
}

/** The last part of `text` that still is a name once it is made safe, or `''`. */
function usableName(text: string): string {
  const parts = text.normalize('NFC').split(PATH_SEPARATOR);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const name = safePart(parts[index] ?? '');
    if (name) {
      return name;
    }
  }
  return '';
}

function safePart(part: string): string {
  const name = part
    .replace(LONE_SURROGATE, '_')
    .replace(BIDI_CONTROLS, '')
    .replace(CONTROL_RUN, ' ')
    .replace(RESERVED_CHARACTERS, '_')
    // Once more: taking a mark out can leave a letter next to an accent that was not next to it before.
    .normalize('NFC')
    .replace(DOTS_AND_SPACES_AT_THE_ENDS, '');
  // Checked on the name as it will be created: cutting "com1    …    x" to fit leaves "com1".
  const fit = fitted(name);
  return isReservedOnWindows(fit) ? fitted(`_${fit}`) : fit;
}

function isReservedOnWindows(name: string): boolean {
  // Windows reads the device name up to the first dot, and ignores spaces before that dot.
  const device = (name.split('.')[0] ?? '').trimEnd();
  return RESERVED_DEVICE.test(device) || SHELL_FILE.test(name);
}

/** `name` in at most 255 bytes: the stem is cut, the extension stays. */
function fitted(name: string): string {
  if (utf8Length(name) <= MAX_NAME_BYTES) {
    return name;
  }
  const { stem, extension } = splitName(name);
  const room = MAX_NAME_BYTES - utf8Length(extension);
  return `${clipped(stem, room).replace(DOTS_AND_SPACES_AT_THE_END, '')}${extension}`;
}

/**
 * A name as its stem and its extension (with the dot, or `''`). An extension is short and has no spaces, and it
 * is never the whole name. After a compression extension comes the extension of what was compressed.
 */
function splitName(name: string): { readonly stem: string; readonly extension: string } {
  const last = EXTENSION.exec(name);
  if (!last || last.index === 0) {
    return { stem: name, extension: '' };
  }
  const stem = name.slice(0, last.index);
  const inner = COMPRESSION.test(last[0]) ? INNER_EXTENSION.exec(stem) : null;
  return inner && inner.index > 0
    ? { stem: stem.slice(0, inner.index), extension: `${inner[0]}${last[0]}` }
    : { stem, extension: last[0] };
}

/** How many bytes `text` takes as UTF-8. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    bytes += utf8Size(character);
  }
  return bytes;
}

/** The longest start of `text` that fits in `maxBytes` of UTF-8, never cut inside a character. */
function clipped(text: string, maxBytes: number): string {
  let bytes = 0;
  let end = 0;
  for (const character of text) {
    bytes += utf8Size(character);
    if (bytes > maxBytes) {
      break;
    }
    end += character.length;
  }
  return text.slice(0, end);
}

function utf8Size(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (code < 0x80) {
    return 1;
  }
  if (code < 0x800) {
    return 2;
  }
  return code < 0x10000 ? 3 : 4;
}
