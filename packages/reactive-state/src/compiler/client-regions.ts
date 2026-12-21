import {
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isVariableStatement,
  type JsxChild,
  type JsxElement,
  type JsxSelfClosingElement,
  type Node,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { type ClientExtraction, type PrivateClient, returnedMarkup } from './client-subtree.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { fixedRegionChild } from './fixed-region-child.ts';
import { localRenderProof } from './independent-controls.ts';
import { isJsx, isRenderedChild, isStructuralHost, literalAttribute } from './jsx.ts';
import { regionOwner } from './region-owner.ts';
import {
  type AdjacentControls,
  type Endpoint,
  retainedEndpoints,
} from './retained-region-endpoints.ts';
import type { Sides } from './sides.ts';
import { spelledIn } from './spelled-in.ts';
import { unusedName } from './splice.ts';

/** One unconditional range and the original declarations that only that range can observe. */
export interface ClientRegion {
  readonly name: string;
  readonly fixed?: { readonly node: JsxChild; readonly local: string };
  readonly children: readonly JsxChild[];
  readonly statements: ReadonlySet<number>;
}

type Proof = NonNullable<ReturnType<typeof localRenderProof>>;
interface Span {
  readonly start: number;
  readonly end: number;
}
interface SiblingRange extends Span {
  readonly children: readonly JsxChild[];
}
interface Range extends SiblingRange {
  readonly weight: number;
}
interface Choice extends Range {
  readonly statements: ReadonlySet<number>;
  readonly benefit: number;
}

// Bound JSX visits, declarations and the candidates considered by either search.
export const MAX_REGIONS = 256;

interface Siblings {
  readonly children: readonly JsxChild[];
  readonly endpoints: readonly Endpoint[];
}

interface Scan {
  readonly proof: Proof;
  readonly sites: ReadonlySet<JsxChild>;
  readonly groups: Siblings[];
  intervals: number;
  visited: number;
}

/** Host properties can use only known scalar values or the proved local setter callbacks. */
function supportsHost(child: JsxElement | JsxSelfClosingElement, proof: Proof): boolean {
  const tag = isJsxElement(child) ? child.openingElement : child;
  return (
    tag.typeArguments === undefined &&
    isIdentifier(tag.tagName) &&
    (isStructuralHost(tag.tagName.text) || tag.tagName.text === 'button') &&
    tag.attributes.properties.every((attr) => literalAttribute(attr) || proof.attribute(attr))
  );
}

/** Only unconditionally mounted hosts with known render/commit behavior can change owners. */
function inspect(child: JsxChild, scan: Scan): number | undefined {
  if (isJsxText(child)) return isRenderedChild(child) ? 1 : 0;
  if (isJsxExpression(child)) {
    if (child.dotDotDotToken !== undefined) return undefined;
    if (child.expression === undefined) return 0;
    return scan.proof.scalar(child.expression) ? 1 : undefined;
  }
  if (!isJsxFragment(child) && !supportsHost(child, scan.proof)) return undefined;
  if (isJsxSelfClosingElement(child)) return 1;
  const weight = inspectChildren(child.children, scan);
  return weight === undefined ? undefined : weight + 1;
}

/** The full owner is checked and its intervals counted before candidates are constructed. */
function inspectChildren(children: readonly JsxChild[], scan: Scan): number | undefined {
  const endpoints: Endpoint[] = [];
  let total = 0;
  for (const [index, child] of children.entries()) {
    scan.visited += 1;
    if (scan.visited > MAX_REGIONS) return undefined;
    const weight = scan.sites.has(child) ? 1 : inspect(child, scan);
    if (weight === undefined) return undefined;
    if (isJsx(child)) {
      endpoints.push({ node: child, index, before: total, after: total + weight });
      scan.intervals += endpoints.length;
    }
    total += weight;
  }
  scan.groups.push({ children, endpoints });
  return total;
}

function rangeOf(children: readonly JsxChild[], first: Endpoint, last: Endpoint): Range {
  return {
    children: children.slice(first.index, last.index + 1),
    start: first.node.pos,
    end: last.node.end,
    weight: last.after - first.before,
  };
}

function allRanges(groups: readonly Siblings[]): Range[] {
  const ranges: Range[] = [];
  for (const { children, endpoints } of groups) {
    for (const [index, first] of endpoints.entries()) {
      for (const last of endpoints.slice(index)) ranges.push(rangeOf(children, first, last));
    }
  }
  return ranges;
}

/** Each JSX read occurs in one of these inputs, including the handler captures of an attribute. */
function renderInput(child: JsxChild): Node | undefined {
  if (isJsxExpression(child)) return child.expression;
  if (isJsxFragment(child) || isJsxText(child)) return undefined;
  const tag = isJsxElement(child) ? child.openingElement : child;
  return tag.attributes.properties.length === 0 ? undefined : tag.attributes;
}

/** Children were inspected first. A bare child expression needs a markup endpoint on either side. */
function coveringRange(groups: readonly Siblings[], span: Span): Range | undefined {
  for (const { children, endpoints } of groups) {
    const first = endpoints.findLast(({ node }) => node.pos <= span.start);
    if (first === undefined) continue;
    const last = endpoints.find(({ node }) => span.end <= node.end);
    if (last !== undefined) return rangeOf(children, first, last);
  }
  return undefined;
}

/** Reverse edges point to every owner that would need this dependency. */
interface Vertex {
  readonly readers: Set<Vertex>;
}
interface Seed extends Span, Vertex {}
interface HookUses extends Vertex {
  start: number;
  end: number;
}
interface RenderedHooks {
  readonly uses: Map<VariableStatement, HookUses>;
  readonly updated: Set<VariableStatement>;
  readonly markup: Map<Node, Vertex>;
}

/** A hook read in an attribute or scalar child belongs to that child and its markup ancestors. */
function recordUses(
  child: JsxChild,
  proof: Proof,
  graph: ComponentDependencies,
  hooks: RenderedHooks,
): void {
  const vertex: Vertex = { readers: new Set() };
  const parent = hooks.markup.get(child.parent);
  if (parent !== undefined) vertex.readers.add(parent);
  hooks.markup.set(child, vertex);
  const input = renderInput(child);
  if (input === undefined) return;
  for (const dependency of graph.dependenciesOf(input)) {
    const hook = proof.setters.get(dependency);
    if (hook !== undefined) hooks.updated.add(hook);
    if (!isVariableStatement(dependency) || !proof.hooks.has(dependency)) continue;
    const uses = hooks.uses.get(dependency);
    if (uses === undefined) {
      hooks.uses.set(dependency, { start: input.pos, end: input.end, readers: new Set([vertex]) });
    } else {
      uses.start = Math.min(uses.start, input.pos);
      uses.end = Math.max(uses.end, input.end);
      uses.readers.add(vertex);
    }
  }
}

/** Each legal range has one seed. An uncovered read blocks every owner that reaches its seed. */
function sharedSeed(
  range: Range | undefined,
  markup: ReadonlyMap<Node, Vertex>,
  shared: Map<string, Seed>,
): Seed {
  const start = range?.start ?? -Infinity;
  const end = range?.end ?? Infinity;
  const key = `${start}:${end}`;
  const known = shared.get(key);
  if (known !== undefined) return known;
  const seed: Seed = { start, end, readers: new Set() };
  shared.set(key, seed);
  if (range !== undefined) {
    for (const child of range.children) markup.get(child)?.readers.add(seed);
  }
  return seed;
}

/** A hook needs its smallest legal range and the hooks read anywhere inside that range. */
function hookSeeds(
  groups: readonly Siblings[],
  hooks: RenderedHooks,
): Map<VariableStatement, Seed> {
  const seeds = new Map<VariableStatement, Seed>();
  const shared = new Map<string, Seed>();
  // Hooks read together in the same expressions need only one search for their markup endpoints.
  const byExtent = Map.groupBy(hooks.uses, ([, span]) => `${span.start}:${span.end}`);
  for (const group of byExtent.values()) {
    const extent = group[0]?.[1];
    if (extent === undefined) continue;
    const seed = sharedSeed(coveringRange(groups, extent), hooks.markup, shared);
    for (const [hook, uses] of group) {
      for (const reader of uses.readers) seed.readers.add(reader);
      seeds.set(hook, seed);
    }
  }
  return seeds;
}

/** Each seed gives its endpoint to all unassigned readers, outermost endpoints first.
 * The first reaching a reader is its extremum. Each edge is followed once per endpoint.
 */
function reachableBounds(seeds: readonly Seed[], side: 'start' | 'end'): Map<Vertex, number> {
  const ordered = seeds.toSorted((a, b) => (side === 'start' ? a.start - b.start : b.end - a.end));
  const bounds = new Map<Vertex, number>();
  for (const seed of ordered) {
    if (bounds.has(seed)) continue;
    const bound = seed[side];
    bounds.set(seed, bound);
    const pending: Vertex[] = [seed];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) break;
      for (const reader of current.readers) {
        if (bounds.has(reader)) continue;
        bounds.set(reader, bound);
        pending.push(reader);
      }
    }
  }
  return bounds;
}

