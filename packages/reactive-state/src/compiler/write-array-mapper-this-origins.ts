import {
  type CallExpression,
  type Expression,
  type Node,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { takenApart } from './write-binding-paths.ts';
import { returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { mapperBranchValues } from './write-mapper-branch-values.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const ARRAY = new Set(['Array']);
const REFLECT = new Set(['Reflect']);
const ARRAY_FROM_ARGUMENTS = 3;
interface ThisQuery {
  readonly path: readonly string[];
  readonly factory: boolean;
  readonly functions: readonly Node[];
  readonly scene: Scene;
  readonly containerScene?: Scene;
  readonly mappedSlot?: boolean;
  readonly held: Hold;
}

/** A native map callback's explicit receiver retains its selected original members. */
export function mapperThisOrigins(
  call: CallExpression,
  answer: Expression,
  { path, factory, functions, scene, containerScene = scene, mappedSlot = false, held }: ThisQuery,
): readonly HeldImport[] {
  const receiver = mapperThisArgument(call, factory);
  if (receiver === undefined) return [];
  return functions.flatMap((fn) => {
    if (!isFunctionDeclaration(fn) && !isFunctionExpression(fn)) return [];
    if (
      fn.asteriskToken !== undefined ||
      fn.modifiers?.some((m) => m.kind === SyntaxKind.AsyncKeyword) === true
    )
      return [];
    const keys = selectedThisKeys(answer, fn);
    if (keys !== undefined)
      return held(
        receiver,
        [...keys, ...path],
        returnedContext(mappedSlot ? shiftedContext(scene, 0, keys.length) : scene),
      );
    return framedSelectedValues(answer, path, answer).flatMap((selected) => {
      const consumed = path.length - selected.keys.length;
      if (consumed <= 0) return [];
      const branches = mapperBranchValues(selected.value, fn);
      if (branches === undefined) return held(receiver, [], returnedContext(containerScene));
      return branches.flatMap((branch) => {
        const original = selectedThisKeys(branch, fn);
        if (original === undefined) return [];
        const context = returnedContext(shiftedContext(containerScene, consumed, original.length));
        return held(receiver, [...original, ...selected.keys], context);
      });
    });
  });
}

/**
 * A method written out in the source never receives the native mapper's thisArg contract. One the
 * file may replace elsewhere is read as the native one, which holds at least what it could.
 */
function mapperThisArgument(call: CallExpression, factory: boolean): Expression | undefined {
  const borrowed = borrowedMapperThisArgument(call);
  if (borrowed !== undefined) return borrowed;
  if (factory) {
    const given = framedArgumentPrefix(call, call.arguments, ARRAY_FROM_ARGUMENTS);
    return given.unknown || (given.alternatives?.length ?? 0) > 0 ? undefined : given.values[2];
  }
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const name = frameMemberName(method);
  if (name !== 'map' && name !== 'flatMap') return undefined;
  if (sourceArrayFunction(call.expression)) return undefined;
  const given = framedArgumentPrefix(call, call.arguments, 2);
  return given.unknown || (given.alternatives?.length ?? 0) > 0 ? undefined : given.values[1];
}

/** Borrowed mapper calls retain the original callback and thisArg frame. */
function borrowedMapperThisArgument(call: CallExpression): Expression | undefined {
  const borrowed = borrowedTextCall(call);
  const method = borrowed?.path.at(-1);
  if (
    borrowed?.path.slice(0, -1).join('.') !== 'Array.prototype' ||
    (method !== 'map' && method !== 'flatMap') ||
    !unchangedBorrowedMapper(call)
  )
    return undefined;
  const given =
    borrowed.applied === undefined
      ? borrowed.given
      : framedAppliedArguments(call, borrowed.applied);
  if (given === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, given, 2);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[1];
}

/** Only the original native callable and forwarding method establish a mapper frame. */
function unchangedBorrowedMapper(call: CallExpression): boolean {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(callee, call, REFLECT) &&
      unchangedNativeBind(target, call, ARRAY)
    );
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  return unchangedNativeBind(callee.expression, call, ARRAY);
}

/** Only a this member belonging to this exact ordinary callback uses its receiver. */
function selectedThisKeys(answer: Expression, fn: Node): readonly string[] | undefined {
  let value = unwrapped(answer);
  const keys: string[] = [];
  const seen = new Set<Node>();
  for (;;) {
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const name = frameMemberName(value);
      if (name === undefined) return undefined;
      keys.unshift(name);
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) break;
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (
      selected === undefined ||
      binding === undefined ||
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined ||
      executionOwner(binding) !== fn ||
      seen.has(binding) ||
      takenApart(binding.name, value.text).defaults.length > 0
    )
      return undefined;
    seen.add(binding);
    keys.unshift(...selected.keys);
    value = unwrapped(binding.initializer);
  }
  return value.kind === SyntaxKind.ThisKeyword && executionOwner(value) === fn ? keys : undefined;
}
