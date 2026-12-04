import {
  isFunctionLikeDeclaration,
  isSourceFile,
  isTryStatement,
  type Node,
  type TryStatement,
} from 'typescript/ast';

import { accessorHandlerFlow, accessorReturns } from './array-accessor-completion.ts';

/** An uncaught exception follows the caller; a local handler may resume before dispatch. */
export type Handler =
  | 'caller'
  | {
      readonly statement: TryStatement;
      readonly region: Node;
      readonly outer: Handler;
      readonly exits: ReturnType<typeof accessorHandlerFlow>;
    };

interface SkippedPath {
  readonly handler: Handler;
  readonly earlier: SkippedPath | undefined;
}

export interface HandlerPath {
  readonly handler: Handler;
  readonly skippedBy?: SkippedPath;
}

/** A statement prefix can skip its later children if an exception reaches a recovering handler. */
export function childHandler(
  parent: Node,
  child: Node,
  path: HandlerPath,
  afterPossibleThrow: boolean,
): HandlerPath {
  const skippedBy =
    afterPossibleThrow && path.skippedBy?.handler !== path.handler
      ? { handler: path.handler, earlier: path.skippedBy }
      : path.skippedBy;
  let handler = path.handler;
  if (isTryStatement(parent) && !Object.is(child, parent.finallyBlock)) {
    handler = {
      statement: parent,
      region: child,
      outer: handler,
      exits: accessorHandlerFlow(parent, child === parent.tryBlock),
    };
  }
  if (handler === path.handler && skippedBy === path.skippedBy) return path;
  return skippedBy === undefined ? { handler } : { handler, skippedBy };
}

/** Exceptions cannot skip a call and still reach an operation in the same protected block. */
export function handlerAtOperation(
  operation: Node,
): (path: Handler | SkippedPath, caller: boolean) => boolean {
  const regions = new Map<TryStatement, Node>();
  let owner = operation;
  for (; !isSourceFile(owner) && !isFunctionLikeDeclaration(owner); owner = owner.parent) {
    if (isTryStatement(owner.parent)) regions.set(owner.parent, owner);
  }
  const known = new Map<Handler, Recovery>();
  const knownSkips = new WeakMap<SkippedPath, Recovery>();
  const resolve = (scope: Handler): Recovery => {
    let handler = scope;
    const path: Handler[] = [];
    let result = known.get(handler);
    while (result === undefined && handler !== 'caller') {
      path.push(handler);
      result = localRecovery(handler, regions.get(handler.statement), owner);
      if (result === undefined) {
        handler = handler.outer;
        result = known.get(handler);
      }
    }
    const resume = result ?? 'caller';
    for (const entry of path) known.set(entry, resume);
    return resume;
  };
  return (path, caller) => {
    const resume =
      path === 'caller' || 'statement' in path
        ? resolve(path)
        : skippedRecovery(path, resolve, knownSkips);
    return resume === 'caller' ? caller : resume;
  };
}

type Recovery = boolean | 'caller';

/** Any preceding throw can skip the observation; a later handler cannot erase that path. */
function skippedRecovery(
  path: SkippedPath,
  resolve: (handler: Handler) => Recovery,
  known: WeakMap<SkippedPath, Recovery>,
): Recovery {
  const pending: SkippedPath[] = [];
  let result: Recovery = false;
  for (let at: SkippedPath | undefined = path; at !== undefined; at = at.earlier) {
    const cached = known.get(at);
    if (cached !== undefined) {
      result = cached;
      break;
    }
    pending.push(at);
  }
  for (const skipped of pending.toReversed()) {
    if (result !== true) {
      const next = resolve(skipped.handler);
      if (next !== false) result = next;
    }
    known.set(skipped, result);
  }
  return result;
}

type LocalHandler = Exclude<Handler, 'caller'>;

/** A return can resume the caller but skips a later observation in the function it exits. */
function localRecovery(
  handler: LocalHandler,
  where: Node | undefined,
  operationOwner: Node,
): boolean | undefined {
  if (where === handler.region) return false;
  if (where !== undefined && where !== handler.statement.tryBlock) return true;
  const { exits } = handler;
  if (exits.normal || exits.breaks.size > 0 || exits.continues.size > 0) return true;
  if (accessorReturns(exits) && handlerOwner(handler.statement) !== operationOwner) return true;
  return exits.throws ? undefined : false;
}

const OWNERS = new WeakMap<TryStatement, Node>();

function handlerOwner(node: TryStatement): Node {
  const known = OWNERS.get(node);
  if (known !== undefined) return known;
  let owner: Node = node.parent;
  while (!isFunctionLikeDeclaration(owner) && !isSourceFile(owner)) owner = owner.parent;
  OWNERS.set(node, owner);
  return owner;
}
