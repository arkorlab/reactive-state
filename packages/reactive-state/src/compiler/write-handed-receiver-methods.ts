import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isNewExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  type Node,
  type ParameterDeclaration,
  type PropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer, framedSourceValues } from './framed-sources.ts';
import { selected } from './input-selections.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { isListingMethod } from './native-member-values.ts';
import { callableAnswers } from './write-call-returns.ts';
import { boundActuals } from './write-handed-bound.ts';
import { type Callees, formalsOf, isCallable } from './write-handed-formals.ts';
import { objectCallbackMayWrite } from './write-handed-object-callbacks.ts';
import { rootAndKeys } from './write-handed-syntax.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

const ARRAY_LISTINGS: ReadonlySet<string> = new Set([
  'Object.entries',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.keys',
  'Object.values',
  'Reflect.ownKeys',
]);
const ARRAY_COPIES: ReadonlySet<string> = new Set([
  'concat',
  'filter',
  'flat',
  'flatMap',
  'map',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);

/** A callback method may be supplied by application code with a writing receiver. */
export function callbackMethodMayWrite(member: Node, name: string, callees: Callees): boolean {
  if (!isExpression(member)) return true;
  const at = unwrapped(member);
  if (!isElementAccessExpression(at) && !isPropertyAccessExpression(at)) return true;
  const seen = new Set<Expression>();
  const pending = [at.expression];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const receiver = unwrapped(next);
    if (seen.has(receiver)) continue;
    seen.add(receiver);
    const inputs = callbackReceiverInputs(receiver, name, callees);
    if (inputs === undefined) return true;
    pending.push(...inputs);
  }
  return false;
}

/** The receiver's alternatives, empty for a settled reader and unknown when its method may write. */
function callbackReceiverInputs(
  receiver: Expression,
  name: string,
  callees: Callees,
): readonly Expression[] | undefined {
  const alternatives = receiverAlternatives(receiver);
  if (alternatives !== undefined) return alternatives;
  if (unboundNativeReceiver(receiver, callees))
    return openCallbackPrototype(name, callees) ? undefined : [];
  if (receiverReference(receiver)) return projectedReceiverInputs(receiver, name, callees);
  return literalMethodMayWrite(receiver, name, callees) ? undefined : [];
}

/** The values a condition, a logical operand or a comma picks among, each read as the receiver. */
function receiverAlternatives(value: Expression): readonly Expression[] | undefined {
  return isConditionalExpression(value) || isBinaryExpression(value)
    ? framedSourceValues(value)
    : undefined;
}

/** Whether a native prototype that implements this callback method may have been changed. */
function openCallbackPrototype(name: string, callees: Callees): boolean {
  return (
    callees.nativeOpen('Array') ||
    (name === 'forEach' && (callees.nativeOpen('Map') || callees.nativeOpen('Set'))) ||
    [...TYPED_ARRAY_CONSTRUCTORS].some((native) => callees.nativeOpen(native))
  );
}

/**
 * What the calls a walk followed into helpers handed each formal of the function they ran: the
 * arguments as written, and the formal's own default.
 */
type HandedFormals = Map<ParameterDeclaration, readonly Expression[]>;

type Handed = ReadonlyMap<ParameterDeclaration, readonly Expression[]>;

const UNHANDED: Handed = new Map();

/**
 * A method on an unbound formal follows the language's reading until its source shows a replacement;
 * a formal of a helper the walk followed is bound by that call (`handed`), and is not unbound.
 */
function unboundNativeReceiver(
  receiver: Expression,
  callees: Callees,
  handed: Handed = UNHANDED,
): boolean {
  let current = unwrapped(receiver);
  while (!isIdentifier(current)) {
    if (isCallExpression(current)) {
      const method = unwrapped(current.expression);
      if (!ARRAY_COPIES.has(frameMemberName(method) ?? '')) return false;
      current = method;
    }
    if (!isPropertyAccessExpression(current) && !isElementAccessExpression(current)) return false;
    current = unwrapped(current.expression);
  }
  const binding = frameDeclarationOf(current);
  return (
    binding !== undefined &&
    isParameterDeclaration(binding) &&
    !handed.has(binding) &&
    boundActuals(binding, callees) === undefined &&
    prototypesGiven(current).length === 0 &&
    membersGiven(current).length === 0
  );
}

/** Names and member paths can refer to actuals bound at the helper's call sites. */
function receiverReference(
  value: Expression,
): value is Identifier | PropertyAccessExpression | ElementAccessExpression {
  return (
    isIdentifier(value) || isPropertyAccessExpression(value) || isElementAccessExpression(value)
  );
}

