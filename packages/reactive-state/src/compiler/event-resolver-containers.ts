import {
  type CallExpression,
  type Expression,
  type Node,
  type ParameterDeclaration,
  isIdentifier,
  isArrayLiteralExpression,
  isExpression,
  isParameterDeclaration,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameDeclarationOf } from './framed-bindings.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { receiverSources } from './receiver-sources.ts';
import { isArrayIndexKey } from './statement-call-scopes.ts';
import { membersOff } from './write-await-selections.ts';

const INPUT_LIMIT = 2048;

interface ContainerInput {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}

interface RestSources {
  readonly fixed: Map<string, Set<Expression>>;
  readonly shifted: Map<Expression, number>;
}

/** Possible original arguments of each rest slot at reached source calls. */
export type RestInputs = Map<ParameterDeclaration, RestSources>;

/** Retain the fixed and source-written shifted elements passed to a helper's rest formal. */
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
  const fixed = prefix.values.slice(0, prefix.uncertainFrom);
  const sources = inputs.get(rest) ?? {
    fixed: new Map<string, Set<Expression>>(),
    shifted: new Map<Expression, number>(),
  };
  for (let each = index; each < fixed.length; each += 1) {
    const argument = fixed[each];
    if (argument === undefined) continue;
    const key = String(each - index);
    const values = sources.fixed.get(key) ?? new Set<Expression>();
    values.add(argument);
    sources.fixed.set(key, values);
  }
  const shifted = [...prefix.values.slice(fixed.length), ...framedPossibleArguments(prefix)];
  addShiftedInputs(sources.shifted, args, { fixed, shifted }, index);
  inputs.set(rest, sources);
}

/** Nothing after an unresolved spread can precede a known prefix or another direct argument. */
function addShiftedInputs(
  shifted: Map<Expression, number>,
  args: readonly Expression[],
  entries: { readonly fixed: readonly Expression[]; readonly shifted: readonly Expression[] },
  restIndex: number,
): void {
  if (entries.shifted.length === 0) return;
  const known = new Set(entries.fixed);
  const directPositions = new Map<Expression, number>();
  let before = entries.fixed.length;
  const pending = args.toReversed();
  for (let argument = pending.pop(); argument !== undefined; argument = pending.pop()) {
    if (isSpreadElement(argument)) {
      const spread = unwrapped(argument.expression);
      if (isArrayLiteralExpression(spread)) pending.push(...spread.elements.toReversed());
      continue;
    }
    if (known.has(argument)) continue;
    directPositions.set(argument, directPositions.get(argument) ?? before);
    before += 1;
  }
  for (const argument of entries.shifted) {
    const first = Math.max(0, (directPositions.get(argument) ?? entries.fixed.length) - restIndex);
    shifted.set(argument, Math.min(shifted.get(argument) ?? first, first));
  }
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

/**
 * A parameter's selected fields retain their source-written argument values, and its written
 * default beside them: a call that omits the argument, or passes `undefined`, selects the default.
 */
function parameterValues(
  binding: ParameterDeclaration,
  keys: readonly (string | undefined)[],
  inputs: ReadonlyMap<ParameterDeclaration, Set<Expression>>,
  restInputs: RestInputs,
): readonly ContainerInput[] {
  if (binding.dotDotDotToken !== undefined) return restValues(binding, keys, restInputs);
  const supplied = [...(inputs.get(binding) ?? [])];
  if (binding.initializer !== undefined) supplied.push(binding.initializer);
  return supplied.map((value) => ({ value, keys }));
}

/** A rest formal's selected slot retains the arguments that can reach it. */
function restValues(
  binding: ParameterDeclaration,
  keys: readonly (string | undefined)[],
  restInputs: RestInputs,
): readonly ContainerInput[] {
  if (keys.length === 0) return [];
  const [slot, ...tail] = keys;
  const all = restInputs.get(binding);
  if (all === undefined) return [];
  if (slot !== undefined && !isArrayIndexKey(slot)) return [];
  const sources =
    slot === undefined
      ? [...all.fixed.values()].flatMap((values) => [...values])
      : [...(all.fixed.get(slot) ?? [])];
  for (const [value, first] of all.shifted) {
    if (slot === undefined || Number(slot) >= first) sources.push(value);
  }
  return sources.map((value) => ({ value, keys: tail }));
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
