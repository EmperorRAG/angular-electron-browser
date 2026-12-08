/** How Chromium treats a focused control that leaves the document, for specs. Only specs import this file. */

/**
 * Makes jsdom treat a focused control that is taken out of the document as Chromium does (measured in Electron
 * 45, Chromium 156): while it is still in the document the control is told that it has lost focus, with `blur`
 * and `focusout` that name nothing as taking it, and `document.activeElement` is already the body. A control
 * that is only moved is taken out and put back, so it is told the same.
 *
 * jsdom follows the specification, where focus ends up on the body and no event says so. What depends on the
 * difference is tested both ways.
 *
 * Returns what puts jsdom back as it was.
 */
export function leaveAsChromium(): () => void {
  const blurWithin = (leaving: Node): void => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body && leaving.contains(focused)) {
      focused.blur();
    }
  };
  const { remove } = Element.prototype;
  const { removeChild, insertBefore, appendChild } = Node.prototype;

  Element.prototype.remove = function (this: Element): void {
    blurWithin(this);
    remove.call(this);
  };
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    blurWithin(child);
    return removeChild.call(this, child) as T;
  };
  // Putting a node that is in the document somewhere else takes it out first.
  Node.prototype.insertBefore = function <T extends Node>(
    this: Node,
    node: T,
    before: Node | null,
  ): T {
    blurWithin(node);
    return insertBefore.call(this, node, before) as T;
  };
  Node.prototype.appendChild = function <T extends Node>(this: Node, node: T): T {
    blurWithin(node);
    return appendChild.call(this, node) as T;
  };

  return () => {
    Element.prototype.remove = remove;
    Node.prototype.removeChild = removeChild;
    Node.prototype.insertBefore = insertBefore;
    Node.prototype.appendChild = appendChild;
  };
}
