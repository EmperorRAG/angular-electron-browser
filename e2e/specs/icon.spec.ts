import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, test } from '../support/app';

const ROOT = path.resolve(__dirname, '../..');
/** The path of Electron's program, which is what the `electron` package gives to Node. */
const ELECTRON = createRequire(__filename)('electron') as unknown as string;

/**
 * What the smoke start prints, start to quit. The app is started as the packaging check starts a package, not
 * through Playwright: Playwright reads the app's output itself, and a line printed before a test listens
 * would be lost to the test.
 */
function smokeStart(profile: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const app = spawn(ELECTRON, ['--disable-audio-output', ROOT], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        ...process.env,
        ORIEL_SMOKE: '1',
        // The engine that answers by rule: this test is not about the model.
        ORIEL_AI_ENGINE: 'scripted',
        ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
        ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      },
    });
    let output = '';
    app.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    app.on('error', reject);
    app.on('close', () => resolve(output.split(/\r?\n/)));
  });
}

// The system has Oriel's icon wherever a package can carry it. An unpackaged Oriel runs in Electron's own
// program, so it shows the icon itself: the Dock on a Mac, every window on Windows and on Linux. That it read
// the file from where the build puts it is what its smoke start says.
test('an unpackaged Oriel reads the icon it shows from the build', async ({ profile }) => {
  const lines = await smokeStart(profile);
  expect(lines).toContain('oriel:smoke:ok');
  const icon = lines.find((line) => line.startsWith('oriel:smoke:icon '));
  if (process.platform === 'darwin') {
    expect(icon).toBe('oriel:smoke:icon dock 512x512');
  } else if (process.platform === 'linux') {
    expect(icon).toBe('oriel:smoke:icon window 512x512');
  } else {
    // Windows reads an .ico file at the size it wants: which one is its own business, as long as it is one.
    expect(icon).toMatch(/^oriel:smoke:icon window [1-9]\d*x[1-9]\d*$/);
  }
});
