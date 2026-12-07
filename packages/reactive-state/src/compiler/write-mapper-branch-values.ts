import {
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  SyntaxKind,
  type Node,
  isIdentifier,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';

const LIMIT = 2048;

/** Branches and unchanged whole const aliases retain their original callback owner. */
export function mapperBranchValues(
  answer: Expression,
  fn: Node,
): readonly Expression[] | undefined {
  const pending = [answer];
  const seen = new Set<Node>();
  const found: Expression[] = [];
  while (pending.length > 0) {
    if (seen.size >= LIMIT || pending.length + found.length > LIMIT) return undefined;
    const next = pending.pop();
    if (next === undefined) break;
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    const forwarded = forwardedMapperValue(value, fn);
    if (forwarded !== undefined) {
      pending.push(forwarded);
      continue;
    }
    const branches = getterReturnBranches(value);
    if (branches === undefined) return undefined;
    if (branches.length === 1 && branches[0] === value) found.push(value);
    else pending.push(...branches);
  }
  return found;
}

/** A comma returns its right operand, and a callback-local const forwards its original initializer. */
function forwardedMapperValue(value: Expression, fn: Node): Expression | undefined {
  if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
    return value.right;
  if (!isIdentifier(value)) return undefined;
  const selected = frameBindingOf(value);
  const binding = selected?.binding;
  if (
    selected === undefined ||
    binding === undefined ||
    selected.keys.length > 0 ||
    (executionOwner(binding) !== fn && mapperReceiverOwner(binding) !== fn) ||
    !isVariableDeclaration(binding) ||
    !isIdentifier(binding.name) ||
    !isVariableDeclarationList(binding.parent) ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  )
    return undefined;
  return binding.initializer;
}

/** Arrow functions inherit their enclosing receiver, including when used as native promise executors. */
export function mapperReceiverOwner(value: Node): Node {
  let owner = executionOwner(value);
  while (isArrowFunction(owner)) owner = executionOwner(owner);
  return owner;
}
