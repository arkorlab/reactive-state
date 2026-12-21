import {
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxExpression,
} from 'typescript/ast';

import type { ComponentDependencies } from './component-dependencies.ts';
import { isRenderedChild, isStructuralHost, literalTagName } from './jsx.ts';
import { regionHasToolDirective } from './region-tool-directives.ts';

interface FixedHost {
  node?: JsxChild;
  size: number;
}

/** An existing fixed child can give way to a larger subtree with JSX notes or literal strings in braces. */
export function fixedRegionChild(
  children: readonly JsxChild[],
  graph: ComponentDependencies,
): JsxChild | undefined {
  const onlyRoot = children.length === 1 ? children[0] : undefined;
  const literal: FixedHost = { size: 1 };
  const commented: FixedHost = { size: 1 };
  const braced: FixedHost = { size: 1 };
  let notes = 0;
  let strings = 0;
  const expressionSize = (child: JsxExpression): number => {
    if (
      child.dotDotDotToken === undefined &&
      child.expression !== undefined &&
      isStringLiteral(child.expression)
    ) {
      strings += 1;
      return 0;
    }
    if (isRenderedChild(child)) return -Infinity;
    notes += 1;
    return 0;
  };
  const visit = (child: JsxChild): number => {
    if (isJsxText(child)) return 0;
    if (isJsxExpression(child)) return expressionSize(child);
    const notesBefore = notes;
    const stringsBefore = strings;
    const tag = isJsxFragment(child) ? undefined : literalTagName(child);
    let size = tag !== undefined && isStructuralHost(tag) ? 1 : -Infinity;
    if (!isJsxSelfClosingElement(child)) {
      for (const nested of child.children) size += visit(nested);
    }
    let best = notes === notesBefore ? literal : commented;
    if (strings !== stringsBefore) best = braced;
    if (child !== onlyRoot && size > best.size) {
      best.node = child;
      best.size = size;
    }
    return size;
  };
  for (const child of children) visit(child);
  // Only replace an existing children prop. Keep the previous winner on equal structural size.
  if (literal.node === undefined || graph.dependenciesOf(literal.node).size > 0) return undefined;
  if (
    (commented.size <= literal.size && braced.size <= literal.size) ||
    regionHasToolDirective(children)
  )
    return literal.node;
  let best = literal;
  for (const candidate of [commented, braced]) {
    if (
      candidate.size > best.size &&
      candidate.node !== undefined &&
      graph.dependenciesOf(candidate.node).size === 0
    )
      best = candidate;
  }
  return best.node;
}
