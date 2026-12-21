import {
  isJsxElement,
  isJsxFragment,
  isSourceFile,
  type JsxChild,
  type Node,
} from 'typescript/ast';

import { partsRow } from './boundary-legality-order.ts';
import { placeOf, placesIn, runHolds } from './boundary-legality-reading.ts';
import type { Violation } from './boundary-legality.ts';
import type { BoundaryPlan, BrowserStatement, Unit } from './boundary-plan.ts';
import { MAX_REGIONS } from './client-regions.ts';
import { isJsx, isRenderedChild } from './jsx.ts';
import { type Budget, nodeCount } from './plan-boundary-budget.ts';
import {
  type Claim,
  claimedOf,
  claimOf,
  type ClaimReading,
  elementsIn,
  reachedBy,
  resolvedAbove,
  statementNodes,
} from './plan-boundary-claim.ts';
import {
  elementProps,
  type ElementReading,
  type Made,
  madeNodes,
  madeOf,
  NOTHING_MADE,
} from './plan-boundary-elements.ts';
import { besideFields, statesAlone } from './plan-boundary-inputs.ts';
import { renderedElements } from './plan-boundary-measures.ts';
import { type Drawing, lowered, viewSlotsOf } from './plan-boundary-units.ts';
import { readOnce } from './read-once.ts';
import { spelledIn } from './spelled-in.ts';
import { unusedName } from './splice.ts';

/**
 * The private units of the generic planner (`plan-boundary.ts`), drawn inside each public unit of a
 * legal plan by one rule: each state is owned by the smallest unit that reads it, so that its change
 * renders again the least. The candidates are the runs of siblings mounted on each render, at every
 * level of the public unit's JSX — of more than `MAX_REGIONS`, a run of each state that may change,
 * the smallest that holds its reads, as today's regions fall back to (`setterRanges`); each claims
 * the statements it alone reads (`plan-boundary-claim.ts`); its parent makes of it the inert JSX
 * that reads none of them (`plan-boundary-elements.ts`), which a run is drawn with and without, and
 * which makes the public unit's own run a candidate too. A run's worth is what it saves: of each
 * state it claims that may change, the elements of the unit around it its change no longer renders
 * again — the yardstick's unit, those its parent makes aside — and the worth of the runs chosen
 * inside it; runs nest, but in one whose parent makes elements lazily, and of equal worths the fewer
 * units, then the shorter runs, are chosen. A state of the authority's a private unit claims, its
 * public unit resolves, so that its input is obtained where it was declared
 * (`BoundaryPlan.resolver`); a private unit that resolves a state itself, of the states map — one
 * that takes elements lazily does — stands right below its public unit, which is handed the map.
 * The plan is checked (`checkPlan`): a run that makes it illegal is not taken — nor, of the states
 * that may be columns of one row, a run that claims some and leaves the others to a unit apart —
 * and the runs are chosen again. Then each public unit the view renders is handed the states map
 * alone where today's view would hand a client of its run so beside a private child, with one
 * beside it or none (`statesAlone`), and the unit of the whole return beside a private child what
 * today's host registers the fields of its shape with (`besideFields`), each where the plan stays
 * legal.
 */

/**
 * What the private units of a component's plans are drawn with: beside what their element props
 * are read with (`ElementReading`), the plans' drawing.
 */
export interface PrivateDrawing extends ElementReading {
  readonly budget: Budget;
  /** What `checkPlan` finds illegal of a plan, which takes of the budget. */
  readonly check: (plan: BoundaryPlan) => readonly Violation[];
  readonly drawing: Drawing;
}

/**
 * A run that may be a private unit's: its public unit, what it claims, what its parent makes of
 * it, where it stands.
 */
interface Choice {
  readonly unit: number;
  readonly run: readonly JsxChild[];
  readonly claim: Claim;
  readonly made: Made;
  /**
   * How many elements a change of what it claims renders again: of its run and statements, but
   * those its parent makes.
   */
  readonly elements: number;
  readonly start: number;
  readonly end: number;
}

/** A run, what it claims (`claimedOf`), and what its parent would make of it. */
interface Drawn {
  readonly run: readonly JsxChild[];
  readonly claimed: readonly BrowserStatement[];
  readonly made: Made;
}

/** Runs chosen, and what they save. */
interface Selection {
  readonly worth: number;
  readonly choices: readonly Choice[];
}

