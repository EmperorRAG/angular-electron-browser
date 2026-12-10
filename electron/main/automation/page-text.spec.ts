// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { AUTOMATION_LIMITS } from './automation';
import { pageTextScript, readPageText } from './page-text';

/** The script's value on a page, as `executeJavaScript` hands it over: plain data, in main's own realm. */
function run(body: string, maxChars: number, title = 'A page'): unknown {
  history.replaceState(null, '', '/path?q=1');
  document.title = title;
  document.body.innerHTML = body;
  const value = (window as Window & { eval(code: string): unknown }).eval(pageTextScript(maxChars));
  return JSON.parse(JSON.stringify(value));
}

describe('pageTextScript', () => {
  it('makes a script for 1 and for 60,000, the number its only variable part', () => {
    const one = pageTextScript(1);
    const most = pageTextScript(AUTOMATION_LIMITS.pageText);
    expect(one).toContain('const max = 1;');
    expect(most).toContain('const max = 60000;');
    expect(one.replace('const max = 1;', '')).toBe(most.replace('const max = 60000;', ''));
    expect(one.startsWith('(() => {')).toBe(true);
    expect(one.endsWith('})()')).toBe(true);
  });

  it('throws for anything but an integer from 1 to 60,000', () => {
    for (const bad of [
      0,
      60_001,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -3,
      '100',
      '1; alert(1)',
    ]) {
      expect(() => pageTextScript(bad as number), String(bad)).toThrow(RangeError);
    }
  });

  it('reads the main element first', () => {
    expect(
      run(
        '<nav>Menu</nav><article>Story</article><main>The main text</main><footer>End</footer>',
        1_000,
      ),
    ).toEqual({
      title: 'A page',
      url: 'http://localhost:3000/path?q=1',
      text: 'The main text',
      truncated: false,
    });
  });

  it('reads an article when there is no main', () => {
    expect(run('<nav>Menu</nav><article>Story</article>', 1_000)).toMatchObject({ text: 'Story' });
  });

  it('reads [role=main] when there is neither', () => {
    expect(run('<nav>Menu</nav><div role="main">Role main</div>', 1_000)).toMatchObject({
      text: 'Role main',
    });
  });

  it('reads the body when there is none of them', () => {
    expect(run('<p>One</p><p>Two</p>', 1_000)).toMatchObject({ text: 'OneTwo', truncated: false });
  });

  it('cuts the text and says so', () => {
    const value = run(`<main>${'abcdefghij'.repeat(10)}</main>`, 25);
    expect(value).toEqual({
      title: 'A page',
      url: 'http://localhost:3000/path?q=1',
      text: 'abcdefghijabcdefghijabcde',
      truncated: true,
    });
    expect(readPageText(value, 25)).toEqual(value);
  });

  it('cuts a long title, and passes its own guard', () => {
    const value = run('<main>x</main>', 10, 't'.repeat(1_500));
    expect(readPageText(value, 10)?.title).toHaveLength(1_000);
  });
});

describe('readPageText', () => {
  const good = { title: 'T', url: 'https://example.test/', text: 'Hello', truncated: false };

  it('takes the exact shape', () => {
    expect(readPageText(good, 10)).toEqual(good);
    expect(readPageText({ ...good, text: '' }, 1)).toEqual({ ...good, text: '' });
  });

  it('refuses an extra key, a missing key, a long title and a non-string text', () => {
    expect(readPageText({ ...good, extra: 1 }, 10)).toBeNull();
    const { truncated: _, ...missing } = good;
    expect(readPageText(missing, 10)).toBeNull();
    expect(readPageText({ ...good, title: 'x'.repeat(1_001) }, 10)).toBeNull();
    expect(readPageText({ ...good, url: 'x'.repeat(2_049) }, 10)).toBeNull();
    expect(readPageText({ ...good, text: 5 }, 10)).toBeNull();
    expect(readPageText({ ...good, text: 'x'.repeat(11) }, 10)).toBeNull();
    expect(readPageText({ ...good, truncated: 'no' }, 10)).toBeNull();
    for (const value of [null, 'text', [good], 7]) {
      expect(readPageText(value, 10)).toBeNull();
    }
  });
});
