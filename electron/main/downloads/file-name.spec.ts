import { describe, expect, it } from 'vitest';

import { isRiskyFileType, safeFileName, uniqueFileName } from './file-name';

// Characters that must not sit in a source file as they are.
const char = (code: number): string => String.fromCharCode(code);
const NUL = char(0x00);
const BELL = char(0x07);
const ESCAPE = char(0x1b);
const DELETE = char(0x7f);
const NEXT_LINE = char(0x85);
const NO_BREAK_SPACE = char(0xa0);
const COMBINING_ACUTE = char(0x301);
const LEFT_TO_RIGHT_MARK = char(0x200e);
const LINE_SEPARATOR = char(0x2028);
const PARAGRAPH_SEPARATOR = char(0x2029);
const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
const IDEOGRAPHIC_SPACE = char(0x3000);
const HIGH_SURROGATE = char(0xd83d);
const LOW_SURROGATE = char(0xde00);
const BIDI_CONTROLS = [
  0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
];

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** Microsoft's list, in "Naming Files, Paths, and Namespaces". */
const WINDOWS_DEVICES = [
  ...['CON', 'PRN', 'AUX', 'NUL'],
  ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³'].flatMap((port) => [
    `COM${port}`,
    `LPT${port}`,
  ]),
];
const isWindowsDevice = (name: string): boolean =>
  WINDOWS_DEVICES.includes((name.split('.')[0] ?? '').trimEnd().toUpperCase());

/** Everything a safe name promises, whatever it was made from. */
function expectSafe(name: string): void {
  expect(name).not.toBe('');
  expect(bytes(name)).toBeLessThanOrEqual(255);
  expect(name).not.toMatch(/[\\/<>:"|?*]/);
  expect(name).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Surrogate}]/u);
  expect(name).not.toMatch(/^[.\s]|[.\s]$/);
  expect(name.normalize('NFC')).toBe(name);
  expect(isWindowsDevice(name)).toBe(false);
  // A safe name is left as it is.
  expect(safeFileName(name)).toBe(name);
}

