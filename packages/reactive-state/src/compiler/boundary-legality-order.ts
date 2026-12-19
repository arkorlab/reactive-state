import { isIdentifier, type Node } from 'typescript/ast';

import type { OwnedState } from './analyze.ts';
import {
  below,
  codeUnit,
  type LegalityContext,
  type PlanReading,
  returnedRoots,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import {
  type BrowserStatement,
  browserStatements,
  ownedState,
  statementNode,
  type Unit,
  within,
} from './boundary-plan.ts';
import { isReactUseState } from './browser-only.ts';
import { bindingsOf } from './component-bindings.ts';
import { readOnce } from './read-once.ts';
import { stateOnlyHook } from './region-owner.ts';
import { hooksCalled } from './render-hooks.ts';
import { independentColumns, rowFieldInputs } from './row-field-inputs.ts';
import { canBindField } from './server-inputs.ts';

/**
 * The order of what a plan's units run (`boundary-legality.ts`): the effectful hooks — every hook
 * but a state's: a custom hook's call of more than its state (`stateOnlyHook`), a constant's call
 * of any hook but React's `useState`, or such a call in the returned JSX itself — stay in one unit
 * the view or the host renders, in the order written, and every slot below it, mounting before its
 * layout effects as it did; and the authority's states are read each once, in the order they are
 * declared — each where its input is obtained: by the unit that resolves it for a unit below
 * (`BoundaryPlan.resolver`), which must be the unit that owns it or one above it, else by the unit
 * that subscribes to it — but for a pair that commutes: a local state, or two of a row's columns
 * told apart (`rowFieldInputs`, `independentColumns`); and two units apart, neither rendering the
 * other, subscribe to no two states of one row but of columns told apart.
 */

/**
 * Whether `statement` calls a hook other than a state's, whose effects and order a render keeps.
 */
export function effectful(statement: BrowserStatement): boolean {
  const state = ownedState(statement);
  if (state !== undefined) return state.kind === 'hook' && !stateOnlyHook(state);
  const node = statementNode(statement);
  return node !== undefined && hooksCalled(node).some((call) => !isReactUseState(call.expression));
}

/**
 * Each place a plan's units run effects at, with its unit: a browser statement of an effectful hook
 * (`effectful`), and a call of one in the returned JSX itself (`ref={useInitialFocus()}`).
 */
function effectsOf(reading: PlanReading): readonly {
  readonly node: Node | undefined;
  readonly unit: number;
}[] {
  const { context, plan } = reading;
  const statements = [...plan.owner].flatMap(([statement, unit]) =>
    effectful(statement) ? [{ node: statementNode(statement), unit }] : [],
  );
  const calls = returnedRoots(context.component).flatMap((root) => hooksCalled(root));
  const inline = calls.flatMap((node) => {
    const unit = isReactUseState(node.expression) ? undefined : codeUnit(reading, node);
    return unit === undefined ? [] : [{ node, unit }];
  });
  return [...statements, ...inline];
}

/** The violations of the effects' order. */
export function effectsViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const found: Violation[] = [];
  const owners = new Set<number>();
  for (const { node, unit } of effectsOf(reading)) {
    owners.add(unit);
    if (plan.units[unit]?.parent !== undefined) {
      found.push(violationOf('effects', unit, node, 'runs effects below the unit rendered first'));
    }
  }
  if (owners.size > 1)
    found.push(violationOf('effects', undefined, undefined, 'runs effects in more units than one'));
  const [owner] = owners;
  if (owner === undefined) return found;
  for (const slot of context.sides.slots) {
    const at = codeUnit(reading, slot.unit);
    if (at === undefined || !below(reading, at, owner)) {
      found.push(
        violationOf(
          'effects',
          at,
          slot.unit,
          'mounts a slot outside the unit whose effects it ran before',
        ),
      );
    }
  }
  return found;
}

/** The units of `reading`'s plan, as `renderOrder` keeps them. */
function rendered(reading: PlanReading): readonly number[] {
  // All siblings have their mount in the same representative exit. A unit's code may
  // start in another exit, and a unit of the whole return has no siblings.
  const start = ({ at }: Unit): number => (at === 'return' ? 0 : (at[0]?.pos ?? 0));
  const children = new Map<number | undefined, Unit[]>();
  for (const unit of reading.plan.units) {
    const siblings = children.get(unit.parent);
    if (siblings === undefined) children.set(unit.parent, [unit]);
    else siblings.push(unit);
  }
  /** The units `parent` renders, the last written first. */
  const renderedBy = (parent: number | undefined): readonly Unit[] => {
    const units = children.get(parent) ?? [];
    return units.toSorted((a, b) => start(a) - start(b)).toReversed();
  };
  const order: number[] = [];
  const pending = [...renderedBy(undefined)];
  for (let unit = pending.pop(); unit !== undefined; unit = pending.pop()) {
    order.push(unit.id);
    pending.push(...renderedBy(unit.id));
  }
  return order;
}

