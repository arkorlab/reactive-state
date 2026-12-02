import {
  type CallExpression,
  type Expression,
  type Node,
  type ParameterDeclaration,
  isIdentifier,
  isExpression,
  isParameterDeclaration,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameDeclarationOf } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';

const INPUT_LIMIT = 2048;

interface ContainerInput {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}

/** Possible original arguments of each rest slot at reached source calls. */
export type RestInputs = Map<ParameterDeclaration, Map<string, Set<Expression>>>;

/** Retain the fixed original elements passed to a helper's rest formal. */
export function addRestInputs(
  inputs: RestInputs,
  call: CallExpression,
  source: Node,
  args: readonly Expression[],
): void {
  if (!isAnswering(source)) return;
  const parameters = source.parameters.filter(
    (parameter) => !isIdentifier(parameter.name) || parameter.name.text !== 'this',
  );
  const index = parameters.findIndex((parameter) => parameter.dotDotDotToken !== undefined);
  if (index === -1) return;
  const rest = parameters[index];
  if (rest === undefined) return;
  const prefix = framedArgumentPrefix(call, args, Infinity);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return;
  const slots = inputs.get(rest) ?? new Map<string, Set<Expression>>();
  for (let each = index; each < prefix.values.length; each += 1) {
    const argument = prefix.values[each];
    if (argument === undefined) continue;
    const key = String(each - index);
    const values = slots.get(key) ?? new Set<Expression>();
    values.add(argument);
    slots.set(key, values);
  }
  inputs.set(rest, slots);
}

/** A selected helper container may hold an original known native resolver. */
export function resolverContainerReference(
  expression: Expression,
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restInputs: RestInputs,
  original: (value: Expression) => boolean,
): boolean {
  const pending: ContainerInput[] = [{ value: expression, keys: [] }];
  const seen = new Map<Expression, Set<string>>();
  let examined = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    examined += 1;
    if (examined > INPUT_LIMIT || pending.length > INPUT_LIMIT) return true;
    const value = unwrapped(item.value);
    const selected = membersOff(value, []);
    const root = selected.of;
    const keys = [...selected.keys, ...item.keys];
    if (keys.length === 0 && (original(value) || (root !== value && original(root)))) return true;
    if (alreadyVisited(seen, value, keys)) continue;
    pending.push(...selectedCandidates(root, keys, inputs, restInputs));
  }
  return false;
}

/** Read a source-visible formal or constant alias at the selected member path. */
function selectedCandidates(
  root: Expression,
  keys: readonly (string | undefined)[],
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restInputs: RestInputs,
): readonly ContainerInput[] {
  if (!isIdentifier(root)) return keys.length === 0 ? [] : projectedInputs(root, keys);
  const selected = frameBindingOf(root);
  if (selected === undefined) return [];
  const wanted = [...selected.keys, ...keys];
  if (isParameterDeclaration(selected.binding))
    return parameterValues(selected.binding, wanted, inputs, restInputs);
  const initial = constantAlias(root);
  return [
    ...(initial === undefined ? [] : [{ value: initial, keys: wanted }]),
    ...projectedInputs(root, keys),
  ];
}

/** A literal or lexical holder can supply a source at an already selected member path. */
function projectedInputs(
  root: Expression,
  keys: readonly (string | undefined)[],
): readonly ContainerInput[] {
  return receiverSources(root, keys).flatMap((value) =>
    value !== root && isExpression(value) ? [{ value, keys: [] }] : [],
  );
}

/** Visit each original expression and selected path at most once. */
function alreadyVisited(
  seen: Map<Expression, Set<string>>,
  value: Expression,
  keys: readonly (string | undefined)[],
): boolean {
  const query = JSON.stringify(keys);
  const visited = seen.get(value) ?? new Set<string>();
  if (visited.has(query)) return true;
  visited.add(query);
  seen.set(value, visited);
  return false;
}

/** A parameter's selected fields retain their source-written argument values. */
function parameterValues(
  binding: ParameterDeclaration,
  keys: readonly (string | undefined)[],
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restInputs: RestInputs,
): readonly ContainerInput[] {
  if (binding.dotDotDotToken !== undefined) {
    if (keys.length === 0) return [];
    const [slot, ...tail] = keys;
    const all = restInputs.get(binding);
    if (all === undefined) return [];
    const sources =
      slot === undefined
        ? [...all.values()].flatMap((values) => [...values])
        : [...(all.get(slot) ?? [])];
    return sources.map((value) => ({ value, keys: tail }));
  }
  return [...(inputs.get(binding) ?? [])].map((value) => ({ value, keys }));
}

/** Follow only a whole constant alias, never a mutable binding. */
function constantAlias(value: Expression): Expression | undefined {
  if (!isIdentifier(value)) return undefined;
  const declared = frameDeclarationOf(value);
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
