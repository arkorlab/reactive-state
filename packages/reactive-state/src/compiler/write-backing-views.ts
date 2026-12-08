import {
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type NewExpression,
  type Node,
} from 'typescript/ast';

import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { containedContext, originQuery, returnedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldByProxyConstruction } from './write-proxy-targets.ts';

/** Native backing views add possible storage-owner writes without aliasing primitive elements. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const PRIMITIVE_BUFFER_MEMBERS = new Set([
  'byteLength',
  'detached',
  'growable',
  'maxByteLength',
  'resizable',
]);
const VIEWS: ReadonlySet<string> = new Set([
  'BigInt64Array',
  'BigUint64Array',
  'DataView',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
]);

/** A written buffer selection keeps its original receiver through whole immutable input aliases. */
function bufferReceiver(input: Expression): Expression | undefined {
  const { source } = nativeCallableSource(input);
  return (isPropertyAccessExpression(source) || isElementAccessExpression(source)) &&
    frameMemberName(source) === 'buffer'
    ? source.expression
    : undefined;
}

/** Only a whole native view receiver adds its possible original backing-storage owners. */
export function heldByBackingView(
  call: NewExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (!framedNativeConstructor(call.expression, VIEWS))
    return heldByProxyConstruction(call, path, scene, held);
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByProxyConstruction(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const [member, selected] = by;
  if (member !== undefined && member !== 'buffer') return prior;
  if (selected !== undefined && PRIMITIVE_BUFFER_MEMBERS.has(selected)) return prior;
  const context = returnedContext(containedContext(scene));
  const ownerPath = selected === undefined ? [] : by;
  const retained = nativeArgumentAt(call, call.arguments ?? [], 0).flatMap((input) => {
    const receiver = bufferReceiver(input);
    return receiver === undefined
      ? []
      : held(receiver, ownerPath, context).map((each): HeldImport => {
          const origin: HeldImport = { ...each, fromCall: true };
          return origin;
        });
  });
  return [...prior, ...retained];
}
