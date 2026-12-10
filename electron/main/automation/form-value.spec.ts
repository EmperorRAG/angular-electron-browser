// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { AUTOMATION_LIMITS } from './automation';
import type { ProtocolDoor, UiMethod } from './doors';
import { FORM_VALUE_FUNCTION, readFormAnswer, setFormValue } from './form-value';
import type { RefEntry } from './refs';

/**
 * A fresh jsdom window (an iframe's, with globals of its own), the function made from its source text there
 * alone (so it can name nothing of this module), and a way to run it on an element as `Runtime.callFunctionOn`
 * would, its answer as plain data.
 */
function fresh(body: string) {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const window = frame.contentWindow as Window & { eval(code: string): unknown };
  window.document.body.innerHTML = body;
  const fn = window.eval(`(${FORM_VALUE_FUNCTION})`) as (this: unknown, value: unknown) => unknown;
  const events: string[] = [];
  for (const kind of ['input', 'change', 'click']) {
    window.document.addEventListener(kind, (event: Event) => {
      const target = event.target as Element;
      events.push(`${kind}:${target.id}${event.composed ? ':composed' : ''}`);
    });
  }
  const element = (id: string): Element => {
    const found = window.document.getElementById(id);
    if (found === null) {
      throw new Error(`no #${id}`);
    }
    return found;
  };
  const run = (id: string, value: unknown): unknown => {
    const answer = fn.call(element(id), value);
    return readFormAnswer(JSON.parse(JSON.stringify(answer)));
  };
  return { window, element, run, events };
}