/** When all sibling pairs exceed the budget, each reachable setter supplies at most one candidate. */
function setterRanges(scan: Scan, graph: ComponentDependencies): readonly Range[] {
  const hooks: RenderedHooks = { uses: new Map(), updated: new Set(), markup: new Map() };
  // Parent markup is indexed before its children, including the retained range's own roots.
  for (const { children } of scan.groups.toReversed()) {
    for (const child of children) recordUses(child, scan.proof, graph, hooks);
  }
  if (hooks.updated.size === 0) return [];
  const seeds = hookSeeds(scan.groups, hooks);
  const distinct = [...new Set(seeds.values())];
  const starts = reachableBounds(distinct, 'start');
  const ends = reachableBounds(distinct, 'end');
  // Every reached seed overlaps the seed that needs it at a real read. Their union is itself
  // a legal sibling range: overlapping markup ranges nest or have the same sibling list.
  const spans = new Map<string, Span>();
  for (const hook of hooks.updated) {
    const seed = seeds.get(hook);
    if (seed === undefined) continue;
    const start = starts.get(seed) ?? seed.start;
    const end = ends.get(seed) ?? seed.end;
    spans.set(`${start}:${end}`, { start, end });
  }
  const ranges: Range[] = [];
  for (const span of spans.values()) {
    const range = coveringRange(scan.groups, span);
    if (range !== undefined) ranges.push(range);
  }
  return ranges;
}

