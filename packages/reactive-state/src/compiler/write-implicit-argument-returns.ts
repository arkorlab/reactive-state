import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { allWrittenTargets } from './argument-local-arrays.ts';
import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { isTypeOnly } from './scope.ts';

/** An own implicit arguments slot selects an original actual, never a synthetic arguments array. */
interface ImplicitArgument {
  readonly index: number;
  readonly path: readonly string[];
  readonly rest?: true;
  readonly allArguments?: boolean;
  readonly opaque?: true;
  readonly contained?: true;
}

interface ImplicitSource {
  readonly owner: Node;
  readonly path: readonly (string | undefined)[];
}

const IMPLICIT_WRITES = new WeakMap<
  SourceFile,
  ReadonlyMap<Node, ReadonlySet<string | undefined>>
>();

/** Whole local const aliases retain only the selected callable's own lexical arguments object. */
export function implicitReturnedArgument(
  fn: Node,
  name: Identifier,
  keys: readonly (string | undefined)[],
): ImplicitArgument | undefined {
  const source = implicitSource(name, keys);
  if (source?.owner !== fn) return undefined;
  const writes = implicitWrites(name.getSourceFile()).get(fn);
  const first = source.path[0];
  if (writes !== undefined && (first === undefined || writes.has(undefined) || writes.has(first)))
    return undefined;
  return selectedArgument(source.path);
}

/** Reads and write targets use the same lexical arguments owner and alias path. */
function implicitSource(
  expression: Expression,
  keys: readonly (string | undefined)[],
): ImplicitSource | undefined {
  let value = unwrapped(expression);
  let path = [...keys];
  const seen = new Set<Expression>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      path = [frameMemberName(value), ...path];
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) return undefined;
    if (value.text === 'arguments' && frameDeclarationOf(value) === undefined) {
      const owner = argumentOwner(value);
      return owner === undefined ? undefined : { owner, path };
    }
    const alias = constantArgumentAlias(value);
    if (alias === undefined) return undefined;
    path = [...alias.keys, ...path];
    value = alias.value;
  }
  return undefined;
}

/** Unknown slot writes and rebinding both invalidate the original-actual proof for every slot. */
function implicitWrites(source: SourceFile): ReadonlyMap<Node, ReadonlySet<string | undefined>> {
  const cached = IMPLICIT_WRITES.get(source);
  if (cached !== undefined) return cached;
  const writes = new Map<Node, Set<string | undefined>>();
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    // Calls mutate the object passed to them. Mutating a value held in a slot keeps that value.
    const depth = isCallExpression(node) ? 0 : 1;
    for (const target of allWrittenTargets(node)) {
      const written = isExpression(target) ? implicitSource(target, []) : undefined;
      if (written === undefined || written.path.length > depth) continue;
      const slots = writes.get(written.owner) ?? new Set<string | undefined>();
      slots.add(written.path[0]);
      writes.set(written.owner, slots);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  IMPLICIT_WRITES.set(source, writes);
  return writes;
}

/** Exact canonical slots retain their member path; opaque selected slots keep possible actuals. */
function selectedArgument(path: readonly (string | undefined)[]): ImplicitArgument | undefined {
  if (path.length === 0)
    return { index: 0, path: [], rest: true, allArguments: true, opaque: true, contained: true };
  const first = path[0];
  if (first === undefined || path.includes(undefined))
    return { index: 0, path: [], rest: true, allArguments: true, opaque: true };
  if (!/^(?:0|[1-9]\d*)$/u.test(first)) return undefined;
  const index = Number(first);
  return Number.isSafeInteger(index)
    ? { index, path: path.slice(1) as readonly string[] }
    : undefined;
}

/** Source-owned properties and mutable or foreign aliases establish no implicit binding identity. */
function constantArgumentAlias(
  name: Identifier,
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    !isVariableDeclaration(binding) ||
    !isVariableDeclarationList(binding.parent) ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
    binding.initializer === undefined
  )
    return undefined;
  return { value: unwrapped(binding.initializer), keys: selected?.keys ?? [] };
}

/** Arrows inherit the nearest ordinary callable; class initialization is a different context. */
function argumentOwner(value: Expression): Node | undefined {
  for (let at = value.parent; !isSourceFile(at); at = at.parent) {
    if (isArrowFunction(at)) continue;
    if (isAnswering(at)) return at;
    if (
      isConstructorDeclaration(at) ||
      isSetAccessorDeclaration(at) ||
      isClassDeclaration(at) ||
      isClassExpression(at) ||
      isClassStaticBlockDeclaration(at) ||
      isPropertyDeclaration(at)
    )
      return undefined;
  }
  return undefined;
}
