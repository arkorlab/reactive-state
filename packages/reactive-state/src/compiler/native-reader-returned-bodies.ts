import {
  type CallExpression,
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type NewExpression,
  type PropertyDeclaration,
  isArrowFunction,
  isCallExpression,
  isConstructorDeclaration,
  isExpressionStatement,
  isFunctionExpression,
  isNewExpression,
  isPrivateIdentifier,
  isReturnStatement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import {
  framedConstructionTargets,
  framedPossibleSubclassChain,
  type SubclassChain,
} from './framed-constructors.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { answersOf, isInstanceField } from './kept-code.ts';
import { BODY_TYPES } from './native-body-consumers.ts';
import { ordinaryBodyMember, returnsReplacement } from './native-reader-explicit-subclass.ts';
import { memberName } from './write-member-names.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

const CONSTRUCT = new Set(['Reflect.construct']);
type Selection = string | null | undefined;
type Given = readonly Expression[] | null;
interface BodyRead {
  readonly value: Expression;
  readonly selection: Selection;
}

/** Fixed native wrappers select the same constructor as direct and spread reflected construction. */
export function bodyConstructionTargets(value: Expression): readonly Expression[] {
  const direct = framedConstructionTargets(value);
  if (direct !== undefined) return direct;
  const target = isCallExpression(value) ? nativePairArguments(value, CONSTRUCT)?.[0] : undefined;
  return target === undefined ? [] : [target];
}

/** A subclass applies its instance fields to a replacement returned by an ancestor's constructor. */
export function returnedBodyValues(value: Expression, selection: Selection): readonly BodyRead[] {
  if (!isNewExpression(value) && !isCallExpression(value)) return [];
  const found: BodyRead[] = [];
  for (const target of bodyConstructionTargets(value)) {
    const chain = framedPossibleSubclassChain(target, BODY_TYPES);
    if (chain !== undefined) found.push(...replacementReads(chain, selection, value));
  }
  return found;
}

/** What a `new` hands the constructor, or a reflected construction's list, where the code shows it. */
function constructionArguments(creation: CallExpression | NewExpression): Given {
  if (isNewExpression(creation)) return creation.arguments ?? [];
  const list = nativePairArguments(creation, CONSTRUCT)?.[1];
  return list === undefined ? null : (framedAppliedArguments(creation, list) ?? null);
}

/** A constructor that answers one of its parameters answers the argument the construction gave it. */
function constructorAnswers(
  ctor: ConstructorDeclaration,
  creation: CallExpression | NewExpression,
  given: Given,
): readonly Expression[] {
  return answersOf(ctor).flatMap((returned) =>
    framedFactoryArguments(returned, creation, ctor, { given, resolve: frameDeclarationOf }),
  );
}

function replacementReads(
  chain: SubclassChain,
  method: Selection,
  creation: CallExpression | NewExpression,
): readonly BodyRead[] {
  const found: BodyRead[] = [];
  let selection = method;
  // Only the first constructor reads the construction's own arguments; a base's reads what `super` gives it.
  let given = constructionArguments(creation);
  for (const declared of chain.classes) {
    const ctor = declared.members
      .filter(isConstructorDeclaration)
      .find((member) => member.body !== undefined);
    if (ctor !== undefined) {
      for (const value of constructorAnswers(ctor, creation, given))
        found.push({ value, selection });
      given = null;
      if (returnsReplacement(ctor)) break;
    }
    if (typeof selection !== 'string') continue;
    const field = selectedInstanceField(declared, ctor, selection, chain);
    if (field === 'quiet') break;
    if (field === 'possible') selection = null;
  }
  return found;
}

/** Inspect later fields first, since the last runtime installation wins on the returned object. */
function selectedInstanceField(
  declared: ClassLikeDeclaration,
  ctor: ConstructorDeclaration | undefined,
  method: string,
  chain: SubclassChain,
): 'quiet' | 'possible' | undefined {
  if (constructorMayInstall(ctor)) return 'possible';
  for (const member of declared.members.toReversed()) {
    if (!isInstanceField(member) || member.initializer === undefined) continue;
    const observation = fieldObservation(member, member.initializer, method, chain);
    if (observation !== undefined) return observation;
  }
  return undefined;
}

/** A later initializer can mask the method or assign the previously installed slot. */
function fieldObservation(
  member: PropertyDeclaration,
  initializer: Expression,
  method: string,
  chain: SubclassChain,
): 'quiet' | 'possible' | undefined {
  const value = unwrapped(initializer);
  const callable = isArrowFunction(value) || isFunctionExpression(value);
  const key = memberName(member.name);
  if (key === method && !isPrivateIdentifier(member.name)) {
    return callable && !ordinaryBodyMember(member, method, chain.classes) ? 'quiet' : 'possible';
  }
  if (key === undefined && !isPrivateIdentifier(member.name)) return 'possible';
  if (!callable && !framedQuietData(value)) return 'possible';
  return undefined;
}

/** Statements after super may replace a field that the derived class initialized, but a `return this` does not. */
function constructorMayInstall(ctor: ConstructorDeclaration | undefined): boolean {
  return (
    ctor?.body?.statements.some((statement) => {
      if (isReturnStatement(statement))
        return (
          statement.expression !== undefined &&
          unwrapped(statement.expression).kind !== SyntaxKind.ThisKeyword
        );
      return (
        !isExpressionStatement(statement) ||
        !isCallExpression(statement.expression) ||
        statement.expression.expression.kind !== SyntaxKind.SuperKeyword
      );
    }) === true
  );
}