describe('FORM_VALUE_FUNCTION in a fresh window', () => {
  it('is one function whose source names nothing outside its body', () => {
    expect(FORM_VALUE_FUNCTION.startsWith('function (value) {')).toBe(true);
    expect(FORM_VALUE_FUNCTION).toContain(`const most = ${AUTOMATION_LIMITS.text};`);
  });

  it('sets a text input through the prototype setter, with input and change after it', () => {
    const page = fresh('<input id="email" type="email">');
    // A page's own setter on the element is passed by.
    Object.defineProperty(page.element('email'), 'value', {
      configurable: true,
      get: () => 'bent',
      set: () => undefined,
    });
    expect(page.run('email', 'a@b.example')).toEqual({ ok: true, value: 'bent' });
    delete (page.element('email') as unknown as Record<string, unknown>)['value'];
    expect((page.element('email') as HTMLInputElement).value).toBe('a@b.example');
    expect(page.events).toEqual(['input:email:composed', 'change:email']);
  });

  it('sets a text input and reads it back', () => {
    const page = fresh('<input id="q">');
    expect(page.run('q', 'cats')).toEqual({ ok: true, value: 'cats' });
    expect(page.events).toEqual(['input:q:composed', 'change:q']);
  });

  it('sets a text area', () => {
    const page = fresh('<textarea id="note">old</textarea>');
    expect(page.run('note', 'line one\nline two')).toEqual({
      ok: true,
      value: 'line one\nline two',
    });
    expect(page.events).toEqual(['input:note:composed', 'change:note']);
  });

  it('takes a number given as a number', () => {
    const page = fresh('<input id="n" type="number">');
    expect(page.run('n', 42)).toEqual({ ok: true, value: '42' });
  });

  it('turns a checkbox on and off by a press, only when it differs', () => {
    // The press fires what a person's press fires (the browser's own click, input and change).
    const page = fresh('<input id="c" type="checkbox">');
    expect(page.run('c', true)).toEqual({ ok: true, value: true });
    expect(page.events).toEqual(['click:c:composed', 'input:c', 'change:c']);
    page.events.length = 0;
    expect(page.run('c', 'on')).toEqual({ ok: true, value: true });
    expect(page.events).toEqual([]);
    expect(page.run('c', false)).toEqual({ ok: true, value: false });
    expect(page.events).toEqual(['click:c:composed', 'input:c', 'change:c']);
    for (const truth of ['true', 1]) {
      page.events.length = 0;
      expect(page.run('c', truth)).toEqual({ ok: true, value: true });
      expect(page.run('c', 'off')).toEqual({ ok: true, value: false });
    }
  });

  it('checks a radio', () => {
    const page = fresh(
      '<input id="r1" type="radio" name="size" checked><input id="r2" type="radio" name="size">',
    );
    expect(page.run('r2', true)).toEqual({ ok: true, value: true });
    expect((page.element('r1') as HTMLInputElement).checked).toBe(false);
    expect(page.events).toContain('change:r2');
  });

  it('selects an option by its value, then by its text, and refuses one it does not have', () => {
    const page = fresh(
      '<select id="s"><option value="">Choose</option><option value="nl">  The Netherlands </option><option value="za">South Africa</option><option value="x" disabled>Closed</option></select>',
    );
    expect(page.run('s', 'za')).toEqual({ ok: true, value: 'za' });
    expect(page.events).toEqual(['input:s:composed', 'change:s']);
    expect(page.run('s', 'The Netherlands')).toEqual({ ok: true, value: 'nl' });
    page.events.length = 0;
    expect(page.run('s', 'Belgium')).toEqual({ ok: false, why: 'no-option' });
    expect(page.run('s', 'Closed')).toEqual({ ok: false, why: 'no-option' });
    expect((page.element('s') as HTMLSelectElement).value).toBe('nl');
    expect(page.events).toEqual([]);
  });

  it('refuses a file input untouched', () => {
    const page = fresh('<input id="f" type="file">');
    const before = page.element('f').outerHTML;
    expect(page.run('f', 'C:\\secret.txt')).toEqual({ ok: false, why: 'file' });
    expect(page.element('f').outerHTML).toBe(before);
    expect((page.element('f') as HTMLInputElement).value).toBe('');
    expect(page.events).toEqual([]);
    const disabled = fresh('<input id="f" type="FILE" disabled>');
    expect(disabled.run('f', 'x')).toEqual({ ok: false, why: 'file' });
  });

  it('refuses a disabled field and a read-only one', () => {
    const page = fresh(
      '<input id="d" disabled value="keep"><input id="ro" readonly value="keep"><textarea id="ta" readonly>keep</textarea><fieldset disabled><input id="inner" value="keep"></fieldset><select id="s" disabled><option>a</option></select><input id="c" type="checkbox" disabled>',
    );
    for (const id of ['d', 'ro', 'ta', 'inner', 's', 'c']) {
      expect(page.run(id, 'changed'), id).toEqual({ ok: false, why: 'disabled' });
    }
    expect((page.element('d') as HTMLInputElement).value).toBe('keep');
    expect((page.element('ro') as HTMLInputElement).value).toBe('keep');
    expect(page.events).toEqual([]);
  });

  it('sets the text of an editable element', () => {
    const page = fresh(
      '<div id="e" contenteditable="true">old <b>bold</b></div><div id="p" contenteditable>x</div>',
    );
    expect(page.run('e', 'new text')).toEqual({ ok: true, value: 'new text' });
    expect(page.element('e').innerHTML).toBe('new text');
    expect(page.events).toEqual(['input:e:composed']);
    expect(page.run('p', '<img src=x onerror=alert(1)>')).toEqual({
      ok: true,
      value: '<img src=x onerror=alert(1)>',
    });
    expect(page.element('p').children).toHaveLength(0);
  });

  it('answers not-a-field for anything else', () => {
    const page = fresh(
      '<span id="s">text</span><div id="d" contenteditable="false">x</div><input id="h" type="hidden"><input id="b" type="button">',
    );
    for (const id of ['s', 'd', 'h', 'b']) {
      expect(page.run(id, 'x'), id).toEqual({ ok: false, why: 'not-a-field' });
    }
  });

  it('cuts what it reads back to the limit', () => {
    const page = fresh('<textarea id="t"></textarea>');
    const answer = page.run('t', 'x'.repeat(AUTOMATION_LIMITS.text + 50));
    expect(answer).toEqual({ ok: true, value: 'x'.repeat(AUTOMATION_LIMITS.text) });
  });
});

describe('readFormAnswer', () => {
  it('takes the exact shapes', () => {
    expect(readFormAnswer({ ok: true, value: 'v' })).toEqual({ ok: true, value: 'v' });
    expect(readFormAnswer({ ok: true, value: false })).toEqual({ ok: true, value: false });
    for (const why of ['file', 'not-a-field', 'disabled', 'no-option']) {
      expect(readFormAnswer({ ok: false, why })).toEqual({ ok: false, why });
    }
    expect(readFormAnswer({ ok: true, value: 'x'.repeat(AUTOMATION_LIMITS.text) })).not.toBeNull();
  });

  it('refuses other shapes and a value over 10,000 characters', () => {
    for (const value of [
      null,
      'ok',
      [true, 'v'],
      { ok: true },
      { ok: true, value: 5 },
      { ok: true, value: null },
      { ok: true, value: 'v', extra: 1 },
      { ok: 'true', value: 'v' },
      { ok: false, why: 'other' },
      { ok: false, why: 'file', value: 'v' },
      { ok: false, value: 'v' },
      { ok: true, value: 'x'.repeat(AUTOMATION_LIMITS.text + 1) },
    ]) {
      expect(readFormAnswer(value), JSON.stringify(value)?.slice(0, 80)).toBeNull();
    }
  });
});

