import {
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isVariableDeclaration,
  type CallExpression,
  type Identifier,
  type NewExpression,
  type Node,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { bindingUses } from './framed-local-uses.ts';
import { isConstantAlias } from './framed-source-changes.ts';
import { isWrapper } from './framed-written-targets.ts';
import { memberNameOf } from './written-arguments.ts';

/** The natives that write a member of their first argument, which `framedMemberWrites` does not read. */
const UNREAD_WRITERS: ReadonlySet<string> = new Set([
  'Object.defineProperties',
  'Reflect.defineProperty',
  'Reflect.set',
]);

/** The members of a function that run it on a receiver its first argument names. */
const RECEIVER_FORMS: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/** The shallowest depth each variable is handed on at, found once. */
const DEPTHS = new WeakMap<VariableDeclaration, number>();

/**
 * Whether code hands `holder`, or an object on the way down to the `depth`th member below it, to
 * code that may replace what that member holds without a write the walk reads (`framedMemberWrites`
 * follows `holder.member = …`, `Object.assign` and `Object.defineProperty` through whole constant
 * aliases): a call that is given it (`Reflect.set(holder, …)`, `swap(holder)`), a variable that is
 * not a whole constant alias of it, a return, a list or an object that holds it. A method called on
 * it, a read of a member, a spread and a borrowed method (`call`, `apply`, `bind`) hand it nowhere.
 */
export function handedAbove(holder: Expression, depth: number): boolean {
  const value = unwrapped(holder);
  if (!isIdentifier(value)) return false;
  const declared = frameDeclarationOf(value);
  return (
    declared !== undefined && isVariableDeclaration(declared) && handoffDepth(declared) < depth
  );
}

function handoffDepth(declared: VariableDeclaration): number {
  const known = DEPTHS.get(declared);
  if (known !== undefined) return known;
  const depth = depthIn(declared, new Set());
  DEPTHS.set(declared, depth);
  return depth;
}

/** The shallowest depth the uses of a variable, and of the whole constant aliases of it, hand it on at. */
function depthIn(declared: VariableDeclaration, seen: Set<VariableDeclaration>): number {
  if (seen.has(declared)) return Infinity;
  seen.add(declared);
  let shallowest = Infinity;
  for (const use of bindingUses(declared.getSourceFile(), declared)) {
    const { at, depth } = climbed(use);
    const alias = wholeAlias(at, depth);
    if (alias !== undefined) shallowest = Math.min(shallowest, depthIn(alias, seen));
    else if (handsOn(at)) shallowest = Math.min(shallowest, depth);
  }
  return shallowest;
}

/** What a use stands for past its wrappers and the members chosen of it, and how many they are. */
function climbed(use: Identifier): { readonly at: Node; readonly depth: number } {
  let at: Node = use;
  let depth = 0;
  for (;;) {
    const { parent } = at;
    if (isWrapper(parent)) at = parent;
    else if (
      (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
      parent.expression === at
    ) {
      at = parent;
      depth += 1;
    } else return { at, depth };
  }
}

/** The constant that only names the whole of what `at` is, whose own uses are the holder's. */
function wholeAlias(at: Node, depth: number): VariableDeclaration | undefined {
  const { parent } = at;
  return depth === 0 &&
    isVariableDeclaration(parent) &&
    Object.is(parent.initializer, at) &&
    isConstantAlias(parent)
    ? parent
    : undefined;
}

/** Whether the value `at` stands for is handed to code or held where code may write it unread. */
function handsOn(at: Node): boolean {
  const { parent } = at;
  if (isCallExpression(parent) || isNewExpression(parent)) {
    return !Object.is(parent.expression, at) && handedToCallee(parent, at);
  }
  if (isSpreadElement(parent))
    return isCallExpression(parent.parent) || isNewExpression(parent.parent);
  if (isBinaryExpression(parent)) {
    const kind = parent.operatorToken.kind;
    return (
      Object.is(parent.right, at) &&
      kind >= SyntaxKind.FirstAssignment &&
      kind <= SyntaxKind.LastAssignment
    );
  }
  if (isVariableDeclaration(parent))
    return isIdentifier(parent.name) && Object.is(parent.initializer, at);
  if (isArrowFunction(parent)) return Object.is(parent.body, at);
  if (isPropertyAssignment(parent)) return Object.is(parent.initializer, at);
  return (
    isReturnStatement(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isArrayLiteralExpression(parent) ||
    isExportAssignment(parent) ||
    isExportSpecifier(parent)
  );
}

/** A native that writes a member of what it is given, or a function that is not a borrowed method. */
function handedToCallee(call: CallExpression | NewExpression, at: Node): boolean {
  const callee = unwrapped(call.expression);
  const native = globalPathOf(callee)?.join('.');
  if (native !== undefined) return UNREAD_WRITERS.has(native);
  const borrowed = RECEIVER_FORMS.has(memberNameOf(callee) ?? '');
  return !(borrowed && Object.is(call.arguments?.[0], at));
}
