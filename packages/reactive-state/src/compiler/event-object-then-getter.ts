import {
  type Expression,
  type Identifier,
  type Node,
  isIdentifier,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { membersOff } from './write-await-selections.ts';

interface GetterSelection {
  readonly functions: readonly Node[];
  readonly values: readonly Expression[];
}

/** A getter answer retains callable sources through whole local aliases and their writes. */
export function getterCallableFunctions(
  answer: Expression,
  select: (value: Expression) => GetterSelection,
): readonly Node[] {
  const pending = [answer];
  const seen = new Set<Expression>();
  const functions = new Set<Node>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    for (const fn of functionSources(value).functions) functions.add(fn);
    const selected = select(value);
    for (const fn of selected.functions) functions.add(fn);
    pending.push(...selected.values);
    if (isIdentifier(value)) pending.push(...getterAliases(value));
  }
  return [...functions];
}

/** An object getter selects methods and getter answers from its own original receiver. */
export function objectThenGetterFunctions(
  owner: Expression,
  answer: Expression,
  fields: (value: Expression) => readonly Expression[],
): readonly Node[] {
  return getterCallableFunctions(answer, (value) => {
    const selected = membersOff(value, []);
    if (selected.of.kind !== SyntaxKind.ThisKeyword || selected.keys.length === 0)
      return { functions: [], values: [] };
    return { functions: functionSources(owner, selected.keys).functions, values: fields(value) };
  });
}

/** Whole aliases retain their source-written initializer and possible prior whole assignments. */
function getterAliases(value: Identifier): readonly Expression[] {
  const binding = frameBindingOf(value);
  if (binding?.keys.length !== 0 || !isVariableDeclaration(binding.binding)) return [];
  const initial = binding.binding.initializer;
  const assigned = framedAssignedSources(value)
    .filter((each) => each.keys.length === 0)
    .map((each) => each.value);
  return initial === undefined ? assigned : [initial, ...assigned];
}
