import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { answersOf } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';

/** A source clone can delegate to another method on the same instance, including an overridden method. */
export function delegatedCloneAnswers(
  methods: ReadonlyMap<string, Node | readonly Node[]>,
): readonly Expression[] {
  const answers: Expression[] = [];
  const pending = ['clone'];
  const seen = new Set<string>();
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = methods.get(key);
    if (entry === undefined) continue;
    const returned = methodBodies(entry).flatMap((fn) =>
      isAnswering(fn) && !answersLater(fn) ? answersOf(fn) : [],
    );
    for (const answer of returned) {
      answers.push(answer);
      const delegated = receiverMethod(answer);
      if (delegated === undefined) continue;
      pending.push(delegated);
      answers.push(...passedArguments(answer, methods.get(delegated)));
    }
  }
  return answers;
}

/** A delegate that answers one of its parameters answers the argument its call gave that parameter. */
function passedArguments(
  answer: Expression,
  entry: Node | readonly Node[] | undefined,
): readonly Expression[] {
  const call = unwrapped(answer);
  if (entry === undefined || !isCallExpression(call)) return [];
  return methodBodies(entry).flatMap((fn) => {
    if (!isAnswering(fn) || answersLater(fn)) return [];
    return answersOf(fn).flatMap((returned) => {
      return framedFactoryArguments(returned, call, fn, {
        given: call.arguments,
        resolve: frameDeclarationOf,
      }).filter((value) => value !== returned);
    });
  });
}

/** Only a direct call on the current receiver dispatches through this instance's effective methods. */
function receiverMethod(answer: Expression): string | undefined {
  const call = unwrapped(answer);
  if (!isCallExpression(call)) return undefined;
  const target = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) ||
    unwrapped(target.expression).kind !== SyntaxKind.ThisKeyword
  )
    return undefined;
  return isPropertyAccessExpression(target) && isPrivateIdentifier(target.name)
    ? keyOf(target.name)
    : frameMemberName(target);
}
