import {
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import type { HeldMethods } from './held-methods.ts';
import { answersOf, targetsOf } from './kept-code.ts';
import { uncertainMethods, unknownMethod } from './method-uncertainty.ts';
import { receiverOf } from './this-aliases.ts';
import { receiverKey } from './this-defaults.ts';

/** The calls that give an object another prototype. */
const PROTOTYPE_SETTERS: ReadonlySet<string> = new Set([
  'Object.setPrototypeOf',
  'Reflect.setPrototypeOf',
]);

/**
 * What a derived constructor answers that may replace the receiver `super()` returned: each answer
 * but `this`, `void 0` and the global `undefined`, which leave it in place as a bare `return` does.
 */
export function replacementsOf(constructor: Node): readonly Expression[] {
  return answersOf(constructor)
    .map((answer) => unwrapped(answer))
    .filter((value) => !keepsReceiver(value));
}

/**
 * Whether an answer leaves the receiver as it is. A name `undefined` that a parameter, a pattern,
 * a `catch`, an import or a declaration gives is no global: it holds whatever it was given.
 */
function keepsReceiver(value: Expression): boolean {
  return (
    value.kind === SyntaxKind.ThisKeyword ||
    value.kind === SyntaxKind.VoidExpression ||
    globalPathOf(value)?.join('.') === 'undefined'
  );
}

/** The methods of a replacement the code does not show: none is known, any name may be supplied. */
export function opaqueTable(): HeldMethods {
  const methods = new Map<string, Node>();
  uncertainMethods(methods, new Set());
  return methods;
}

/**
 * What a derived constructor that gives its receiver another prototype, or hands it to a call, may
 * make of it. A prototype write leaves an object that keeps the methods the receiver owns (`own`,
 * a prototype takes none of them away) and whose other methods are unknown, since the public
 * methods of its class may then answer on the object `super()` returned, which the methods read of
 * that object leave out. A call the receiver is handed to may install any method on it, or replace
 * one it owns, as `Object.assign`, `Object.defineProperty` and a helper do, which the code does
 * not show: no method is known. None of a constructor that does neither.
 */
export function receiverAlternatives(constructor: Node, own: HeldMethods): readonly HeldMethods[] {
  const alternatives: HeldMethods[] = [];
  if (rewritesPrototype(constructor)) {
    const methods = new Map(own);
    uncertainMethods(methods, new Set([...own.keys()].filter((name) => !unknownMethod(own, name))));
    alternatives.push(methods);
  }
  if (handsReceiver(constructor)) alternatives.push(opaqueTable());
  return alternatives;
}

/**
 * Whether a constructor, in its own code or an arrow's, gives its receiver, or a lexical alias of
 * it, another prototype: `Object.setPrototypeOf(this, …)`, `Reflect.setPrototypeOf(this, …)`,
 * `this.__proto__ = …`.
 */
function rewritesPrototype(constructor: Node): boolean {
  return inConstructor(constructor, givesPrototype);
}

/**
 * Whether a constructor, in its own code or an arrow's, hands its receiver, or a lexical alias of
 * it, to a call or a construction other than one that gives it a prototype.
 */
function handsReceiver(constructor: Node): boolean {
  return inConstructor(constructor, (node) => {
    if (!isCallExpression(node) && !isNewExpression(node)) return false;
    return (
      !givesPrototype(node) && (node.arguments ?? []).some((argument) => receiverOf(argument, true))
    );
  });
}

/** Whether `test` holds of a node of the constructor that runs with the receiver as `this`. */
function inConstructor(constructor: Node, test: (node: Node) => boolean): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || (node !== constructor && ownsThis(node))) return;
    found = test(node);
    node.forEachChild(visit);
  };
  visit(constructor);
  return found;
}

/** Whether `node` is a call or an assignment that gives the whole receiver another prototype. */
function givesPrototype(node: Node): boolean {
  if (isCallExpression(node)) {
    const [target] = node.arguments;
    return (
      target !== undefined &&
      PROTOTYPE_SETTERS.has(globalPathOf(node.expression)?.join('.') ?? '') &&
      receiverOf(target, true)
    );
  }
  return (
    isBinaryExpression(node) &&
    node.operatorToken.kind === SyntaxKind.EqualsToken &&
    targetsOf(node).some((each) => {
      return (
        (isPropertyAccessExpression(each) || isElementAccessExpression(each)) &&
        receiverKey(each) === '__proto__' &&
        receiverOf(each.expression, true)
      );
    })
  );
}