/** No run chosen. */
const NONE: Selection = { choices: [], worth: 0 };

/** The name the module declares each private unit by, as today's regions are. */
const NAME = 'ClientRegion';

/** The JSX `unit` stands for: its run, or the whole return. */
function rootsOf(drawing: PrivateDrawing, unit: Unit): readonly JsxChild[] {
  if (unit.at !== 'return') return unit.at;
  const root = drawing.drawing.layout?.root;
  return root === undefined ? [] : [root];
}

/** Whether `a` and `b` hold the same nodes in the same order. */
function sameRun(a: readonly Node[], b: readonly Node[]): boolean {
  return a.length === b.length && a.every((node, at) => node === b[at]);
}

/**
 * The lists of siblings mounted on each render below `roots`, `roots` first: each element's or
 * fragment's children, but for what renders the part.
 */
function levelsOf(claims: ClaimReading, roots: readonly JsxChild[]) {
  const levels: (readonly JsxChild[])[] = [roots];
  const pending = [...roots];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if ((!isJsxElement(node) && !isJsxFragment(node)) || claims.part.includes(node)) continue;
    levels.push(node.children);
    pending.push(...node.children);
  }
  return levels;
}

/**
 * Whether a unit may return `run`: of more nodes than one, as a Fragment; of one, an element or a
 * fragment, not a value in braces nor a site.
 */
function returnable(claims: ClaimReading, run: readonly JsxChild[]): boolean {
  const [only] = run;
  return run.length > 1 || (only !== undefined && isJsx(only) && !claims.part.includes(only));
}

/** `run`, the nodes it holds taken of the budget before any is read. */
function charged({ budget }: PrivateDrawing, run: readonly JsxChild[]): readonly JsxChild[] {
  for (const node of run) budget.take(nodeCount(node));
  return run;
}

/** The runs of `level` from a rendered child to one, each a unit may return, but `whole`. */
function runsIn(drawing: PrivateDrawing, level: readonly JsxChild[], whole: readonly JsxChild[]) {
  const rendered = level.flatMap((child, at) => (isRenderedChild(child) ? [at] : []));
  const runs: (readonly JsxChild[])[] = [];
  for (const [index, first] of rendered.entries()) {
    for (const last of rendered.slice(index)) {
      const run = level.slice(first, last + 1);
      if (!sameRun(run, whole) && returnable(drawing.claims, run)) runs.push(charged(drawing, run));
    }
  }
  return runs;
}

/** The places of the nodes of a run. */
const placesOf = readOnce(
  (run: readonly JsxChild[]): ReadonlyMap<Node, number> =>
    new Map(run.map((node, at) => [node, at])),
);

/** The smallest run below `roots` that holds each of `nodes`; none where `roots` hold not all. */
function tightestRun(nodes: readonly Node[], roots: readonly JsxChild[]) {
  const [first] = nodes;
  const whole = placesOf(roots);
  const placed = (places: ReadonlyMap<Node, number>): readonly number[] =>
    nodes.flatMap((node) => placeOf(places, node) ?? []);
  if (first === undefined || placed(whole).length !== nodes.length) return;
  let level = roots;
  let places = placed(whole);
  for (let at: Node = first.parent; placeOf(whole, at) !== undefined; at = at.parent) {
    if (!isJsxElement(at) && !isJsxFragment(at)) continue;
    const among = placed(placesIn(at));
    if (among.length !== nodes.length) continue;
    level = at.children;
    places = among;
    break;
  }
  return level.slice(Math.min(...places), Math.max(...places) + 1);
}

/**
 * `run`, the smallest below `roots` that holds what it does (`tightestRun`), where a unit may
 * return it: of a value in braces or a site alone, the run of the element or the fragment around
 * it, level by level, as today's regions climb to markup (`coveringRange`); none where `roots` hold
 * none.
 */
function climbed(
  claims: ClaimReading,
  run: readonly JsxChild[] | undefined,
  roots: readonly JsxChild[],
): readonly JsxChild[] | undefined {
  let at = run;
  while (at !== undefined && !returnable(claims, at)) {
    const parent = at[0]?.parent;
    at = parent !== undefined && runHolds(roots, parent) ? tightestRun([parent], roots) : undefined;
  }
  return at;
}

