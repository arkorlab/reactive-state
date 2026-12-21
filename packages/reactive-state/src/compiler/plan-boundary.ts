import { isJsxElement, isJsxFragment, type JsxChild, type Node } from 'typescript/ast';

import { idPaths } from './boundary-legality-ids.ts';
import { inertElements, keptElements } from './boundary-legality-inert.ts';
import { subscribeOrder } from './boundary-legality-order.ts';
import { readingOf, runHolds } from './boundary-legality-reading.ts';
import { scopeObservers } from './boundary-legality-scope.ts';
import { checkPlan, type LegalityContext, type Violation } from './boundary-legality.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  browserStatements,
  ownedState,
  statementNode,
  type Unit,
  within,
} from './boundary-plan.ts';
import { MAX_REGIONS } from './client-regions.ts';
import { returnedMarkup } from './client-subtree.ts';
import { ComponentDependencies } from './component-dependencies.ts';
import { type ClientInput, projectedImports } from './emit-client.ts';
import { textPropCandidates } from './jsx-text-props.ts';
import { isRenderedChild } from './jsx.ts';
import { nativeLocalStates } from './native-local-states.ts';
import { type Budget, nodeCount, withinBudget } from './plan-boundary-budget.ts';
import { claimReading, stateSource } from './plan-boundary-claim.ts';
import {
  clientNodes,
  cutOf,
  liftedCut,
  rootCut,
  type CutReading,
  type Group,
  groupsOf,
  type Range,
  startOf,
} from './plan-boundary-cut.ts';
import { wholeInput } from './plan-boundary-inputs.ts';
import { renderLayout } from './plan-boundary-layout.ts';
import {
  dominates,
  measuresOf,
  noWorseMeasures,
  type PlanMeasures,
} from './plan-boundary-measures.ts';
import { privateUnits } from './plan-boundary-private.ts';
import { cutPlan, type Drawing, projectedRuns, wholePlan } from './plan-boundary-units.ts';
import { beats, noWorse, planWire, type Wire } from './plan-boundary-wire.ts';
import { regionHasToolDirective } from './region-tool-directives.ts';
import { canBindField } from './server-inputs.ts';
import { viewDisplay } from './view-display.ts';

/**
 * One planner of a component's client boundary, which draws a plan of it (`boundary-plan.ts`) of
 * the component and its sides alone, by one rule — of which this part draws the public cut: which
 * runs of the return a client renders and the view does not (`plan-boundary-cut.ts`), each a unit
 * that runs every statement it reads (`plan-boundary-units.ts`), handed the narrowest input today's
 * narrowing hands a client of its run (`plan-boundary-inputs.ts`); and inside each unit of a legal
 * plan but the default, the private units that own each state the smallest run reads
 * (`plan-boundary-private.ts`), each handed the inert JSX its parent makes of it
 * (`plan-boundary-elements.ts`), with which the plan is measured. It is total: of a return of no
 * JSX, or of directives a cut would part from what they apply to (`returnedMarkup`), it draws the
 * whole return, one client handed the part, as today; of a build whose JSX is not React's
 * (`BuildFacts.reactJsx`), the default plan alone, as today's compile draws no view there. Of
 * browser code that may observe its scope as a whole
 * (`scopeObservers`) it draws cuts of one unit alone, which keeps the scope whole, as today's
 * subtree does; of a component past the bound of nodes (`bounded`), a cut as of any other: the
 * bound binds the view's resolution of the application's own client, which every view of a
 * component within it resolves (`cutPlan`), and the narrowing of an input asks of the scope itself.
 *
 * It draws candidates — the finest cut, merges of the runs one parent holds, each lifted to the
 * wrappers that hold its runs alone, the whole return, and the default plan, which hands the part
 * and draws no private unit; but no cut whose clients render every node of the return, which leaves
 * the view nothing of its own — and keeps those `checkPlan` finds legal, each measured with its
 * private units: what crosses, the elements and the static text its clients write, and of each
 * state, the elements its change renders again (`plan-boundary-measures.ts`). It does so within a
 * bound of the nodes it reads, past which it draws none (`plan-boundary-budget.ts`). It chooses
 * beside today's plan of the component: of the legal candidates no worse than it that render as it
 * (`gatesOf`), those no other is better than in a measure and worse in none (`dominates`); of
 * those, the ones no other beats in Flight (`beats`); then the fewest calls across states, then the fewest units the view or
 * the host renders; then whose clients render the fewer nodes of the return; then the one drawn
 * first. A compile writes it, and where no candidate passes, today's plan (`genericChoice`,
 * `emit-clients.ts`).
 */