function inside(node: Node, region: Span): boolean {
  return region.start <= node.pos && node.end <= region.end;
}

/** Moving a state requires moving every local consumer, including a closure's indirect reads. */
function claim(
  range: SiblingRange,
  proof: Proof,
  graph: ComponentDependencies,
): { readonly statements: ReadonlySet<number>; readonly updates: number } | undefined {
  const dependencies = new Set(range.children.flatMap((child) => [...graph.dependenciesOf(child)]));
  const statements: VariableStatement[] = [];
  let updates = 0;
  for (const dependency of dependencies) {
    if (proof.setters.has(dependency)) updates += 1;
    if (isVariableStatement(dependency) && proof.statements.has(dependency))
      statements.push(dependency);
  }
  const hooks = statements.filter((statement) => proof.hooks.has(statement)).length;
  if (updates === 0 || hooks === proof.hooks.size) return undefined;
  for (const statement of statements) {
    for (const read of graph.readsOf(statement)) {
      if (
        !inside(read, range) &&
        statements.every((use) => read.pos < use.pos || use.end < read.end)
      )
        return undefined;
    }
  }
  return { statements: new Set(statements.map((statement) => statement.pos)), updates };
}

/** The whole retained tree passed inspect. Release only complete siblings with no dependencies,
 * and keep every JSX text node and comment between the two remaining live endpoints. */
function contractedChildren(
  { children, statements }: Choice,
  proof: Proof,
  graph: ComponentDependencies,
): readonly JsxChild[] {
  if (children.length === 1) return children;
  const first = children.findIndex((child) => graph.dependenciesOf(child).size > 0);
  const last = children.findLastIndex((child) => graph.dependenciesOf(child).size > 0);
  if (first === 0 && last === children.length - 1) return children;
  const start = children[first];
  const end = children[last];
  if (start === undefined || end === undefined || (first === last && !isJsx(start)))
    return children;
  const owned = (child: JsxChild): boolean => {
    if (
      !isJsx(child) &&
      !(isJsxExpression(child) && child.expression !== undefined && proof.scalar(child.expression))
    )
      return false;
    for (const dep of graph.dependenciesOf(child)) {
      if (isVariableStatement(dep) && statements.has(dep.pos)) return true;
    }
    return false;
  };
  if (!owned(start) || !owned(end)) return children;
  const narrowed = children.slice(first, last + 1);
  const result = claim({ start: start.pos, end: end.end, children: narrowed }, proof, graph);
  return result?.statements.size === statements.size &&
    [...statements].every((pos) => result.statements.has(pos))
    ? narrowed
    : children;
}

interface Selection {
  readonly benefit: number;
  readonly choices: readonly Choice[];
}