/** The node of `nodes`, none inside another, that `node` stands in, or none. */
function holderOf(nodes: ReadonlySet<Node>, node: Node): Node | undefined {
  for (let at = node; !isSourceFile(at); at = at.parent) if (nodes.has(at)) return at;
  return undefined;
}

/**
 * The reads below `roots` of what `statement` declares, through each of `owned` that reads it, each
 * read taken of the budget.
 */
function readersOf(
  { budget, claims }: PrivateDrawing,
  statement: Node,
  roots: readonly JsxChild[],
  owned: ReadonlySet<Node>,
): readonly Node[] {
  const whole = placesOf(roots);
  const found: Node[] = [];
  const seen = new Set<Node>();
  const pending = [statement];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    const reads = claims.graph.readsOf(node, 'browser');
    budget.take(reads.size);
    for (const read of reads) {
      const holder = holderOf(owned, read);
      if (placeOf(whole, read) !== undefined) found.push(read);
      else if (holder !== undefined) pending.push(holder);
    }
  }
  return found;
}

/**
 * The run of each statement: the smallest that holds its reads and those of what reads it
 * (`tightestRun`), whether a unit may return it or not; none of one no run reads.
 */
type ReadRuns = ReadonlyMap<Node, readonly JsxChild[] | undefined>;

/** The first node of `run` and its last: a run that holds both holds it whole. */
function endsOf(run: readonly JsxChild[] | undefined): readonly JsxChild[] {
  const [first, last] = [run?.[0], run?.at(-1)];
  return first === undefined || last === undefined ? [] : [first, last];
}

/**
 * Each run of `runs` grown once: the smallest that holds it and the run of each statement reached
 * by what a unit would return of it (`climbed`, `reachedBy`). The nodes of each run read, and the
 * ends of the runs it is to hold, are taken of the budget.
 */
function grown(drawing: PrivateDrawing, roots: readonly JsxChild[], runs: ReadRuns): ReadRuns {
  const { budget, claims } = drawing;
  const next = new Map<Node, readonly JsxChild[] | undefined>();
  for (const [statement, held] of runs) {
    const run = climbed(claims, held, roots) ?? [];
    budget.take(run.length);
    const reached = [...reachedBy(claims, run)].flatMap((other) => endsOf(runs.get(other)));
    const ends = [...endsOf(held), ...reached];
    budget.take(ends.length);
    next.set(statement, tightestRun(ends, roots));
  }
  return next;
}

/** Whether each run of `a` is that of `b`, of the same statements. */
function sameRuns(a: ReadRuns, b: ReadRuns): boolean {
  return [...a].every(([statement, run]) => sameRun(run ?? [], b.get(statement) ?? []));
}

/**
 * The run of each statement of `owned`, as today's regions fall back to past `MAX_REGIONS` runs
 * (`setterRanges`): the smallest below `roots` a unit may return that holds its reads and those of
 * what reads it (`readersOf`), grown until it holds the run of each statement it reaches.
 */
function seededRuns(
  drawing: PrivateDrawing,
  roots: readonly JsxChild[],
  owned: readonly BrowserStatement[],
) {
  const nodes = new Set(statementNodes(owned));
  let last: ReadRuns = new Map();
  let runs: ReadRuns = new Map(
    [...nodes].map((node) => [node, tightestRun(readersOf(drawing, node, roots, nodes), roots)]),
  );
  while (last.size !== runs.size || !sameRuns(last, runs)) {
    last = runs;
    runs = grown(drawing, roots, runs);
  }
  const found = new Map<string, readonly JsxChild[]>();
  for (const held of runs.values()) {
    const run = climbed(drawing.claims, held, roots);
    if (run === undefined || sameRun(run, roots)) continue;
    found.set(`${String(run[0]?.pos)}:${String(run.at(-1)?.end)}`, run);
  }
  return [...found.values()].map((run) => charged(drawing, run));
}

/**
 * The runs below `roots` that may be private units' (`levelsOf`, `runsIn`, `seededRuns`), the nodes
 * of each taken of the budget.
 */
function candidateRuns(
  drawing: PrivateDrawing,
  roots: readonly JsxChild[],
  owned: readonly BrowserStatement[],
) {
  const levels = levelsOf(drawing.claims, roots);
  let count = 0;
  for (const level of levels) {
    const rendered = level.filter((child) => isRenderedChild(child)).length;
    count += (rendered * (rendered + 1)) / 2;
  }
  if (count > MAX_REGIONS) return seededRuns(drawing, roots, owned);
  return levels.flatMap((level) => runsIn(drawing, level, roots));
}