/** Any replacement along this path can change the selected implementation. */
function changedReceiverPath(root: Expression, target: readonly (string | undefined)[]): boolean {
  const seen = new Set<Expression>();
  let value = unwrapped(root);
  while (isIdentifier(value)) {
    if (seen.has(value) || prototypesGiven(value).length > 0) return true;
    seen.add(value);
    if (
      membersGiven(value).some(({ path }) => {
        return (
          path.length <= target.length &&
          path.every(
            (key, index) =>
              key === undefined || target[index] === undefined || key === target[index],
          )
        );
      })
    )
      return true;
    const next = constantInitializer(value);
    if (next === undefined) return false;
    value = unwrapped(next);
  }
  return false;
}

/** Follow a closed member path on each actual bound to a formal receiver. */
function projectedReceiverInputs(
  receiver: Expression,
  name: string,
  callees: Callees,
  handed: Handed = UNHANDED,
): readonly Expression[] | undefined {
  if (isIdentifier(receiver)) return receiverInputs(receiver, name, callees, handed);
  const { root, keys } = rootAndKeys(receiver);
  if (!isIdentifier(root)) return undefined;
  const target = [...keys, name];
  if (changedReceiverPath(root, target)) return undefined;
  const inputs = receiverInputs(root, keys[0] ?? name, callees, handed);
  if (inputs === undefined) return undefined;
  const values: Expression[] = [];
  for (let value of inputs) {
    for (const [index, key] of keys.entries()) {
      if (changedReceiverPath(value, target.slice(index))) return undefined;
      const member = selected(value, key);
      if (member.unknown || member.value === undefined) return undefined;
      value = member.value;
    }
    values.push(value);
  }
  return values;
}

/** A receiver name keeps its inputs only while the chosen member has not been replaced. */
function receiverInputs(
  receiver: Identifier,
  name: string,
  callees: Callees,
  handed: Handed = UNHANDED,
): readonly Expression[] | undefined {
  if (prototypesGiven(receiver).length > 0) return undefined;
  const replaced = membersGiven(receiver).some(({ path }) => {
    const [key] = path;
    return key === name || key === undefined || key === '__proto__';
  });
  if (replaced) return undefined;
  const binding = frameDeclarationOf(receiver);
  if (binding !== undefined && isParameterDeclaration(binding)) {
    const actuals = handed.get(binding) ?? boundActuals(binding, callees);
    if (actuals !== undefined && actuals.length > 0) return actuals;
  }
  const constant = constantInitializer(receiver) ?? callees.importedReceiver?.(receiver, name);
  return constant === undefined ? undefined : [constant];
}

function literalMethodMayWrite(receiver: Expression, name: string, callees: Callees): boolean {
  if (isArrayLiteralExpression(receiver))
    return callees.nativeOpen('Array') || !isListingMethod('Array', name);
  if (
    isStringLiteral(receiver) ||
    isNoSubstitutionTemplateLiteral(receiver) ||
    isTemplateExpression(receiver)
  )
    return callees.nativeOpen('String') || !isListingMethod('String', name);
  if (isCallExpression(receiver) || isNewExpression(receiver)) {
    const path = callees.nativePathOf(receiver.expression);
    if (path === undefined && isCallExpression(receiver))
      return !closedArrayCopy(receiver, name, callees);
    return !nativeCallbackReceiver(path, name, isNewExpression(receiver), callees);
  }
  if (!isObjectLiteralExpression(receiver)) return true;
  return objectCallbackMayWrite(receiver, name, callees);
}

interface MethodReceiver {
  readonly value: Expression;
  readonly name: string;
}

