import {
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxText,
  type JsxChild,
  type JsxElement,
  type JsxFragment,
  type JsxSelfClosingElement,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { type ClientSubtree, slotChild, type ViewExtraction } from './client-subtree.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import {
  type ControlProp,
  type IndependentControls,
  publicRenderProof,
} from './independent-controls.ts';
import { isRenderedChild, isStructuralHost, literalAttribute, literalTagName } from './jsx.ts';
import { originalWireCost, viewWireCost, type WireOwner } from './public-flight-cost.ts';
import type { Sides } from './sides.ts';

type Host = JsxElement | JsxSelfClosingElement;
type Proof = NonNullable<ReturnType<typeof publicRenderProof>>;
interface Span {
  readonly pos: number;
  readonly end: number;
}

const MAX_NODES = 256;
// Measured marginal production Flight bytes for a single classed wrapper, and for two
// independently placed owners around a fixed slot (with no payload saving assumed).
const WRAPPER_GROWTH = 11;
const SLOT_GROWTH = 80;

/** Bound the whole proof, including initializer and handler expressions, before following edges. */
export function bounded(component: Component): boolean {
  const pending: Node[] = [component.declaration];
  let count = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === undefined) break;
    count += 1;
    const remaining = MAX_NODES - count;
    const overflow = node.forEachChild((child) => {
      pending.push(child);
      return pending.length > remaining || undefined;
    });
    if (overflow === true) return false;
  }
  return true;
}

interface Scan {
  readonly proof: Proof;
  readonly graph: ComponentDependencies;
  readonly slots: ReadonlyMap<JsxChild, string>;
  readonly found: Set<JsxChild>;
  /** Every local source's first and last render use, including uses through a closure. */
  readonly uses: Map<Node, Span>;
  /** Postorder makes the first host containing a span its smallest complete client root. */
  readonly hosts: Host[];
}

function contains(outer: Span, inner: Span): boolean {
  return outer.pos <= inner.pos && inner.end <= outer.end;
}

function joined(first: Span, last: Span): Span {
  return { pos: Math.min(first.pos, last.pos), end: Math.max(first.end, last.end) };
}

function record(input: Node, at: Node, scan: Scan): void {
  for (const source of scan.graph.dependenciesOf(input, 'browser')) {
    if (!scan.proof.sources.has(source)) continue;
    const before = scan.uses.get(source);
    scan.uses.set(source, before === undefined ? at : joined(before, at));
  }
}

/** An attribute observation owns the entire host, including its opening tag. */
function opening(host: Host, scan: Scan): boolean {
  const tag = isJsxElement(host) ? host.openingElement : host;
  if (tag.typeArguments !== undefined || !isIdentifier(tag.tagName)) return false;
  const name = tag.tagName.text;
  if (name !== 'button' && !isStructuralHost(name)) return false;
  for (const attribute of tag.attributes.properties) {
    if (literalAttribute(attribute)) continue;
    if (!scan.proof.attribute(attribute)) return false;
    record(attribute, host, scan);
  }
  return true;
}

function inspect(child: JsxChild, scan: Scan): boolean {
  if (scan.slots.has(child)) {
    scan.found.add(child);
    return true;
  }
  if (isJsxText(child)) return true;
  if (isJsxExpression(child)) {
    if (child.dotDotDotToken !== undefined) return false;
    if (child.expression === undefined) return true;
    if (!scan.proof.scalar(child.expression)) return false;
    record(child.expression, child, scan);
    return true;
  }
  if (isJsxFragment(child)) return child.children.every((nested) => inspect(nested, scan));
  if (!opening(child, scan)) return false;
  if (isJsxElement(child) && !child.children.every((nested) => inspect(nested, scan))) return false;
  scan.hosts.push(child);
  return true;
}

function outsideSlots(spans: readonly Span[], scan: Scan): boolean {
  for (const slot of scan.slots.keys()) {
    if (spans.some((span) => contains(span, slot))) return false;
  }
  return true;
}

/** Overlapping declaration owners share one host; disjoint closures retain their own positions. */
function owningHosts(scan: Scan): Host[] {
  const hosts = new Set<Host>();
  for (const span of scan.uses.values()) {
    const host = scan.hosts.find((item) => contains(item, span));
    if (host === undefined) return [];
    hosts.add(host);
  }
  const result: Host[] = [];
  const ordered = [...hosts].toSorted((a, b) => a.pos - b.pos || b.end - a.end);
  for (const host of ordered) {
    const last = result.at(-1);
    if (last === undefined || !contains(last, host)) result.push(host);
  }
  return result;
}

function singleCut(host: Host, span: Span, scan: Scan): ClientSubtree {
  // With an opaque slot, replacing several siblings by one could change its React useId path.
  if (isJsxElement(host) && scan.slots.size === 0) {
    const first = host.children.findIndex((child) =>
      contains(child, { pos: span.pos, end: span.pos + 1 }),
    );
    const last = host.children.findLastIndex((child) =>
      contains(child, { pos: span.end - 1, end: span.end }),
    );
    if (first !== -1 && first < last)
      return { kind: 'siblings', children: host.children.slice(first, last + 1) };
  }
  return { kind: 'element', element: host };
}

