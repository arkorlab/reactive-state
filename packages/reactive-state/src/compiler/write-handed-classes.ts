import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  isClassStaticBlockDeclaration,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isTypeReferenceNode,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameTypeOf } from './framed-bindings.ts';
import { constrainedOperands } from './local-type-constrained-operands.ts';
import { initialTypeReading, type TypeReading, typeReadingKey } from './local-type-environment.ts';
import { operandReadings } from './local-type-reading.ts';
import { memberReadings } from './local-type-selections.ts';
import type { Callees } from './write-handed-formals.ts';
import { memberName } from './write-member-names.ts';

/**
 * How the classes of the application's declare their members, for what a call of a member of
 * `this`, `super` or a value a class is declared as may run (`write-handed-this.ts`,
 * `write-handed-climb.ts`): a class and the classes it extends, and the names it declares.
 */

const RECEIVER_TYPES = 256;
const NO_BUILTINS = new Set<string>();
const receiverOperands = constrainedOperands((at) => operandReadings(at, NO_BUILTINS));

/** Whether a class member is static: one marked so, or a `static { … }` block, whose `this` is the class. */
export function isStatic(member: Node): boolean {
  if (isClassStaticBlockDeclaration(member)) return true;
  const { modifiers } = member as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true;
}

/** A class and all of its source-known bases, visiting each declaration once. */
export function lineOf(
  made: ClassLikeDeclaration,
  callees: Pick<Callees, 'classesOf'>,
): readonly ClassLikeDeclaration[] {
  const line = [made];
  const seen = new Set<ClassLikeDeclaration>(line);
  let index = 0;
  while (index < line.length) {
    const current = line[index];
    index += 1;
    const base = current?.heritageClauses
      ?.find((clause) => clause.token === SyntaxKind.ExtendsKeyword)
      ?.types.at(0);
    if (base === undefined || !isExpressionWithTypeArguments(base)) continue;
    for (const parent of callees.classesOf(base.expression)) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      line.push(parent);
    }
  }
  return line;
}

/** The name a class declares a method, a field or an accessor under; `null` of one it computes of anything else. */
export function declaredName(member: ClassElement): string | null | undefined {
  const named =
    isMethodDeclaration(member) ||
    isPropertyDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member);
  if (!named) return undefined;
  if (isPrivateIdentifier(member.name)) return member.name.text;
  return memberName(member.name) ?? null;
}

/** Whether `made` or a class it extends declares an instance member `name`, or one under a key it computes. */
function declaresMember(made: ClassLikeDeclaration, name: string, callees: Callees): boolean {
  return lineOf(made, callees).some((each) => {
    return each.members.some((member) => {
      if (isStatic(member)) return false;
      const declared = declaredName(member);
      return declared === null || declared === name;
    });
  });
}

/**
 * Whether `at`, a member a call names, is off a value declared as a class of the application's that
 * declares that member, or one under a key it computes, whatever the name: `target.replace(value)`
 * of `target: Store`.
 */
export function declaredMethod(at: Node, name: string, callees: Callees): boolean {
  const member = unwrapped(at as Expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const typed = frameTypeOf(member.expression);
  if (typed === undefined) return false;
  const selected = projectedReceiverTypes(initialTypeReading(typed.type), typed.keys);
  if (selected === undefined) return true;
  return selected.some((reading) => {
    return receiverOperands(reading).some(({ type }) => {
      return (
        isTypeReferenceNode(type) &&
        isIdentifier(type.typeName) &&
        callees.classesOf(type.typeName).some((made) => declaresMember(made, name, callees))
      );
    });
  });
}

/** Equivalent projected receivers share subsequent lookups while retaining generic and cycle context. */
function projectedReceiverTypes(
  start: TypeReading,
  keys: readonly string[],
): readonly TypeReading[] | undefined {
  let current = [start];
  let remaining = RECEIVER_TYPES;
  for (const key of keys) {
    const next = new Map<string, TypeReading>();
    for (const reading of current) {
      for (const entry of memberReadings(reading, [key], receiverOperands)) {
        const identity = JSON.stringify([
          typeReadingKey(entry),
          [...entry.aliases].toSorted((left, right) => left.localeCompare(right)),
        ]);
        if (next.has(identity)) continue;
        remaining -= 1;
        if (remaining < 0) return undefined;
        next.set(identity, entry);
      }
    }
    current = [...next.values()];
  }
  return current;
}
