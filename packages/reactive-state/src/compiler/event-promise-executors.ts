import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isBindingElement,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpression,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
} from 'typescript/ast';

import { isAnswering, type Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { boundResolverInput } from './event-bound-resolver.ts';
import { constructedThenableInputs } from './event-class-thenables.ts';
import { executorWalk, isGenerator, resolverReach } from './event-executor-reach.ts';
import { moduleValues, reachedValues } from './event-executor-values.ts';
import { objectThenGetterFunctions } from './event-object-then-getter.ts';
import { objectBinding, objectThisInputs } from './event-object-this.ts';
import type { ResolverUses } from './event-resolver-holders.ts';

export { objectThisInputs } from './event-object-this.ts';
import {
  addRestInputs,
  resolverContainerReference,
  type RestInputs,
} from './event-resolver-containers.ts';
import { nullPrototype } from './exported-prototypes.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { answersOf } from './kept-code.ts';
import { lentValues } from './native-prototype-lending.ts';
import { memberName } from './write-member-names.ts';

/** Original native Promise executor resolve calls supply possible explicitly awaited Event values. */
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const REFLECT_APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);
const INPUTS = { reflected: 3 } as const;

interface ResolverScope {
  readonly parameters: ReadonlySet<Node>;
  readonly restIndex: number | undefined;
  readonly inputs?: ReadonlyMap<ParameterDeclaration, Set<Expression>>;
  readonly restInputs?: RestInputs;
}
interface ResolverRoot {
  readonly parameter: Node;
  readonly restIndex: number | undefined;
}

/** Whole aliases and a selected rest slot retain their original resolver declaration. */
function resolverDeclaration(
  expression: Expression,
  restIndex: number | undefined,
): Node | undefined {
  const seen = new Set<Expression>();
  let value = unwrapped(expression);
  while (!seen.has(value)) {
    seen.add(value);
    if (isElementAccessExpression(value) || isPropertyAccessExpression(value))
      return restMemberDeclaration(value, restIndex);
    if (!isIdentifier(value)) return undefined;
    const declared = frameDeclarationOf(value);
    if (declared !== undefined && isParameterDeclaration(declared))
      return resolverParameter(value, declared, restIndex);
    const alias = constantResolverAlias(declared);
    if (alias === undefined) return undefined;
    value = unwrapped(alias);
  }
  return undefined;
}

/** A numeric rest member names only the corresponding native resolver position. */
function restMemberDeclaration(value: Expression, restIndex: number | undefined): Node | undefined {
  if (!isElementAccessExpression(value) && !isPropertyAccessExpression(value)) return undefined;
  const root = unwrapped(value.expression);
  if (!isIdentifier(root) || frameMemberName(value) !== String(restIndex)) return undefined;
  const declared = frameDeclarationOf(root);
  return declared !== undefined &&
    isParameterDeclaration(declared) &&
    declared.dotDotDotToken !== undefined
    ? declared
    : undefined;
}

/** Destructured rest bindings retain their original slot, while the rest array itself is not callable. */
function resolverParameter(
  value: Identifier,
  declared: ParameterDeclaration,
  restIndex: number | undefined,
): Node | undefined {
  if (declared.dotDotDotToken === undefined) return declared;
  const selected = frameBindingOf(value);
  return selected?.keys.length === 1 && selected.keys[0] === String(restIndex)
    ? declared
    : undefined;
}

/** A fixed whole alias can be followed without executing it. */
function constantResolverAlias(declared: Node | undefined): Expression | undefined {
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    !isIdentifier(declared.name) ||
    declared.initializer === undefined ||
    !isVariableDeclarationList(declared.parent) ||
    !/^const\b/u.test(declared.parent.getText(declared.getSourceFile()))
  )
    return undefined;
  return declared.initializer;
}

/** Fixed aliases identify a known resolver callback without treating the rest array as callable. */
function resolverReference(expression: Expression, scope: ResolverScope): boolean {
  const original = (value: Expression): boolean => {
    const declaration = resolverDeclaration(value, scope.restIndex);
    return declaration !== undefined && scope.parameters.has(declaration);
  };
  if (original(expression)) return true;
  return (
    scope.inputs !== undefined &&
    scope.restInputs !== undefined &&
    resolverContainerReference(expression, scope.inputs, scope.restInputs, original)
  );
}

