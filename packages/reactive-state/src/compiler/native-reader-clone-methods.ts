import {
  type ClassLikeDeclaration,
  type Expression,
  isCallExpression,
  isClassLikeDeclaration,
  isElementAccessExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSourceFile,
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

/** The method table a delegated call reads on `this`: the instance's own, effective methods. */
type Methods = ReadonlyMap<string, Node | readonly Node[]>;

/**
 * A source clone can delegate to another method on the same instance, including an overridden
 * method; through `super` it reaches the classes above the one that writes the call, of `chain`.
 */
export function delegatedCloneAnswers(
  methods: Methods,
  chain?: readonly ClassLikeDeclaration[],
): readonly Expression[] {
  const answers: Expression[] = [];
  const pending: Delegate[] = [{ key: 'clone', via: 'this' }];
  const seen = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const stamp = `${next.via}:${superLevel(chain, next.from)}:${next.key}`;
    if (seen.has(stamp)) continue;
    seen.add(stamp);
    const entry = selectedMethod(next, methods, chain);
    if (entry === undefined) continue;
    const returned = methodBodies(entry).flatMap((fn) =>
      isAnswering(fn) && !answersLater(fn) ? answersOf(fn) : [],
    );
    for (const answer of returned) {
      answers.push(answer);
      const delegated = receiverMethod(answer);
      if (delegated === undefined) continue;
      pending.push(delegated);
      answers.push(...passedArguments(answer, selectedMethod(delegated, methods, chain)));
    }
  }
  return answers;
}

/** The index in `chain` of the first class above the one `from` names: a class it does not hold has all. */
function superLevel(
  chain: readonly ClassLikeDeclaration[] | undefined,
  from: ClassLikeDeclaration | undefined,
): number {
  return from === undefined ? 0 : (chain?.indexOf(from) ?? -1) + 1;
}

/** `this` selects the instance's own method; `super` the nearest one of the name above the class that writes it. */
function selectedMethod(
  delegate: Delegate,
  methods: Methods,
  chain: readonly ClassLikeDeclaration[] | undefined,
): Node | readonly Node[] | undefined {
  if (delegate.via === 'this') return methods.get(delegate.key);
  if (chain === undefined) return undefined;
  const above = chain.slice(superLevel(chain, delegate.from));
  for (const declared of above) {
    const own = new Map<string, Node | readonly Node[]>();
    memberEntries(declared, own, { statics: false, fields: false });
    const entry = own.get(delegate.key);
    if (entry !== undefined) return entry;
  }
  return undefined;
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

/** A delegated method, by its key, and the receiver the call selects it on: `this`, or `super` in `from`. */
interface Delegate {
  readonly key: string;
  readonly via: 'super' | 'this';
  readonly from?: ClassLikeDeclaration;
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
  if (receiver !== SyntaxKind.SuperKeyword) return { key, via: 'this' };
  const from = enclosingClass(call);
  return from === undefined ? { key, via: 'super' } : { from, key, via: 'super' };
}

/** The class a `super` call is written in, which is where its prototype is the class's base. */
function enclosingClass(node: Node): ClassLikeDeclaration | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent)
    if (isClassLikeDeclaration(at)) return at;
  return undefined;
}