/** What the build decides of a component: what a plan's checks read beside it, and its JSX. */
export interface BuildFacts extends Pick<
  LegalityContext,
  'database' | 'regionRuntime' | 'untracked'
> {
  /**
   * Whether the build's JSX is React's (`ComponentContext.reactJsx`): of none, the planner draws
   * the default plan alone, as today's compile draws no view, no private unit and no registration
   * of its own there.
   */
  readonly reactJsx: boolean;
  /**
   * Whether the build may write the component a view (`<id>.view.tsx`): not where the application
   * holds a file at the view's path, nor another output stands there. Of none, the planner draws
   * no cut: the whole return, and the default plan.
   */
  readonly writesView: boolean;
}

/** How a candidate was drawn. */
export type CandidateKind = 'default' | 'finest' | 'lifted' | 'merged' | 'whole return';

/** A plan the planner drew, with what it is chosen by. */
export interface Candidate {
  readonly kind: CandidateKind;
  readonly plan: BoundaryPlan;
  /** How many nodes of the return its clients render: elements, text, values in braces. */
  readonly nodes: number;
  /** What its Flight costs (`planWire`). */
  readonly wire: Wire;
  /** What `checkPlan` finds illegal of it: none of a legal plan. */
  readonly violations: readonly Violation[];
  /** What it costs, of its units, private ones too (`measuresOf`). */
  readonly measures: PlanMeasures;
}

/** How many merges the planner draws of a cut at most, the shortest first. */
const LIMITS = { merges: 32 } as const;

/** How many nodes of the return `nodes` render, each of their descendants of JSX counted. */
function renderedNodes(nodes: readonly JsxChild[]): number {
  let count = 0;
  const pending = [...nodes];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!isJsxFragment(node) && isRenderedChild(node)) count += 1;
    if (isJsxElement(node) || isJsxFragment(node)) pending.push(...node.children);
  }
  return count;
}

/** The units the view or the host renders of `plan`: none of its private ones. */
function publicUnits(plan: BoundaryPlan): readonly Unit[] {
  return plan.units.filter((unit) => unit.parent === undefined);
}

/** What a cut is drawn of: none of a return of no JSX or of directives (`returnedMarkup`). */
function cutReading(drawing: Pick<Drawing, 'graph' | 'input' | 'layout'>): CutReading | undefined {
  const { graph, input } = drawing;
  const { component, sides } = input;
  const { layout } = drawing;
  if (!layout) return undefined;
  const { root } = layout;
  return {
    component,
    graph,
    layout,
    root,
    sides,
    texts: textPropCandidates(component, sides, root, layout.roots),
  };
}

/** Each place of `finest` whose run one parent holds, by the parent, in the order written. */
function byParent(finest: readonly Range[]): readonly (readonly number[])[] {
  const places = new Map<Node | undefined, number[]>();
  for (const [at, range] of finest.entries()) {
    const parent = range.run[0]?.parent;
    places.set(parent, [...(places.get(parent) ?? []), at]);
  }
  return [...places.values()];
}

/** The groups of the ranges of `finest` at `places`. */
function groupsAt(finest: readonly Range[], places: readonly number[]): readonly number[] {
  return places.flatMap((at) => [...(finest[at]?.groups ?? [])]);
}

/** The parts of a cut that draws the ranges of `finest` at `merged` as one, and each other alone. */
function partsWith(finest: readonly Range[], merged: readonly number[]) {
  const parts = finest.flatMap((range, at) => (merged.includes(at) ? [] : [[...range.groups]]));
  return [...parts, groupsAt(finest, merged)];
}

/**
 * The merges of `finest`, each as the parts of its cut: of each parent's ranges, each run of them
 * drawn as one, the shorter first — up to `LIMITS.merges`; then each parent's ranges drawn as one;
 * then all.
 */