/** A plain call names this executor's first parameter or its whole immutable resolver alias. */
function resolveInput(call: CallExpression, scope: ResolverScope): Expression | undefined {
  if (resolverReference(call.expression, scope)) return firstInput(call, call.arguments);
  const bound = boundResolverInput(call, (source) => resolverReference(source, scope));
  if (bound !== undefined) return bound;
  const method = unwrapped(call.expression);
  if (framedNativeConstructor(method, REFLECT_APPLY)) return reflectedInput(call, scope);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  if (!resolverReference(method.expression, scope)) return undefined;
  const key = frameMemberName(method);
  if (key === 'call') {
    const prefix = framedArgumentPrefix(call, call.arguments, 2);
    return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[1];
  }
  if (key !== 'apply') return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  const list = prefix.values[1];
  if (list === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return undefined;
  const applied = framedAppliedArguments(call, list);
  return applied === undefined ? undefined : firstInput(call, applied);
}

/** Fixed Reflect.apply arguments retain the resolver and its first input. */
function reflectedInput(call: CallExpression, scope: ResolverScope): Expression | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, INPUTS.reflected);
  const source = prefix.values[0];
  const list = prefix.values[2];
  if (
    source === undefined ||
    list === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0
  )
    return undefined;
  if (!resolverReference(source, scope)) return undefined;
  const applied = framedAppliedArguments(call, list);
  return applied === undefined ? undefined : firstInput(call, applied);
}

/** A fixed first resolver argument remains a possible native fulfillment. */
function firstInput(call: CallExpression, args: readonly Expression[]): Expression | undefined {
  const prefix = framedArgumentPrefix(call, args, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** Source call frames retain ordinary or fixed native borrowed invocations. */
function executorFrames(
  call: CallExpression,
): readonly { source: Node; args: readonly Expression[] }[] {
  const frames = functionSources(call.expression).functions.map((source) => {
    return {
      source,
      args: call.arguments,
    };
  });
  const borrowed = borrowedExecutorFrame(call);
  return borrowed === undefined ? frames : [...frames, ...borrowed];
}

/** A fixed call/apply/Reflect.apply invokes its source with the original argument tuple. */
function borrowedExecutorFrame(
  call: CallExpression,
): readonly { source: Node; args: readonly Expression[] }[] | undefined {
  const method = unwrapped(call.expression);
  if (framedNativeConstructor(method, REFLECT_APPLY)) return reflectedExecutorFrame(call);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const key = frameMemberName(method);
  if (key !== 'call' && key !== 'apply') return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const list = prefix.values[1];
  if (key === 'apply' && list === undefined) return undefined;
  let args: readonly Expression[] | undefined;
  if (key === 'call') args = call.arguments.slice(1);
  else if (list !== undefined) args = framedAppliedArguments(call, list);
  return args === undefined
    ? undefined
    : functionSources(method.expression).functions.map((fn) => ({ source: fn, args }));
}

/** Fixed Reflect.apply retains its source helper and written argument array. */
function reflectedExecutorFrame(
  call: CallExpression,
): readonly { source: Node; args: readonly Expression[] }[] | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, INPUTS.reflected);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const [source, , list] = prefix.values;
  if (source === undefined || list === undefined) return undefined;
  const args = framedAppliedArguments(call, list);
  return args === undefined
    ? undefined
    : functionSources(source).functions.map((fn) => ({ source: fn, args }));
}

/**
 * Direct source-body settlements retain all possible original values without choosing a winner;
 * where a resolver has a use the walk does not see every call of (`resolverReach`), so does every
 * value the walked code reaches (`reachedValues`), and where one is stored outside the executor, to
 * be called by code the walk never reaches, every value its module reads (`moduleValues`).
 */
