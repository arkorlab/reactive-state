import { byCodeUnits } from '../../src/compiler/splice.ts';
import type { BoundaryDescription, ClientUnit, Given } from './boundary-description.ts';

/**
 * Whether some renaming of one description's units onto another's keeps every relation the units
 * hold (`sameBoundary`, `boundary-metrics.ts`). Each unit is a node, labelled by its own contents
 * and by what each client that names it — the view's, or the host's of the default export — is
 * handed; each unit it renders is an edge. A renaming maps label to label, and keeps each edge,
 * both ways, a unit's edge to itself too. The labels are first refined by those of the units each
 * renders and is rendered by, of one dictionary for both graphs, so that a unit is only tried onto
 * one of its refined label; the renaming is then searched for unit by unit, with a loop and no
 * recursion, each placement checked against those before it. A cycle of rendering ends both: the
 * refinement runs a round a unit, and the search places each unit once on its path. A search past
 * `SEARCH.steps` answers that there is none: a false difference is loud, a false likeness is the
 * defect.
 */

/** How many placements the search tries before it answers that no renaming exists. */
const SEARCH = { steps: 100_000 } as const;

/** A description's units as a graph, by their indexes: each one's label, and those it renders. */
interface UnitGraph {
  readonly labels: readonly string[];
  readonly renders: readonly ReadonlySet<number>[];
}

/** A graph, with the units that render each unit beside those each renders. */
interface Rendered extends UnitGraph {
  readonly renderedBy: readonly ReadonlySet<number>[];
}

/** The search for a renaming under way: where each unit placed so far is renamed onto. */
interface Search {
  readonly from: UnitGraph;
  readonly onto: UnitGraph;
  readonly placed: number[];
  readonly taken: Set<number>;
  /** Of each unit on the path, which of its candidates it tries next. */
  readonly next: number[];
}

/** Each unit a client of the view or of the host names, with what each such client hands it. */
function handedTo(
  description: BoundaryDescription,
  givenKey: (given: Given) => string,
): ReadonlyMap<string, readonly string[]> {
  const { host, units, view } = description;
  const entry = units.find((unit) => unit.exported === 'default')?.name ?? '';
  const clients = host === undefined ? (view?.clients ?? []) : [{ given: host, unit: entry }];
  const handed = new Map<string, string[]>();
  for (const { given, unit } of clients) {
    const givens = handed.get(unit) ?? [];
    givens.push(givenKey(given));
    handed.set(unit, givens);
  }
  return handed;
}

/** `description`'s units as a graph; none where a name it gives is not one unit's alone. */
export function unitGraph(
  description: BoundaryDescription,
  unitKey: (unit: ClientUnit) => string,
  givenKey: (given: Given) => string,
): UnitGraph | undefined {
  const { units } = description;
  const index = new Map(units.map((unit, at) => [unit.name, at]));
  const handed = handedTo(description, givenKey);
  const named = [...handed.keys(), ...units.flatMap((unit) => unit.renders)];
  if (index.size !== units.length || named.some((name) => !index.has(name))) return undefined;
  return {
    labels: units.map((unit) => {
      const givens = (handed.get(unit.name) ?? []).toSorted(byCodeUnits);
      return JSON.stringify([unitKey(unit), givens]);
    }),
    renders: units.map((unit) => new Set(unit.renders.map((name) => index.get(name) ?? 0))),
  };
}

/** `graph`, with the units that render each of its units. */
function withRenderers(graph: UnitGraph): Rendered {
  const renderedBy = graph.labels.map(() => new Set<number>());
  for (const [unit, rendered] of graph.renders.entries()) {
    for (const each of rendered) renderedBy[each]?.add(unit);
  }
  return { ...graph, renderedBy };
}

/** The id `signature` has in `ids`, which both graphs' units share: a new one where it has none. */
function idOf(ids: Map<string, number>, signature: string): number {
  const known = ids.get(signature);
  if (known !== undefined) return known;
  const id = ids.size;
  ids.set(signature, id);
  return id;
}