/** Find the last earlier range ending at or before the candidate starts, in end order. */
function lastCompatible(sorted: readonly Choice[], index: number, start: number): number {
  let low = 0;
  let high = index;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const other = sorted[middle];
    if (other !== undefined && other.end <= start) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Disjoint ranges have disjoint state owners. Maximize the sum of saved authored work. */
function select(candidates: readonly Choice[]): readonly Choice[] {
  const sorted = candidates.toSorted((a, b) => a.end - b.end || a.start - b.start);
  const empty: Selection = { benefit: 0, choices: [] };
  const best: Selection[] = [];
  for (const [index, candidate] of sorted.entries()) {
    const previous = lastCompatible(sorted, index, candidate.start);
    const before = best[previous] ?? empty;
    const skip = best.at(-1) ?? empty;
    const benefit = before.benefit + candidate.benefit;
    best.push(
      benefit > skip.benefit ||
        (benefit === skip.benefit && before.choices.length + 1 < skip.choices.length)
        ? { benefit, choices: [...before.choices, candidate] }
        : skip,
    );
  }
  return best.at(-1)?.choices ?? [];
}

/** Preserve existing specialized owners and their proven server/client input contracts. */
function retainedChildren(
  component: Component,
  subtree: ClientExtraction | PrivateClient | undefined,
): readonly JsxChild[] | undefined {
  const root = returnedMarkup(component);
  if (root === undefined) return undefined;
  if (subtree === undefined) return [root];
  if (
    (subtree.kind !== 'element' && subtree.kind !== 'siblings') ||
    subtree.disclosure !== undefined ||
    subtree.heading !== undefined ||
    subtree.filteredList !== undefined
  )
    return undefined;
  return subtree.kind === 'element' ? [subtree.element] : subtree.children;
}

function candidateRanges(
  scan: Scan,
  graph: ComponentDependencies,
  retained: ReadonlySet<Node>,
  adjacent: AdjacentControls | undefined,
): readonly Range[] {
  if (retained.size > 0)
    return scan.groups.flatMap(({ children, endpoints }) => {
      const ranges = retainedEndpoints(endpoints, graph, retained, adjacent);
      return ranges.map(([first, last]) => rangeOf(children, first, last));
    });
  return scan.intervals <= MAX_REGIONS ? allRanges(scan.groups) : setterRanges(scan, graph);
}

/** A fragment changes sibling positions. Keep the tree paths of server slots and sites. */
function canPairBesideSeed(component: Component, sides: Sides): boolean {
  const [seed] = sides.evaluated;
  return (
    component.states.length === 1 &&
    seed?.state.kind === 'state' &&
    isIdentifier(seed.input) &&
    sides.slots.length === 0 &&
    sides.sites.length === 0
  );
}

/** Select private children inside the existing public client, after its server cut is known. */
export function clientRegions(
  component: Component,
  sides: Sides,
  subtree: ClientExtraction | PrivateClient | undefined,
  {
    getGraph,
    verifyRuntime,
  }: {
    readonly getGraph: () => ComponentDependencies;
    readonly verifyRuntime: () => boolean;
  },
): readonly ClientRegion[] | undefined {
  const count = component.constants.length + component.states.length;
  const viewSlots = subtree !== undefined && 'slots' in subtree ? subtree.slots : undefined;
  if (
    count < 2 ||
    count > MAX_REGIONS ||
    sides.slots.length !== (viewSlots?.length ?? 0) ||
    sides.dropped.size > 0
  )
    return undefined;
  const owner = regionOwner(component, sides);
  if (owner === undefined) return undefined;
  const children = retainedChildren(component, subtree);
  if (children === undefined) return undefined;
  const proof = localRenderProof(component, owner.props);
  if (proof === undefined) return undefined;
  const graph = getGraph();
  if (children.some((child) => graph.hasOpaqueScope(child))) return undefined;
  const scan: Scan = { proof, sites: owner.sites, groups: [], intervals: 0, visited: 0 };
  const weight = inspectChildren(children, scan);
  if (weight === undefined) return undefined;
  const adjacent = canPairBesideSeed(component, sides)
    ? { hooks: proof.hooks, verifyRuntime }
    : undefined;
  const retained = new Set<Node>([...owner.statements, ...owner.sites]);
  const ranges = candidateRanges(scan, graph, retained, adjacent);
  const choices = ranges.flatMap((range) => {
    const owned = claim(range, proof, graph);
    if (owned === undefined) return [];
    const benefit =
      owned.updates * (weight + proof.statements.size - range.weight - owned.statements.size);
    return [{ ...range, benefit, statements: owned.statements }];
  });
  const selected = select(choices);
  if (selected.length === 0) return undefined;
  const taken = spelledIn(component.sourceFile, new Set());
  return selected.map((choice) => {
    const name = unusedName('ClientRegion', (candidate) => taken.has(candidate));
    taken.add(name);
    const group = contractedChildren(choice, proof, graph);
    const region = { name, children: group, statements: choice.statements };
    const node = fixedRegionChild(group, graph);
    if (node === undefined) return region;
    const local = unusedName('fixedMarkup', (candidate) => taken.has(candidate));
    return { ...region, fixed: { node, local } };
  });
}
