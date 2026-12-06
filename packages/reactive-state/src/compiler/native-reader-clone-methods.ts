import {
  type ClassLikeDeclaration,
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
import { keyOf, memberEntries } from './class-member-entries.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { answersOf } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';

/** The method table a delegated call reads: `this` the instance's own, `super` those of its classes. */
type Methods = ReadonlyMap<string, Node | readonly Node[]>;

/** A source clone can delegate to another method on the same instance, including an overridden method. */
export function delegatedCloneAnswers(
  methods: Methods,
  inherited?: Methods,
): readonly Expression[] {
  const tables = { super: inherited, this: methods };
  const answers: Expression[] = [];
  const pending: Delegate[] = [{ key: 'clone', via: 'this' }];
  const seen = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const stamp = `${next.via}:${next.key}`;
    if (seen.has(stamp)) continue;
    seen.add(stamp);
    const entry = tables[next.via]?.get(next.key);
    if (entry === undefined) continue;
    const returned = methodBodies(entry).flatMap((fn) =>
      isAnswering(fn) && !answersLater(fn) ? answersOf(fn) : [],
    );
    for (const answer of returned) {
      answers.push(answer);
      const delegated = receiverMethod(answer);
      if (delegated === undefined) continue;
      pending.push(delegated);
      answers.push(...passedArguments(answer, tables[delegated.via]?.get(delegated.key)));
    }
  }
  return answers;
}

/** `super` reaches the prototype members of any class of the chain: the overridden one is the base's own. */
export function inheritedMethods(classes: readonly ClassLikeDeclaration[]): Methods {
  const inherited = new Map<string, readonly Node[]>();
  for (const declared of classes) {
    const own = new Map<string, Node | readonly Node[]>();
    memberEntries(declared, own, { statics: false, fields: false });
    for (const [key, entry] of own)
      inherited.set(key, [...(inherited.get(key) ?? []), ...methodBodies(entry)]);
  }
  return inherited;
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

/** A delegated method, by its key, and the receiver the call selects it on: `this` or `super`. */
interface Delegate {
  readonly key: string;
  readonly via: 'super' | 'this';
}

/** Only a direct call on the current receiver or its `super` dispatches through the instance's classes. */
function receiverMethod(answer: Expression): Delegate | undefined {
  const call = unwrapped(answer);
  if (!isCallExpression(call)) return undefined;
  const target = unwrapped(call.expression);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  const receiver = unwrapped(target.expression).kind;
  if (receiver !== SyntaxKind.ThisKeyword && receiver !== SyntaxKind.SuperKeyword) return undefined;
  const key =
    isPropertyAccessExpression(target) && isPrivateIdentifier(target.name)
      ? keyOf(target.name)
      : frameMemberName(target);
  if (key === undefined) return undefined;
  return { key, via: receiver === SyntaxKind.SuperKeyword ? 'super' : 'this' };
}