/** The units in the order React renders them: each before what it renders, siblings as written. */
const renderOrder = readOnce(rendered);

/** What the checks read of the authority's states of a component: none of a local one. */
interface Subscriptions {
  /** The browser statements of the component, in the order written. */
  readonly statements: readonly BrowserStatement[];
  /** The keys each state subscribes to. */
  readonly keys: ReadonlyMap<OwnedState, readonly string[]>;
  /** The keys, in the order declared, and the first place of each. */
  readonly declared: readonly string[];
  readonly places: ReadonlyMap<string, number>;
  /** The columns the keys are of, told apart where the application's database tells them. */
  readonly columns: ReadonlyMap<string, string> | undefined;
  /** Each two states that may be columns of one row, in the order declared. */
  readonly pairs: readonly (readonly [Subscribed, Subscribed])[];
  /** The states each may be a column of one row with. */
  readonly columnsOf: ReadonlyMap<OwnedState, ReadonlySet<OwnedState>>;
}

/** A state of the authority's, with its key. */
type Subscribed = LegalityContext['sides']['evaluated'][number];

/** The bindings the component declares that the input of `state` reads: a row, a prop. */
function rowsOf({ component }: LegalityContext, state: OwnedState): ReadonlySet<Node> {
  const { bindingAt, definitions } = bindingsOf(component);
  const rows = new Set<Node>();
  if (state.kind !== 'state') return rows;
  const pending: Node[] = [state.input];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const binding = isIdentifier(node) ? bindingAt.get(node) : undefined;
    const definition = binding && definitions.get(binding);
    if (definition !== undefined) rows.add(definition);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return rows;
}

/** What the checks read of the authority's states of `context`'s component. */
const subscriptionsOf = readOnce((context: LegalityContext): Subscriptions => {
  const { component, database, sides } = context;
  const states = sides.evaluated.filter(canBindField);
  const columns = rowFieldInputs(component, sides, database);
  const keys = new Map<OwnedState, string[]>();
  const places = new Map<string, number>();
  for (const [at, { key, state }] of states.entries()) {
    keys.set(state, [...(keys.get(state) ?? []), key]);
    if (!places.has(key)) places.set(key, at);
  }
  const rows = states.map((each) => ({ each, rows: rowsOf(context, each.state) }));
  const pairs: (readonly [Subscribed, Subscribed])[] = [];
  for (const [at, first] of rows.entries()) {
    const later = rows.slice(at + 1);
    for (const second of later) {
      if (!shareOne(first.rows, second.rows)) continue;
      const sets = [new Set([first.each.key]), new Set([second.each.key])];
      if (!independentColumns(columns, sets)) pairs.push([first.each, second.each]);
    }
  }
  const columnsOf = new Map(states.map(({ state }) => [state, new Set<OwnedState>()]));
  for (const [first, second] of pairs) {
    columnsOf.get(first.state)?.add(second.state);
    columnsOf.get(second.state)?.add(first.state);
  }
  const declared = states.map((each) => each.key);
  const statements = browserStatements(component, sides);
  return { columns, columnsOf, declared, keys, pairs, places, statements };
});

/**
 * The keys of the authority's states of each statement `unitOf` gives a unit of `reading`'s plan,
 * in the order the units render, then the order written.
 */
function keysBy(
  reading: PlanReading,
  unitOf: (statement: BrowserStatement) => number | undefined,
): readonly string[] {
  const { keys, statements } = subscriptionsOf(reading.context);
  const taken = new Map<number | undefined, string[]>();
  for (const statement of statements) {
    const state = ownedState(statement);
    const own = state && keys.get(state);
    if (own === undefined) continue;
    const unit = unitOf(statement);
    taken.set(unit, [...(taken.get(unit) ?? []), ...own]);
  }
  return renderOrder(reading).flatMap((unit) => taken.get(unit) ?? []);
}

/**
 * The keys of the authority's states in the order the plan's units subscribe to them as they first
 * render: of each unit in the order it renders, each state it runs, in the order written. The
 * compile writes a generic plan only where it subscribes in today's plan's order (`genericChoice`).
 */
export function subscribeOrder(reading: PlanReading): readonly string[] {
  return keysBy(reading, (statement) => reading.plan.owner.get(statement));
}

/**
 * The keys of the authority's states in the order the plan reads them: of each unit in the order it
 * renders, each statement whose input it obtains — that it resolves for a unit below, or subscribes
 * to unresolved — in the order written.
 */
