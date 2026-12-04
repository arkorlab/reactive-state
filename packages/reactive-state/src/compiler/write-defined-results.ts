import { type CallExpression, type Expression } from 'typescript/ast';

import { framedPropertyNames } from './framed-symbol-keys.ts';
import {
  containedContext,
  heldByCall,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { heldByCreatedGetter } from './write-created-getter-origins.ts';
import { createdDescriptorMembers, createdMembers } from './write-created-members.ts';
import { fromCreatedGetter, type HeldImport } from './write-import-origins.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native descriptor mutators return the original target with possible installed holder values. */

type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
interface Definition {
  readonly target: Expression;
  readonly descriptors: Expression;
  readonly key?: Expression;
}
const PROPERTY: ReadonlySet<string> = new Set(['Object.defineProperty']);
const PROPERTIES: ReadonlySet<string> = new Set(['Object.defineProperties']);
const SLOTS = { property: 3 } as const;

/** Only original finite native frames establish a target and descriptor input. */
function definitionAt(call: CallExpression): Definition | undefined {
  const single = nativePrefixArguments(call, PROPERTY, SLOTS.property);
  if (single !== undefined) {
    const [target, key, descriptors] = single;
    return target === undefined || key === undefined || descriptors === undefined
      ? undefined
      : { target, key, descriptors };
  }
  const many = nativePairArguments(call, PROPERTIES);
  const [target, descriptors] = many ?? [];
  return target === undefined || descriptors === undefined ? undefined : { target, descriptors };
}

/** Known other keys exclude a descriptor; whole and unknown selections retain every possible value. */
function installedMembers(
  call: CallExpression,
  definition: Definition,
  path: readonly string[],
): ReturnType<typeof createdMembers> {
  if (definition.key === undefined) return createdMembers(definition.descriptors, path, call);
  const [selected, ...rest] = path;
  const names = framedPropertyNames(definition.key);
  if (selected !== undefined && names !== undefined && !names.includes(selected)) return [];
  return createdDescriptorMembers(definition.descriptors, rest, call);
}

/** Original target, source-call and installed references share the existing stop and path budget. */
export function heldByDefinedResult(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const definition = definitionAt(call);
  if (definition === undefined) return undefined;
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const own = held(definition.target, by, scene);
  const context = shiftedContext(containedContext(scene), 1);
  const installed = installedMembers(call, definition, by).flatMap((member) => {
    if (member.receiver === true)
      return heldByCreatedGetter(
        {
          answer: member.value,
          receiver: call,
          rest: member.path,
          scene: returnedContext(context),
        },
        held,
      );
    const origins = held(
      member.value,
      member.path,
      member.returned === true ? returnedContext(context) : context,
    );
    return member.returned === true ? origins.map((each) => fromCreatedGetter(each)) : origins;
  });
  return [...prior, ...own, ...installed];
}