/** The statements `plan` has `unit` run, in the order a client writes them. */
function ownedBy(plan: BoundaryPlan, unit: Unit): readonly BrowserStatement[] {
  return [...plan.owner].flatMap(([statement, at]) => (at === unit.id ? [statement] : []));
}

/**
 * The choice of `drawn` in the public unit `unit`, its parent making what `drawn` says: none where
 * it claims nothing that changes, or what its code reads may not be handed it (`claimOf`). Of what
 * its parent makes lazily, it resolves each state of the authority's it claims itself, of the
 * states map, as today's field form does: a parameter holds no input beside an element made lazily.
 */
function choiceOf(drawing: PrivateDrawing, unit: number, drawn: Drawn): readonly Choice[] {
  const { claims } = drawing;
  const { claimed, made, run } = drawn;
  const skipped = madeNodes(made);
  const claim = claimOf(claims, run, claimed, new Set(skipped));
  if (claim === undefined) return [];
  const own = elementsIn(claims, [...run, ...statementNodes(claim.statements)]);
  const lazy = made.lazy.length > 0;
  const above = claim.statements.some(
    (statement) => resolvedAbove(claims, statement) !== undefined,
  );
  const resolves = claim.resolves || (lazy && above);
  const [start, end] = [run[0]?.pos ?? 0, run.at(-1)?.end ?? 0];
  const elements = own - elementsIn(claims, skipped);
  return [{ claim: { ...claim, resolves }, elements, end, made, run, start, unit }];
}

/**
 * The runs of `unit`'s JSX that claim a state that changes, in `plan`: each with the element props
 * its parent makes of it, and without; and the unit's whole run with them, which saves only them.
 */
function choicesOf(drawing: PrivateDrawing, plan: BoundaryPlan, unit: Unit): readonly Choice[] {
  const { claims } = drawing;
  const { layout } = drawing.drawing;
  if (layout === undefined) return [];
  const owned = ownedBy(plan, unit);
  const roots = rootsOf(drawing, unit);
  const runs = [
    ...candidateRuns(drawing, roots, owned),
    ...(roots.length > 0 ? [charged(drawing, roots)] : []),
  ];
  return runs.flatMap((run) => {
    // One function body for a mount that survives every exit. Reads in the other
    // copies belong to that body too, but a read in a guard stays with its owner.
    if (!layout.stable(run)) return [];
    const positions = layout.positions(run);
    if (!positions) return [];
    for (const other of positions.slice(1)) charged(drawing, other);
    const claimed = claimedOf(claims, positions, owned);
    if (claimed === undefined) return [];
    const made = madeOf(drawing, run, claimed);
    const variants = [
      ...(madeNodes(made).length > 0 ? [made] : []),
      ...(sameRun(run, roots) ? [] : [NOTHING_MADE]),
    ];
    return variants.flatMap((each) => choiceOf(drawing, unit.id, { claimed, made: each, run }));
  });
}

/** Whether `inner` stands inside `outer`, not being it. */
function inside(inner: Choice, outer: Choice): boolean {
  return (
    outer.start <= inner.start &&
    inner.end <= outer.end &&
    (outer.start !== inner.start || outer.end !== inner.end)
  );
}

/** How much of the file the runs of `selection` span, each counted. */
function spanOf(selection: Selection): number {
  let span = 0;
  for (const { end, start } of selection.choices) span += end - start;
  return span;
}

/**
 * Whether `a` is chosen over `b`: it saves more; or as much with fewer units; or with as many, of
 * shorter runs, which move less of the code around them.
 */
function preferred(a: Selection, b: Selection): boolean {
  if (a.worth !== b.worth) return a.worth > b.worth;
  if (a.choices.length !== b.choices.length) return a.choices.length < b.choices.length;
  return spanOf(a) < spanOf(b);
}

