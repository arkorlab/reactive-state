import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import type { HeldObject } from './write-handed-alternatives.ts';
import { exposedName, outermost } from './write-handed-bound.ts';
import {
  type Callees,
  type Invocation,
  invocationsOf,
  sameNode,
  writesAt,
} from './write-handed-formals.ts';
import { nativeWritten } from './write-handed-native-writes.ts';
import { changesReceiver } from './write-handed-natives.ts';
import { formalsWritten } from './write-handed-uses.ts';
import { memberName } from './write-member-names.ts';

/**
 * Whether code may have replaced a method a callee is read as through a name that holds its object
 * (`write-handed-callees.ts`): a read of the name that hands the object to code that may.
 */

/**
 * Whether code may have replaced the method `held` reads off its object through a name it was read
 * through (`exposedName`): the reads that hand that object on from one of them to the next are
 * those names' own.
 */
export function exposedHeld({ object, key, through }: HeldObject, callees: Callees): boolean {
  const linked = new Set<Node>(through.map(({ name }) => name));
  const method = methodOf(object, key);
  const exposure = {
    key,
    object,
    linked,
    handsOn: (use: Node) =>
      handsOn(use, callees, method === undefined ? undefined : { method, key }),
  };
  return through.some((each) => exposedName(each, exposure));
}

/** The function an object the code writes holds as its member `key`: a method, a function or an arrow written there. */
function methodOf(object: ObjectLiteralExpression, key: string): Node | undefined {
  const member = object.properties.findLast(
    (each) => !isSpreadAssignment(each) && memberName(each.name) === key,
  );
  if (member === undefined) return undefined;
  if (isMethodDeclaration(member)) return member;
  if (!isPropertyAssignment(member)) return undefined;
  const value = member.initializer;
  return isFunctionExpression(value) || isArrowFunction(value) ? value : undefined;
}

/** The method an exposure asks about, and the key it is held at. */
interface Held {
  readonly method: Node;
  readonly key: string;
}

/**
 * Whether `callee`, what a borrowed call runs with another object as `this`, is the method `held`
 * reads off a name that holds the same object as `receiver`: `source.pipeTo.call(source, …)`.
 */
function runsHeldMethod(callee: Expression | undefined, receiver: Expression, held: Held): boolean {
  if (callee === undefined) return false;
  const member = unwrapped(callee);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  if (frameMemberName(member) !== held.key) return false;
  const owner = unwrapped(member.expression);
  const given = unwrapped(receiver);
  if (!isIdentifier(owner) || !isIdentifier(given)) return false;
  const declaration = frameDeclarationOf(owner);
  return declaration !== undefined && declaration === frameDeclarationOf(given);
}

/**
 * Whether `use`, a read of a name that holds an object, may hand the object to code that replaces a
 * member of it: anything but an argument of a call whose functions write nothing they land it at —
 * the language's as `nativeWritten` reads them, the application's as `formalsWritten` does.
 */
function handsOn(use: Node, callees: Callees, held: Held | undefined): boolean {
  const at = outermost(use);
  const call = at.parent;
  if (!isCallExpression(call) && !isNewExpression(call)) return true;
  if (sameNode(call.expression, at)) return true;
  if (callees.nativePathOf(call.expression) !== undefined)
    return nativeWritten(call).some((each) => sameNode(each, at));
  let landed = false;
  for (const invocation of invocationsOf(call, callees)) {
    const exposes = exposedBy(invocation, at, callees, held);
    if (exposes === true) return true;
    landed ||= exposes === false;
  }
  return !landed;
}

/**
 * Whether `invocation` hands `at` to code that may replace a member of it; `undefined` where it
 * hands it nothing. The receiver of a borrowed call of the held method itself is replaced through
 * only where that method changes its `this`.
 */
function exposedBy(
  { callee, resolved, actuals, receiver }: Invocation,
  at: Node,
  callees: Callees,
  held: Held | undefined,
): boolean | undefined {
  const actual = actuals.find((each) => sameNode(each.node, at));
  if (actual === undefined) {
    if (receiver === undefined || !sameNode(receiver, at)) return undefined;
    if (held === undefined || !runsHeldMethod(callee, receiver, held)) return true;
    return changesReceiver({ functions: [held.method], unread: false });
  }
  if (resolved.unread || resolved.functions.length === 0) return true;
  return resolved.functions.some((fn) => writesAt(formalsWritten(fn, callees), actual));
}
