import { isArrowFunction, isFunctionExpression, isSourceFile, type Node } from 'typescript/ast';

import type { OwnedState } from './analyze.ts';
import {
  type LegalityContext,
  type PlanReading,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { calledRef } from './boundary-legality-refs.ts';
import { browserStatements, statementNode } from './boundary-plan.ts';
import { isTypePosition } from './first-runs.ts';
import { readOnce } from './read-once.ts';

/**
 * What a private unit runs as it renders (`boundary-legality.ts`): a unit a unit renders is one its
 * parent's render skips where what it hands it is unchanged, as a memoizing render does — the
 * React Compiler, which compiles each unit where the component opts in (`memo-directives.ts`) — so
 * it runs nothing whose effect is another at another render though nothing it is handed changed: no
 * read of what nothing tracks (`LegalityContext.untracked`: the clock, chance, a global of the
 * host's), and no `ref` of a function the component makes as it renders, which React calls at each
 * render (`calledRef`) — in the statements it runs or its own JSX, as they render, outside the
 * functions they hold, which run at an event, and outside what the authority evaluates of them. A
 * unit the view or the host renders is no unit's to skip; what another unit's render skips of it is
 * the inertness of what a render skips (`boundary-legality-inert.ts`), which counts both as work.
 * Today's planners move neither below the unit the view or the host renders: their proofs of a
 * render refuse both (`localRenderProof`, `canOmit`, the literal attributes of `literalTagName`).
 */

/** The nodes no unit's code holds: what the authority evaluates of a state, a slot, a site. */
function authorityNodes({ component, sides }: LegalityContext): ReadonlySet<Node> {
  const nodes = new Set<Node>();
  for (const slot of sides.slots) nodes.add(slot.unit);
  for (const site of sides.sites) nodes.add(site.element);
  const evaluated = new Set<OwnedState>(sides.evaluated.map((each) => each.state));
  for (const state of component.states) {
    const fed = state.kind === 'hook' ? state.hook.feeds : undefined;
    for (const [at, argument] of state.call.arguments.entries()) {
      if (fed === undefined ? evaluated.has(state) : fed.has(at)) nodes.add(argument);
    }
  }
  return nodes;
}

/** A node of the component's that runs what is another at another render, and what it runs. */
interface Bound {
  readonly node: Node;
  readonly why: string;
}

/** What `node` runs as it renders whose effect is another at another render; none of another. */
function renderBound(context: LegalityContext, node: Node): string | undefined {
  const read = context.untracked(node);
  if (read !== undefined) return `reads \`${read}\`, which nothing tracks`;
  return calledRef(context.component, node)
    ? 'renders a `ref` of a function made at each render'
    : undefined;
}

/**
 * Each node of the component's browser code that runs, as it renders — not what the authority
 * evaluates, nor a function — what is another at another render (`renderBound`), in the order
 * written: the statements', then the returned JSX's.
 */
const boundNodes = readOnce((context: LegalityContext): readonly Bound[] => {
  const { component, sides } = context;
  const skipped = authorityNodes(context);
  const statements = browserStatements(component, sides).flatMap(
    (statement) => statementNode(statement) ?? [],
  );
  const returned = component.render?.statements ?? [];
  const found: Bound[] = [];
  const pending: Node[] = [...statements, ...returned];
  pending.reverse();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (skipped.has(node)) continue;
    const why = renderBound(context, node);
    if (why !== undefined) found.push({ node, why });
    const children: Node[] = [];
    node.forEachChild((child) => {
      if (!isArrowFunction(child) && !isFunctionExpression(child) && !isTypePosition(child)) {
        children.push(child);
      }
    });
    pending.push(...children.toReversed());
  }
  return found;
});

/**
 * The unit whose own code holds `node` as it renders; none of the view's, nor of an element prop a
 * unit's parent makes.
 */
function ranBy({ index }: PlanReading, node: Node): number | undefined {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    if (index.elements.has(at)) return undefined;
    const unit = index.runs.get(at)?.id ?? index.statements.get(at);
    if (unit !== undefined) return unit;
  }
  return undefined;
}

/** The violations of what the private units run as they render: of each, the first. */
export function rendersViolations(reading: PlanReading): readonly Violation[] {
  const found = new Map<number, Violation>();
  for (const { node, why } of boundNodes(reading.context)) {
    const unit = ranBy(reading, node);
    if (unit === undefined || found.has(unit)) continue;
    if (reading.plan.units[unit]?.parent === undefined) continue;
    const reason = `${why}, where its parent's render may skip it`;
    found.set(unit, violationOf('renders', unit, node, reason));
  }
  return [...found.values()];
}
