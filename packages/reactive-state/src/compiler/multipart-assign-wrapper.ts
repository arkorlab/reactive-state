import {
  type CallExpression,
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  isAwaitExpression,
  isCallExpression,
  isComputedPropertyName,
  isGetAccessorDeclaration,
  isSetAccessorDeclaration,
  isReturnStatement,
  isBigIntLiteral,
  SyntaxKind,
  isNoSubstitutionTemplateLiteral,
  isElementAccessExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isIdentifier,
  isStringLiteral,
  isNumericLiteral,
  isVariableDeclaration,
  isVariableDeclarationList,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedAssignedMembers, framedLiteralPrototypes } from './framed-object-members.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { possibleAwaitedValue, possiblePromiseValue } from './multipart-awaited.ts';

const ASSIGN = new Set(['Object.assign']);
const REFLECT_APPLY = new Set(['Reflect.apply']);
const SLOTS = { reflected: 3, prototypes: 64, aliases: 64 } as const;

/** Wrapped native assign copies preserve possible body sources and later definite overrides. */
export function possibleWrappedAssign(
  given: Expression,
  possibleOptions: (value: Expression) => boolean,
  possibleBody: (value: Expression) => boolean,
): boolean {
  const quiet = framedQuietSource(given);
  if (quiet === undefined) return exposedAssignResult(given);
  const source = unwrapped(quiet);
  if (!isCallExpression(source)) return false;
  const args = assignedArguments(source);
  if (args === undefined) return false;
  const target = args[0];
  if (target === undefined) return false;
  const original = framedQuietSource(target, undefined, Math.max(source.end, given.end));
  if (original === undefined) return isIdentifier(unwrapped(target));
  const object = unwrapped(original);
  if (!isObjectLiteralExpression(object)) return isIdentifier(unwrapped(target));
  if (activeAccessors(object)) return true;
  const sources = [object, ...args.slice(1)];
  const candidates = plainTarget(object)
    ? framedAssignedMembers(sources, 'body')
    : [
        ...framedSelectedValues(object, ['body'], given),
        ...sources.flatMap((value) => framedAssignedMembers([value], 'body')),
      ];
  return candidates.some((selected) => {
    return selected.keys.length === 0
      ? possibleBody(selected.value) || possibleAwaitedBody(selected.value, possibleBody)
      : possibleOptions(selected.value);
  });
}

/** A written assign result whose quiet alias proof failed may have gained a multipart body. */
function exposedAssignResult(given: Expression): boolean {
  const pending = [given];
  const seen = new Set<Expression>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) break;
    const value = unwrapped(current);
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > SLOTS.aliases) return true;
    if (isCallExpression(value) && assignedArguments(value) !== undefined) return true;
    if (!isIdentifier(value)) continue;
    pending.push(...assignAliasSources(value));
  }
  return false;
}

/** Initializers and whole writes retain possible assign-result sources. */
function assignAliasSources(value: Identifier): readonly Expression[] {
  const selected = frameBindingOf(value);
  if (
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(selected.binding) ||
    !isVariableDeclarationList(selected.binding.parent)
  )
    return [];
  const result: Expression[] = [];
  if (selected.binding.initializer !== undefined) result.push(selected.binding.initializer);
  if (!/^const\b/u.test(selected.binding.parent.getText(selected.binding.getSourceFile())))
    for (const assigned of framedAssignedSources(value))
      if (assigned.keys.length === 0) result.push(assigned.value);
  return result;
}

/** A plain data target has no source-written setter or prototype replacement. */
function plainTarget(object: ObjectLiteralExpression): boolean {
  return object.properties.every((property) => {
    if (isShorthandPropertyAssignment(property)) return true;
    if (!isPropertyAssignment(property)) return false;
    const name = property.name;
    if (isComputedPropertyName(name)) {
      const key = unwrapped(name.expression);
      return isStringLiteral(key) || isNumericLiteral(key) || isNoSubstitutionTemplateLiteral(key);
    }
    if (!isIdentifier(name) && !isStringLiteral(name) && !isNumericLiteral(name)) return false;
    return name.text !== '__proto__';
  });
}

/** Unproven target accessors may transform copies or generate a different body. */
function activeAccessors(target: ObjectLiteralExpression): boolean {
  const pending = [target];
  const seen = new Set<ObjectLiteralExpression>();
  while (pending.length > 0) {
    const object = pending.pop();
    if (object === undefined) break;
    if (seen.has(object)) continue;
    seen.add(object);
    if (seen.size > SLOTS.prototypes || hasActiveAccessor(object)) return true;
    for (const value of framedLiteralPrototypes(object)) {
      const prototype = unwrapped(framedQuietSource(value) ?? value);
      if (!isObjectLiteralExpression(prototype)) return true;
      pending.push(prototype);
    }
  }
  return false;
}

/** A nonempty setter or a getter without a literal answer may affect the copied body. */
function hasActiveAccessor(object: ObjectLiteralExpression): boolean {
  return object.properties.some((property) => {
    return (
      (isSetAccessorDeclaration(property) && (property.body?.statements.length ?? 1) > 0) ||
      (isGetAccessorDeclaration(property) && !quietGetter(property))
    );
  });
}

/** A literal-return getter cannot change its answer when an assign source is copied. */
function quietGetter(getter: GetAccessorDeclaration): boolean {
  const statements = getter.body?.statements;
  const only = statements?.[0];
  if (
    only === undefined ||
    statements?.length !== 1 ||
    !isReturnStatement(only) ||
    only.expression === undefined
  )
    return false;
  const value = unwrapped(only.expression);
  return (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isNumericLiteral(value) ||
    isBigIntLiteral(value) ||
    [SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword].includes(value.kind)
  );
}

/** Follow an awaited body when native-call certainty was lost in the wrapper. */
function possibleAwaitedBody(
  given: Expression,
  possibleBody: (value: Expression) => boolean,
): boolean {
  return possiblePromiseValue(given, (value) => {
    const source = unwrapped(value);
    return (
      isAwaitExpression(source) && possibleAwaitedValue(source, (answer) => possibleBody(answer))
    );
  });
}

/** Fixed native call, apply and Reflect.apply retain their original assign argument list. */
function assignedArguments(call: CallExpression): readonly Expression[] | undefined {
  const member = unwrapped(call.expression);
  if (framedNativeConstructor(member, REFLECT_APPLY)) return reflectedArguments(call);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  if (!framedNativeConstructor(member.expression, ASSIGN)) return undefined;
  const method = frameMemberName(member);
  if (method === 'call') {
    const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
    return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
      ? undefined
      : prefix.values.slice(1);
  }
  if (method !== 'apply') return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  const list = prefix.values[1];
  if (list === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return undefined;
  return framedAppliedArguments(call, list);
}

/** Fixed Reflect.apply retains the target assign method and its argument list. */
function reflectedArguments(call: CallExpression): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, SLOTS.reflected);
  const target = prefix.values[0];
  const list = prefix.values[2];
  if (
    target === undefined ||
    list === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0
  )
    return undefined;
  return framedNativeConstructor(target, ASSIGN) ? framedAppliedArguments(call, list) : undefined;
}