describe('safeFileName', () => {
  it.each([
    'report.pdf',
    'Annual Report 2026 (final).pdf',
    'résumé.pdf',
    '日本語のファイル.txt',
    '🎉.png',
    'a  b..c.txt',
    'archive.tar.gz',
    'README',
    "it's 100% [done] {really} & #1 @home = ok;~$^!.txt",
    '_',
    'a',
  ])('leaves %j as it is', (name) => {
    expect(safeFileName(name)).toBe(name);
    expectSafe(name);
  });

  it.each([
    // Only the last part of a path is the name.
    ['../../etc/passwd', 'passwd'],
    ['..\\..\\Windows\\System32\\evil.dll', 'evil.dll'],
    ['/etc/shadow', 'shadow'],
    ['C:\\Users\\someone\\file.txt', 'file.txt'],
    ['\\\\server\\share\\file.txt', 'file.txt'],
    ['a/b.txt', 'b.txt'],
    ['a\\b/c\\d.txt', 'd.txt'],
    ['folder/', 'folder'],
    ['folder\\', 'folder'],
    ['folder//', 'folder'],
    ['a/..', 'a'],
    ['a/.', 'a'],
    ['a/b/ / . /', 'b'],
    ['../../.ssh/config', 'config'],
    ['~/.ssh/authorized_keys', 'authorized_keys'],
    // Characters Windows keeps for itself.
    ['a<b>c:d"e|f?g*h.txt', 'a_b_c_d_e_f_g_h.txt'],
    ['what?.txt', 'what_.txt'],
    ['file.txt:hidden', 'file.txt_hidden'],
    ['file.txt::$DATA', 'file.txt__$DATA'],
    ['"quoted".txt', '_quoted_.txt'],
    ['1 < 2 > 0.txt', '1 _ 2 _ 0.txt'],
    ['???', '___'],
    // Control characters become one space.
    ['a\tb.txt', 'a b.txt'],
    ['a\r\nb.txt', 'a b.txt'],
    [`a${NUL}b.txt`, 'a b.txt'],
    [`a${NUL}${BELL}${ESCAPE}b.txt`, 'a b.txt'],
    [`a${DELETE}b.txt`, 'a b.txt'],
    [`a${NEXT_LINE}b.txt`, 'a b.txt'],
    [`a${LINE_SEPARATOR}b${PARAGRAPH_SEPARATOR}c.txt`, 'a b c.txt'],
    [`${BELL}bell.txt${NUL}`, 'bell.txt'],
    [`evil.txt${NUL}.exe`, 'evil.txt .exe'],
    // Marks that reorder text are removed, so the name reads as it is stored.
    [`evil${RIGHT_TO_LEFT_OVERRIDE}gnp.exe`, 'evilgnp.exe'],
    [`a${LEFT_TO_RIGHT_MARK}b.txt`, 'ab.txt'],
    // No dots or spaces at the start: no hidden file.
    ['.htaccess', 'htaccess'],
    ['..hidden', 'hidden'],
    ['. . .x', 'x'],
    ['   spaced.txt', 'spaced.txt'],
    ['.pdf', 'pdf'],
    ['.tar.gz', 'tar.gz'],
    [`${NO_BREAK_SPACE}${IDEOGRAPHIC_SPACE}name`, 'name'],
    // None at the end: Windows would drop them.
    ['name.', 'name'],
    ['name. . ', 'name'],
    ['name.txt   ', 'name.txt'],
    ['name.txt...', 'name.txt'],
    [`name.txt${NO_BREAK_SPACE}`, 'name.txt'],
    ['setup.exe.', 'setup.exe'],
    // Half of a pair cannot be written to disk.
    [`a${HIGH_SURROGATE}b.txt`, 'a_b.txt'],
    [`a${LOW_SURROGATE}b.txt`, 'a_b.txt'],
    [`a${HIGH_SURROGATE}${LOW_SURROGATE}b.txt`, 'a😀b.txt'],
  ])('makes %j into %j', (suggested, expected) => {
    expect(safeFileName(suggested)).toBe(expected);
    expectSafe(expected);
  });

  it.each(BIDI_CONTROLS)('removes the bidirectional control U+%s', (code) => {
    expect(safeFileName(`a${char(code)}b.txt`)).toBe('ab.txt');
    expect(safeFileName(`${char(code)}a.txt${char(code)}`)).toBe('a.txt');
  });

  it.each([
    'CON',
    'con',
    'Con',
    'PRN',
    'AUX',
    'NUL',
    'COM1',
    'com5',
    'COM9',
    'LPT1',
    'lpt9',
    'COM¹',
    'COM²',
    'com³',
    'LPT¹',
    'LPT²',
    'LPT³',
    'CONIN$',
    'conout$',
    'NUL.txt',
    'nul.tar.gz',
    'con.',
    'Aux.h',
    'COM1.log',
    'lpt2.2026.txt',
    'aux .txt',
    'nul  .tar',
    'desktop.ini',
    'Desktop.INI',
    'thumbs.db',
    'Thumbs.db',
  ])('puts "_" before %j, which Windows reserves', (name) => {
    const expected = `_${name.replace(/\.$/, '')}`;
    expect(safeFileName(name)).toBe(expected);
    expectSafe(expected);
  });

  it.each(WINDOWS_DEVICES)(
    'does not make the device %s, with an extension or without',
    (device) => {
      expect(safeFileName(device)).toBe(`_${device}`);
      expect(safeFileName(device.toLowerCase())).toBe(`_${device.toLowerCase()}`);
      expect(safeFileName(`${device}.txt`)).toBe(`_${device}.txt`);
      expect(safeFileName(`..\\${device}.tar.gz `)).toBe(`_${device}.tar.gz`);
    },
  );

  it.each([
    'CONSOLE',
    'CON1',
    'conin',
    'COM10',
    'COM0',
    'LPT0',
    'COM',
    'LPT',
    'COM1x',
    'COMA',
    'NULL.txt',
    'xNUL',
    'aux2.txt',
    'my.con',
    'archive.nul',
    'a.COM1',
    'desktop.ini.bak',
    'my desktop.ini',
    'thumbs.db.txt',
    'CON-1',
    'con_',
  ])('leaves %j, which is not reserved', (name) => {
    expect(safeFileName(name)).toBe(name);
    expectSafe(name);
  });

  it.each([
    // the safe name, what was suggested
    ['_CON', 'CON.'],
    ['_CON', '..\\CON'],
    ['_aux', '  aux'],
    ['_nul', `nul${NUL}`],
    ['_con', `${RIGHT_TO_LEFT_OVERRIDE}con`],
    ['con_', 'con:'],
    ['c_on', 'c:on'],
    ['_nul', '/dev/nul'],
    // Cut to fit, these would be left as a device name.
    ['_com1', `com1${' '.repeat(300)}x`],
    ['_nul.txt', `nul${' '.repeat(300)}.txt`],
    ['_AUX.a', `AUX${'.'.repeat(300)}a`],
    ['_AUX', `AUX${'.'.repeat(300)}`],
  ])('%#: gives %j, never a device name', (expected, suggested) => {
    expect(safeFileName(suggested)).toBe(expected);
    expectSafe(expected);
  });

  it('writes the name in NFC', () => {
    const composed = 'café.txt';
    expect(composed).toHaveLength(8);
    expect(safeFileName(`cafe${COMBINING_ACUTE}.txt`)).toBe(composed);
    // A letter and an accent that only meet once a mark between them is gone.
    expect(safeFileName(`cafe${RIGHT_TO_LEFT_OVERRIDE}${COMBINING_ACUTE}.txt`)).toBe(composed);
    expect(safeFileName(`${'e'.repeat(3)}${COMBINING_ACUTE}`)).toBe('eeé');
  });

  describe('a name that is too long', () => {
    it.each([
      // suggested, stem kept, extension kept
      [`${'a'.repeat(300)}.txt`, 'a'.repeat(251), '.txt'],
      [`${'a'.repeat(252)}.txt`, 'a'.repeat(251), '.txt'],
      [`${'a'.repeat(250)}.tar.gz`, 'a'.repeat(248), '.tar.gz'],
      ['a'.repeat(300), 'a'.repeat(255), ''],
      [`${'é'.repeat(200)}.pdf`, 'é'.repeat(125), '.pdf'],
      [`${'語'.repeat(100)}.txt`, '語'.repeat(83), '.txt'],
      [`${'😀'.repeat(100)}.png`, '😀'.repeat(62), '.png'],
      [`${'a'.repeat(249)}😀.txt`, 'a'.repeat(249), '.txt'],
      // The cut does not leave dots or spaces before the extension.
      [`${'a'.repeat(240)}${' '.repeat(40)}.txt`, 'a'.repeat(240), '.txt'],
      [`${'a'.repeat(240)}${'.'.repeat(40)}b.txt`, 'a'.repeat(240), '.txt'],
      // What follows the last dot is no extension when it is this long: the end is cut.
      [`a.${'b'.repeat(300)}`, `a.${'b'.repeat(253)}`, ''],
      [`${'a'.repeat(300)}. not an extension`, 'a'.repeat(255), ''],
    ])('%#: keeps the extension and cuts the rest to 255 bytes', (suggested, stem, extension) => {
      const name = safeFileName(suggested);
      expect(name).toBe(`${stem}${extension}`);
      expectSafe(name);
    });

    it.each([
      `${'a'.repeat(251)}.txt`,
      'a'.repeat(255),
      `${'é'.repeat(125)}.pdf`,
      `${'😀'.repeat(63)}.md`,
    ])('%#: leaves a name of 255 bytes or fewer alone', (name) => {
      expect(bytes(name)).toBeLessThanOrEqual(255);
      expect(bytes(name)).toBeGreaterThan(250);
      expect(safeFileName(name)).toBe(name);
    });
  });

  describe('when nothing usable is left', () => {
    it.each([
      '',
      ' ',
      '.',
      '..',
      '...',
      '. .',
      '/',
      '\\',
      '////',
      '../..',
      `${NUL}${BELL}`,
      '\t\n',
      `${RIGHT_TO_LEFT_OVERRIDE}`,
    ])('calls %j "download"', (suggested) => {
      expect(safeFileName(suggested)).toBe('download');
    });

    it.each([
      ['', 'page.html', 'page.html'],
      ['///', 'index', 'index'],
      ['..', 'tides.example', 'tides.example'],
      // The fallback is made safe in the same way.
      ['', '../CON', '_CON'],
      ['', 'a/b?.txt ', 'b_.txt'],
      ['', '.hidden', 'hidden'],
      ['', `${'a'.repeat(300)}.txt`, `${'a'.repeat(251)}.txt`],
      // And when it is no name either, the name is "download".
      ['', '', 'download'],
      ['...', '..', 'download'],
      [' ', '/', 'download'],
    ])('falls back from %j to %j: %j', (suggested, fallback, expected) => {
      expect(safeFileName(suggested, fallback)).toBe(expected);
      expectSafe(expected);
    });

    it('does not use the fallback when the name is usable', () => {
      expect(safeFileName('report.pdf', 'page.html')).toBe('report.pdf');
      expect(safeFileName('?', 'page.html')).toBe('_');
    });
  });

  it('keeps every promise for any text at all', () => {
    const pieces = [
      ...['a', 'B', '7', '.', ' ', '/', '\\', ':', '*', '?', '"', '<', '>', '|', '_', '-'],
      ...[NUL, '\t', '\n', DELETE, NEXT_LINE, LINE_SEPARATOR, NO_BREAK_SPACE, IDEOGRAPHIC_SPACE],
      ...[
        RIGHT_TO_LEFT_OVERRIDE,
        LEFT_TO_RIGHT_MARK,
        COMBINING_ACUTE,
        HIGH_SURROGATE,
        LOW_SURROGATE,
      ],
      ...['con', 'NUL', 'com1', 'LPT¹', 'aux ', 'desktop.ini', 'thumbs.db'],
      ...['é', 'e', '語', '😀', '.exe', '.tar.gz', '.txt', '..', 'x'.repeat(90), '😀'.repeat(30)],
    ];
    let seed = 7;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    for (let run = 0; run < 3000; run += 1) {
      const text = Array.from(
        { length: 1 + (next() % 9) },
        () => pieces[next() % pieces.length],
      ).join('');
      expectSafe(safeFileName(text));
      expectSafe(safeFileName('', text));
    }
  });
});