/** A copy retains native methods when all its possible inputs are closed native arrays. */
function closedArrayCopy(call: CallExpression, name: string, callees: Callees): boolean {
  const pending: MethodReceiver[] = [{ value: call, name }];
  const seen = new Map<Expression, Set<string>>();
  const roots = new Set<Expression>();
  const methods = new Set<string>();
  const handed: HandedFormals = new Map();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const value = unwrapped(source.value);
    const checked = seen.get(value) ?? new Set<string>();
    if (checked.has(source.name)) continue;
    seen.set(value, checked.add(source.name));
    methods.add(source.name);
    if (unboundNativeReceiver(value, callees, handed)) {
      roots.add(value);
    } else if (receiverReference(value)) {
      const inputs = projectedReceiverInputs(value, source.name, callees, handed);
      const { root, keys } = rootAndKeys(value);
      if (
        inputs === undefined ||
        inputs.length === 0 ||
        changedReceiverPath(root, [...keys, 'constructor'])
      )
        return false;
      pending.push(...inputs.map((input) => ({ value: input, name: source.name })));
    } else {
      const behind = receiversBehind(value, source.name, callees, handed);
      if (behind === undefined) roots.add(value);
      else pending.push(...behind);
    }
  }
  return (
    roots.size > 0 &&
    [...roots].every((value) => {
      if (unboundNativeReceiver(value, callees))
        return [...methods].every((method) => !openCallbackPrototype(method, callees));
      if (isArrayLiteralExpression(value))
        return (
          !callees.nativeOpen('Array') &&
          [...methods].every((method) => isListingMethod('Array', method))
        );
      if (!isCallExpression(value) && !isNewExpression(value)) return false;
      const path = callees.nativePathOf(value.expression);
      return [...methods].every((method) =>
        nativeCallbackReceiver(path, method, isNewExpression(value), callees),
      );
    })
  );
}

/**
 * The receivers a value stands for where it passes another on: the one a native copying method was
 * called on, an alternative of a condition or a logical operand, or each answer of a function the
 * compile reads that is called with it. None where it is a receiver of its own.
 */
function receiversBehind(
  value: Expression,
  name: string,
  callees: Callees,
  handed: HandedFormals,
): readonly MethodReceiver[] | undefined {
  const input = copyInput(value);
  if (input !== undefined) return [input];
  const behind = receiverAlternatives(value) ?? helperAnswers(value, callees, handed);
  return behind?.map((each) => ({ value: each, name }));
}

/**
 * What a call of a function the compile reads, and reads alone, answers: each of its returns, where
 * the formals they name stand for what this call hands them (`handed`). None where the call spreads
 * its arguments, which hides what each formal is.
 */
function helperAnswers(
  value: Expression,
  callees: Callees,
  handed: HandedFormals,
): readonly Expression[] | undefined {
  if (!isCallExpression(value) || value.arguments.some((each) => isSpreadElement(each)))
    return undefined;
  const { functions, unread } = callees.functionsOf(value.expression, []);
  if (unread || functions.length === 0) return undefined;
  const answers = functions.flatMap((fn) => callableAnswers(fn, false));
  if (answers.length === 0) return undefined;
  for (const fn of functions) {
    if (!isCallable(fn)) continue;
    for (const [index, formal] of formalsOf(fn).entries()) {
      if (!isIdentifier(formal.name) || formal.dotDotDotToken !== undefined) continue;
      const given = [value.arguments[index], formal.initializer];
      handed.set(formal, [
        ...(handed.get(formal) ?? []),
        ...given.filter((each) => each !== undefined),
      ]);
    }
  }
  return answers;
}

/** Which receiver must supply the particular native copying method that produced this value. */
function copyInput(value: Expression): MethodReceiver | undefined {
  if (!isCallExpression(value)) return undefined;
  const member = unwrapped(value.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const name = frameMemberName(member);
  return name !== undefined && ARRAY_COPIES.has(name)
    ? { value: member.expression, name }
    : undefined;
}

/** A closed native constructor or its own factory gives an instance with that method. */
function nativeCallbackReceiver(
  path: string | undefined,
  name: string,
  constructed: boolean,
  callees: Callees,
): boolean {
  if (path === undefined) return false;
  const [owner, factory, ...rest] = path.split('.');
  if (owner === undefined || rest.length > 0 || callees.nativeOpen(owner)) return false;
  if (ARRAY_LISTINGS.has(path)) return closedListing(path, name, constructed, callees);
  if (factory !== undefined && (constructed || !['from', 'of'].includes(factory))) return false;
  if (owner === 'Array') return isListingMethod(owner, name);
  if (TYPED_ARRAY_CONSTRUCTORS.has(owner))
    return (
      (constructed || factory !== undefined) && name !== 'flatMap' && isListingMethod(owner, name)
    );
  return (
    constructed &&
    factory === undefined &&
    (owner === 'Map' || owner === 'Set') &&
    name === 'forEach'
  );
}

/** Calling an unchanged listing creates an ordinary array with native methods. */
function closedListing(
  path: string,
  name: string,
  constructed: boolean,
  callees: Callees,
): boolean {
  return (
    !constructed &&
    !callees.nativeOpen(path) &&
    !callees.nativeOpen('Array') &&
    isListingMethod('Array', name)
  );
}