function readOrder(reading: PlanReading): readonly string[] {
  const { owner, resolver } = reading.plan;
  return keysBy(reading, (statement) => {
    const state = ownedState(statement);
    return (state && resolver.get(state)) ?? owner.get(statement);
  });
}

/**
 * The violations of the resolver: each state it names resolved by the unit that owns it or by one
 * above it, which a unit of the plan must be.
 */
function resolverViolations(reading: PlanReading): readonly Violation[] {
  const { plan } = reading;
  const found: Violation[] = [];
  for (const [state, unit] of plan.resolver) {
    if (!within(plan, plan.owner.get(state), unit)) {
      const reason = 'resolves a state neither it nor a unit below it owns';
      found.push(violationOf('subscriptions', unit, statementNode(state), reason));
    }
  }
  return found;
}

/** The violations of what `read` holds of `declared`: each of the authority's states, once. */
function readOnceViolations(read: readonly string[], declared: readonly string[]) {
  const found: Violation[] = [];
  const counts = new Map<string, number>();
  for (const key of read) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const key of declared) {
    const times = counts.get(key) ?? 0;
    if (times === 1) continue;
    const reason = times === 0 ? `reads \`${key}\` nowhere` : `reads \`${key}\` more than once`;
    found.push(violationOf('subscriptions', undefined, undefined, reason));
  }
  return found;
}

/** Whether `a` and `b` hold one node both. */
function shareOne(a: ReadonlySet<Node>, b: ReadonlySet<Node>): boolean {
  for (const node of a) if (b.has(node)) return true;
  return false;
}

/** Whether units `a` and `b` stand apart: neither is the other, nor renders it. */
function apart(reading: PlanReading, a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  return !below(reading, a, b) && !below(reading, b, a);
}

/**
 * The violations of the subscriptions apart: two of the authority's states whose inputs read one
 * binding the component declares — a row — subscribed by two units apart, neither rendering the
 * other, of columns not told apart (`independentColumns`): a write of one column would render each
 * on its own. It is the weaker rule today's plans keep: a heading's unit subscribes apart from the
 * unit that renders it whatever the columns (`readOnlyHeading`), though its paragraphs, a span's and
 * a tail's units part only columns told apart.
 */
function apartViolations(reading: PlanReading): readonly Violation[] {
  const { owner } = reading.plan;
  const { pairs } = subscriptionsOf(reading.context);
  const found: Violation[] = [];
  for (const [first, second] of pairs) {
    const units = [owner.get(first.state), owner.get(second.state)] as const;
    if (!apart(reading, units[1], units[0])) continue;
    const reason = `subscribes to \`${second.key}\` apart from \`${first.key}\`, which may be its column`;
    const violation = violationOf('subscriptions', units[1], statementNode(second.state), reason);
    found.push({ ...violation, beside: units[0] });
  }
  return found;
}

/** The violations of `read`, the authority's states in the order read, of the order declared. */
function orderViolations(reading: PlanReading, read: readonly string[]): readonly Violation[] {
  const { columns, places } = subscriptionsOf(reading.context);
  const placed = read.map((key) => ({ at: places.get(key) ?? -1, key }));
  const found: Violation[] = [];
  let last = -1;
  for (const [index, { at, key }] of placed.entries()) {
    if (at > last) {
      last = at;
      continue;
    }
    for (const earlier of placed.slice(0, index)) {
      if (at > earlier.at) continue;
      if (independentColumns(columns, [new Set([earlier.key]), new Set([key])])) continue;
      const reason = `reads \`${key}\` after \`${earlier.key}\`, though declared before it`;
      found.push(violationOf('subscriptions', undefined, undefined, reason));
    }
  }
  return found;
}

/**
 * Whether two units apart, one of which runs `ours` and the other `theirs`, would subscribe to two
 * states that may be columns of one row (`apartViolations`): what a planner asks of two units
 * before it draws them.
 */
export function partsRow(
  context: LegalityContext,
  ours: readonly BrowserStatement[],
  theirs: readonly BrowserStatement[],
): boolean {
  const { columnsOf } = subscriptionsOf(context);
  return ours.some((statement) => {
    const state = ownedState(statement);
    const columns = state && columnsOf.get(state);
    if (columns === undefined || columns.size === 0) return false;
    return theirs.some((each) => {
      const other = ownedState(each);
      return other !== undefined && columns.has(other);
    });
  });
}

/** The violations of the resolver, and of the subscriptions' completeness, order and units. */
export function subscriptionsViolations(reading: PlanReading): readonly Violation[] {
  const read = readOrder(reading);
  return [
    ...resolverViolations(reading),
    ...readOnceViolations(read, subscriptionsOf(reading.context).declared),
    ...apartViolations(reading),
    ...orderViolations(reading, read),
  ];
}
