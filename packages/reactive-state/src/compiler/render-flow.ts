import {
  type Expression,
  isBlock,
  isIfStatement,
  isReturnStatement,
  isVariableStatement,
  type Node,
  type ReturnStatement,
  type Statement,
} from 'typescript/ast';

import type { Fail } from './errors.ts';
import { unwrapped } from './page-shape.ts';
import { branchHook } from './render-hooks.ts';
import { constantOf, type Reading } from './statements.ts';

/**
 * The part of a client render after its unconditional declarations and hooks. Keep the
 * original statements for scope, source locations and printing. Edges name block indices,
 * so a continuation has one copy even when many branches reach it. Neither consumers
 * nor the printer need a rule for each way of spelling a branch in TypeScript.
 */
type Transfer =
  | { readonly kind: 'jump'; readonly next: number }
  | {
      readonly kind: 'branch';
      readonly test: Expression;
      readonly yes: number;
      readonly no: number;
    }
  | { readonly kind: 'return'; readonly statement: ReturnStatement };

interface Block {
  readonly code: readonly Statement[];
  readonly end: Transfer;
}

export interface RenderFlow {
  readonly statements: readonly Statement[];
  readonly blocks: readonly Block[];
  readonly entry: number;
  readonly exits: readonly ReturnStatement[];
  /** Work that selects a value or prepares its bindings. A cut must give it one owner. */
  readonly controls: readonly Node[];
  /** Statements all paths to a returned value execute. */
  readonly unconditional: ReadonlySet<Statement>;
}

/** Inline hooks and dynamic sites require the exit itself to be the entire render.
 * Lowering erases lexical blocks, even ones that contain only a return. */
export function directExit({
  statements,
  exits,
}: Pick<RenderFlow, 'statements' | 'exits'>): ReturnStatement | undefined {
  return statements.length === 1 && statements[0] === exits[0] ? exits[0] : undefined;
}

/** The expressions and declarations executed by one block, excluding its successors. */
export function blockNodes(
  { code, end }: Block,
  replacements?: ReadonlyMap<Node, readonly Node[]>,
): readonly Node[] {
  if (end.kind === 'branch') return [...code, end.test];
  if (end.kind === 'return') {
    const value = end.statement.expression;
    const root = value && unwrapped(value);
    return root ? [...code, ...(replacements?.get(root) ?? [root])] : code;
  }
  return code;
}

/** Successors are shared. Never expand the graph to a list of paths. */
export function successors(end: Transfer): readonly number[] {
  if (end.kind === 'return') return [];
  return end.kind === 'jump' ? [end.next] : [end.yes, end.no];
}

/** Cost on the most expensive path. Lowering numbers successors before predecessors. */
export function maximumCost(
  flow: RenderFlow,
  cost: (nodes: readonly Node[]) => number,
  replacements?: ReadonlyMap<Node, readonly Node[]>,
): number {
  const totals: number[] = [];
  for (const block of flow.blocks) {
    const after = successors(block.end).map((index) => totals[index] ?? Infinity);
    totals.push(cost(blockNodes(block, replacements)) + Math.max(0, ...after));
  }
  return totals[flow.entry] ?? Infinity;
}

const MISSING = -1;

/** Every path in the admitted grammar must return a value, and no statement may be dead. */
function checked(
  blocks: readonly Block[],
  entry: number,
  statements: readonly Statement[],
  fail: Fail,
) {
  const reached = new Set<number>();
  const pending = [entry];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (reached.has(at)) continue;
    const block = blocks[at];
    if (!block)
      return fail(
        'Every path after a client hook must return a value. Return `null` to render nothing.',
        statements.at(-1),
      );
    reached.add(at);
    pending.push(...successors(block.end));
  }
  const dead = blocks.find((_, i) => !reached.has(i));
  if (dead) fail('This statement is unreachable after the preceding returns.', blockNodes(dead)[0]);
}

/**
 * Sweep the frontier in topological order. At a block, every edge still crossing
 * the frontier must enter it for the block to dominate all returns. Returning
 * leaves an edge to the implicit exit. Count edges, never paths through a join.
 */
function mandatoryStatements(blocks: readonly Block[], entry: number): ReadonlySet<Statement> {
  const incoming = new Map([[entry, 1]]);
  const unconditional = new Set<Statement>();
  let live = 1;
  for (const [id, block] of [...blocks.entries()].toReversed()) {
    const here = incoming.get(id) ?? 0;
    if (here === live) {
      for (const node of block.code) unconditional.add(node);
    }
    const next = successors(block.end);
    live += Math.max(1, next.length) - here;
    for (const to of next) incoming.set(to, (incoming.get(to) ?? 0) + 1);
  }
  return unconditional;
}

/** Once the unconditional prefix ends, the rest stays in its lexical scope. */
export function startsRender(statement: Statement): boolean {
  return isIfStatement(statement) || isBlock(statement) || isReturnStatement(statement);
}

/**
 * Build backwards, passing the rest of the enclosing block as the fallthrough of both
 * arms. Only admission depends on the source grammar. Placement sees the same
 * statements and binding identities as the printer.
 */
export function renderFlow(
  statements: readonly Statement[],
  reading: Reading,
  fail: Fail,
): RenderFlow {
  const blocks: Block[] = [];
  const exits: ReturnStatement[] = [];
  const add = (end: Transfer, code: readonly Statement[] = []): number => {
    const id = blocks.length;
    blocks.push({ code, end });
    return id;
  };

  function lower(statement: Statement, next: number): number {
    if (isBlock(statement)) return sequence(statement.statements, next);
    if (isIfStatement(statement)) {
      const no = statement.elseStatement ? lower(statement.elseStatement, next) : next;
      const yes = lower(statement.thenStatement, next);
      return add({ kind: 'branch', test: statement.expression, yes, no });
    }
    if (isReturnStatement(statement)) {
      if (!statement.expression)
        return fail('Return a value, or `null` to render nothing.', statement);
      exits.push(statement);
      return add({ kind: 'return', statement });
    }
    if (isVariableStatement(statement)) {
      return add({ kind: 'jump', next }, [constantOf(statement, reading, fail)]);
    }
    return fail(
      'Only blocks, `if`, `const` and value returns are supported in a client branch. Keep authorization before the first client hook.',
      statement,
    );
  }

  function sequence(nodes: readonly Statement[], next: number): number {
    let at = next;
    for (const node of nodes.toReversed()) at = lower(node, at);
    return at;
  }

  const entry = sequence(statements, MISSING);
  checked(blocks, entry, statements, fail);
  if (!directExit({ statements, exits })) {
    for (const statement of statements) {
      const call = branchHook(statement);
      if (call) fail('Call hooks unconditionally before the first client branch.', call);
    }
  }
  const controls = blocks
    .toReversed()
    .flatMap((block) => (block.end.kind === 'return' ? block.code : blockNodes(block)));
  return {
    blocks,
    entry,
    statements,
    exits: exits.toReversed(),
    controls,
    unconditional: mandatoryStatements(blocks, entry),
  };
}
