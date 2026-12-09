import { describe, expect, it } from 'vitest';
import { SCRIPTED_ENGINE_ARGUMENT } from '../../ai-host/protocol';
import { hostStart, type HostStartFacts } from './host-options';

/** What a browser might have been started with: nothing of it is the host's business. */
const SECRETS = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/Users/person',
  USER: 'person',
  SHELL: '/bin/zsh',
  GITHUB_TOKEN: 'ghp_not-a-real-token',
  NPM_TOKEN: 'npm_not-a-real-token',
  AWS_SECRET_ACCESS_KEY: 'not-a-real-key',
  HTTPS_PROXY: 'http://person:password@proxy.example:8080',
  NODE_OPTIONS: '--require /tmp/first.js',
  ELECTRON_RUN_AS_NODE: '1',
  LD_PRELOAD: '/tmp/first.so',
  LD_LIBRARY_PATH: '/tmp/libraries',
  DYLD_INSERT_LIBRARIES: '/tmp/first.dylib',
  DYLD_LIBRARY_PATH: '/tmp/libraries',
  ORIEL_E2E: '1',
  ORIEL_AI_ENGINE: 'scripted',
  ORIEL_USER_DATA_DIR: '/tmp/profile',
  LLAMA_LOG_FILE: '/tmp/llama.log',
  GGML_METAL_PATH_RESOURCES: '/tmp/shaders',
};

const facts = (over: Partial<HostStartFacts> = {}): HostStartFacts => ({
  platform: 'linux',
  environment: {},
  program: '/opt/Oriel/oriel',
  scripted: false,
  ...over,
});