describe('uniqueFileName', () => {
  /** The first free name in a folder that holds `existing`. */
  const freeIn = (name: string, existing: readonly string[]): string =>
    uniqueFileName(name, (candidate) => existing.includes(candidate));

  it('leaves a free name as it is, and asks about it once', () => {
    const asked: string[] = [];
    const name = uniqueFileName('report.txt', (candidate) => {
      asked.push(candidate);
      return false;
    });
    expect(name).toBe('report.txt');
    expect(asked).toEqual(['report.txt']);
  });

  it('numbers the name before its extension, and takes the first free number', () => {
    const asked: string[] = [];
    const existing = ['report.txt', 'report (1).txt', 'report (2).txt'];
    const name = uniqueFileName('report.txt', (candidate) => {
      asked.push(candidate);
      return existing.includes(candidate);
    });
    expect(name).toBe('report (3).txt');
    expect(asked).toEqual(['report.txt', 'report (1).txt', 'report (2).txt', 'report (3).txt']);
  });

  it.each([
    ['report.txt', ['report.txt'], 'report (1).txt'],
    ['report.txt', ['report.txt', 'report (2).txt'], 'report (1).txt'],
    ['report.txt', ['report.txt', 'report (1).txt'], 'report (2).txt'],
    ['report.txt', ['report (1).txt'], 'report.txt'],
    ['report (1).txt', ['report (1).txt'], 'report (1) (1).txt'],
    ['Annual Report.final.PDF', ['Annual Report.final.PDF'], 'Annual Report.final (1).PDF'],
    ['v1.2.3.zip', ['v1.2.3.zip'], 'v1.2.3 (1).zip'],
    ['a.b.c', ['a.b.c'], 'a.b (1).c'],
    ['song.mp3', ['song.mp3'], 'song (1).mp3'],
    ['notes.c++', ['notes.c++'], 'notes (1).c++'],
    ['報告.文書', ['報告.文書'], '報告 (1).文書'],
    // A compound extension stays in one piece.
    ['archive.tar.gz', ['archive.tar.gz'], 'archive (1).tar.gz'],
    ['archive.tar.gz', ['archive.tar.gz', 'archive (1).tar.gz'], 'archive (2).tar.gz'],
    ['ARCHIVE.TAR.GZ', ['ARCHIVE.TAR.GZ'], 'ARCHIVE (1).TAR.GZ'],
    ['data.csv.gz', ['data.csv.gz'], 'data (1).csv.gz'],
    ['dump.sql.bz2', ['dump.sql.bz2'], 'dump (1).sql.bz2'],
    ['logs.tar.xz', ['logs.tar.xz'], 'logs (1).tar.xz'],
    ['logs.tar.zst', ['logs.tar.zst'], 'logs (1).tar.zst'],
    ['logs.tar.Z', ['logs.tar.Z'], 'logs (1).tar.Z'],
    ['logs.tar.lz4', ['logs.tar.lz4'], 'logs (1).tar.lz4'],
    ['page.html.br', ['page.html.br'], 'page (1).html.br'],
    ['v1.2.tar.gz', ['v1.2.tar.gz'], 'v1.2 (1).tar.gz'],
    // Only what was compressed has an extension of its own before `.gz`: a number or a date is part of the name.
    ['backup.2026.gz', ['backup.2026.gz'], 'backup.2026 (1).gz'],
    ['backup.2026-12-07.gz', ['backup.2026-12-07.gz'], 'backup.2026-12-07 (1).gz'],
    ['photo.final.jpg', ['photo.final.jpg'], 'photo.final (1).jpg'],
    ['file.gz', ['file.gz'], 'file (1).gz'],
    ['.tar.gz', ['.tar.gz'], '.tar (1).gz'],
    // No extension: the number goes at the end.
    ['README', ['README'], 'README (1)'],
    ['.bashrc', ['.bashrc'], '.bashrc (1)'],
    ['name.', ['name.'], 'name. (1)'],
    ['Mr. Smith notes', ['Mr. Smith notes'], 'Mr. Smith notes (1)'],
    [
      'a.thisistoolongforanextension',
      ['a.thisistoolongforanextension'],
      'a.thisistoolongforanextension (1)',
    ],
    ['', [''], ' (1)'],
  ])('%j in a folder with %j: %j', (name, existing, expected) => {
    expect(freeIn(name, existing)).toBe(expected);
  });

  it('keeps counting past the first numbers', () => {
    const existing = [
      'report.txt',
      ...Array.from({ length: 120 }, (_, index) => `report (${index + 1}).txt`),
    ];
    expect(freeIn('report.txt', existing)).toBe('report (121).txt');
  });

  it.each([
    [`${'a'.repeat(251)}.txt`, `${'a'.repeat(247)} (1).txt`],
    ['a'.repeat(255), `${'a'.repeat(251)} (1)`],
    [`${'a'.repeat(248)}.tar.gz`, `${'a'.repeat(244)} (1).tar.gz`],
    [`${'😀'.repeat(62)}.png`, `${'😀'.repeat(61)} (1).png`],
    [`${'é'.repeat(125)}.pdf`, `${'é'.repeat(123)} (1).pdf`],
  ])('%#: cuts a long name to make room for the number', (name, expected) => {
    const numbered = freeIn(name, [name]);
    expect(numbered).toBe(expected);
    expect(bytes(numbered)).toBeLessThanOrEqual(255);
  });

  it('makes room for longer numbers as well', () => {
    const name = `${'a'.repeat(251)}.txt`;
    const taken = (candidate: string): boolean => !candidate.endsWith(' (1000).txt');
    const numbered = uniqueFileName(name, taken);
    expect(numbered).toBe(`${'a'.repeat(244)} (1000).txt`);
    expect(bytes(numbered)).toBe(255);
  });

  it('gives up with a RangeError when every name is taken', () => {
    let asked = 0;
    expect(() =>
      uniqueFileName('report.txt', () => {
        asked += 1;
        return true;
      }),
    ).toThrow(RangeError);
    expect(asked).toBe(10_001);
  });
});

