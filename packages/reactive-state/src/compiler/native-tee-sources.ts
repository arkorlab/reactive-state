import {
  type CallExpression,
  type Expression,
  type Identifier,
  isBindingElement,
  isElementAccessExpression,
  isIdentifier,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isCallExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { bindingIdentifiers } from './scope.ts';

/** A fixed branch's tee call, that call's receiver and the const declarations followed to it. */
interface NativeTeeBranch {
  readonly call: CallExpression;
  readonly owner: Expression;
  readonly declarations: readonly VariableDeclaration[];
}

/** A fixed branch of a source-written tee call, without inferring any ordinary call result. */
export function nativeTeeReadableOwner(expression: Expression): Expression | undefined {
  return nativeTeeBranch(expression)?.owner;
}

/** The tee call a fixed branch selects, through whole const aliases and fixed destructuring. */
export function nativeTeeBranch(expression: Expression): NativeTeeBranch | undefined {
  let value = unwrapped(expression);
  let keys: readonly string[] = [];
  const declarations: VariableDeclaration[] = [];
  const seen = new Set<Node>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = frameMemberName(value);
      if (key === undefined) return undefined;
      keys = [key, ...keys];
      value = unwrapped(value.expression);
    } else if (isIdentifier(value)) {
      const selected = selectedTeeBinding(value, keys[0]);
      if (selected === undefined) return undefined;
      declarations.push(selected.declaration);
      keys = [...selected.keys, ...keys];
      value = selected.source;
    } else break;
    if (keys.length > 1) return undefined;
  }
  return teeBranchOf(value, keys, declarations);
}

/** An exact first or second branch selects only the final tee call's receiver. */
function teeBranchOf(
  value: Expression,
  keys: readonly string[],
  declarations: readonly VariableDeclaration[],
): NativeTeeBranch | undefined {
  if (keys.length !== 1 || (keys[0] !== '0' && keys[0] !== '1') || !isCallExpression(value))
    return undefined;
  const member = unwrapped(value.expression);
  return (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
    frameMemberName(member) === 'tee'
    ? { call: value, owner: member.expression, declarations }
    : undefined;
}

/** A whole immutable initializer and its original fixed destructuring keys. */
function selectedTeeBinding(
  name: Identifier,
  key: string | undefined,
):
  | {
      readonly source: Expression;
      readonly keys: readonly string[];
      readonly declaration: VariableDeclaration;
    }
  | undefined {
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (binding === undefined || !isVariableDeclaration(binding) || binding.initializer === undefined)
    return undefined;
  const statement = binding.parent.parent;
  if (
    !isVariableStatement(statement) ||
    !/^const\b/u.test(statement.declarationList.getText(statement.getSourceFile()))
  )
    return undefined;
  if (!objectRestKeeps(binding, name.text, key)) return undefined;
  return {
    source: unwrapped(binding.initializer),
    keys: selected?.keys ?? [],
    declaration: binding,
  };
}

/** A tee branch can survive object rest only when no earlier entry may remove its key. */
function objectRestKeeps(
  binding: VariableDeclaration,
  name: string,
  key: string | undefined,
): boolean {
  const written = bindingIdentifiers(binding.name).find((each) => each.text === name);
  const rest = written?.parent;
  if (
    rest === undefined ||
    !isBindingElement(rest) ||
    rest.dotDotDotToken === undefined ||
    !isObjectBindingPattern(rest.parent)
  )
    return true;
  return (
    key !== undefined &&
    rest.parent.elements.every((element) => {
      if (element === rest) return true;
      const removed = frameMemberName(element);
      return removed !== undefined && removed !== key;
    })
  );
}
