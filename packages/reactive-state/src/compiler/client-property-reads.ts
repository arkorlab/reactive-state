import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNonNullExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { PropertyPaths } from '../program.ts';
import type { Component } from './analyze.ts';
import { globalOf } from './bounded.ts';
import {
  type Demand,
  field,
  type Key,
  member,
  observed,
  pathsOf,
  union,
  whole,
} from './client-property-demand.ts';
import {
  type Callable,
  exportedFunction,
  functionAt,
  ownerOf,
  usesIn,
} from './client-property-functions.ts';
import { renderedClientAttribute } from './client-property-jsx.ts';
import { isIntrinsicTag } from './jsx.ts';
import type { Modules } from './modules.ts';
import type { Sides } from './sides.ts';
import { isConstant } from './statements.ts';
import type { Writes } from './updaters.ts';
import { writeOf } from './write-targets.ts';

const LIMIT = 4096;
const MAX_STACK = 80;
/** These keys may select host behavior through the object's prototype or React Flight. */
const SPECIAL = new Set(['__proto__', 'constructor', 'key', 'prototype', 'ref', 'then', 'toJSON']);
const ARRAY_CALLBACKS = new Set(['every', 'filter', 'find', 'map', 'some']);

function keyOf(node: Node | undefined): string | undefined {
  if (node === undefined || !(isIdentifier(node) || isStringLiteral(node))) return undefined;
  const key = node.text;
  return SPECIAL.has(key) || Object.hasOwn(Object.prototype, key) ? undefined : key;
}

function nullish(node: Node): boolean {
  // An identifier named undefined can be shadowed. Equality with any other value may observe identity.
  return node.kind === SyntaxKind.NullKeyword || globalOf(node) === 'undefined';
}

/** Read every branch, including references captured for a later event. Unknown uses widen locally. */
class Reads {
  readonly #modules: Modules;
  readonly #cache = new Map<Node, Demand>();
  readonly #active = new Set<Node>();
  #visits = 0;

  constructor(modules: Modules) {
    this.#modules = modules;
  }

