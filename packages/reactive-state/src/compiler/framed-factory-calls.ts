import {
  type CallExpression,
  type Expression,
  type Identifier,
  type FunctionDeclaration,
  type VariableDeclaration,
  isFunctionDeclaration,
  isExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

/** Native call/apply wrappers retain the local factory and proven argument positions. */

/** A rest reader keeps written spread syntax. An Error proof checks every evaluated argument. */
type RetainArguments = boolean | 'all';

type Resolve = (name: Identifier) => Node | undefined;
type Factory = (callee: Expression) => Answering | undefined;
type CallableBinding = FunctionDeclaration | VariableDeclaration;
const REFLECT_ARGUMENTS = 3;

export interface FactoryInvocation {
  readonly fn: Answering;
  readonly given: readonly Expression[] | null;
  readonly bindings?: readonly CallExpression[];
}

/** Only unchanged native invokers normalize; ordinary calls keep their existing argument syntax. */
export function framedFactoryCall(
  call: CallExpression,
  factory: Factory,
  resolve: Resolve,
  retainArguments: RetainArguments = false,
): FactoryInvocation | undefined {
  const callee = unwrapped(call.expression);
  const targetOf = (value: Expression) => factoryTarget(value, factory, resolve);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const prefix = framedArgumentPrefix(call, call.arguments, REFLECT_ARGUMENTS);
    const target = prefix.values[0];
    if (target === undefined || prefix.alternatives !== undefined) return undefined;
    const resolved = targetOf(target);
    if (resolved === undefined) return undefined;
    const list = prefix.values[2];
    const given =
      list === undefined || prefix.unknown ? null : (framedAppliedArguments(call, list) ?? null);
    return invocationOf(resolved, given, retainArguments);
  }
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const method = frameMemberName(callee);
    if (method === 'call' || method === 'apply') {
      const resolved = targetOf(callee.expression);
      if (resolved === undefined || !nativeInvokers(callee.expression, resolve)) return undefined;
      const given = methodArguments(call, method, resolved.fn.parameters, retainArguments);
      return invocationOf(resolved, given, retainArguments);
    }
  }
  const resolved = targetOf(call.expression);
  if (resolved === undefined || (isCallExpression(callee) && resolved.bindings.length === 0))
    return undefined;
  return invocationOf(resolved, call.arguments, retainArguments);
}

interface FactoryTarget {
  readonly fn: Answering;
  readonly bindings: readonly CallExpression[];
}

/** Each native bind prepends its own argument prefix, including when a constant holds the result. */
function factoryTarget(
  target: Expression,
  factory: Factory,
  resolve: Resolve,
): FactoryTarget | undefined {
  const bindings = new Set<CallExpression>();
  let callable = target;
  for (;;) {
    const bound = constantOrigin(callable);
    if (bound === undefined || !isCallExpression(bound)) break;
    const member = unwrapped(bound.expression);
    if (
      (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
      frameMemberName(member) !== 'bind'
    )
      break;
    if (bindings.has(bound) || !nativeInvokers(member.expression, resolve)) return undefined;
    bindings.add(bound);
    callable = member.expression;
  }
  const fn = factory(callable);
  return fn === undefined ? undefined : { fn, bindings: [...bindings].toReversed() };
}

/** The first bind establishes this. Bound arguments precede later binds and invocation arguments. */
function invocationOf(
  { fn, bindings }: FactoryTarget,
  given: readonly Expression[] | null,
  retainArguments: RetainArguments,
): FactoryInvocation {
  if (bindings.length === 0) return { fn, given };
  const captured: Expression[] = [];
  for (const each of bindings) {
    const prefix = wrapperArguments(each, fn.parameters, retainArguments);
    if (prefix === null) return { fn, given: null, bindings };
    captured.push(...prefix);
  }
  return { fn, given: given === null ? null : [...captured, ...given], bindings };
}

/** Drop the wrapper receiver, keeping the full written tail when a consumer can read rest. */
function wrapperArguments(
  call: CallExpression,
  parameters: readonly ParameterDeclaration[],
  retainArguments: RetainArguments,
): readonly Expression[] | null {
  if (retainArguments === true && parameters.at(-1)?.dotDotDotToken !== undefined) {
    const tail = writtenWrapperTail(call);
    if (tail !== undefined) return tail;
  }
  const limit = retainArguments === 'all' ? Infinity : parameters.length + 1;
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  return prefix.unknown || prefix.alternatives !== undefined ? null : prefix.values.slice(1);
}

/** Only leading spreads have to be expanded to find the omitted wrapper receiver. */
function writtenWrapperTail(call: CallExpression): readonly Expression[] | undefined {
  for (const [index, argument] of call.arguments.entries()) {
    if (!isSpreadElement(argument)) return call.arguments.slice(index + 1);
    const head = framedArgumentPrefix(call, [argument], Infinity);
    if (head.unknown || head.alternatives !== undefined) return undefined;
    if (head.values.length > 0)
      return [...head.values.slice(1), ...call.arguments.slice(index + 1)];
  }
  return [];
}

/** Unknown prefixes or exposed apply lists preserve opacity instead of selecting parameter defaults. */
function methodArguments(
  call: CallExpression,
  method: 'call' | 'apply',
  parameters: readonly ParameterDeclaration[],
  retainArguments: RetainArguments,
): readonly Expression[] | null {
  if (method === 'call') return wrapperArguments(call, parameters, retainArguments);
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || prefix.alternatives !== undefined) return null;
  const list = prefix.values[1];
  if (list === undefined) return [];
  const value = unwrapped(list);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return [];
  return framedAppliedArguments(call, list) ?? null;
}

