import {
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isVariableDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { discardedRead } from './discarded-binding-read.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { objectMethods } from './held-object-methods.ts';
import { methodBodies } from './method-bodies.ts';
import { unknownMethod } from './method-uncertainty.ts';
import type { HeldObject } from './write-handed-alternatives.ts';
import { exposedName, outermost } from './write-handed-bound.ts';
import {
  type Callees,
  type Invocation,
  type Resolved,
  answersAt,
  invocationsOf,
  sameNode,
  writesAt,
} from './write-handed-formals.ts';
import { nativeWritten } from './write-handed-native-writes.ts';
import { changesReceiver, nativeReceivers } from './write-handed-natives.ts';
import { formalsWritten } from './write-handed-uses.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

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
  const methods = objectMethods(object);
  const member = methods.get(key);
  const method =
    member === undefined
      ? undefined
      : { functions: methodBodies(member), unread: unknownMethod(methods, key) };
  const exposure = {
    key,
    object,
    linked,
    handsOn: (use: Node) =>
      handsOn(use, callees, method === undefined ? undefined : { method, key }),
  };
  return through.some((each) => exposedName(each, exposure));
}

/** Track the exporting module's constant aliases and the effects of its local helper calls. */
export function exposedImportedReceiver(
  name: Identifier,
  key: string,
  callees: Callees,
  exposedOutside: (name: Identifier) => boolean,
): boolean {
  const pending = [name];
  const seen = new Set<Node>();
  const linked = new Set<Node>();
  const handed = (use: Node): boolean => {
    const at = outermost(use);
    const parent = at.parent;
    if (
      isVariableDeclaration(parent) &&
      sameNode(parent.initializer, at) &&
      isIdentifier(parent.name) &&
      constantInitializer(parent.name) !== undefined
    ) {
      pending.push(parent.name);
      return false;
    }
    return handsOn(use, callees);
  };
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const declared = frameDeclarationOf(current);
    if (declared === undefined || seen.has(declared)) continue;
    seen.add(declared);
    if (
      exposedOutside(current) ||
      prototypesGiven(current).length > 0 ||
      membersGiven(current).some(
        ({ path }) => path[0] === undefined || path[0] === key || path[0] === '__proto__',
      )
    )
      return true;
    if (
      exposedName(
        { name: current, whole: true },
        { key, object: constantInitializer(current), linked, handsOn: handed },
      )
    )
      return true;
  }
  return false;
}

/** The method an exposure asks about, and the key it is held at. */
interface Held {
  readonly method: Resolved;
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
function handsOn(use: Node, callees: Callees, held?: Held): boolean {
  const at = outermost(use);
  const call = at.parent;
  if (!isCallExpression(call) && !isNewExpression(call)) return true;
  if (sameNode(call.expression, at)) return true;
  const native = callees.nativePathOf(call.expression);
  if (native !== undefined) {
    if (nativeWritten(call).some((each) => sameNode(each, at))) return true;
    if (native === 'Reflect.apply')
      return invocationsOf(call, callees).some(
        (invoked) => sameNode(invoked.receiver, at) && changesReceiver(invoked.resolved),
      );
    return nativeReceivers(call, callees).some(
      ({ callback, receiver }) =>
        sameNode(receiver, at) && changesReceiver(callees.functionsOf(callback, [])),
    );
  }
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
    return changesReceiver(held.method);
  }
  if (resolved.unread || resolved.functions.length === 0) return true;
  const used = !discardedRead(at.parent);
  return resolved.functions.some((fn) => {
    const written = formalsWritten(fn, callees);
    return writesAt(written, actual, used) || (used && answersAt(written, actual));
  });
}
