import { type Expression, type Node } from 'typescript/ast';

import { changedReferences } from './cross-targets.ts';
import { type HeldMethods, methodWritesThis, writesThis } from './held-methods.ts';
import type { Invocation } from './method-invocations.ts';
import type { ReceiverProjection } from './receiver-method-calls.ts';
import { receiverAwaitedAt, receiverPath } from './this-aliases.ts';
import { writtenBy } from './written.ts';

/** A mutation of the outer receiver or an explicit nested native-wrapper receiver. */
export interface MethodWritePath {
  readonly path: readonly (string | undefined)[];
  readonly receiver: Expression | undefined;
  readonly awaitedAt?: readonly number[];
}

/** The receiver members every possible invoked source body writes, including direct helper calls. */
export function methodWritePaths(
  methods: HeldMethods,
  method: string | Node,
  call: Invocation,
): readonly MethodWritePath[] {
  const paths: MethodWritePath[] = [];
  const context = {
    call,
    seen: new Set<string>(),
    includeAwaited: true as const,
    onWrite: (target: Node, operation: Node, projection?: ReceiverProjection): void => {
      const prefix = projection?.keys ?? [];
      for (const receiver of changedReferences(operation, target)) {
        paths.push({
          path: [...prefix, ...(receiverPath(receiver) ?? [undefined])],
          receiver: projection?.receiver,
          awaitedAt: receiverAwaitedAt(receiver).map((at) => prefix.length + at),
        });
      }
    },
  };
  if (typeof method === 'string') {
    writesThis(methods, method, writtenBy, context);
  } else {
    methodWritesThis(methods, method, writtenBy, context);
  }
  return paths;
}