/** Other uses could replace a function's own invokers; whole constant aliases are checked in turn. */
export function nativeInvokers(target: Expression, resolve: Resolve): boolean {
  const value = unwrapped(target);
  if (!isIdentifier(value)) return true;
  const declaration = resolve(value);
  if (
    declaration === undefined ||
    (!isFunctionDeclaration(declaration) && !isVariableDeclaration(declaration))
  )
    return false;
  const bindings: CallableBinding[] = [declaration];
  const seen = new Set<Node>();
  for (let binding = bindings.pop(); binding !== undefined; binding = bindings.pop()) {
    if (seen.has(binding)) continue;
    seen.add(binding);
    const aliases = invocationAliases(binding, value.getSourceFile(), resolve);
    if (aliases === undefined) return false;
    bindings.push(...aliases);
  }
  return true;
}

/** Each lexical reference is a call or an immutable alias, otherwise native method identity is unknown. */
function invocationAliases(
  binding: CallableBinding,
  source: Node,
  resolve: Resolve,
): readonly VariableDeclaration[] | undefined {
  const aliases: VariableDeclaration[] = [];
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    node.forEachChild((child) => {
      pending.push(child);
    });
    if (
      !isIdentifier(node) ||
      node === binding.name ||
      !readsBinding(node) ||
      resolve(node) !== binding
    )
      continue;
    const alias = constantAlias(node);
    if (alias !== undefined) aliases.push(alias);
    else if (!quietInvocation(node)) return undefined;
  }
  return aliases;
}

/** A whole immutable callable alias retains exactly the function value, never a destructuring slot. */
function constantAlias(name: Identifier): VariableDeclaration | undefined {
  const { at, parent } = useOf(name);
  if (
    !isExpression(at) ||
    !isVariableDeclaration(parent) ||
    parent.initializer !== at ||
    !isIdentifier(parent.name)
  )
    return undefined;
  const statement = parent.parent.parent;
  return isVariableStatement(statement) &&
    /^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    ? parent
    : undefined;
}

/** Calling the function or its native invokers does not expose its member table to another holder. */
function quietInvocation(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isExpression(at)) return false;
  if (isCallExpression(parent)) {
    return (
      parent.expression === at ||
      (globalPathOf(parent.expression)?.join('.') === 'Reflect.apply' && parent.arguments[0] === at)
    );
  }
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  if (parent.expression !== at) return false;
  const method = frameMemberName(parent);
  const call = useOf(parent).parent;
  return (
    ['apply', 'bind', 'call'].includes(method ?? '') &&
    isCallExpression(call) &&
    unwrapped(call.expression) === parent
  );
}
