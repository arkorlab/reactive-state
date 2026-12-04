import {
  type CallExpression,
  type Node,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBigIntLiteral,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isThrowStatement,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { withResolversPromise } from './multipart-with-resolvers.ts';
import { constantValue } from './numbers.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Awaited native continuations retain original source-written possible fulfillment answers. */
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const FACTORY_METHODS: ReadonlySet<string> = new Set([
  'all',
  'allSettled',
  'any',
  'race',
  'reject',
  'resolve',
  'try',
]);
const FACTORIES: ReadonlySet<string> = new Set(
  [...FACTORY_METHODS].map((name) => `Promise.${name}`),
);
const REJECTS: ReadonlySet<string> = new Set(['Promise.reject']);
const UNDEFINED: ReadonlySet<string> = new Set(['undefined']);
const CONTINUATIONS: ReadonlySet<string> = new Set(['catch', 'finally', 'then']);

/** Existing native constructor, resolve and continuation results retain a possible Promise receiver. */
export function nativePromiseReceiver(
  expression: Expression,
  seen = new Set<Expression>(),
): boolean {
  const value = unwrapped(expression);
  if (seen.has(value)) return false;
  seen.add(value);
  if (directPromise(value)) return true;
  if (isIdentifier(value)) {
    const declaration = frameDeclarationOf(value);
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      !isIdentifier(declaration.name)
    )
      return false;
    const statement = declaration.parent.parent;
    if (
      !isVariableStatement(statement) ||
      !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    )
      return false;
    return (
      declaration.initializer !== undefined && nativePromiseReceiver(declaration.initializer, seen)
    );
  }
  if (!isCallExpression(value)) return false;
  if (nativePrefixArguments(value, FACTORIES, 0) !== undefined) return true;
  const method = unwrapped(value.expression);
  return (
    (isPropertyAccessExpression(method) || isElementAccessExpression(method)) &&
    ((FACTORY_METHODS.has(frameMemberName(method) ?? '') &&
      framedNativeConstructor(method.expression, PROMISES)) ||
      (CONTINUATIONS.has(frameMemberName(method) ?? '') &&
        nativePromiseReceiver(method.expression, seen)))
  );
}

/** Native construction and a source-known withResolvers promise retain their receiver identity. */
function directPromise(value: Expression): boolean {
  return (
    withResolversPromise(value) ||
    (isNewExpression(value) && framedNativeConstructor(value.expression, PROMISES))
  );
}