function executorInputs(fn: Node, position: number): readonly Expression[] {
  if (!isAnswering(fn) || fn.body === undefined || isGenerator(fn)) return [];
  const root = executorResolver(fn, position);
  if (root === undefined) return [];
  const walk = executorWalk(fn.body, executorFrames);
  const { values, resolvers } = executorArguments(root, walk.calls);
  const uses: ResolverUses = { resolvers, executor: fn, frames: executorFrames };
  const reach = resolverReach(walk.names, uses, root.restIndex);
  if (reach.leaves) return [...values, ...moduleValues(fn)];
  return reach.outOfSight ? [...values, ...reachedValues(walk.names, walk.computed)] : values;
}

/** A rest tuple preserves the selected native resolver position. */
function executorResolver(fn: Answering, position: number): ResolverRoot | undefined {
  const parameters = fn.parameters.filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  for (const [index, parameter] of parameters.entries()) {
    if (parameter.dotDotDotToken === undefined) {
      if (index === position && isIdentifier(parameter.name))
        return { parameter, restIndex: undefined };
      continue;
    }
    return restResolver(parameter, position - index);
  }
  return undefined;
}

/** A rest array binding supplies its selected positional callback. */
function restResolver(
  parameter: ParameterDeclaration,
  restIndex: number,
): ResolverRoot | undefined {
  if (restIndex < 0) return undefined;
  if (isIdentifier(parameter.name)) return { parameter, restIndex };
  if (!isArrayBindingPattern(parameter.name)) return undefined;
  const element = parameter.name.elements[restIndex];
  return element !== undefined &&
    isBindingElement(element) &&
    element.name !== undefined &&
    isIdentifier(element.name) &&
    element.dotDotDotToken === undefined
    ? { parameter, restIndex }
    : undefined;
}

/** Original helper actuals supply formal resolver inputs along reached source calls. */
function executorArguments(
  root: ResolverRoot,
  calls: readonly CallExpression[],
): { readonly values: readonly Expression[]; readonly resolvers: ReadonlySet<Node> } {
  const inputs = new Map<ParameterDeclaration, Set<Expression>>();
  const restInputs: RestInputs = new Map();
  for (const call of calls) {
    for (const { source, args } of executorFrames(call)) {
      addExecutorActuals(inputs, call, source, args);
      addRestInputs(restInputs, call, source, args);
    }
  }
  const scope = {
    parameters: forwardedResolvers(root.parameter, inputs, root.restIndex),
    restIndex: root.restIndex,
    inputs,
    restInputs,
  };
  const values = calls.flatMap((call) => {
    const value = resolveInput(call, scope);
    return value === undefined ? [] : [value];
  });
  return { values: expandedExecutorInputs(values, inputs), resolvers: scope.parameters };
}

/** Reached helper formals can themselves be the original resolver callback. */
function forwardedResolvers(
  parameter: Node,
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restIndex: number | undefined,
): ReadonlySet<Node> {
  const edges = resolverEdges(inputs, restIndex);
  const seen = new Set([parameter]);
  const pending = [parameter];
  while (pending.length > 0) {
    const source = pending.pop();
    if (source === undefined) continue;
    const targets = edges.get(source);
    if (targets === undefined) continue;
    for (const target of targets) {
      if (seen.has(target)) continue;
      seen.add(target);
      pending.push(target);
    }
  }
  return seen;
}

/** Connect original resolver formals to reached helper formals once per source argument. */
function resolverEdges(
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restIndex: number | undefined,
): Map<Node, Set<Node>> {
  const edges = new Map<Node, Set<Node>>();
  for (const [formal, actuals] of inputs) {
    for (const actual of actuals) {
      const source = resolverDeclaration(actual, restIndex);
      if (source === undefined) continue;
      const targets = edges.get(source) ?? new Set<Node>();
      targets.add(formal);
      edges.set(source, targets);
    }
  }
  return edges;
}

/** Expand formal-to-actual edges once per original source expression. */
function expandedExecutorInputs(
  initial: readonly Expression[],
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
): readonly Expression[] {
  const values = new Set(initial);
  const pending = [...values];
  while (pending.length > 0) {
    const input = pending.pop();
    if (input === undefined) continue;
    const value = unwrapped(input);
    if (!isIdentifier(value)) continue;
    const formal = frameDeclarationOf(value);
    if (formal === undefined || !isParameterDeclaration(formal)) continue;
    const actuals = inputs.get(formal);
    if (actuals === undefined) continue;
    for (const argument of actuals) {
      if (values.has(argument)) continue;
      values.add(argument);
      pending.push(argument);
    }
  }
  return [...values];
}