  #binding(name: Identifier, fn: Callable): Demand {
    const scope = usesIn(fn);
    const declarations = scope.declarations.get(name.text);
    if (scope.opaque || declarations?.length !== 1 || declarations[0] !== name) return whole;
    return this.uses(scope.reads.get(name.text) ?? []);
  }

  #pattern(name: BindingName, fn: Callable, depth = 0): Demand {
    if (depth >= MAX_STACK) return whole;
    if (isIdentifier(name)) return this.#binding(name, fn);
    let paths: Demand = observed;
    for (const element of name.elements) {
      if (isOmittedExpression(element)) continue;
      if (
        !isBindingElement(element) ||
        element.name === undefined ||
        element.dotDotDotToken !== undefined
      )
        return whole;
      const key = isArrayBindingPattern(name) ? null : keyOf(element.propertyName ?? element.name);
      if (key === undefined) return whole;
      paths = union(paths, field(key, this.#pattern(element.name, fn, depth + 1)));
    }
    return paths;
  }

  #attribute(node: Node): Demand {
    const attribute = node.parent;
    if (!isJsxAttribute(attribute)) return whole;
    const opening = attribute.parent.parent;
    if (
      !(isJsxOpeningElement(opening) || isJsxSelfClosingElement(opening)) ||
      !isIdentifier(opening.tagName) ||
      isIntrinsicTag(opening.tagName.text)
    )
      return whole;
    const key = keyOf(attribute.name);
    if (key === undefined || !renderedClientAttribute(this.#modules, opening)) return whole;
    return member(this.parameter(functionAt(this.#modules, opening.tagName), 0), key);
  }

  #literal(node: Node): Demand {
    const entry = node.parent;
    if (
      (!isPropertyAssignment(entry) && !isShorthandPropertyAssignment(entry)) ||
      !isObjectLiteralExpression(entry.parent)
    )
      return whole;
    if (
      !entry.parent.properties.every((prop) => {
        return (
          (isPropertyAssignment(prop) || isShorthandPropertyAssignment(prop)) &&
          keyOf(prop.name) !== undefined
        );
      })
    )
      return whole;
    const key = keyOf(entry.name);
    return key === undefined ? whole : member(this.#use(entry.parent), key);
  }

  #alias(node: Node, name: BindingName): Demand {
    const owner = ownerOf(node);
    const statement = node.parent.parent;
    return owner !== undefined && isVariableStatement(statement) && isConstant(statement)
      ? this.#pattern(name, owner)
      : whole;
  }

  #elements(call: CallExpression): Demand {
    const demand = this.#use(call);
    if (demand === whole || demand === observed) return demand;
    let selected: Demand = observed;
    for (const [key, child] of demand) {
      if (key === 'length') continue;
      if (key !== null && !/^(?:0|[1-9]\d*)$/u.test(key)) return whole;
      selected = union(selected, child);
    }
    return selected;
  }

  #array(method: string, call: CallExpression): Demand {
    if (method === 'slice') {
      // The result contains the same elements. A whole result observes all of them.
      return field(null, this.#elements(call));
    }
    if (!ARRAY_CALLBACKS.has(method) || call.arguments.length !== 1) return whole;
    const callback = call.arguments[0];
    if (
      callback === undefined ||
      !(isArrowFunction(callback) || isFunctionExpression(callback)) ||
      callback.parameters.length !== 1 ||
      usesIn(callback).opaque
    )
      return whole;
    let element = this.parameter(callback, 0);
    if (method === 'filter') element = union(element, this.#elements(call));
    else if (method === 'find') element = union(element, this.#use(call));
    return field(null, element);
  }

  #property(node: Expression, key: Key): Demand {
    const outer = node.parent;
    if (writeOf(node) !== undefined) return whole;
    if (isCallExpression(outer) && outer.expression === node) {
      return key === null ? whole : this.#array(key, outer);
    }
    return field(key, this.#use(node));
  }

  #call(node: Expression, call: CallExpression): Demand {
    if (
      !isIdentifier(call.expression) ||
      call.arguments.some((arg) => arg.kind === SyntaxKind.SpreadElement)
    )
      return whole;
    const index = call.arguments.indexOf(node);
    const target = functionAt(this.#modules, call.expression);
    // A helper's caller can inspect its returned elements, including their original props.
    if (index === -1 || target === undefined || usesIn(target).jsx) return whole;
    return this.parameter(target, index);
  }

  #binary(node: Expression): Demand {
    const parent = node.parent;
    if (!isBinaryExpression(parent)) return whole;
    const kind = parent.operatorToken.kind;
    if (kind === SyntaxKind.QuestionQuestionToken) return this.#use(parent);
    const other = parent.left === node ? parent.right : parent.left;
    if (
      (kind === SyntaxKind.EqualsEqualsEqualsToken ||
        kind === SyntaxKind.ExclamationEqualsEqualsToken) &&
      nullish(other)
    )
      return observed;
    return whole;
  }

  #direct(node: Expression): Demand {
    const parent = node.parent;
    if (isPropertyAccessExpression(parent) && parent.expression === node) {
      const key = keyOf(parent.name);
      return key === undefined ? whole : this.#property(parent, key);
    }
    if (isElementAccessExpression(parent) && parent.expression === node) {
      const index = parent.argumentExpression;
      if (isNumericLiteral(index)) return this.#property(parent, null);
      if (!isStringLiteral(index)) return whole;
      const key = keyOf(index);
      return key === undefined ? whole : this.#property(parent, key);
    }
    return this.#consumer(node);
  }

  #consumer(node: Expression): Demand {
    const parent = node.parent;
    if (isVariableDeclaration(parent) && parent.initializer === node)
      return this.#alias(parent, parent.name);
    if (isCallExpression(parent)) return this.#call(node, parent);
    if (isJsxExpression(parent)) return this.#attribute(parent);
    if (isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent))
      return this.#literal(node);
    if (isBinaryExpression(parent)) return this.#binary(node);
    if (isConditionalExpression(parent))
      return parent.condition === node ? observed : this.#use(parent);
    if (
      isParenthesizedExpression(parent) ||
      isAsExpression(parent) ||
      isNonNullExpression(parent) ||
      isSatisfiesExpression(parent)
    )
      return this.#use(parent);
    if (parent.kind === SyntaxKind.TypeOfExpression) return observed;
    return whole;
  }

  #use(node: Expression): Demand {
    const cached = this.#cache.get(node);
    if (cached !== undefined) return cached;
    this.#visits += 1;
    if (this.#visits >= LIMIT || this.#active.size >= MAX_STACK || this.#active.has(node))
      return whole;
    this.#active.add(node);
    const result = this.#direct(node);
    this.#active.delete(node);
    this.#cache.set(node, result);
    return result;
  }

  parameter(fn: Callable | undefined, index: number): Demand {
    if (
      fn?.body === undefined ||
      usesIn(fn).opaque ||
      fn.parameters.some((p) => p.dotDotDotToken !== undefined)
    )
      return whole;
    const first = fn.parameters[0]?.name;
    if (first !== undefined && isIdentifier(first) && first.text === 'this') return whole;
    const parameter = fn.parameters[index];
    return parameter === undefined ? whole : this.#pattern(parameter.name, fn);
  }

  uses(nodes: readonly Identifier[]): Demand {
    let result: Demand = observed;
    for (const node of nodes) {
      result = union(result, this.#use(node));
      if (result === whole) return result;
    }
    return result;
  }
}

/** Ordinary client modules retain their exported component signature and their original render code. */
export function modulePropertyReads(modules: Modules, file: string, name: string): PropertyPaths {
  const fn = exportedFunction(modules, file, name);
  const props = new Reads(modules).parameter(fn, 0);
  if (props === whole || props === observed || props.has(null)) return {};
  const named = new Map<string, Demand>();
  for (const [key, demand] of props) if (key !== null) named.set(key, demand);
  return pathsOf(named);
}

function captures(writes: Writes): boolean {
  for (const site of writes.calls.values()) if (site.update.captures.length > 0) return true;
  return false;
}

/** Reactive inputs used by emitted sites or registered updates must retain their complete value. */
export function componentPropertyReads(
  modules: Modules,
  component: Component,
  sides: Sides,
  writes?: Writes,
): PropertyPaths {
  if (
    component.render === undefined ||
    usesIn(component.declaration).opaque ||
    sides.sites.length > 0 ||
    component.states.some((state) => state.kind === 'hook') ||
    (writes === undefined
      ? component.states.some((state) => state.kind === 'state' && state.setter !== undefined)
      : captures(writes)) ||
    usesIn(component.declaration).reads.has('part')
  )
    return {};
  const props = new Map<string, Demand>();
  const reading = new Reads(modules);
  for (const prop of component.props) {
    const uses = sides.browser.values.get(prop.local.text);
    if (uses !== undefined && !prop.node) props.set(prop.name, reading.uses(uses));
  }
  return pathsOf(props);
}
