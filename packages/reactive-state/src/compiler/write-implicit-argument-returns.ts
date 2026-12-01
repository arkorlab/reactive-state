import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';

/** An own implicit arguments slot selects an original actual, never a synthetic arguments array. */
interface ImplicitArgument {
  readonly index: number;
  readonly path: readonly string[];
  readonly rest?: true;
  readonly allArguments?: boolean;
  readonly opaque?: true;
  readonly contained?: true;
}

/** Whole local const aliases retain only the selected callable's own lexical arguments object. */
export function implicitReturnedArgument(
  fn: Node,
  name: Identifier,
  keys: readonly (string | undefined)[],
): ImplicitArgument | undefined {
  let value: Expression = name;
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
    if (value.text === 'arguments' && frameDeclarationOf(value) === undefined)
      return argumentOwner(value) === fn ? selectedArgument(path) : undefined;
    const alias = constantArgumentAlias(value);
    if (alias === undefined) return undefined;
    path = [...alias.keys, ...path];
    value = alias.value;
  }
  return undefined;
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
