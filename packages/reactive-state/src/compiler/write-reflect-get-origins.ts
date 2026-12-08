import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { framedKeyNames } from './framed-keys.ts';
import {
  elementContext,
  heldByCall,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldWithReceiver } from './write-literal-members.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native reflected data selections retain their original target-member origins. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const GETTERS: ReadonlySet<string> = new Set(['Reflect.get']);
const RECEIVER_SLOTS = 3;

/** Fixed native frames select a target member without treating the optional receiver as data. */
export function heldByReflectedRead(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const given = nativePairArguments(call, GETTERS);
  if (given === undefined) return undefined;
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  const [target, key] = given;
  if (stopped || target === undefined || key === undefined) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const names = framedKeyNames(key);
  const context = returnedContext(
    elementContext(shiftedContext(scene, 0, 1), scene.elements === true || names === undefined),
  );
  const keys = names ?? [undefined];
  const receiver = nativePrefixArguments(call, GETTERS, RECEIVER_SLOTS)?.[2];
  const retained: HeldImport[] = [];
  for (const name of keys) {
    const selected = name === undefined ? [] : [name, ...by];
    const origins =
      receiver === undefined
        ? held(target, selected, context)
        : heldWithReceiver({ value: target, path: selected, scene: context }, held, receiver);
    for (const each of origins) retained.push({ ...each, fromCall: true });
  }
  return [...prior, ...retained];
}
