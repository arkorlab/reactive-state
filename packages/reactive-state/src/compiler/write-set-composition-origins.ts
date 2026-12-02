import {
  type CallExpression,
  type Expression,
  type Node,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { iteratorQuietValues } from './framed-iterator-guards.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedOriginPrefix } from './framed-origin-prefix.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { heldByCall, originQuery, returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { promiseSetInputs } from './write-promise-set-inputs.ts';

/** Native Set composition yields references from its operands, not the fresh Set shell. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const BOTH = new Set(['symmetricDifference', 'union']);
const LEFT = new Set(['difference', 'intersection']);
const SET = new Set(['Set']);
const RESOLVE = new Set(['Promise.resolve']);

export function heldBySetComposition(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  if (scene.elements !== true) return undefined;
  const source = setIteratorSource(call, false);
  if (source === undefined) return undefined;
  return composedOrigins({ call, path, scene, held, source, allowOpaquePrefix: false });
}

/** A proven selected Set entry slot retains the same original element. */
export function heldBySetEntryComposition(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  if (scene.elements !== true) return undefined;
  const source = setIteratorSource(call, true);
  if (source === undefined) return undefined;
  return composedOrigins({ call, path, scene, held, source, allowOpaquePrefix: true });
}

/** Reuse the same bounded original operand walk for value and entry iterators. */
function composedOrigins({
  call,
  path,
  scene,
  held,
  source,
  allowOpaquePrefix,
}: {
  readonly call: CallExpression;
  readonly path: readonly string[];
  readonly scene: Scene;
  readonly held: Hold;
  readonly source: Expression;
  readonly allowOpaquePrefix: boolean;
}): readonly HeldImport[] | undefined {
  const values = setValues(call, source, allowOpaquePrefix);
  if (values === undefined) return undefined;
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  return [...prior, ...retain(values, path, scene, held)];
}

/** Entry mode requires a separately proven selected tuple slot. */
function setIteratorSource(call: CallExpression, entries: boolean): Expression | undefined {
  if (call.arguments.length > 0) return undefined;
  const iterator = unwrapped(call.expression);
  if (!isPropertyAccessExpression(iterator) && !isElementAccessExpression(iterator))
    return undefined;
  const method = frameMemberName(iterator);
  if (entries ? method !== 'entries' : method !== 'values' && method !== 'keys') return undefined;
  return unwrapped(iterator.expression);
}

function setValues(
  call: CallExpression,
  source: Expression,
  allowOpaquePrefix: boolean,
): readonly Expression[] | undefined {
  const pending: SetWork[] = [{ value: source, call, include: true, prefix: true }];
  const seen = new Map<Node, Set<string>>();
  const found: Expression[] = [];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const original = constantSetResult(item.value);
    if (original === undefined) return undefined;
    const state = `${String(item.include)}:${String(item.prefix)}`;
    const visited = seen.get(original) ?? new Set<string>();
    if (visited.has(state)) continue;
    visited.add(state);
    seen.set(original, visited);
    const direct = selectedSetInputs(item, original, call, allowOpaquePrefix);
    if (direct !== undefined) {
      if (item.include) found.push(...direct);
      continue;
    }
    if (!isCallExpression(original) || !addSetOperands(original, item, pending)) return undefined;
  }
  return found;
}

interface SetWork {
  readonly value: Expression;
  readonly call: CallExpression;
  readonly include: boolean;
  readonly prefix: boolean;
}

/** Direct operands keep their original native and optional writer-prefix proof. */
function selectedSetInputs(
  item: SetWork,
  original: Expression,
  point: CallExpression,
  allowOpaquePrefix: boolean,
): readonly Expression[] | undefined {
  const direct = promiseSetInputs(item.call, original);
  if (direct === undefined) return undefined;
  const guard = allowOpaquePrefix && item.prefix ? point : undefined;
  return direct.precise || freshSet(original, item.prefix && !allowOpaquePrefix, guard)
    ? direct.values
    : undefined;
}

/** Each composition's right operand is validated even when its result can only retain left values. */
function addSetOperands(original: CallExpression, item: SetWork, pending: SetWork[]): boolean {
  const member = unwrapped(original.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const name = frameMemberName(member);
  if (name === undefined || (!BOTH.has(name) && !LEFT.has(name))) return false;
  if (original.arguments.length !== 1) return false;
  const other = original.arguments[0];
  if (other === undefined) return false;
  pending.push(
    {
      value: other,
      call: original,
      include: item.include && BOTH.has(name),
      prefix: false,
    },
    {
      value: member.expression,
      call: original,
      include: item.include,
      prefix: item.prefix,
    },
  );
  return true;
}

/** A saved result keeps its original expression only while its binding remains unexposed. */
function constantSetResult(source: Expression): Expression | undefined {
  let value = unwrapped(source);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (
      selected === undefined ||
      binding === undefined ||
      selected.keys.length > 0 ||
      aliases.has(binding) ||
      framedAssignedValues(value).length > 0 ||
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return undefined;
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  return argumentArrayExposed(source, aliases) ? undefined : value;
}

/** A direct fresh Set with a quiet literal input cannot carry an earlier own-method override. */
function freshSet(expression: Expression, checkPrefix: boolean, point?: Expression): boolean {
  const value = unwrapped(expression);
  if (!isNewExpression(value) || !framedNativeConstructor(value.expression, SET)) return false;
  if (checkPrefix && !framedOriginPrefix(value)) return false;
  if (point !== undefined && !unchangedNativeBind(value.expression, point, SET)) return false;
  const args = value.arguments ?? [];
  if (args.length === 0) return true;
  if (args.length !== 1) return false;
  const first = args[0];
  if (first === undefined) return false;
  const input = unwrapped(first);
  return (
    isArrayLiteralExpression(input) &&
    !input.elements.some((each) => isSpreadElement(each)) &&
    input.elements.every((each) => quietInput(each))
  );
}

function quietInput(value: Expression): boolean {
  if (iteratorQuietValues([value])) return true;
  const input = unwrapped(value);
  if (!isCallExpression(input) || !framedNativeConstructor(input.expression, RESOLVE)) return false;
  const args = framedArgumentPrefix(input, input.arguments, Infinity);
  return !args.unknown && args.alternatives === undefined && iteratorQuietValues(args.values);
}

function retain(
  values: readonly Expression[],
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  return values.flatMap((value) => held(value, path, returnedContext(shiftedContext(scene, 1))));
}
