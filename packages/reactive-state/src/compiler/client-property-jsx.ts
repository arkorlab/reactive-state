import {
  type Identifier,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isConstructorDeclaration,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isJsxSpreadAttribute,
  isNonNullExpression,
  isObjectBindingPattern,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isSatisfiesExpression,
  isStringLiteral,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  type JsxOpeningElement,
  type JsxSelfClosingElement,
  type Node,
  type ObjectBindingPattern,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { type Callable, functionAt, ownerOf, usesIn } from './client-property-functions.ts';
import { isIntrinsicTag } from './jsx.ts';
import type { Modules } from './modules.ts';

const MAX_VISITS = 1024;
const MAX_DEPTH = 80;

type Opening = JsxOpeningElement | JsxSelfClosingElement;

function element(opening: Opening): Node {
  return isJsxOpeningElement(opening) ? opening.parent : opening;
}

function returnsFrom(node: Node, fn: Callable): boolean {
  for (let at = node.parent; at.kind !== SyntaxKind.SourceFile; at = at.parent) {
    if (isAnswering(at) || isConstructorDeclaration(at) || isSetAccessorDeclaration(at))
      return at === fn;
  }
  return false;
}

function overwritten(id: Identifier): boolean {
  const parent = id.parent;
  return (
    isBinaryExpression(parent) &&
    parent.left === id &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken
  );
}

/** A JSX value can be inspected before React invokes its component. Follow its consumers, including
 * wrappers around intrinsic ancestors, until the enclosing component hands the element to React. */
class Rendered {
  readonly #modules: Modules;
  readonly #active = new Set<Node>();
  #visits = 0;

  constructor(modules: Modules) {
    this.#modules = modules;
  }

  #binding(name: Identifier, fn: Callable, check: (id: Identifier) => boolean): boolean {
    const uses = usesIn(fn);
    const declarations = uses.declarations.get(name.text);
    return (
      !uses.opaque &&
      declarations?.length === 1 &&
      declarations[0] === name &&
      (uses.reads.get(name.text) ?? []).every((id) => check(id))
    );
  }

  #record(name: Identifier, fn: Callable): boolean {
    return this.#binding(name, fn, (id) => {
      const parent = id.parent;
      if (isJsxSpreadAttribute(parent)) {
        const opening = parent.parent.parent;
        return (
          (isJsxOpeningElement(opening) || isJsxSelfClosingElement(opening)) &&
          isIdentifier(opening.tagName) &&
          isIntrinsicTag(opening.tagName.text) &&
          this.value(element(opening), fn)
        );
      }
      if (!isPropertyAccessExpression(parent) || parent.expression !== id) return false;
      if (parent.name.text === 'children') return this.value(parent, fn);
      // E.g. cx('…', props.className). Calling props.method() could expose children via its receiver.
      const call = parent.parent;
      return isCallExpression(call) && call.arguments.some((argument) => argument === parent);
    });
  }

  #children(opening: JsxOpeningElement): boolean {
    const tag = opening.tagName;
    if (!isIdentifier(tag)) return false;
    if (isIntrinsicTag(tag.text)) return true;
    const fn = functionAt(this.#modules, tag);
    if (fn === undefined || usesIn(fn).opaque) return false;
    const parameter = fn.parameters[0];
    if (parameter === undefined) return true;
    if (parameter.dotDotDotToken !== undefined) return false;
    const pattern = parameter.name;
    if (isIdentifier(pattern)) return pattern.text !== 'this' && this.#record(pattern, fn);
    return isObjectBindingPattern(pattern) && this.#pattern(pattern, fn);
  }

  #pattern(pattern: ObjectBindingPattern, fn: Callable): boolean {
    let bound = false;
    for (const entry of pattern.elements) {
      if (entry.name === undefined) return false;
      if (entry.dotDotDotToken !== undefined)
        return bound || (isIdentifier(entry.name) && this.#record(entry.name, fn));
      const key = entry.propertyName ?? entry.name;
      if (!isIdentifier(key) && !isStringLiteral(key)) return false;
      if (key.text === 'children') {
        if (!isIdentifier(entry.name) || !this.#binding(entry.name, fn, (id) => this.value(id, fn)))
          return false;
        bound = true;
      }
    }
    return true;
  }

  #consumer(node: Node, fn: Callable): boolean {
    const parent = node.parent;
    if (isArrowFunction(parent)) return parent === fn && parent.body === node;
    if (isReturnStatement(parent)) return returnsFrom(parent, fn);
    if (isJsxElement(parent))
      return this.#children(parent.openingElement) && this.value(parent, fn);
    if (isJsxFragment(parent)) return this.value(parent, fn);
    if (isJsxExpression(parent))
      return parent.dotDotDotToken === undefined && this.value(parent, fn);
    if (
      isParenthesizedExpression(parent) ||
      isNonNullExpression(parent) ||
      isAsExpression(parent) ||
      isSatisfiesExpression(parent)
    )
      return this.value(parent, fn);
    if (isConditionalExpression(parent)) return parent.condition !== node && this.value(parent, fn);
    if (
      isVariableDeclaration(parent) &&
      Object.is(parent.initializer, node) &&
      isIdentifier(parent.name)
    )
      return this.#binding(parent.name, fn, (id) => overwritten(id) || this.value(id, fn));
    return false;
  }

  value(node: Node, fn: Callable): boolean {
    this.#visits += 1;
    if (this.#visits > MAX_VISITS || this.#active.size >= MAX_DEPTH || this.#active.has(node))
      return false;
    this.#active.add(node);
    const result = this.#consumer(node, fn);
    this.#active.delete(node);
    return result;
  }
}

/** A tracked prop may be narrowed using its component's reads only if all uses render its element. */
export function renderedClientAttribute(modules: Modules, opening: Opening): boolean {
  const fn = ownerOf(opening);
  return (
    fn !== undefined &&
    ownerOf(fn) === undefined &&
    new Rendered(modules).value(element(opening), fn)
  );
}