describe('hostStart', () => {
  describe('the environment', () => {
    it.each(['linux', 'darwin'])(
      'is the folder for temporary files and the mark of the host on %s, and nothing else',
      (platform) => {
        const { options } = hostStart(
          facts({ platform, environment: { ...SECRETS, TMPDIR: '/var/tmp/person' } }),
        );
        expect(options.env).toEqual({ ORIEL_AI_HOST: '1', TMPDIR: '/var/tmp/person' });
      },
    );

    it('is what Windows cannot do without, the folders for temporary files and the mark of the host on Windows', () => {
      const { options } = hostStart(
        facts({
          platform: 'win32',
          program: 'C:\\Program Files\\Oriel\\Oriel.exe',
          environment: {
            ...SECRETS,
            SystemRoot: 'C:\\Windows',
            windir: 'C:\\Windows',
            TEMP: 'C:\\Users\\person\\AppData\\Local\\Temp',
            TMP: 'C:\\Users\\person\\AppData\\Local\\Temp',
            TMPDIR: 'C:\\elsewhere',
            USERPROFILE: 'C:\\Users\\person',
            APPDATA: 'C:\\Users\\person\\AppData\\Roaming',
            Path: 'C:\\Windows\\system32;C:\\tools',
          },
        }),
      );
      expect(options.env).toEqual({
        ORIEL_AI_HOST: '1',
        SystemRoot: 'C:\\Windows',
        windir: 'C:\\Windows',
        TEMP: 'C:\\Users\\person\\AppData\\Local\\Temp',
        TMP: 'C:\\Users\\person\\AppData\\Local\\Temp',
      });
    });

    it('does not give Windows’ variables to another system, or another system’s to Windows', () => {
      const environment = { SystemRoot: 'C:\\Windows', TEMP: 'C:\\Temp', TMPDIR: '/var/tmp' };
      expect(hostStart(facts({ platform: 'linux', environment })).options.env).toEqual({
        ORIEL_AI_HOST: '1',
        TMPDIR: '/var/tmp',
      });
      expect(hostStart(facts({ platform: 'win32', environment })).options.env).toEqual({
        ORIEL_AI_HOST: '1',
        SystemRoot: 'C:\\Windows',
        TEMP: 'C:\\Temp',
      });
    });

    it.each(['linux', 'darwin', 'win32'])(
      'is never empty on %s: Electron gives a process with an empty one the browser’s whole one',
      (platform) => {
        const { options } = hostStart(facts({ platform, environment: {} }));
        expect(options.env).toEqual({ ORIEL_AI_HOST: '1' });
        expect(hostStart(facts({ platform, environment: SECRETS })).options.env).toEqual({
          ORIEL_AI_HOST: '1',
        });
      },
    );

    it('leaves a variable that is not set out, and keeps one that is set to nothing', () => {
      expect(
        hostStart(facts({ environment: { TMPDIR: undefined } })).options.env,
      ).not.toHaveProperty('TMPDIR');
      expect(hostStart(facts({ environment: { TMPDIR: '' } })).options.env).toEqual({
        ORIEL_AI_HOST: '1',
        TMPDIR: '',
      });
    });

    it('cannot be told that it is not the host’s', () => {
      const { options } = hostStart(facts({ environment: { ORIEL_AI_HOST: '0', TMPDIR: '/t' } }));
      expect(options.env['ORIEL_AI_HOST']).toBe('1');
    });

    it('is a new object each time, and leaves the browser’s environment as it was', () => {
      const environment = { ...SECRETS, TMPDIR: '/var/tmp' };
      const before = JSON.stringify(environment);
      const first = hostStart(facts({ environment })).options.env;
      first['ADDED'] = 'later';
      expect(hostStart(facts({ environment })).options.env).not.toHaveProperty('ADDED');
      expect(JSON.stringify(environment)).toBe(before);
    });
  });

  describe('the working folder', () => {
    it('is the folder of the browser’s own program, wherever the browser was started from', () => {
      expect(
        hostStart(
          facts({ platform: 'darwin', program: '/Applications/Oriel.app/Contents/MacOS/Oriel' }),
        ).options.cwd,
      ).toBe('/Applications/Oriel.app/Contents/MacOS');
      expect(hostStart(facts({ platform: 'linux', program: '/opt/Oriel/oriel' })).options.cwd).toBe(
        '/opt/Oriel',
      );
    });

    it('reads a Windows path as Windows does, on whatever system the test runs', () => {
      expect(
        hostStart(facts({ platform: 'win32', program: 'C:\\Program Files\\Oriel\\Oriel.exe' }))
          .options.cwd,
      ).toBe('C:\\Program Files\\Oriel');
      // A folder of downloads is where the browser may have been started from, and never where the host works.
      expect(
        hostStart(
          facts({
            platform: 'win32',
            program: 'C:\\Users\\person\\AppData\\Local\\Programs\\Oriel\\Oriel.exe',
            environment: { PWD: 'C:\\Users\\person\\Downloads' },
          }),
        ).options.cwd,
      ).toBe('C:\\Users\\person\\AppData\\Local\\Programs\\Oriel');
    });
  });

  it('gives the host nowhere to print: not what it reads, not what it writes, not its errors', () => {
    for (const platform of ['linux', 'darwin', 'win32']) {
      expect(hostStart(facts({ platform })).options.stdio).toEqual(['ignore', 'ignore', 'ignore']);
    }
  });

  it('names the process, for the system’s list of what runs', () => {
    expect(hostStart(facts()).options.serviceName).toBe('Oriel AI');
  });

  it('asks for the engine that answers by rule only when it is told to', () => {
    expect(hostStart(facts()).args).toEqual([]);
    expect(hostStart(facts({ scripted: true })).args).toEqual([SCRIPTED_ENGINE_ARGUMENT]);
    // The browser's environment does not decide it: an unpackaged Oriel reads that, and says so here.
    expect(hostStart(facts({ environment: { ORIEL_AI_ENGINE: 'scripted' } })).args).toEqual([]);
  });

  it('has the host answer to macOS for itself: what the person allowed Oriel is not the host’s to use', () => {
    expect(hostStart(facts({ platform: 'darwin' })).options.disclaim).toBe(true);
    // Whatever the browser was started with says nothing about it.
    expect(
      hostStart(facts({ platform: 'darwin', environment: SECRETS, scripted: true })).options
        .disclaim,
    ).toBe(true);
  });

  it.each(['linux', 'win32'])(
    'does not name that option on %s, where Electron has none',
    (platform) => {
      expect(hostStart(facts({ platform })).options).not.toHaveProperty('disclaim');
    },
  );

  it('gives Electron exactly these options, and no other', () => {
    const base = ['cwd', 'env', 'serviceName', 'stdio'];
    expect(Object.keys(hostStart(facts({ platform: 'linux' })).options).sort()).toEqual(base);
    expect(Object.keys(hostStart(facts({ platform: 'win32' })).options).sort()).toEqual(base);
    expect(Object.keys(hostStart(facts({ platform: 'darwin' })).options).sort()).toEqual([
      'cwd',
      'disclaim',
      'env',
      'serviceName',
      'stdio',
    ]);
  });
});