/** Only a directly rejected native Promise proves a rejection handler may supply the result. */
function directlyRejected(expression: Expression): boolean {
  const value = unwrapped(expression);
  if (isCallExpression(value)) return nativePrefixArguments(value, REJECTS, 0) !== undefined;
  if (!isNewExpression(value) || !framedNativeConstructor(value.expression, PROMISES)) return false;
  const prefix = framedArgumentPrefix(value, value.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const executor = prefix.values[0];
  if (executor === undefined) return false;
  return functionSources(executor).functions.some((fn) => {
    if (!isAnswering(fn) || answersLater(fn) || fn.body === undefined) return false;
    const parameters = fn.parameters.filter(
      (each) => !isIdentifier(each.name) || each.name.text !== 'this',
    );
    const reject = parameters[1];
    if (reject === undefined || !isIdentifier(reject.name) || reject.dotDotDotToken !== undefined)
      return false;
    const body = fn.body;
    let statement: Expression;
    if (isBlock(body)) {
      const first = body.statements[0];
      if (first === undefined || body.statements.length !== 1 || !isExpressionStatement(first))
        return false;
      statement = first.expression;
    } else {
      statement = body;
    }
    const settlement = unwrapped(statement);
    return (
      isCallExpression(settlement) &&
      isIdentifier(settlement.expression) &&
      frameDeclarationOf(settlement.expression) === reject
    );
  });
}

/** An immutable whole binding keeps its original initializer for settlement proof. */
function rejectedAlias(value: Identifier, seen: Set<Expression>): boolean {
  const declaration = frameDeclarationOf(value);
  if (
    declaration === undefined ||
    !isVariableDeclaration(declaration) ||
    !isIdentifier(declaration.name)
  )
    return false;
  const statement = declaration.parent.parent;
  if (
    !isVariableStatement(statement) ||
    !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
  )
    return false;
  return declaration.initializer !== undefined && certainlyRejected(declaration.initializer, seen);
}

/** An inline executor must visibly reject before it is safe to exclude the fulfillment handler. */
function certainlyRejected(expression: Expression, seen = new Set<Expression>()): boolean {
  const value = unwrapped(expression);
  if (seen.has(value)) return false;
  seen.add(value);
  if (isIdentifier(value)) return rejectedAlias(value, seen);
  if (isCallExpression(value))
    return nativePrefixArguments(value, REJECTS, 0) !== undefined || throwingThen(value);
  if (!isNewExpression(value) || !framedNativeConstructor(value.expression, PROMISES)) return false;
  const prefix = framedArgumentPrefix(value, value.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const input = prefix.values[0];
  if (input === undefined) return false;
  const executor = unwrapped(input);
  if (!isArrowFunction(executor) && !isFunctionExpression(executor)) return false;
  return directlyRejected(value);
}

/** A native then rejects when its inline fulfillment handler throws and no rejection handler recovers. */
function throwingThen(call: CallExpression): boolean {
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'then' ||
    !nativePromiseReceiver(member.expression)
  )
    return false;
  const receiver = unwrapped(member.expression);
  if (
    (!isCallExpression(receiver) && !isNewExpression(receiver)) ||
    !unchangedNativeBind(receiver, call, PROMISES)
  )
    return false;
  if (call.arguments.length > 2 || call.arguments.some((argument) => isSpreadElement(argument)))
    return false;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const handler = prefix.values[0];
  const rejected = prefix.values[1];
  if (handler === undefined || (rejected !== undefined && !framedQuietPrimitive(rejected)))
    return false;
  return throwingHandler(handler);
}

/** An inline synchronous handler whose only statement throws cannot fulfill the continuation. */
function throwingHandler(handler: Expression): boolean {
  const fn = unwrapped(handler);
  if (!(isArrowFunction(fn) || isFunctionExpression(fn)) || answersLater(fn) || !isBlock(fn.body))
    return false;
  const first = fn.body.statements[0];
  return fn.body.statements.length === 1 && first !== undefined && isThrowStatement(first);
}

/** A certainly rejected native receiver selects only the original second then handler. */
function rejectedThenAnswers(
  call: CallExpression,
  receiver: Expression,
): readonly Expression[] | undefined {
  if (!certainlyRejected(receiver)) return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  const rejected = prefix.values[1];
  return rejected === undefined
    ? []
    : functionSources(rejected).functions.flatMap((fn) => callableAnswers(fn, true));
}

/** A source-proven non-callable handler leaves the Promise's original fulfillment in place. */
function ignoredHandler(expression: Expression): boolean {
  const value = unwrapped(expression);
  return (
    framedNativeConstructor(value, UNDEFINED) ||
    isVoidExpression(value) ||
    isBigIntLiteral(value) ||
    [SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword].includes(
      value.kind,
    ) ||
    constantValue(value) !== undefined
  );
}

/** Only explicit awaited native receivers contribute handler answers, without invoking the callback. */
export function eventPromiseThenAnswers(
  call: CallExpression,
  receiverProof: (value: Expression) => boolean = nativePromiseReceiver,
  fulfillmentAnswers: (fn: Node, receiver: Expression) => readonly Expression[] = (fn) =>
    callableAnswers(fn, true),
): readonly Expression[] {
  const method = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    !CONTINUATIONS.has(frameMemberName(method) ?? '') ||
    !receiverProof(method.expression)
  )
    return [];
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  if (
    frameMemberName(method) === 'catch' &&
    (directlyRejected(method.expression) || certainlyRejected(method.expression))
  ) {
    const callback = prefix.values[0];
    if (callback !== undefined) {
      return functionSources(callback).functions.flatMap((fn) => callableAnswers(fn, true));
    }
  }
  if (frameMemberName(method) !== 'then') return [method.expression];
  const rejected = rejectedThenAnswers(call, method.expression);
  if (rejected !== undefined) return rejected;
  const callback = prefix.values[0];
  if (callback === undefined || ignoredHandler(callback)) return [method.expression];
  return functionSources(callback).functions.flatMap((fn) =>
    fulfillmentAnswers(fn, method.expression),
  );
}
