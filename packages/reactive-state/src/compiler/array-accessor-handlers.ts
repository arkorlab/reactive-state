import {
  isFunctionLikeDeclaration,
  isSourceFile,
  isTryStatement,
  type Node,
  type TryStatement,
} from 'typescript/ast';

import { accessorResumingHandler } from './array-accessor-completion.ts';

/** An uncaught exception follows the caller; a local handler may resume before dispatch. */
export type Handler =
  | 'caller'
  | {
      readonly statement: TryStatement;
      readonly region: Node;
      readonly outer: Handler;
      readonly resumes: boolean;
    };

export interface HandlerPath {
  readonly handler: Handler;
  readonly skippedBy?: Handler;
}

/** A statement prefix can skip its later children if an exception reaches a recovering handler. */
export function childHandler(
  parent: Node,
  child: Node,
  path: HandlerPath,
  afterPossibleThrow: boolean,
): HandlerPath {
  const skippedBy = afterPossibleThrow ? path.handler : path.skippedBy;
  let handler = path.handler;
  if (isTryStatement(parent) && !Object.is(child, parent.finallyBlock)) {
    handler = {
      statement: parent,
      region: child,
      outer: handler,
      resumes: accessorResumingHandler(parent, child === parent.tryBlock),
    };
  }
  if (handler === path.handler && skippedBy === path.skippedBy) return path;
  return skippedBy === undefined ? { handler } : { handler, skippedBy };
}

/** Exceptions cannot skip a call and still reach an operation in the same protected block. */
export function handlerAtOperation(
  operation: Node,
): (handler: Handler, caller: boolean) => boolean {
  const regions = new Map<TryStatement, Node>();
  for (let at = operation; !isSourceFile(at) && !isFunctionLikeDeclaration(at); at = at.parent) {
    if (isTryStatement(at.parent)) regions.set(at.parent, at);
  }
  const known = new Map<Handler, boolean | 'caller'>();
  return (scope, caller) => {
    let handler = scope;
    const path: Handler[] = [];
    let result = known.get(handler);
    while (result === undefined && handler !== 'caller') {
      path.push(handler);
      const where = regions.get(handler.statement);
      if (where === handler.region) result = false;
      else if (handler.resumes || (where !== undefined && where !== handler.statement.tryBlock))
        result = true;
      else {
        handler = handler.outer;
        result = known.get(handler);
      }
    }
    const resume = result ?? 'caller';
    for (const entry of path) known.set(entry, resume);
    return resume === 'caller' ? caller : resume;
  };
}
