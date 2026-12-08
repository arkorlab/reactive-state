import {
  type CallExpression,
  type Expression,
  isIdentifier,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedDescriptorDataCandidates } from './framed-descriptor-entries.ts';
import { heldByArraySelection } from './write-array-selections.ts';
import {
  containedContext,
  heldByCall,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native descriptor maps retain possible own-data payloads without changing exact quiet readers. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
interface DescriptorQuery {
  readonly values: readonly Expression[];
  readonly path: readonly string[];
  readonly offsets: readonly number[];
}
const DESCRIPTOR_MAPS: ReadonlySet<string> = new Set(['Object.getOwnPropertyDescriptors']);

/** Native descriptor maps retain own payloads through their map key and value field. */
export function heldByPluralDescriptorMap(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const given = nativePrefixArguments(call, DESCRIPTOR_MAPS, 1);
  if (given === undefined) return heldByArraySelection(call, path, scene, held);
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  const target = given[0];
  if (stopped || target === undefined) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const key = by[0];
  const field = by[1];
  if (field !== undefined && field !== 'value') return prior;
  let consumed = 2;
  let offsets: readonly number[] = [2];
  if (by.length === 0) {
    consumed = 0;
    offsets = [0, 1, 2];
  } else if (by.length === 1) {
    consumed = 1;
    offsets = [1, 2];
  }
  const query: DescriptorQuery = {
    values: descriptorCandidates(target, key === undefined ? undefined : [key]),
    path: by.slice(consumed),
    offsets,
  };
  return [...prior, ...retainedValues(query, scene, held)];
}

/** Whole local constants retain original target syntax before positive own-data selection. */
function descriptorCandidates(
  node: Expression,
  names: readonly string[] | undefined,
): readonly Expression[] {
  const seen = new Set<Expression>();
  let value = unwrapped(node);
  while (!seen.has(value)) {
    seen.add(value);
    if (!isIdentifier(value)) return framedDescriptorDataCandidates(value, names) ?? [];
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0) return [];
    const declared = selected.binding;
    if (
      !isVariableDeclaration(declared) ||
      !isVariableDeclarationList(declared.parent) ||
      !/^const\s/u.test(declared.parent.getText(declared.getSourceFile())) ||
      declared.initializer === undefined
    )
      return [];
    value = unwrapped(declared.initializer);
  }
  return [];
}

/** Whole records retain selected payloads as a superset, without awaiting a merely contained value. */
function retainedValues(query: DescriptorQuery, scene: Scene, held: Hold): readonly HeldImport[] {
  const retained: HeldImport[] = [];
  for (const value of query.values) {
    for (const offset of query.offsets) {
      const context = returnedContext(shiftedContext(containedContext(scene), offset));
      for (const each of held(value, query.path, context)) {
        retained.push({ ...each, fromCall: true });
      }
    }
  }
  return retained;
}
