import {
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isCallExpression,
  isExpression,
  isObjectLiteralExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { unreferencedLocalFunction } from './framed-function-references.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { receiverSources } from './receiver-sources.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const FACTORIES: ReadonlySet<string> = new Set(['Promise.withResolvers']);
const REFLECT_APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);
const SLOTS = { reflect: 3 } as const;
type ResolverMember = 'resolve' | 'reject';
const CACHE: Record<ResolverMember, WeakMap<CallExpression, readonly Expression[]>> = {
  resolve: new WeakMap(),
  reject: new WeakMap(),
};

/** Source-visible resolver calls can supply the promise of the same withResolvers record. */
export function withResolversInputs(value: Expression): readonly Expression[] {
  return selections(value).flatMap((selected) =>
    selected.member === 'promise' ? resolverValues(selected.factory, 'resolve') : [],
  );
}

/** Source-visible reject calls can supply the matching promise's rejection reason. */
export function withResolversRejections(value: Expression): readonly Expression[] {
  return selections(value).flatMap((selected) =>
    selected.member === 'promise' ? resolverValues(selected.factory, 'reject') : [],
  );
}

/** A source-written withResolvers record may supply its native promise member. */
export function withResolversPromise(value: Expression): boolean {
  return selections(value).some((selected) => selected.member === 'promise');
}

/** Resolver inputs are cached at their original factory node. */
function resolverValues(factory: CallExpression, member: ResolverMember): readonly Expression[] {
  const cached = CACHE[member].get(factory);
  if (cached !== undefined) return cached;
  const found: Expression[] = [];
  const pending: Node[] = [factory.getSourceFile()];
  const scope = executionOwner(factory);
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node)) {
      const owner = executionOwner(node);
      if (owner === scope || !unreferencedLocalFunction(owner, scope)) {
        const input = resolverInput(node, factory, member);
        if (input !== undefined) found.push(input);
      }
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  CACHE[member].set(factory, found);
  return found;
}

/** Record selections retain lexical aliases and source-written container members. */
function selections(
  expression: Expression,
): readonly { readonly factory: CallExpression; readonly member: string }[] {
  const found: { factory: CallExpression; member: string }[] = [];
  const pending: { value: Expression; keys: readonly string[] }[] = [
    { value: expression, keys: [] },
  ];
  const seen = new Map<Expression, Set<string>>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next.value);
    const key = JSON.stringify(next.keys);
    const paths = seen.get(value) ?? new Set<string>();
    if (paths.has(key)) continue;
    paths.add(key);
    seen.set(value, paths);
    if (isCallExpression(value)) {
      const selected = selectedFactory(value, next.keys);
      if (selected !== undefined) found.push(selected);
    } else pending.push(...selectionStep(value, next.keys));
  }
  return found;
}

/** Resolve the next source node or retain a written member path. */
function selectionStep(
  value: Expression,
  keys: readonly string[],
): readonly { value: Expression; keys: readonly string[] }[] {
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const member = frameMemberName(value);
    return member === undefined ? [] : [{ value: value.expression, keys: [member, ...keys] }];
  }
  if (isIdentifier(value)) {
    const binding = frameBindingOf(value);
    if (
      binding === undefined ||
      !isVariableDeclaration(binding.binding) ||
      binding.binding.initializer === undefined
    )
      return [];
    return [{ value: binding.binding.initializer, keys: [...binding.keys, ...keys] }];
  }
  return (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)) && keys.length > 0
    ? selectedContainer(value, keys)
    : [];
}

/** Select one written container member without evaluating it. */
function selectedContainer(
  value: Expression,
  keys: readonly string[],
): readonly { value: Expression; keys: readonly string[] }[] {
  const [member, ...rest] = keys;
  if (member === undefined) return [];
  return receiverSources(value, [member])
    .filter((source) => isExpression(source))
    .map((source) => ({ value: source, keys: rest }));
}

/** A single selected member keeps its exact native factory identity. */
function selectedFactory(
  value: CallExpression,
  keys: readonly string[],
): { readonly factory: CallExpression; readonly member: string } | undefined {
  const member = keys[0];
  return member !== undefined &&
    keys.length === 1 &&
    nativePrefixArguments(value, FACTORIES, 0) !== undefined
    ? { factory: value, member }
    : undefined;
}

/** Fixed direct, call, apply, Reflect.apply and invoked bind frames retain the first input. */
function resolverInput(
  call: CallExpression,
  factory: CallExpression,
  member: ResolverMember,
): Expression | undefined {
  const bound = boundInput(call, factory, member);
  if (bound !== undefined) return bound;
  const callee = unwrapped(call.expression);
  if (sameResolver(callee, factory, member)) return first(call, call.arguments);
  if (framedNativeConstructor(callee, REFLECT_APPLY)) return reflectedInput(call, factory, member);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (!sameResolver(callee.expression, factory, member)) return undefined;
  const method = frameMemberName(callee);
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  if (method === 'call') return prefix.values[1];
  if (method !== 'apply' || prefix.values[1] === undefined) return undefined;
  const given = framedAppliedArguments(call, prefix.values[1]);
  return given === undefined ? undefined : first(call, given);
}

/** Nested invoked bindings retain their earliest captured or supplied first input. */
function boundInput(
  call: CallExpression,
  factory: CallExpression,
  member: ResolverMember,
): Expression | undefined {
  let current = call.expression;
  let capturedInput: Expression | undefined;
  const seen = new Set<CallExpression>();
  for (;;) {
    const bound = boundCallOf({ expression: current });
    if (bound === undefined || seen.has(bound.binding)) return undefined;
    seen.add(bound.binding);
    const captured = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
    if (captured.unknown || (captured.alternatives?.length ?? 0) > 0) return undefined;
    capturedInput = captured.values[1] ?? capturedInput;
    if (sameResolver(bound.source, factory, member))
      return capturedInput ?? first(call, call.arguments);
    current = bound.source;
  }
}

/** A source-known Reflect.apply carries its target and argument list in fixed slots. */
function reflectedInput(
  call: CallExpression,
  factory: CallExpression,
  member: ResolverMember,
): Expression | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, SLOTS.reflect);
  const target = prefix.values[0];
  const list = prefix.values[2];
  if (
    target === undefined ||
    list === undefined ||
    prefix.unknown ||
    !sameResolver(target, factory, member)
  )
    return undefined;
  const given = framedAppliedArguments(call, list);
  return given === undefined ? undefined : first(call, given);
}

function sameResolver(value: Expression, factory: CallExpression, member: ResolverMember): boolean {
  return selections(value).some((found) => found.factory === factory && found.member === member);
}

function first(call: CallExpression, args: readonly Expression[]): Expression | undefined {
  const prefix = framedArgumentPrefix(call, args, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}