/** Map each actually reached ordinary helper call's fixed original arguments. */
function addExecutorActuals(
  inputs: Map<ParameterDeclaration, Set<Expression>>,
  call: CallExpression,
  source: Node,
  args: readonly Expression[],
): void {
  if (!isAnswering(source)) return;
  const parameters = source.parameters.filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  const prefix = framedArgumentPrefix(call, args, parameters.length);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return;
  for (const [index, formal] of parameters.entries()) {
    const argument = prefix.values[index];
    if (argument === undefined) continue;
    const known = inputs.get(formal) ?? new Set<Expression>();
    known.add(argument);
    inputs.set(formal, known);
  }
}

/** Only existing native constructor identity and finite original executor positions add sources. */
export function eventPromiseExecutorInputs(
  node: NewExpression,
  position = 0,
): readonly Expression[] {
  if (!framedNativeConstructor(node.expression, PROMISES)) return [];
  const prefix = framedArgumentPrefix(node, node.arguments ?? [], 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  const executor = prefix.values[0];
  if (executor === undefined) return [];
  return functionSources(executor).functions.flatMap((fn) => executorInputs(fn, position));
}

/** The prototypes an object or an array written there inherits, of which a module may lend it. */
const LENDERS = {
  array: ['Array.prototype', 'Object.prototype'],
  object: ['Object.prototype'],
} as const;

/**
 * A source-written thenable may settle with any original resolver input in its then body; an object
 * or an array written there of no own `then`, with any input of a `then` a module lends it
 * (`lentThenInputs`) — but an object of a prototype proven null (`nullPrototype`).
 */
export function eventThenableInputs(node: Expression, position = 0): readonly Expression[] {
  const value = unwrapped(node);
  if (!isObjectLiteralExpression(value))
    return [
      ...constructedThenableInputs(value, position, executorInputs),
      ...(isArrayLiteralExpression(value) ? lentThenInputs(value, LENDERS.array, position) : []),
    ];
  const answers = value.properties.flatMap((property) => {
    if (isSpreadAssignment(property)) return [property.expression];
    const key = memberName(property.name);
    if (key !== 'then' && (key !== undefined || !isComputedPropertyName(property.name))) return [];
    if (isMethodDeclaration(property)) return executorInputs(property, position);
    if (isShorthandPropertyAssignment(property))
      return functionSources(property.name).functions.flatMap((fn) => executorInputs(fn, position));
    if (isGetAccessorDeclaration(property))
      return answersOf(property).flatMap((answer) => {
        const functions = [
          ...functionSources(answer).functions,
          ...objectThenGetterFunctions(objectBinding(value) ?? value, answer, (field) =>
            objectThisInputs(value, field),
          ),
        ];
        return functions.flatMap((fn) => executorInputs(fn, position));
      });
    if (!isPropertyAssignment(property)) return [];
    return functionSources(property.initializer).functions.flatMap((fn) =>
      executorInputs(fn, position),
    );
  });
  const own = value.properties.some(
    (property) => !isSpreadAssignment(property) && memberName(property.name) === 'then',
  );
  return [
    ...answers,
    ...answers.flatMap((answer) => objectThisInputs(value, answer)),
    ...(own || nullPrototype(value) ? [] : lentThenInputs(value, LENDERS.object, position)),
  ];
}

/** What a `then` a module lends through `prototypes` settles with (`lentValues`). */
function lentThenInputs(
  value: Expression,
  prototypes: readonly string[],
  position: number,
): readonly Expression[] {
  return lentThenSettlements(lentValues(value, prototypes, 'then'), position);
}

/** What lent `then` values — functions, or what holds one — settle with, as their `position`. */
export function lentThenSettlements(thens: readonly Node[], position = 0): readonly Expression[] {
  return thens.flatMap((lent) => {
    if (isMethodDeclaration(lent) || isFunctionExpression(lent) || isArrowFunction(lent))
      return executorInputs(lent, position);
    return isExpression(lent)
      ? functionSources(lent).functions.flatMap((fn) => executorInputs(fn, position))
      : [];
  });
}
