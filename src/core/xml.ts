/** Small namespace-agnostic XML reader, enough for SVG and 3MF tag/attribute subsets. */

export interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  /** Lower-cased tag name of the real document element, so `svg:g` reads as `g`. */
  tag: string;
}

export function localName(name: string): string {
  const i = name.indexOf(':');
  return i === -1 ? name : name.slice(i + 1);
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

export function parseXml(xml: string): XNode {
  const root: XNode = { name: '#root', attrs: {}, children: [], tag: '#root' };
  const stack: XNode[] = [root];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*"[^"]*"|\s+[A-Za-z_][\w:.-]*\s*=\s*'[^']*')*)\s*(\/?)>/g;
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(xml)) !== null) {
    const closing = m[1] === '/';
    const name = m[2];
    const selfClosing = m[4] === '/';
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    let a: RegExpExecArray | null;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(m[3])) !== null) {
      const key = a[1] ?? a[3];
      const value = a[2] ?? a[4];
      attrs[key] = decodeXml(value);
    }
    const node: XNode = { name, attrs, children: [], tag: localName(name).toLowerCase() };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

export function findByLocalName(node: XNode, name: string): XNode | undefined {
  if (localName(node.name) === name) return node;
  for (const c of node.children) {
    const found = findByLocalName(c, name);
    if (found) return found;
  }
  return undefined;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function child(node: XNode, name: string): XNode | undefined {
  return node.children.find((c) => localName(c.name) === name);
}

export function children(node: XNode, name: string): XNode[] {
  return node.children.filter((c) => localName(c.name) === name);
}
