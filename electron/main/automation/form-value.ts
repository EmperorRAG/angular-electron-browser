/**
 * `setValue` (plan A.7): one fixed function of Oriel's, run on a field with `Runtime.callFunctionOn`; a file
 * input is refused. Pure: the protocol comes in as a door.
 *
 * The function runs in the page's main world, so a page can bend it; that harms only that page, and its answer
 * is read through `readFormAnswer` like any stranger's. It is Oriel's own code, not a caller's, so it may run in
 * the window UI as well as in a page. It names nothing outside its own body: its source text is all there is.
 */
import { AUTOMATION_LIMITS } from './automation';
import type { ProtocolDoor, UiMethod } from './doors';
import { isGoneError, objectIdOf, type RefEntry, timedSender } from './refs';

/**
 * The source of one fixed function of Oriel's, `function (value) { … }`. A file input is refused before
 * anything else is touched; a disabled field, or a read-only text field, is refused; text goes through the
 * prototype's own `value` setter with `input` and `change` after it; a checkbox or radio is pressed only when
 * its state differs; a `<select>` takes the option of that value, else of that text; editable text takes the
 * text. The answer is plain data, its text cut to `AUTOMATION_LIMITS.text` (written as a number: its spec holds
 * the two equal, and this module reads no import while it loads).
 */
export const FORM_VALUE_FUNCTION = `function (value) {
  const node = this;
  const most = 10000;
  const refuse = (why) => ({ ok: false, why: why });
  const done = (result) => ({ ok: true, value: typeof result === 'string' ? result.slice(0, most) : result === true });
  if (!node || typeof node !== 'object' || node.nodeType !== 1) return refuse('not-a-field');
  const doc = node.ownerDocument;
  const view = doc && doc.defaultView;
  if (!view) return refuse('not-a-field');
  const name = typeof node.localName === 'string' ? node.localName : '';
  const html = node.namespaceURI === 'http://www.w3.org/1999/xhtml';
  const type = html && name === 'input' ? String(node.type).toLowerCase() : '';
  if (html && name === 'input' && type === 'file') return refuse('file');
  const fire = (kind) => node.dispatchEvent(new view.Event(kind, { bubbles: true, composed: kind === 'input' }));
  const disabled = () => {
    try {
      return node.matches(':disabled');
    } catch (error) {
      return node.disabled === true;
    }
  };
  const text = String(value);
  if (html && (name === 'input' || name === 'textarea')) {
    if (disabled()) return refuse('disabled');
    if (type === 'checkbox' || type === 'radio') {
      const want = value === true || value === 'true' || value === 'on' || value === 1;
      if (node.checked !== want) node.click();
      return done(node.checked === true);
    }
    if (name === 'input' && ['hidden', 'button', 'submit', 'reset', 'image'].indexOf(type) >= 0) {
      return refuse('not-a-field');
    }
    if (node.readOnly === true) return refuse('disabled');
    const proto = name === 'input' ? view.HTMLInputElement.prototype : view.HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(node, text);
    fire('input');
    fire('change');
    return done(String(node.value));
  }
  if (html && name === 'select') {
    if (disabled()) return refuse('disabled');
    const options = Array.prototype.slice.call(node.options).filter((option) => !option.disabled);
    const chosen =
      options.find((option) => option.value === text) ||
      options.find((option) => String(option.text).trim() === text);
    if (!chosen) return refuse('no-option');
    node.selectedIndex = chosen.index;
    fire('input');
    fire('change');
    return done(String(node.value));
  }
  const editable = node.getAttribute('contenteditable');
  if (node.isContentEditable === true || editable === '' || editable === 'true' || editable === 'plaintext-only') {
    node.textContent = text;
    fire('input');
    return done(String(node.textContent));
  }
  return refuse('not-a-field');
}`;

export type FormValueAnswer =
  | { readonly ok: true; readonly value: string | boolean }
  | { readonly ok: false; readonly why: 'file' | 'not-a-field' | 'disabled' | 'no-option' };

const WHYS = new Set(['file', 'not-a-field', 'disabled', 'no-option']);

/** The function's answer, held to its exact shape: a string value of `AUTOMATION_LIMITS.text` at most. */
export function readFormAnswer(value: unknown): FormValueAnswer | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const record = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(record);
  if (keys.length !== 2 || !keys.includes('ok')) {
    return null;
  }
  if (record['ok'] === true && keys.includes('value')) {
    const result = record['value'];
    if (typeof result === 'boolean') {
      return { ok: true, value: result };
    }
    return typeof result === 'string' && result.length <= AUTOMATION_LIMITS.text
      ? { ok: true, value: result }
      : null;
  }
  if (record['ok'] === false && keys.includes('why')) {
    const why = record['why'];
    return typeof why === 'string' && WHYS.has(why)
      ? { ok: false, why: why as 'file' | 'not-a-field' | 'disabled' | 'no-option' }
      : null;
  }
  return null;
}

/**
 * Sets a field's value through `FORM_VALUE_FUNCTION`: `DOM.resolveNode`, then `Runtime.callFunctionOn` with
 * those parameters and nothing else, the object released in a `finally`. `gone`: the node or its document is
 * gone. Rejects with a `TimeoutError` when `ms` runs out, and when the answer is not the function's. Throws a
 * `RangeError`, before anything is sent, for a value that is no string, finite number or boolean, or a string
 * longer than `AUTOMATION_LIMITS.text` (`NaN` would travel as JSON `null` and be written as `"null"`).
 */
export async function setFormValue(
  protocol: ProtocolDoor<UiMethod>,
  entry: RefEntry,
  value: string | number | boolean,
  ms: number,
): Promise<FormValueAnswer | 'gone'> {
  if (!isFieldValue(value)) {
    throw new RangeError('value');
  }
  if (!Number.isSafeInteger(entry.backendNodeId) || entry.backendNodeId <= 0) {
    return 'gone';
  }
  const steps = timedSender(protocol, ms);
  let objectId: string | null = null;
  try {
    objectId = objectIdOf(
      await steps.send('DOM.resolveNode', { backendNodeId: entry.backendNodeId }),
    );
    if (objectId === null) {
      return 'gone';
    }
    const answer = await steps.send('Runtime.callFunctionOn', {
      functionDeclaration: FORM_VALUE_FUNCTION,
      objectId,
      arguments: [{ value }],
      returnByValue: true,
      awaitPromise: false,
      silent: true,
    });
    const read = readFormAnswer(resultOf(answer));
    if (read === null) {
      throw new Error('The field answered in a shape that is not the function’s.');
    }
    return read;
  } catch (error) {
    if (isGoneError(error)) {
      return 'gone';
    }
    throw error;
  } finally {
    if (objectId !== null) {
      steps.release(objectId);
    }
  }
}

/** A value the function may be given: a string of at most `AUTOMATION_LIMITS.text`, a finite number, a boolean. */
function isFieldValue(value: unknown): value is string | number | boolean {
  return (
    (typeof value === 'string' && value.length <= AUTOMATION_LIMITS.text) ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  );
}

/** The value of a `Runtime.callFunctionOn` answer, or undefined when the function threw. */
function resultOf(answer: unknown): unknown {
  if (typeof answer !== 'object' || answer === null) {
    return undefined;
  }
  const record = answer as Readonly<Record<string, unknown>>;
  if (record['exceptionDetails'] !== undefined) {
    return undefined;
  }
  const result = record['result'];
  return typeof result === 'object' && result !== null
    ? (result as Readonly<Record<string, unknown>>)['value']
    : undefined;
}