/** Of `sorted`, by their ends, the place of the last before `index` that ends by `start`; -1. */
function lastBefore(sorted: readonly Selection[], index: number, start: number): number {
  let [low, high] = [0, index];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const other = sorted[middle]?.choices[0];
    if (other !== undefined && other.end <= start) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * Of `items` — each a run with what it saves and the runs chosen inside it, first — those that
 * stand apart and save the most, as today's regions are chosen (`select`).
 */
function scheduled(items: readonly Selection[]): Selection {
  const end = (item: Selection): number => item.choices[0]?.end ?? 0;
  const start = (item: Selection): number => item.choices[0]?.start ?? 0;
  const sorted = items.toSorted((a, b) => end(a) - end(b) || start(a) - start(b));
  const best: Selection[] = [];
  for (const [index, item] of sorted.entries()) {
    const before = best[lastBefore(sorted, index, start(item))] ?? NONE;
    const taken = {
      choices: [...before.choices, ...item.choices],
      worth: before.worth + item.worth,
    };
    const skipped = best.at(-1) ?? NONE;
    best.push(preferred(taken, skipped) ? taken : skipped);
  }
  return best.at(-1) ?? NONE;
}

/**
 * Whether `choice` may be chosen inside `outer`, or right inside its public unit: inside a run,
 * not of one whose parent makes elements lazily, which hands it no input, and beside the JSX its
 * parent makes for it, which neither holds the other; one that resolves a state itself, only where
 * `resolves`.
 */
function admitted(choice: Choice, outer: Choice | undefined, resolves: boolean): boolean {
  if (!resolves && choice.claim.resolves) return false;
  if (outer === undefined) return true;
  const { eager, lazy } = outer.made;
  if (lazy.length > 0 || !inside(choice, outer)) return false;
  return eager.every((node) => node.end <= choice.start || choice.end <= node.pos);
}

/**
 * The runs chosen of `choices`, one public unit's of `elements` elements: of each run, the smallest
 * first, those chosen inside it — none that resolves a state itself — then of the public unit those
 * that save the most; a run that resolves a state itself, only where `resolving`.
 */
function selectionOf(choices: readonly Choice[], elements: number, resolving: boolean) {
  const bySize = choices.toSorted((a, b) => a.end - a.start - (b.end - b.start));
  const chosen = new Map<Choice, Selection>();
  const itemsIn = (outer: Choice | undefined, count: number, resolves: boolean) => {
    return bySize.flatMap((choice): Selection[] => {
      if (!admitted(choice, outer, resolves)) return [];
      const within = chosen.get(choice) ?? NONE;
      const worth = choice.claim.changes * (count - choice.elements) + within.worth;
      return worth > 0 ? [{ choices: [choice, ...within.choices], worth }] : [];
    });
  };
  for (const choice of bySize)
    chosen.set(choice, scheduled(itemsIn(choice, choice.elements, false)));
  return scheduled(itemsIn(undefined, elements, resolving));
}

/** Whether the public unit `unit` is handed the states map, which a private unit may resolve of. */
function holdsStates(unit: Unit): boolean {
  const input = unit.exported?.input;
  if (input === undefined) return false;
  return input.kind === 'scalars' ? input.states : input.kind !== 'none';
}

/** The runs chosen of `choices` inside each public unit of `plan`. */
function chosenOf(drawing: PrivateDrawing, plan: BoundaryPlan, choices: readonly Choice[]) {
  return plan.units.flatMap((unit) => {
    const own = choices.filter((choice) => choice.unit === unit.id);
    if (own.length === 0) return [];
    drawing.budget.take(own.length ** 2);
    const statements = statementNodes(ownedBy(plan, unit));
    const count = renderedElements(drawing.claims, unit) + elementsIn(drawing.claims, statements);
    return selectionOf(own, count, holdsStates(unit)).choices;
  });
}

/** `chosen` in the order written, each before the runs inside it: the order their units are in. */
function inOrder(chosen: readonly Choice[]): readonly Choice[] {
  return chosen.toSorted((a, b) => a.start - b.start || b.end - a.end);
}

/**
 * `plan`, with a private unit of each of `chosen`, in the order written (`inOrder`) — each below
 * the run it stands inside, else its public unit — that runs what it claims, of which its public
 * unit resolves each state of the authority's but where its parent makes elements lazily, and takes
 * the element props its parent makes (`elementProps`); and each state lowered again (`lowered`).
 */
function planWith(drawing: PrivateDrawing, plan: BoundaryPlan, chosen: readonly Choice[]) {
  const { claims } = drawing;
  const units = [...plan.units];
  const owner = new Map(plan.owner);
  const resolver = new Map(plan.resolver);
  const taken = spelledIn(claims.component.sourceFile, new Set(units.map(({ name }) => name)));
  const fresh = (base: string): string => {
    const name = unusedName(base, (each) => taken.has(each));
    taken.add(name);
    return name;
  };
  const placed: { readonly choice: Choice; readonly id: number }[] = [];
  for (const choice of inOrder(chosen)) {
    const holder = placed.findLast((each) => inside(choice, each.choice));
    const id = units.length;
    const name = fresh(NAME);
    const elements = elementProps(choice.made, choice.run, fresh);
    const parent = holder?.id ?? choice.unit;
    const positions = drawing.drawing.layout?.positions(choice.run);
    const unit = { at: choice.run, elements, exported: undefined, fragments: [], id, name, parent };
    units.push(positions === undefined ? unit : { ...unit, positions });
    placed.push({ choice, id });
    const lazy = choice.made.lazy.length > 0;
    for (const statement of choice.claim.statements) {
      owner.set(statement, id);
      const state = resolvedAbove(claims, statement);
      if (state !== undefined && !lazy) resolver.set(state, choice.unit);
    }
  }
  return lowered({ ...plan, owner, resolver, units }, drawing.drawing);
}

/** Whether `plan` is legal (`checkPlan`). */
function legal(drawing: PrivateDrawing, plan: BoundaryPlan): boolean {
  return drawing.check(plan).length === 0;
}

/** `plan`, with each of `units` in the place of its unit of the same id. */
function withUnits(plan: BoundaryPlan, units: readonly Unit[]): BoundaryPlan {
  const next = new Map(units.map((unit) => [unit.id, unit]));
  return { ...plan, units: plan.units.map((unit) => next.get(unit.id) ?? unit) };
}

/**
 * `plan`, each public unit the view renders handed the states map alone where today's view would
 * hand a client of its run so beside a private child, with one beside it or none (`statesAlone`):
 * all of them where the plan is legal so, else one at a time, where it stays legal.
 */
function narrowed(drawing: PrivateDrawing, plan: BoundaryPlan): BoundaryPlan {
  const textProps = plan.view?.textProps ?? [];
  const runs = plan.units.flatMap(({ at, parent }) =>
    parent !== undefined || at === 'return' ? [] : [at],
  );
  const slots = viewSlotsOf(drawing.drawing, runs);
  const narrow = plan.units.flatMap((unit): Unit[] => {
    const { at, exported } = unit;
    if (exported === undefined || at === 'return') return [];
    const input = statesAlone(drawing.drawing, { run: at, slots, textProps }, exported.input);
    return input === exported.input ? [] : [{ ...unit, exported: { ...exported, input } }];
  });
  if (narrow.length === 0) return plan;
  const together = withUnits(plan, narrow);
  if (legal(drawing, together)) return together;
  let drawn = plan;
  for (const unit of narrow) {
    const next = withUnits(drawn, [unit]);
    if (legal(drawing, next)) drawn = next;
  }
  return drawn;
}

/**
 * `plan`, its unit of the whole return, beside a private child, handed what the host registers the
 * client with where today's registers the fields of the component's shape so (`besideFields`), and
 * the plan stays legal; else `plan`.
 */
function besideChild(drawing: PrivateDrawing, plan: BoundaryPlan): BoundaryPlan {
  const [root, ...others] = plan.units;
  const exported = root?.exported;
  if (exported === undefined || plan.direct !== undefined || root?.at !== 'return') return plan;
  if (others.every((unit) => unit.parent !== root.id)) return plan;
  const handed = besideFields(drawing.drawing.input, drawing.drawing.texts);
  if (handed === undefined) return plan;
  const drawn = {
    ...plan,
    direct: handed.direct,
    units: [{ ...root, exported: { ...exported, input: handed.input } }, ...others],
  };
  return legal(drawing, drawn) ? drawn : plan;
}

/**
 * The runs of `choices` not to take beside those of `chosen`, whose plan is illegal of units that
 * part a row's columns, as `violations` names each two (`Violation.beside`): every run that claims
 * one of the columns they claim and leaves another that may be of its row (`partsRow`), so that the
 * columns are owned together. None of a violation of no two private units.
 */
function apartFrom(
  drawing: PrivateDrawing,
  { choices, chosen, first }: Round,
  violations: readonly Violation[],
): readonly Choice[] {
  const ordered = inOrder(chosen);
  const places = new Set(violations.flatMap(({ beside, unit }) => [beside, unit]));
  const parted = [...places].flatMap((at = -1) => ordered[at - first]?.claim.statements ?? []);
  return choices.filter(({ claim }) => {
    const own = new Set(claim.statements);
    const left = parted.filter((statement) => !own.has(statement));
    return partsRow(drawing.context, claim.statements, left);
  });
}

/** A round of the choice of the private units: what may be chosen yet, and what was. */
interface Round {
  readonly choices: readonly Choice[];
  readonly chosen: readonly Choice[];
  /** The place of the first private unit among the plan's units. */
  readonly first: number;
}

/**
 * The runs of `round` whose render skips work of a unit the view or the host renders, as
 * `violations` names them (`Violation.beside`): that unit runs the work whatever else is chosen.
 */
function skipping({ chosen, first }: Round, violations: readonly Violation[]): readonly Choice[] {
  const ordered = inOrder(chosen);
  return violations.flatMap(({ beside = -1, check, unit = first }) =>
    check === 'inertness' && unit < first ? (ordered[beside - first] ?? []) : [],
  );
}

/**
 * The runs of `round` not to take, where the plan they make is illegal by `violations`: those that
 * skip work (`skipping`); else, where each violation is of two units that part a row's columns,
 * those that stand apart of what is kept (`apartFrom`); else each run that makes the plan illegal
 * alone (`legalAlone`); else the last chosen.
 */
function refusedOf(
  drawing: PrivateDrawing,
  round: Round,
  violations: readonly Violation[],
  legalAlone: (choice: Choice) => boolean,
): Iterable<Choice> {
  const working = skipping(round, violations);
  if (working.length > 0) return working;
  if (violations.every(({ beside, check }) => check === 'subscriptions' && beside !== undefined)) {
    const refused = apartFrom(drawing, round, violations);
    if (refused.length > 0) return refused;
  }
  const illegal = round.chosen.filter((choice) => !legalAlone(choice));
  return illegal.length > 0 ? illegal : round.chosen.slice(-1);
}

/**
 * `plan`, a legal plan of public units, with the private units drawn inside them: the runs chosen
 * of those that claim a state that changes, as many as the bound of units leaves room for; where
 * the plan they make is illegal, those that make it so (`refusedOf`) are not taken, and the runs
 * are chosen again.
 */
function withPrivateUnits(drawing: PrivateDrawing, plan: BoundaryPlan): BoundaryPlan {
  const choices = plan.units.flatMap((unit) =>
    unit.parent === undefined ? choicesOf(drawing, plan, unit) : [],
  );
  const refused = new Set<Choice>();
  const alone = new Map<Choice, boolean>();
  const legalAlone = (choice: Choice): boolean => {
    const known = alone.get(choice) ?? legal(drawing, planWith(drawing, plan, [choice]));
    alone.set(choice, known);
    return known;
  };
  const room = Math.max(0, MAX_REGIONS - plan.units.length);
  for (let round = 0; round <= choices.length; round += 1) {
    const kept = choices.filter((choice) => !refused.has(choice));
    const chosen = chosenOf(drawing, plan, kept).slice(0, room);
    if (chosen.length === 0) return plan;
    const drawn = planWith(drawing, plan, chosen);
    const violations = drawing.check(drawn);
    if (violations.length === 0) return drawn;
    const drawnOf = { choices: kept, chosen, first: plan.units.length };
    for (const choice of refusedOf(drawing, drawnOf, violations, legalAlone)) refused.add(choice);
  }
  return plan;
}

/**
 * `plan`, a legal plan of public units, with the private units drawn inside them
 * (`withPrivateUnits`); then each public unit the view renders handed the states map alone where
 * today's would hand it so (`narrowed`), and the unit of the whole return beside a private child
 * what today's host registers the fields of its shape with (`besideChild`), each where the plan
 * stays legal.
 */
export function privateUnits(drawing: PrivateDrawing, plan: BoundaryPlan): BoundaryPlan {
  return besideChild(drawing, narrowed(drawing, withPrivateUnits(drawing, plan)));
}
