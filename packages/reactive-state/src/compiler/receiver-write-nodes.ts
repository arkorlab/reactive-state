import {
  isElementAccessExpression,
  isForOfStatement,
  isPropertyAccessExpression,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { targetsOf } from './kept-code.ts';
import { calleeOf } from './method-invocations.ts';
import { receiverUnlessHandedOn } from './receiver-body-handoffs.ts';
import type { ThisWriting } from './receiver-method-writes.ts';
import { receiverOf, receiverWrite } from './this-aliases.ts';
import { consumedStream, type StreamReceiver } from './written-streams.ts';

/** Direct calls keep their actual receiver through sibling calls within the same walk. */
export function directReceiver({ call }: ThisWriting): StreamReceiver | undefined {
  if (call === undefined) return undefined;
  const callee = unwrapped(calleeOf(call));
  return isPropertyAccessExpression(callee) || isElementAccessExpression(callee)
    ? { value: callee.expression, point: call }
    : undefined;
}

/** An explicit invocation receiver can replace the one on the outer direct call. */
function streamReceiver(context: ThisWriting): StreamReceiver | undefined {
  const { projection, call, invokedOn } = context;
  if (projection === undefined) return invokedOn;
  if (projection.keys.length > 0) return undefined;
  if (projection.receiver === undefined) return invokedOn;
  return call === undefined ? undefined : { value: projection.receiver, point: call };
}

/** Whether `node` writes into the receiver, through any target of a pattern it assigns. */
export function writesReceiver(
  node: Node,
  writtenBy: (node: Node) => Node | undefined,
  context: ThisWriting,
): boolean {
  const stream = isForOfStatement(node)
    ? consumedStream(node, receiverUnlessHandedOn(node, streamReceiver(context)))
    : undefined;
  const written =
    isForOfStatement(node) && isVariableDeclarationList(node.initializer)
      ? stream
      : writtenBy(node);
  const targets = new Set(
    written === undefined
      ? []
      : targetsOf(written).filter((each) => receiverWrite(each, node, context.includeAwaited)),
  );
  if (stream !== undefined && receiverOf(stream)) targets.add(stream);
  for (const each of targets) context.onWrite?.(each, node, context.projection);
  return targets.size > 0;
}