/** The colours of `units`, as a multiset. */
function coloursOf(units: ReadonlySet<number>, colours: readonly number[]): readonly number[] {
  return [...units].map((unit) => colours[unit] ?? 0).toSorted((a, b) => a - b);
}

/** Each unit of `graph` coloured anew: its colour, and those of whom it renders and who renders it. */
function recoloured(
  graph: Rendered,
  colours: readonly number[],
  ids: Map<string, number>,
): readonly number[] {
  return graph.renders.map((rendered, unit) => {
    const renderers = graph.renderedBy[unit] ?? new Set<number>();
    const signature = [colours[unit], coloursOf(rendered, colours), coloursOf(renderers, colours)];
    return idOf(ids, JSON.stringify(signature));
  });
}

/** The colours of both graphs' units, refined a round a unit, of one dictionary. */
function refined(
  first: UnitGraph,
  second: UnitGraph,
): readonly [readonly number[], readonly number[]] {
  const ids = new Map<string, number>();
  const one = withRenderers(first);
  const other = withRenderers(second);
  let colours: readonly [readonly number[], readonly number[]] = [
    one.labels.map((label) => idOf(ids, label)),
    other.labels.map((label) => idOf(ids, label)),
  ];
  let rounds = first.labels.length;
  while (rounds > 0) {
    const [ones, others] = colours;
    colours = [recoloured(one, ones, ids), recoloured(other, others, ids)];
    rounds -= 1;
  }
  return colours;
}

/** `colours` as a multiset, written out. */
function multiset(colours: readonly number[]): string {
  return JSON.stringify(colours.toSorted((a, b) => a - b));
}

/** The units of `colours` of the colour `colour`, by their indexes. */
function unitsOf(colours: readonly number[], colour: number): readonly number[] {
  return colours.flatMap((each, at) => (each === colour ? [at] : []));
}

/** Whether `graph`'s unit `renderer` renders its unit `rendered`. */
function renders(graph: UnitGraph, renderer: number, rendered: number): boolean {
  return graph.renders[renderer]?.has(rendered) === true;
}

/** Whether `from`'s unit `unit` may be renamed onto `onto`'s `target`, beside those placed. */
function fits(search: Search, unit: number, target: number): boolean {
  const { from, onto, placed, taken } = search;
  if (taken.has(target) || renders(from, unit, unit) !== renders(onto, target, target)) {
    return false;
  }
  for (const [other, image] of placed.entries()) {
    if (
      renders(from, unit, other) !== renders(onto, target, image) ||
      renders(from, other, unit) !== renders(onto, image, target)
    ) {
      return false;
    }
  }
  return true;
}

/** One step of the search at `depth`: the depth it goes on at, deeper where a candidate fits. */
function advance(search: Search, options: readonly number[], depth: number): number {
  const { next, placed, taken } = search;
  const previous = placed[depth];
  if (previous !== undefined) {
    taken.delete(previous);
    placed.splice(depth);
  }
  for (let at = next[depth] ?? 0; at < options.length; at += 1) {
    const target = options[at];
    if (target !== undefined && fits(search, depth, target)) {
      next.splice(depth, next.length - depth, at + 1);
      placed.push(target);
      taken.add(target);
      return depth + 1;
    }
  }
  next.splice(depth);
  return depth - 1;
}

/** Whether the search finds a renaming of each unit onto one of `candidates` of its own. */
function searched(search: Search, candidates: readonly (readonly number[])[]): boolean {
  let depth = 0;
  let steps = 0;
  while (depth >= 0 && depth < candidates.length) {
    if (steps > SEARCH.steps) return false;
    steps += 1;
    depth = advance(search, candidates[depth] ?? [], depth);
  }
  return depth === candidates.length;
}

/** Whether some renaming of `first`'s units onto `second`'s keeps every label and every edge. */
export function renamingExists(first: UnitGraph, second: UnitGraph): boolean {
  const [from, onto] = refined(first, second);
  if (from.length !== onto.length || multiset(from) !== multiset(onto)) return false;
  const candidates = from.map((colour) => unitsOf(onto, colour));
  return searched(
    { from: first, next: [], onto: second, placed: [], taken: new Set() },
    candidates,
  );
}
