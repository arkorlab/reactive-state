import {
  type BindingName,
  type CallExpression,
  type Expression,
  type Node,
  type ParameterDeclaration,
  type Statement,
  isBindingElement,
  isBlock,
  isComputedPropertyName,
  isIdentifier,
  isIfStatement,
  isReturnStatement,
  isStatement,
  isSpreadElement,
  isThrowStatement,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { accessorStatements } from './array-accessor-completion.ts';
import { accessorExecutionChildren, accessorTargetMayThrow } from './array-accessor-control.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { framedQuietData, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantInitializer } from './framed-sources.ts';
import { type MetadataArgument, metadataParameters, omittedArgument } from './input-bindings.ts';
import { expandedInvocation } from './throw-arguments.ts';
import { parameterInitialization } from './throw-parameters.ts';

interface Failures {
  readonly reasons: readonly Expression[];
  readonly unread: boolean;
  readonly precedingMayThrow: boolean;
  readonly returnsValue: boolean;
  readonly returnsUndefined: boolean;
}
const FAILURES = new WeakMap<Answering, Failures>();

/** An async source method turns failures while binding its own call arguments into a rejection. */
export function asyncMethodBindingFailure(
  fn: Answering,
  call: CallExpression,
): {
  readonly invalid: boolean;
  readonly unread: boolean;
} {
  const given = expandedInvocation(call, constantInitializer).arguments;
  const spread = given.findIndex((argument) => isSpreadElement(argument));
  const parameters = metadataParameters(fn);
  const exact = spread === -1 ? parameters : parameters.slice(0, spread);
  const init = parameterInitialization({ parameters: exact }, given, constantInitializer);
  const unread =
    init.initializers.some(({ expression }) => accessorTargetMayThrow(expression)) ||
    parameters.some((parameter, index) => {
      if (spread === -1 || index < spread) return patternMayReject(parameter, given[index]);
      return (
        !isIdentifier(parameter.name) ||
        (parameter.initializer !== undefined && accessorTargetMayThrow(parameter.initializer))
      );
    });
  return { invalid: init.invalid, unread };
}

/** Promise callbacks bind their delivered input before the body can return or throw. */
export function promiseBindingFailure(
  fn: Answering,
  argument: MetadataArgument,
  defaults: readonly Expression[],
): { readonly invalid: boolean; readonly unread: boolean } {
  const parameters = metadataParameters(fn);
  const patterns = parameters.flatMap((parameter, index) =>
    isIdentifier(parameter.name) ? [] : [{ parameter, index }],
  );
  const invalid =
    argument !== 'unknown' &&
    patterns.length > 0 &&
    parameterInitialization(fn, argument === undefined ? [] : [argument], constantInitializer)
      .invalid;
  const unread =
    defaults.some((value) => accessorTargetMayThrow(value)) ||
    patterns.some(({ parameter, index }) =>
      patternMayReject(parameter, index === 0 ? argument : undefined),
    );
  return { invalid, unread };
}

/** The rest array is supplied by the engine, but a nested pattern still binds its element. */
function patternMayReject(parameter: ParameterDeclaration, supplied: MetadataArgument): boolean {
  const { name } = parameter;
  if (isIdentifier(name)) return false;
  if (computedBindingWork(name)) return true;
  if (parameter.dotDotDotToken !== undefined) {
    const nested = name.elements.some(
      (item) => isBindingElement(item) && item.name !== undefined && !isIdentifier(item.name),
    );
    return (
      nested &&
      supplied !== undefined &&
      (supplied === 'unknown' || !accessorLiteralArgument(supplied))
    );
  }
  if (supplied === 'unknown') return true;
  const actual = omittedArgument(supplied, new Map()) ? parameter.initializer : supplied;
  return actual !== undefined && !accessorLiteralArgument(actual);
}

/** Evaluating and converting a computed key can fail even for a literal object input. */
function computedBindingWork(name: BindingName): boolean {
  const pending = [name];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (isIdentifier(next)) continue;
    for (const item of next.elements) {
      if (!isBindingElement(item)) continue;
      const key = item.propertyName;
      if (key !== undefined && isComputedPropertyName(key) && !framedQuietPrimitive(key.expression))
        return true;
      if (item.name !== undefined) pending.push(item.name);
    }
  }
  return false;
}

/** Written throws retain their expressions; other potentially throwing work has an unread reason. */
export function promiseHandlerFailures(fn: Answering): Failures {
  const cached = FAILURES.get(fn);
  if (cached !== undefined) return cached;
  const result = handlerFailures(fn);
  FAILURES.set(fn, result);
  return result;
}

function handlerFailures({ body }: Answering): Failures {
  if (body === undefined || !isBlock(body))
    return {
      reasons: [],
      unread: body === undefined || !framedQuietData(body),
      precedingMayThrow: body === undefined,
      returnsValue: true,
      returnsUndefined: false,
    };
  const reasons: Expression[] = [];
  const pending: Statement[] = [];
  let returnMayThrow = false;
  let precedingMayThrow = false;
  const visit = (child: Node): void => {
    if (isStatement(child)) pending.push(child);
  };
  const completion = accessorStatements(body.statements, false, visit);
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isBlock(each)) accessorStatements(each.statements, false, visit);
    else if (isThrowStatement(each)) reasons.push(each.expression);
    else if (isIfStatement(each)) {
      accessorExecutionChildren(each, visit);
      precedingMayThrow ||= accessorTargetMayThrow(each.expression);
    } else if (isReturnStatement(each)) {
      returnMayThrow ||= each.expression !== undefined && !framedQuietData(each.expression);
    } else precedingMayThrow ||= accessorStatements([each], true).throws;
  }
  return {
    reasons,
    unread: precedingMayThrow || returnMayThrow,
    precedingMayThrow,
    returnsValue: completion.returnsValue,
    returnsUndefined: completion.normal || completion.returnsBare,
  };
}
