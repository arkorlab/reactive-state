import {
  forEachLeadingCommentRange,
  forEachTrailingCommentRange,
  isBlock,
  isJSDoc,
  isJsxElement,
  isJsxFragment,
  isJsxText,
  isSourceFile,
  isToken,
  type JsxChild,
  type Node,
} from 'typescript/ast';

import { isRenderedChild } from './jsx.ts';

/** Tool annotations in the component can constrain which JSX moves through its existing children prop. */
const TOOL_HEADERS = new Set([
  'biome',
  'c8',
  'deno',
  'dprint',
  'eslint',
  'exported',
  'global',
  'globals',
  'istanbul',
  'jshint',
  'jslint',
  'node:coverage',
  'oxfmt',
  'oxlint',
  'prettier',
  'Stryker',
  'stryker',
  'tslint',
  'v8',
]);

interface Directive {
  readonly pos: number;
  readonly ownerWide: boolean;
}

/** cSpell reads inline commands anywhere in a comment. A bare prefix in prose has no effect. */
function hasSpellDirective(comment: string): boolean {
  for (const [, command = ''] of comment.matchAll(/\bc?spell(?:-?checker)?::?\s*([\w-]+)/giu)) {
    // Line guards and closing enable accept a hyphen at the word boundary. A block-opening disable does not.
    if (
      /^(?:enable|disable-(?:line|next))\b/iu.test(command) ||
      /^disable$/iu.test(command) ||
      /^(?:enable|disable)(?:CaseSensitive|(?:Allow)?CompoundWords)$/iu.test(command) ||
      /^(?:words?|(?:flag|forbid|ignore)(?:-?words?)?)$/iu.test(command) ||
      /^(?:(?:ignore|include)_?Reg_?Exp|locale?|language|dictionar(?:y|ies))$/iu.test(command)
    )
      return true;
  }
  return false;
}

function directiveScope(comment: string): 'local' | 'owner' | undefined {
  if (hasSpellDirective(comment)) return 'owner';
  if (/^[\t ]*\*[\t ]*@(?:license|preserve)\b/mu.test(comment)) return 'local';
  const body = comment.slice(2).replace(/^[\s*]+/u, '');
  const header = /^[!@#]|^\w+(?::coverage)?/u.exec(body)?.[0];
  if (header === undefined) return undefined;
  if (/^@(?:param|returns?|example|remarks)\b/u.test(body)) return undefined;
  if (header === '!' || header === '@' || header === '#' || header.startsWith('webpack'))
    return 'local';
  if (!TOOL_HEADERS.has(header)) return undefined;
  // Istanbul targets an AST node. Line-based coverage and lint directives can cross emitted owners.
  if (/^istanbul\s+ignore\s+(?:if|else|next)\b/u.test(body)) return 'local';
  if (
    /\b(?:disable|enable|restore|ignore|start|stop)\b/u.test(body) ||
    /^(?:eslint|oxlint|jshint|jslint|globals?|exported)$/u.test(header)
  )
    return 'owner';
  return undefined;
}

const byBody = new WeakMap<Node, readonly Directive[]>();

/** Token trivia includes comments inside JSX braces and opening tags. JSX text and string contents are data. */
function directivesOf(child: JsxChild): readonly Directive[] {
  // Both owners are in the same emitted client module. File-leading trivia cannot fall between them.
  let body: Node = child;
  while (!isBlock(body) && !isSourceFile(body)) body = body.parent;
  const known = byBody.get(body);
  if (known !== undefined) return known;
  const source = child.getSourceFile();
  const directives: Directive[] = [];
  const pending: Node[] = [body];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === undefined || isJsxText(node) || isJSDoc(node)) continue;
    if (!isToken(node)) {
      for (const nested of node.getChildren(source)) pending.push(nested);
      continue;
    }
    const start = node.getStart(source);
    if (node.pos >= start) continue;
    const record = (pos: number, end: number): void => {
      if (end > start) return;
      const scope = directiveScope(source.text.slice(pos, end));
      if (scope !== undefined) directives.push({ pos, ownerWide: scope === 'owner' });
    };
    forEachTrailingCommentRange(source.text, node.pos, record);
    forEachLeadingCommentRange(source.text, node.pos, record);
  }
  byBody.set(body, directives);
  return directives;
}

/** Adjacent erased siblings may annotate the edge of the range. Both the old and new fixed hosts lie in it. */
export function regionHasToolDirective(children: readonly JsxChild[]): boolean {
  const first = children[0];
  const last = children.at(-1);
  if (first === undefined || last === undefined) return false;
  const directives = directivesOf(first);
  if (directives.length === 0) return false;
  const { parent } = first;
  let start = first.pos;
  let end = last.end;
  if (isJsxElement(parent) || isJsxFragment(parent)) {
    start =
      parent.children.findLast((node) => node.end <= first.pos && isRenderedChild(node))?.end ??
      parent.pos;
    end =
      parent.children.find((node) => node.pos >= last.end && isRenderedChild(node))?.pos ??
      parent.end;
  }
  return directives.some(
    (directive) => directive.ownerWide || (start <= directive.pos && directive.pos < end),
  );
}
