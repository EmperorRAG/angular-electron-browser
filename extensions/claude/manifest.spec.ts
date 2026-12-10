import { describe, expect, it } from 'vitest';
import written from './manifest.json';

const manifest: Readonly<Record<string, unknown>> = written;

describe("Claude's manifest", () => {
  it("holds exactly A.3's keys", () => {
    expect(Reflect.ownKeys(manifest).sort()).toEqual(
      [
        'action',
        'author',
        'background',
        'commands',
        'description',
        'files',
        'id',
        'name',
        'oriel',
        'permissions',
        'version',
      ].sort(),
    );
  });

  it('is the built-in claude, named Claude, by Oriel', () => {
    expect(manifest['oriel']).toBe(1);
    expect(manifest['id']).toBe('claude');
    expect(manifest['name']).toBe('Claude');
    expect(manifest['author']).toBe('Oriel');
    expect(manifest['version']).toMatch(/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/);
  });

  it("says Appendix C's description to the letter", () => {
    expect(manifest['description']).toBe(
      'Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic.',
    );
  });

  it('asks exactly the three permissions, and ships one file', () => {
    expect(manifest['permissions']).toEqual(['automation', 'interface', 'endpoint']);
    expect(manifest['files']).toEqual(['background.js']);
    expect(manifest['background']).toBe('background.js');
    expect(manifest['action']).toEqual({ title: 'Claude', icon: 'neurology' });
    expect(manifest['commands']).toEqual([]);
  });

  it('names no logo and no Anthropic in a name', () => {
    expect(JSON.stringify(manifest['name'])).not.toMatch(/anthropic/i);
    expect(JSON.stringify(manifest['action'])).not.toMatch(/anthropic|logo/i);
  });
});
