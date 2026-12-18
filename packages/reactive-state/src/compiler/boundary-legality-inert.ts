import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isExpression,
  isFunctionExpression,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isVariableStatement,
  type JsxAttributeLike,
  type JsxExpression,
  type Node,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import {
  below,
  callsHook,
  type LegalityContext,
  nodesOf,
  ownedBy,
  type PlanReading,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { calledRef } from './boundary-legality-refs.ts';
import {
  type BrowserStatement,
  ownedState,
  statementNode,
  type Unit,
  type UnitIndex,
} from './boundary-plan.ts';
import { unwrapped } from './bounded.ts';
import { isReactUseState } from './browser-only.ts';
import { slotChild } from './client-subtree.ts';
import { bindingsOf } from './component-bindings.ts';
import { ComponentDependencies } from './component-dependencies.ts';
import { isTypePosition } from './first-runs.ts';
import { renderAttribute, renderChild } from './fixed-slot-owner.ts';
import { localRenderProof, publicRenderProof } from './independent-controls.ts';
import { isIntrinsicTag } from './jsx.ts';
import { simpleTuple } from './native-state.ts';
import { canOmit, inertValue } from './omitted-work.ts';
import { readOnce } from './read-once.ts';
import { headingTextValue } from './read-only-heading.ts';
import { regionOwner, stateOnlyHook } from './region-owner.ts';
import { bindingIdentifiers } from './scope.ts';

/**
 * The inertness of what a plan skips (`boundary-legality.ts`): a unit that runs a hook renders on
 * its own, and what then renders not — the statements and the JSX of every unit outside it, and an
 * element prop a unit outside it made, which it renders as it was made — must be what a render runs
 * nothing of: a state, a custom hook's call of its state alone (`stateOnlyHook`), a constant whose
 * omission skips nothing (`canOmit`) or React's `useState` of an inert value; JSX of intrinsic
 * elements whose attributes and expressions are inert (`renderChild`, `renderAttribute`), no
 * element of a component, and no `ref` of a function the component makes as it renders, which React
 * calls at each render (`calledRef`) — in an attribute's value as in a child's. An element prop
 * made lazily, the unit makes by a function its parent hands, and keeps by React's `useMemo`: as
 * the unit renders alone, the function is the one its parent made, and the memo keeps the nodes,
 * which then hold nothing a kept render loses — no element of a component, no such `ref`, no read
 * of what nothing tracks (`keptElements`); what else they run, today's data proves inert (the field
 * form's); where another unit renders, it is skipped whole. The generic planner asks the same of
 * JSX it would have a unit's parent make (`inertElements`, `keptElements`).
 */

/** Whether `statement` is React's `useState` of inert values, in each declaration it makes. */
function reactState(statement: VariableStatement): boolean {
  return statement.declarationList.declarations.every(({ initializer, name }) => {
    const call = initializer === undefined ? undefined : unwrapped(initializer);
    return (
      call !== undefined &&
      isCallExpression(call) &&
      isReactUseState(call.expression) &&
      simpleTuple(name) &&
      call.arguments.every((argument) => inertValue(argument))
    );
  });
}

/** Whether a render that skips `statement` runs nothing it would have run, of what is proved. */
function skippable(statement: BrowserStatement, proved: Proved): boolean {
  const state = ownedState(statement);
  if (state !== undefined) return state.kind === 'state' || stateOnlyHook(state);
  const node = statementNode(statement);
  return node === undefined || (isVariableStatement(node) && proved.statement(node));
}

/** What today's planners proved of the component's render, which a skipped render need not run. */
interface Proved {
  /** Of a constant, and of React's `useState` of inert values (`canOmit`, `reactState`) too. */
  readonly statement: (statement: VariableStatement) => boolean;
  readonly scalar: (value: Expression) => boolean;
  readonly attribute: (attribute: JsxAttributeLike) => boolean;
}

/**
 * What the proofs of a region's and of a public cut's render prove (`localRenderProof`,
 * `publicRenderProof`).
 */
const provedOf = readOnce((context: LegalityContext): Proved => {
  const { component, sides } = context;
  const seeds = regionOwner(component, sides)?.props ?? [];
  const graph = (): ComponentDependencies => new ComponentDependencies(component, sides);
  const proofs = [
    localRenderProof(component, seeds),
    publicRenderProof(component, sides.browser, graph),
  ].filter((proof) => proof !== undefined);
  const statements = new Set<Node>();
  for (const proof of proofs) {
    const proved = 'statements' in proof ? proof.statements : proof.sources;
    for (const statement of proved) statements.add(statement);
  }
  return {
    attribute: (attribute) => proofs.some((proof) => proof.attribute(attribute)),
    scalar: (value) => proofs.some((proof) => proof.scalar(value)),
    statement: readOnce(
      (statement: VariableStatement) =>
        canOmit(statement) || reactState(statement) || statements.has(statement),
    ),
  };
});

/**
 * What a walk of a unit's own JSX stops at, and what it is told is inert: of no unit, a walk of JSX
 * no plan has drawn yet (`inertElements`).
 */
interface Stops {
  readonly component: Component;
  readonly index: UnitIndex;
  readonly unit: Unit | undefined;
  readonly authority: ReadonlySet<Node>;
  readonly proved: Proved;
}

/** The index of a plan of no unit, which a walk of JSX no plan has drawn yet reads. */
const NO_UNITS: UnitIndex = {
  control: undefined,
  elements: new Map(),
  returned: undefined,
  runs: new Map(),
  statements: new Map(),
};

/**
 * Whether a walk of `stops.unit`'s own JSX stops at `node`: another unit's run, a slot, a site, a
 * prop handed.
 */
function stopsAt(node: Node, stops: Stops): boolean {
  const { index, unit } = stops;
  const ran = index.runs.get(node);
  return (
    (ran !== undefined && ran !== unit) ||
    (unit !== undefined && index.elements.get(node) === unit) ||
    stops.authority.has(node)
  );
}

/** The nodes the authority renders of `context`'s component: each slot's, each site. */
const authorityOf = readOnce((context: LegalityContext): ReadonlySet<Node> => {
  const authority = new Set<Node>(context.sides.sites.map((site) => site.element));
  for (const slot of context.sides.slots) authority.add(slotChild(slot) ?? slot.unit);
  return authority;
});

/** Whether `node` is an element of a component, which renders on its own fiber. */
function componentElement(node: Node): boolean {
  if (!isJsxElement(node) && !isJsxSelfClosingElement(node)) return false;
  const tag = isJsxElement(node) ? node.openingElement.tagName : node.tagName;
  return !isIdentifier(tag) || !isIntrinsicTag(tag.text);
}

/** Whether `node` holds a node `test` answers yes of, itself aside. */
function holdsAny(node: Node, test: (each: Node) => boolean): boolean {
  const pending: Node[] = [];
  node.forEachChild((child) => {
    pending.push(child);
  });
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (test(each)) return true;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Whether `node`, of a unit's own JSX, renders nothing a skipped render would have run. */
function inertJsx(node: Node, stops: Stops): boolean {
  return stopsAt(node, stops) || inertNode(node, stops);
}

/**
 * Whether `node`, inside a value — a child's in braces, an attribute's — is work whatever the value
 * is read as: a node the walk stops at, an element of a component, a `ref` React calls again.
 */
function worksAt(node: Node, stops: Stops): boolean {
  return stopsAt(node, stops) || componentElement(node) || calledRef(stops.component, node);
}

/** Whether a child expression evaluates nothing a skipped render would have run. */
function inertExpression(node: JsxExpression, stops: Stops): boolean {
  const { expression } = node;
  if (holdsAny(node, (each) => worksAt(each, stops))) return false;
  if (expression === undefined || renderChild(node)) return true;
  const shown = headingTextValue(expression);
  return stops.proved.scalar(expression) || (shown !== undefined && inertValue(shown));
}

/**
 * Whether an element's `attribute` evaluates nothing a skipped render would have run: it is no
 * `ref` React calls again, and its value — the JSX it holds too — holds no work, as a child's value
 * (`worksAt`); then what `renderAttribute`, or a proof of today's planners, takes of it.
 */
function inertAttribute(attribute: JsxAttributeLike, stops: Stops): boolean {
  if (calledRef(stops.component, attribute)) return false;
  if (holdsAny(attribute, (each) => worksAt(each, stops))) return false;
  return renderAttribute(attribute) || stops.proved.attribute(attribute);
}

/**
 * Whether `node` renders nothing a skipped render would have run, of what the walk does not stop
 * at.
 */
function inertNode(node: Node, stops: Stops): boolean {
  if (isJsxText(node)) return true;
  if (isJsxExpression(node)) return inertExpression(node, stops);
  if (isJsxFragment(node)) return node.children.every((child) => inertJsx(child, stops));
  if ((!isJsxElement(node) && !isJsxSelfClosingElement(node)) || componentElement(node))
    return false;
  const opening = isJsxElement(node) ? node.openingElement : node;
  const attributes = opening.attributes.properties.every((attribute) =>
    inertAttribute(attribute, stops),
  );
  return (
    attributes && (!isJsxElement(node) || node.children.every((child) => inertJsx(child, stops)))
  );
}

/** Eager work in an inert expression or JSX. A handler runs later at an event. */
function eagerWork(node: Node, test: (each: Node) => boolean): boolean {
  const pending = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isArrowFunction(each) || isFunctionExpression(each) || isTypePosition(each)) continue;
    if (test(each)) return true;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/**
 * Whether JSX a memo keeps holds work a skipped render loses. The field form's
 * data admits no calls of the functions the JSX holds (`fieldFormInputs`).
 */
function keptWork(node: Node, context: LegalityContext): boolean {
  return eagerWork(node, (each) => {
    return (
      componentElement(each) ||
      calledRef(context.component, each) ||
      context.untracked(each) !== undefined
    );
  });
}

/** What of a unit's own code a render that skips it would have run: where, and what. */
interface Work {
  readonly node: Node | undefined;
  readonly what: string;
}

/** An element prop a unit makes, and the unit that takes it. */
interface MadeProp {
  readonly prop: Unit['elements'][number];
  readonly child: number;
}

/** Each element prop the units of a plan make, by the unit that makes it. */
const propsMade = readOnce((reading: PlanReading): ReadonlyMap<number, readonly MadeProp[]> => {
  const made = new Map<number, MadeProp[]>();
  for (const { elements, id, parent } of reading.plan.units) {
    if (parent === undefined || elements.length === 0) continue;
    const props = elements.map((prop) => ({ child: id, prop }));
    made.set(parent, [...(made.get(parent) ?? []), ...props]);
  }
  return made;
});

/**
 * Reading an initialized import is inert, yet its exporter may replace the value between
 * renders. Follow eager reads through the browser's constants in declaration order. A
 * namespace keeps its identity, a state keeps its value until updated, and creating a
 * handler doesn't read the bindings its body will use.
 */
function liveInputOf(component: Component): (node: Node) => boolean {
  const { bindingAt } = bindingsOf(component);
  const live = new Set(
    component.modules.flatMap(({ bindings }) =>
      bindings.flatMap(({ name, form }) => (form === 'namespace' ? [] : [name])),
    ),
  );
  const readsLive = (node: Node): boolean => {
    return eagerWork(node, (each) => {
      if (!isIdentifier(each)) return false;
      const binding = bindingAt.get(each);
      return binding !== undefined && live.has(binding);
    });
  };
  for (const statement of component.constants) {
    if (component.native.has(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (readsLive(declaration)) {
        for (const name of bindingIdentifiers(declaration.name)) live.add(name);
      }
    }
  }
  return readsLive;
}

/**
 * A control can be skipped only if evaluating it runs no work and it cannot change
 * outside the tracked inputs. The JSX returned at each exit has its own proof.
 */
const inertControls = readOnce((context: LegalityContext): ReadonlyMap<Node, boolean> => {
  const proved = provedOf(context);
  const controls = context.component.render?.controls ?? [];
  if (controls.length === 0) return new Map();
  const readsLive = liveInputOf(context.component);
  const inert = (node: Node): boolean => {
    if (readsLive(node)) return false;
    if (isVariableStatement(node)) return proved.statement(node);
    return isExpression(node) && (inertValue(node) || proved.scalar(node));
  };
  return new Map(controls.map((node) => [node, inert(node)]));
});

/** A unit, what any render that skips it would have run, and the element props it makes lazily. */
interface Skipped {
  readonly unit: Unit;
  readonly work: readonly Work[];
  readonly lazy: readonly MadeProp[];
}

/**
 * What of `unit`'s own code — its statements, its JSX, the element props it makes as they are — a
 * render that skips it would have run: the same whichever unit renders alone. And the props it
 * makes lazily, of which that render decides (`lazyWork`).
 */
function skippedOf(reading: PlanReading, unit: Unit): Skipped {
  const { context, index } = reading;
  const proved = provedOf(context);
  const { component } = context;
  const stops: Stops = { authority: authorityOf(context), component, index, proved, unit };
  const statements = ownedBy(reading, unit.id).filter((each) => !skippable(each, proved));
  const controls = inertControls(context);
  const nodes = nodesOf(reading, unit.id).filter(
    (node) => !(controls.get(node) ?? inertJsx(node, stops)),
  );
  const made = propsMade(reading).get(unit.id) ?? [];
  const eager = made.filter(
    ({ prop }) => prop.lazy === undefined && prop.run.some((node) => !inertNode(node, stops)),
  );
  const work = [
    ...statements.map((each) => ({ node: statementNode(each), what: 'runs work' })),
    ...nodes.map((node) => ({ node, what: 'renders work' })),
    ...eager.map(({ prop }) => ({ node: prop.run[0], what: `makes \`${prop.prop}\` of work` })),
  ];
  return { lazy: made.filter(({ prop }) => prop.lazy !== undefined), unit, work };
}

/**
 * What of the element props `unit` makes lazily a change of `changed`, which renders not `unit`,
 * skips, or a memo keeps: kept where the unit that takes it renders — its memo keeps the nodes, as
 * the function it calls is the one its parent made — else skipped.
 */
function lazyWork(reading: PlanReading, { lazy, unit }: Skipped, changed: Unit): readonly Work[] {
  const { context, index } = reading;
  const { component } = context;
  const proved = provedOf(context);
  const stops = { authority: authorityOf(context), component, index, proved, unit };
  return lazy.flatMap(({ child, prop }) => {
    const [node] = prop.run;
    if (below(reading, child, changed.id)) {
      const loses = prop.run.some((each) => keptWork(each, context));
      return loses ? [{ node, what: `makes \`${prop.prop}\` of work its memo keeps` }] : [];
    }
    const inert = prop.run.every((each) => inertNode(each, stops));
    return inert ? [] : [{ node, what: `makes \`${prop.prop}\` of work` }];
  });
}

/** What the render of `changed`, alone, skips of `unit`'s. */
interface Skip {
  readonly changed: Unit;
  readonly unit: Unit;
  readonly works: readonly Work[];
}

/**
 * What the units of `alone`, each of which renders alone, skip of `skipped`'s unit: its work,
 * beside the first that skips it; and of the element props it makes lazily, beside each
 * (`lazyWork`).
 */
function skipsOf(reading: PlanReading, skipped: Skipped, alone: readonly Unit[]): readonly Skip[] {
  const { lazy, unit, work } = skipped;
  if (work.length === 0 && lazy.length === 0) return [];
  const outside = alone.filter((changed) => !below(reading, unit.id, changed.id));
  const whole = work.length === 0 ? [] : outside.slice(0, 1);
  const made = lazy.length === 0 ? [] : outside;
  return [
    ...whole.map((changed) => ({ changed, unit, works: work })),
    ...made.map((changed) => ({ changed, unit, works: lazyWork(reading, skipped, changed) })),
  ].filter(({ works }) => works.length > 0);
}

/**
 * The violations of what the plan skips: of each unit whose work a unit that renders alone skips,
 * each piece of it, beside the first such unit; and of each unit that renders alone, the first unit
 * whose work it skips.
 */
export function inertnessViolations(reading: PlanReading): readonly Violation[] {
  const { units } = reading.plan;
  const alone = units.filter((unit) => ownedBy(reading, unit.id).some((each) => callsHook(each)));
  if (alone.length === 0) return [];
  const skipped = units.map((unit) => skippedOf(reading, unit));
  const skips = skipped.flatMap((each) => skipsOf(reading, each, alone));
  const told = new Set(skips.map(({ changed }) => changed));
  const working = skipped.filter(({ work }) => work.length > 0);
  for (const changed of alone) {
    if (told.has(changed)) continue;
    const first = working.find(({ unit }) => !below(reading, unit.id, changed.id));
    if (first !== undefined) {
      skips.push({ changed, unit: first.unit, works: first.work.slice(0, 1) });
    }
  }
  return skips.flatMap(({ changed, unit, works }) => {
    const reason = `skipped as unit ${String(changed.id)} renders`;
    return works.map(({ node, what }) => {
      const found = violationOf('inertness', unit.id, node, `${what}, ${reason}`);
      return { ...found, beside: changed.id };
    });
  });
}

/**
 * Whether JSX of `context`'s component renders nothing a skipped render would have run, as this
 * check reads an element prop a unit outside the unit that renders makes (`skipped`): what a
 * planner asks of JSX it would have a unit's parent make, before it draws a plan.
 */
export function inertElements(context: LegalityContext): (node: Node) => boolean {
  const stops: Stops = {
    authority: authorityOf(context),
    component: context.component,
    index: NO_UNITS,
    proved: provedOf(context),
    unit: undefined,
  };
  return readOnce((node: Node) => inertNode(node, stops));
}

/**
 * Whether JSX of `context`'s component holds nothing a render its memo keeps loses, as this check
 * reads an element prop made lazily, which its unit's memo keeps as the unit renders alone
 * (`keptWork`): what a planner asks of JSX it would have a unit take lazily.
 */
export function keptElements(context: LegalityContext): (node: Node) => boolean {
  return readOnce((node: Node) => !keptWork(node, context));
}