describe('setFormValue', () => {
  const entry: RefEntry = {
    ref: 4,
    view: 'page',
    document: 1,
    backendNodeId: 77,
    frameId: null,
    role: 'textbox',
    name: 'Email',
  };

  function door(answer: (method: string) => unknown) {
    const sent: { method: string; params: unknown; ms: number }[] = [];
    const protocol: ProtocolDoor<UiMethod> = {
      attach: () => 'attached',
      detach: () => undefined,
      attached: true,
      send(method, params, ms) {
        sent.push({ method, params, ms });
        try {
          return Promise.resolve(answer(method));
        } catch (error) {
          return Promise.reject(error);
        }
      },
      onEvent: () => () => undefined,
      onDetached: () => () => undefined,
    };
    return { protocol, sent };
  }

  const answers = (result: unknown) => (method: string) => {
    if (method === 'DOM.resolveNode') {
      return { object: { type: 'object', objectId: 'obj-77' } };
    }
    if (method === 'Runtime.callFunctionOn') {
      return result;
    }
    if (method === 'Runtime.releaseObject') {
      return {};
    }
    throw new Error(`unexpected ${method}`);
  };

  it('sends exactly the parameters of the plan and releases the object', async () => {
    const fake = door(
      answers({ result: { type: 'object', value: { ok: true, value: 'a@b.example' } } }),
    );
    await expect(setFormValue(fake.protocol, entry, 'a@b.example', 5_000)).resolves.toEqual({
      ok: true,
      value: 'a@b.example',
    });
    expect(fake.sent.map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'DOM.resolveNode', params: { backendNodeId: 77 } },
      {
        method: 'Runtime.callFunctionOn',
        params: {
          functionDeclaration: FORM_VALUE_FUNCTION,
          objectId: 'obj-77',
          arguments: [{ value: 'a@b.example' }],
          returnByValue: true,
          awaitPromise: false,
          silent: true,
        },
      },
      { method: 'Runtime.releaseObject', params: { objectId: 'obj-77' } },
    ]);
    for (const { ms } of fake.sent.slice(0, 2)) {
      expect(ms).toBeLessThanOrEqual(5_000);
    }
  });

  it('passes a number and a boolean as the argument', async () => {
    const fake = door(answers({ result: { type: 'object', value: { ok: true, value: true } } }));
    await setFormValue(fake.protocol, entry, true, 5_000);
    await setFormValue(fake.protocol, entry, 3, 5_000);
    const calls = fake.sent.filter((s) => s.method === 'Runtime.callFunctionOn');
    expect(calls.map((c) => (c.params as { arguments: unknown }).arguments)).toEqual([
      [{ value: true }],
      [{ value: 3 }],
    ]);
  });

  it('refuses a value past its bounds before anything is sent', async () => {
    const fake = door(answers({ result: { type: 'object', value: { ok: true, value: 'x' } } }));
    for (const value of [
      'x'.repeat(AUTOMATION_LIMITS.text + 1),
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null as unknown as string,
      { toString: () => 'x' } as unknown as string,
    ]) {
      await expect(setFormValue(fake.protocol, entry, value, 5_000)).rejects.toThrow(RangeError);
    }
    expect(fake.sent).toEqual([]);
    await expect(
      setFormValue(fake.protocol, entry, 'x'.repeat(AUTOMATION_LIMITS.text), 5_000),
    ).resolves.toEqual({ ok: true, value: 'x' });
  });

  it('answers a refusal of the function', async () => {
    const fake = door(answers({ result: { type: 'object', value: { ok: false, why: 'file' } } }));
    await expect(setFormValue(fake.protocol, entry, 'x', 5_000)).resolves.toEqual({
      ok: false,
      why: 'file',
    });
  });

  it('answers gone for a node the protocol no longer knows', async () => {
    const fake = door((method) => {
      throw new Error(`No node with given id found (${method})`);
    });
    await expect(setFormValue(fake.protocol, entry, 'x', 5_000)).resolves.toBe('gone');
  });

  it('rejects an answer that is not the function shape, and still releases the object', async () => {
    for (const result of [
      { result: { type: 'object', value: { ok: true, value: 'x'.repeat(10_001) } } },
      { result: { type: 'string', value: 'ok' } },
      { exceptionDetails: { text: 'bent' }, result: { value: { ok: true, value: 'x' } } },
    ]) {
      const fake = door(answers(result));
      await expect(setFormValue(fake.protocol, entry, 'x', 5_000)).rejects.toThrow();
      expect(fake.sent.at(-1)).toMatchObject({
        method: 'Runtime.releaseObject',
        params: { objectId: 'obj-77' },
      });
    }
  });

  it('ends within ms when the page hangs', async () => {
    const fake = door((method) =>
      method === 'Runtime.callFunctionOn' ? new Promise(() => undefined) : answers(null)(method),
    );
    await expect(setFormValue(fake.protocol, entry, 'x', 50)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    expect(fake.sent.at(-1)?.method).toBe('Runtime.releaseObject');
  });
});