describe('isRiskyFileType', () => {
  it.each([
    'setup.exe',
    'SETUP.EXE',
    'Setup.Exe',
    'photo.jpg.exe',
    'invoice.pdf.scr',
    'run.bat',
    'run.cmd',
    'script.ps1',
    'script.vbs',
    'script.js',
    'script.jse',
    'script.wsf',
    'page.hta',
    'app.jar',
    'app.jnlp',
    'installer.msi',
    'installer.msix',
    'tool.com',
    'saver.scr',
    'panel.cpl',
    'shortcut.lnk',
    'link.url',
    'settings.reg',
    'help.chm',
    'x.settingcontent-ms',
    'x.appref-ms',
    'x.application',
    'Installer.dmg',
    'Installer.pkg',
    'Thing.app',
    'run.command',
    'script.scpt',
    'install.sh',
    'install.bash',
    'launcher.desktop',
    'Tool.AppImage',
    'tool.deb',
    'tool.rpm',
    'tool.run',
    'script.py',
    'script.pyw',
    'script.pl',
    'script.rb',
    'report.docm',
    'sheet.xlsm',
    'sheet.xlsb',
    'addin.xll',
    'slides.pptm',
    'data.accdb',
    'disc.iso',
    'disc.img',
    'disk.vhdx',
    'disk.sparseimage',
    'disc.cdr',
    'disc.toast',
    // What opens an address, a connection or a search, not a program of its own.
    'Bank.webloc',
    'server.ftploc',
    'share.afploc',
    'write.mailloc',
    'office.rdp',
    'documents.library-ms',
    'invoices.search-ms',
    'invoices.searchconnector-ms',
    'winter.theme',
    'winter.themepack',
    'winter.deskthemepack',
    'rates.iqy',
    'rates.slk',
    // What changes the system, or what runs on it, without being a program.
    'wifi.mobileconfig',
    'Tidy up.shortcut',
    'Tidy up.wflow',
    'Xcode.xip',
    'kiosk.ppkg',
    'update.msu',
    'fix.diagcfg',
    'fix.diagpkg',
    'viewer.xbap',
    'addin.vsto',
    'x.appcontent-ms',
    'apps.flatpakrepo',
    'install.tcsh',
    'tools.accda',
    'tools.mda',
    'wizard.mdz',
    '.exe',
    // Windows drops dots and spaces from the end of a name.
    'setup.exe.',
    'setup.exe ',
    'setup.exe . .',
    `setup.exe${NO_BREAK_SPACE}`,
    'C:\\Users\\someone\\Downloads\\setup.exe',
    '/home/someone/Downloads/install.sh',
  ])('warns about %j', (name) => {
    expect(isRiskyFileType(name)).toBe(true);
  });

  it.each([
    'report.pdf',
    'photo.jpg',
    'photo.PNG',
    'page.html',
    'drawing.svg',
    'archive.zip',
    'archive.tar.gz',
    'archive.7z',
    'notes.txt',
    'data.json',
    'data.csv',
    'movie.mp4',
    'song.mp3',
    'letter.docx',
    'sheet.xlsx',
    'slides.pptx',
    'font.woff2',
    // No extension, or one that only looks like a risky one.
    'exe',
    'README',
    'Makefile',
    '',
    '.',
    '...',
    'setup.exe.txt',
    'exe.png',
    'setup.exe1',
    'setup.ex',
    'setup.exe_',
    'setup.exe-old',
    'setup exe',
    'office.rdpx',
    'documents.library',
    'winter.themes',
    'Bank.web',
    'folder.exe/readme.txt',
    'folder.app\\notes.txt',
    'x.apk',
  ])('does not warn about %j', (name) => {
    expect(isRiskyFileType(name)).toBe(false);
  });

  it('agrees with itself whatever the case', () => {
    for (const name of ['a.Exe', 'a.MSI', 'a.Js', 'a.DMG', 'a.AppImage', 'a.SettingContent-ms']) {
      expect(isRiskyFileType(name)).toBe(true);
      expect(isRiskyFileType(name.toUpperCase())).toBe(true);
      expect(isRiskyFileType(name.toLowerCase())).toBe(true);
    }
  });
});