function mergesOf(finest: readonly Range[]): readonly (readonly (readonly number[])[])[] {
  const parents = byParent(finest);
  const merges: (readonly (readonly number[])[])[] = [];
  for (let length = 2; length <= finest.length && merges.length < LIMITS.merges; length += 1) {
    for (const places of parents) {
      for (let first = 0; first + length <= places.length; first += 1) {
        if (merges.length === LIMITS.merges) break;
        merges.push(partsWith(finest, places.slice(first, first + length)));
      }
    }
  }
  const all = finest.map((_, at) => at);
  return [...merges, parents.map((places) => groupsAt(finest, places)), [groupsAt(finest, all)]];
}

/** A cut the planner draws: how, and its ranges. */
interface Cut {
  readonly kind: CandidateKind;
  readonly ranges: readonly Range[];
}

/**
 * The cuts of `groups`: the finest, then its merges, each set of runs once; of one unit `alone`,
 * the finest where it is of one run, and the merge of all.
 */
function cutsOf(drawing: Drawing, groups: readonly Group[], alone: boolean): readonly Cut[] {
  const braced = new Set<Node>(drawing.input.sides.sites.map((site) => site.element));
  const placed = groups.flatMap((group, at) => (group.nodes.length > 0 ? [[at]] : []));
  const finest = cutOf(groups, placed, braced);
  if (finest === undefined || finest.length === 0) return [];
  const cuts: Cut[] = alone && finest.length > 1 ? [] : [{ kind: 'finest', ranges: finest }];
  const merges = alone ? [[placed.flat()]] : mergesOf(finest);
  for (const parts of merges) {
    const ranges = cutOf(groups, parts, braced);
    if (ranges !== undefined) cuts.push({ kind: 'merged', ranges });
  }
  // Each cut with its runs lifted to the wrappers that hold them alone, and one of the root's
  // children whole: the view writes fewer of its own hosts, whose bytes its Flight carries.
  const { root } = drawing;
  const whole = root && rootCut(placed.flat(), root);
  const lifted = cuts.flatMap(({ ranges }): Cut[] => {
    const drawn = root && liftedCut(ranges, root);
    return drawn === undefined || (alone && drawn.length > 1)
      ? []
      : [{ kind: 'lifted', ranges: drawn }];
  });
  cuts.push(...lifted);
  if (whole !== undefined) cuts.push({ kind: 'merged', ranges: whole });
  const seen = new Set<string>();
  return cuts.filter(({ ranges }) => {
    const key = ranges
      .map((range) => `${String(startOf(range))}:${String(range.run.length)}`)
      .join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Whether the browser code of `input`'s component may observe its scope as a whole: its returned
 * JSX, `root`, or a browser statement holds a node `scopeObservers` finds.
 */
function observesScope(input: ClientInput, root: Node): boolean {
  const code: Node[] = [...(input.component.render?.statements ?? [root])];
  for (const statement of browserStatements(input.component, input.sides)) {
    const node = statementNode(statement);
    if (node !== undefined) code.push(node);
  }
  return scopeObservers(input).some((node) => runHolds(code, node));
}

/** What the plans of `input`'s component are drawn of, and what a cut is, where one is drawn. */
function drawingOf(input: ClientInput) {
  const { component, sides, writes } = input;
  const graph = new ComponentDependencies(component, sides, writes);
  const native =
    nativeLocalStates(input, undefined, undefined, projectedImports(input).names)?.states ?? [];
  const layout = renderLayout(component);
  const reading = cutReading({ graph, input, layout });
  const groups = reading === undefined ? [] : groupsOf(reading, clientNodes(reading));
  const texts = reading?.texts ?? [];
  const drawing = { graph, groups, input, layout, native, root: reading?.root, texts };
  const display = layout && viewDisplay(component, sides, layout.roots);
  if (!display || !reading) return { drawing, reading };
  const moved = { ...reading, display };
  const placed = { ...drawing, display, groups: groupsOf(moved, clientNodes(moved)) };
  return { drawing, reading, placed };
}

/** A public plan the planner draws of a component: how, what draws it, and its `nodes`. */
interface Draw extends Pick<Candidate, 'kind' | 'nodes'> {
  readonly draw: () => BoundaryPlan;
}

/** What a component's public plans are drawn of beside its drawing. */
interface Shape {
  /** Whether a cut is of one unit alone (`observesScope`). */
  readonly alone: boolean;
  readonly root: JsxChild | undefined;
}

/**
 * The public plans the planner draws of a component, none drawn yet: each cut — but one of more
 * units than a plan may have, or whose clients render every node of the return — then the whole
 * return, and the default plan.
 */
function drawsOf(
  drawing: Drawing,
  { reactJsx, writesView }: BuildFacts,
  { alone, root }: Shape,
  placed?: Drawing,
): readonly Draw[] {
  const { input } = drawing;
  const all = root === undefined ? 0 : renderedNodes([root]);
  const native = reactJsx ? drawing.native : [];
  const fallback: Draw = {
    draw: () => wholePlan({ input, native }),
    kind: 'default',
    nodes: all,
  };
  if (!reactJsx) return [fallback];
  const drawings = placed ? [drawing, placed] : [drawing];
  const drawn = writesView
    ? drawings.flatMap((each) => {
        return cutsOf(each, each.groups, alone).flatMap(({ kind, ranges }): Draw[] => {
          const nodes = renderedNodes(ranges.flatMap((range) => range.run));
          if (ranges.length > MAX_REGIONS || nodes >= all) return [];
          const runs = projectedRuns(each, ranges);
          return runs ? [{ draw: () => cutPlan(each, ranges, runs), kind, nodes }] : [];
        });
      })
    : [];
  const whole = () => wholePlan(drawing, wholeInput(input));
  return [...drawn, { draw: whole, kind: 'whole return', nodes: all }, fallback];
}

/**
 * The candidates the planner draws of `input`'s component, each with what it is chosen by and what
 * `checkPlan` finds of it, of what the build decides of it (`build`).
 */
export function boundaryCandidates(input: ClientInput, build: BuildFacts): readonly Candidate[] {
  return withinBudget((budget) => candidatesOf(input, build, budget).candidates) ?? [];
}

/** The candidates the planner draws of `input`'s component, and how a plan of it is measured. */
function candidatesOf(input: ClientInput, build: BuildFacts, budget: Budget) {
  const { component, sides } = input;
  const { drawing, reading, placed } = drawingOf(input);
  const context: LegalityContext = {
    ...build,
    component,
    packageReact: input.packageReact(),
    sides,
  };
  const root = reading?.root ?? returnedMarkup(component);
  const alone = reading !== undefined && observesScope(input, reading.root);
  const draws = drawsOf(drawing, build, { alone, root }, placed);
  const claims = claimReading(component, sides, drawing.graph);
  const [inert, kept] = [inertElements(context), keptElements(context)];
  const size = nodeCount(component.declaration);
  const check = (plan: BoundaryPlan): readonly Violation[] => {
    budget.take(size);
    return checkPlan(plan, context);
  };
  const privates = { budget, check, claims, context, drawing, inert, kept };
  const measure = (plan: BoundaryPlan): PlanMeasures => measuresOf(claims, plan);
  const alternatives: Candidate[] = [];
  const candidates = draws.map(({ draw, kind, nodes }): Candidate => {
    budget.take(size);
    const plan = draw();
    const violations = check(plan);
    const drawn = kind === 'default' || violations.length > 0 ? plan : privateUnits(privates, plan);
    // A private child can save work on one update but add a call on another.
    // Retain the legal public cut for the second comparison too.
    if (drawn.units.length > plan.units.length) {
      alternatives.push({
        kind,
        measures: measure(plan),
        nodes,
        plan,
        violations,
        wire: planWire(plan, input),
      });
    }
    const wire = planWire(drawn, input);
    return { kind, measures: measure(drawn), nodes, plan: drawn, violations, wire };
  });
  return { alternatives, candidates, context, measure };
}

/**
 * The descriptors `plan`'s units read again as they render on their own: of each state of the
 * browser's own — the framework's local state, one the authority started among them, React's
 * `useState` — the keys of the other states the authority sent that its unit, or one below it,
 * obtains, resolving them or subscribing to them.
 */
function rereadsOf(
  plan: BoundaryPlan,
  context: LegalityContext,
): ReadonlyMap<BrowserStatement, ReadonlySet<string>> {
  const { evaluated } = context.sides;
  const authority = new Set(evaluated.filter(canBindField).map((each) => each.state));
  const rereads = new Map<BrowserStatement, ReadonlySet<string>>();
  for (const [by, unit] of plan.owner) {
    const own = ownedState(by);
    if (!stateSource(by) || (own !== undefined && authority.has(own))) continue;
    const read = evaluated.filter(({ state }) => {
      const at = plan.resolver.get(state) ?? plan.owner.get(state);
      return state !== own && at !== undefined && within(plan, at, unit);
    });
    rereads.set(by, new Set(read.map((each) => each.key)));
  }
  return rereads;
}

/** Today's plan of a component, with what a candidate is held to of it (`gatesOf`). */
interface TodaysReading {
  readonly measures: PlanMeasures;
  /** Where React asks for each id of its tree (`idPaths`). */
  readonly paths: ReturnType<typeof idPaths>;
  /** The order its units subscribe to the authority's states (`subscribeOrder`), as one text. */
  readonly order: string;
  /** The descriptors its units read again as they render on their own (`rereadsOf`). */
  readonly rereads: ReturnType<typeof rereadsOf>;
  readonly wire: Wire;
}

/**
 * Whether `plan` writes `component`'s JSX in more than the one place — a view, a private unit —
 * where a tool's directive stands in it (`regionHasToolDirective`: of a linter, a coverage tool, a
 * bundler, a spelling checker), which a cut may part from what it applies to: today's planners read
 * those directives before such a move, and the generic planner does not.
 */
function partsDirectives(plan: BoundaryPlan, context: LegalityContext): boolean {
  if (plan.view === undefined && plan.units.length === 1) return false;
  const root = returnedMarkup(context.component);
  return root !== undefined && regionHasToolDirective([root]);
}

/**
 * Each count on which a candidate falls below today's plan of its component, which the compile
 * then does not write (`genericChoice`): a tool's directive parted from what it applies to, its
 * Flight, a measure, a `useId` path, the order of the subscriptions, a descriptor read again.
 */
export type Gate = 'directives' | 'flight' | 'measures' | 'order' | 'paths' | 'rereads';

/**
 * Each count on which `candidate` falls below `today`, today's plan of its component: it is no
 * worse in its Flight (`noWorse`) and in every measure of the yardstick's (`noWorseMeasures`) — the
 * switch falls below today's shape nowhere — renders as
 * today's what a render observes beside them — where React asks for each id, of each opaque node
 * and of each hook of the component's own that may call `useId` (`idPaths`), the order its units
 * subscribe to the authority's states (`subscribeOrder`), and no descriptor the authority sent read
 * again, as a state of the browser's own changes, that today's reads not (`rereadsOf`) — and parts
 * no tool's directive from what it applies to (`partsDirectives`).
 */
function gatesOf(
  { measures, plan, wire }: Candidate,
  today: TodaysReading,
  context: LegalityContext,
): readonly Gate[] {
  const reading = readingOf(plan, context);
  const gates: Gate[] = [];
  if (partsDirectives(plan, context)) gates.push('directives');
  if (!noWorse(wire, today.wire)) gates.push('flight');
  if (!noWorseMeasures(measures, today.measures)) gates.push('measures');
  if ([...idPaths(reading)].some(([node, path]) => today.paths.get(node) !== path)) {
    gates.push('paths');
  }
  if (subscribeOrder(reading).join(',') !== today.order) gates.push('order');
  const readAsToday = [...rereadsOf(plan, context)].every(([by, keys]) =>
    [...keys].every((key) => today.rereads.get(by)?.has(key) === true),
  );
  if (!readAsToday) gates.push('rereads');
  return gates;
}

/**
 * Whether `a` is chosen over `b`, of plans neither better than the other in every measure
 * (`dominates`) nor beating it in Flight (`beats`): prefer fewer calls across states, then fewer public
 * units, then fewer nodes of the return.
 */
function chosenOver(a: Candidate, b: Candidate, countCalls: boolean): boolean {
  const calls = (candidate: Candidate) => candidate.measures.renders.reduce((sum, n) => sum + n, 0);
  const difference = calls(a) - calls(b);
  if (countCalls && difference !== 0) return difference < 0;
  const units = publicUnits(a.plan).length - publicUnits(b.plan).length;
  if (units !== 0) return units < 0;
  return a.nodes < b.nodes;
}

/**
 * The one chosen of `candidates`: of those no other dominates in the measures (`dominates`), those
 * no other beats in Flight (`beats`), the first tie-breaker;
 * and of those, the one chosen over each other (`chosenOver`), the first drawn of two alike.
 */
function bestOf<Drawn extends Candidate>(
  candidates: readonly Drawn[],
  countCalls: boolean,
): Drawn | undefined {
  const undominated = candidates.filter((each) =>
    candidates.every((other) => !dominates(other.measures, each.measures, countCalls)),
  );
  const cheapest = undominated.filter((each) =>
    undominated.every((other) => !beats(other.wire, each.wire)),
  );
  let chosen: Drawn | undefined;
  for (const candidate of cheapest) {
    if (chosen === undefined || chosenOver(candidate, chosen, countCalls)) chosen = candidate;
  }
  return chosen;
}

/** A candidate beside today's plan: each count on which it falls below it (`gatesOf`). */
export interface Verdict extends Candidate {
  readonly refused: readonly Gate[];
  /** How many nodes the planner took for the component, of those it may (`withinBudget`). */
  readonly taken: number;
}

/**
 * The generic planner's candidate of `input`'s component, of what the build decides of it
 * (`build`), beside `today`, today's plan of it written as one (`boundary-plan-adapters.ts`): the
 * one chosen (`bestOf`) of the legal ones that fall below today's on no count (`gatesOf`), which the
 * compile writes; where each falls below it, the one chosen of those that fall on the fewest
 * counts, with them, beside which the compile writes today's. None where no candidate is legal.
 */
export function genericVerdict(
  input: ClientInput,
  build: BuildFacts,
  today: BoundaryPlan,
): Verdict | undefined {
  return withinBudget((budget) => verdictOf(input, build, today, budget));
}

/** The planner's candidate beside `today` (`genericVerdict`), of `budget`. */
function verdictOf(
  input: ClientInput,
  build: BuildFacts,
  today: BoundaryPlan,
  budget: Budget,
): Verdict | undefined {
  const { alternatives, candidates, context, measure } = candidatesOf(input, build, budget);
  const reading = readingOf(today, context);
  const beside: TodaysReading = {
    measures: measure(today),
    order: subscribeOrder(reading).join(','),
    paths: idPaths(reading),
    rereads: rereadsOf(today, context),
    wire: planWire(today, input),
  };
  const judge = (each: Candidate): Verdict => {
    return {
      ...each,
      refused: gatesOf(each, beside, context),
      taken: budget.taken(),
    };
  };
  const judged = candidates
    .filter((each) => each.violations.length === 0)
    .map((each) => judge(each));
  const fewest = Math.min(...judged.map((each) => each.refused.length));
  const previous = bestOf(
    judged.filter((each) => each.refused.length === fewest),
    false,
  );
  // The compiler already ships the generic choice on top of its shape-specific
  // fallback. Preserve its Flight and per-state extent as well as the original gates.
  const baseline = previous?.refused.length === 0 ? previous : beside;
  const eligible = [...judged, ...alternatives.map((each) => judge(each))].filter((each) => {
    return (
      each.refused.length === 0 &&
      noWorse(each.wire, baseline.wire) &&
      each.measures.extent.every((n, at) => n <= (baseline.measures.extent[at] ?? 0))
    );
  });
  return bestOf(eligible, true) ?? previous;
}

/**
 * The plan of `input`'s component's client boundary the compile writes in place of `today`,
 * today's plan of it: the generic planner's candidate that falls below it on no count
 * (`genericVerdict`); none where today's is written.
 */
export function genericChoice(
  input: ClientInput,
  build: BuildFacts,
  today: BoundaryPlan,
): BoundaryPlan | undefined {
  const verdict = genericVerdict(input, build, today);
  return verdict?.refused.length === 0 ? verdict.plan : undefined;
}