interface Candidate<Plan extends ViewExtraction> {
  readonly plan: Plan;
  readonly wire: number;
}

function withInput(cut: ClientSubtree, props: readonly ControlProp[]): ClientSubtree {
  return props.length === 0
    ? { ...cut, input: 'none' }
    : {
        ...cut,
        projection: { retained: props, states: false, typeOnly: new Map() },
      };
}

function oneOwner(root: JsxElement, span: Span, scan: Scan): Candidate<ClientSubtree> | undefined {
  const host = scan.hosts.find((element) => contains(element, span));
  if (host === undefined) return undefined;
  const cut = singleCut(host, span, scan);
  if (cut.kind === 'element' && cut.element === root) return undefined;
  const children = cut.kind === 'element' ? [cut.element] : cut.children;
  if (!outsideSlots(children, scan)) return undefined;
  const owner = scan.proof.owners([host])?.controls[0];
  if (owner === undefined) return undefined;
  const slots = Array.from(scan.slots, ([child, name]) => ({ child, name }));
  return {
    plan: withInput({ ...cut, slots }, owner.props),
    wire: viewWireCost(root, [{ children, props: owner.props }], scan.slots),
  };
}

function controlsWire(root: JsxElement, plan: IndependentControls, scan: Scan): number {
  const owners: WireOwner[] = [];
  for (const { element, props } of plan.controls) owners.push({ children: [element], props });
  return viewWireCost(root, owners, scan.slots);
}

function manyOwners(root: JsxElement, scan: Scan): Candidate<IndependentControls> | undefined {
  const elements = owningHosts(scan);
  if (elements.length < 2 || !outsideSlots(elements, scan)) return undefined;
  const controls = scan.proof.owners(elements);
  if (controls === undefined) return undefined;
  const slots = Array.from(scan.slots, ([child, name]) => ({ child, name }));
  const plan = { ...controls, slots };
  return { plan, wire: controlsWire(root, plan, scan) };
}

/** A literal host with just this rendered child adds only its own markup to Flight. */
function outermostWrapper(element: Host): Host {
  let outer = element;
  while (isJsxElement(outer.parent)) {
    const parent = outer.parent;
    const only = outer;
    const tag = literalTagName(parent);
    if (tag === undefined || !isStructuralHost(tag)) break;
    if (parent.children.some((child) => child !== only && isRenderedChild(child))) break;
    outer = parent;
  }
  return outer;
}

/** Reposition the same references only after their original split has won. */
function placeControls(
  root: JsxElement,
  candidate: Candidate<IndependentControls>,
  scan: Scan,
): IndependentControls {
  const { plan } = candidate;
  const controls = plan.controls.map((control) => {
    const element = outermostWrapper(control.element);
    return element === control.element ? control : { ...control, element };
  });
  if (controls.every((control, index) => control === plan.controls[index])) return plan;
  const placed = { ...plan, controls };
  return controlsWire(root, placed, scan) < candidate.wire ? placed : plan;
}

function select(root: JsxElement, scan: Scan): ViewExtraction | undefined {
  let span: Span | undefined;
  for (const reach of scan.uses.values()) span = span === undefined ? reach : joined(span, reach);
  if (span === undefined) return undefined;
  const baseline = originalWireCost(scan.slots);
  const single = oneOwner(root, span, scan);
  const multiple = manyOwners(root, scan);
  // Independently placed owners can put a slot in the server view when the shared interval
  // would contain it. Otherwise compare all placements under the same small wire budget.
  const allowance = outsideSlots([span], scan) ? WRAPPER_GROWTH : SLOT_GROWTH;
  if (
    single !== undefined &&
    single.wire <= baseline + WRAPPER_GROWTH &&
    single.wire <= (multiple?.wire ?? Infinity)
  )
    return single.plan;
  return multiple !== undefined && multiple.wire <= baseline + allowance
    ? placeControls(root, multiple, scan)
    : undefined;
}

/** Select public owners from browser binding uses inside a complete, unconditionally mounted tree. */
export function publicBoundaryPlan(
  component: Component,
  sides: Sides,
  root: JsxElement | JsxFragment,
  getGraph: () => ComponentDependencies,
): ViewExtraction | undefined {
  if (!isJsxElement(root) || sides.sites.length > 0 || sides.evaluated.length > 0) return undefined;
  if (
    component.states.some((state) => state.kind !== 'state' || !sides.local.has(state)) ||
    !bounded(component)
  )
    return undefined;
  const proof = publicRenderProof(component, sides.browser, getGraph);
  if (proof === undefined) return undefined;
  const slots = new Map<JsxChild, string>();
  for (const slot of sides.slots) {
    const child = slotChild(slot);
    if (child === undefined) return undefined;
    slots.set(child, slot.name);
  }
  const scan: Scan = {
    proof,
    graph: getGraph(),
    slots,
    found: new Set(),
    uses: new Map(),
    hosts: [],
  };
  if (scan.graph.hasOpaqueScope(root) || !inspect(root, scan) || scan.found.size !== slots.size)
    return undefined;
  return select(root, scan);
}
