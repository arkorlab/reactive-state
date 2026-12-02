import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { elementContext, type returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

/**
 * What a call of a member of an instance may answer of what the instance's construction handed: a
 * closure its constructor stores — `this.get = () => state` — answers what the closure reads, which
 * `write-constructor-actuals.ts` takes for every argument, whole; a closure, a method or a getter
 * that answers what it reads of `this` answers what the instance keeps there; and a function the
 * construction hands, which a field keeps, answers what it answers. Where the compile resolves no source
 * function the callee is (`functionSources`), the receiver is queried at the member — a name the
 * callee is, whole — and of what it holds, what a construction handed (`kept`) is an answer; what
 * another module holds is followed there for that alone (`memberCall`), and nothing the receiver's
 * own module holds is.
 */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/**
 * What `call` may answer of what a construction handed, where the callee is a member of a receiver
 * — or a name given one — that holds it: the receiver at the member, or the name whole.
 */
export function heldByMemberCall(
  call: CallExpression,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const callee = unwrapped(call.expression);
  // A function the code shows answers by its own reader; an import may be an instance's member.
  if (functionSources(callee).functions.length > 0) return [];
  const member = isPropertyAccessExpression(callee) || isElementAccessExpression(callee);
  const key = member ? frameMemberName(callee) : undefined;
  // The member itself: no await of the answer, nor an element of it, applies to it.
  const context = elementContext(shiftedContext(scene, Infinity), false);
  const value = member ? callee.expression : callee;
  return held(value, key === undefined ? [] : [key], context).flatMap(
    (each): readonly HeldImport[] => {
      if (each.kept === true) return [{ ...each, fromCall: true }];
      return each.local === true ? [] : [{ ...each, memberCall: true, fromCall: true }];
    },
  );
}
