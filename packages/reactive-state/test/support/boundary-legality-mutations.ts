import {
  isArrowFunction,
  isFunctionExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isSourceFile,
  type JsxChild,
  type Node,
} from 'typescript/ast';

import { effectful } from '../../src/compiler/boundary-legality-order.ts';
import { opaqueElement } from '../../src/compiler/boundary-legality-positions.ts';
import { holds, returnedRoot } from '../../src/compiler/boundary-legality-reading.ts';
import { calledRef } from '../../src/compiler/boundary-legality-refs.ts';
import type { LegalityCheck, LegalityContext } from '../../src/compiler/boundary-legality.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  ownedState,
  statementNode,
  type Unit,
  within as standsWithin,
} from '../../src/compiler/boundary-plan.ts';
import { slotChild } from '../../src/compiler/client-subtree.ts';
import { bindingsOf } from '../../src/compiler/component-bindings.ts';
import { isIntrinsicTag, isRenderedChild } from '../../src/compiler/jsx.ts';
import { canBindField } from '../../src/compiler/server-inputs.ts';
import type { CorpusInput } from './boundary-corpus.ts';

/**
 * Mutations of today's plans (`compiler-boundary-legality.test.ts`): each breaks, of a few real
 * plans of the corpus, exactly what one check of a plan's legality guards, and the check is to
 * report it, and no other.
 */

/** A plan, and what it is checked with. */
interface Checked {
  readonly plan: BoundaryPlan;
  readonly context: LegalityContext;
}

/** A mutation: what it breaks, the check it is for, the inputs it is applied to, and how. */
export interface Mutation {
  readonly name: string;
  readonly check: LegalityCheck;
  /**
   * The checks beside `check` that report it, of a break each reads the same of — none of most:
   * those are reported by `check` alone.
   */
  readonly also?: readonly LegalityCheck[];
  /** The corpus inputs, by name, of whose plans it is made. */
  readonly inputs: readonly string[];
  /** The plan broken, or what it is checked with; none where it cannot be broken so. */
  readonly mutate: (plan: BoundaryPlan, context: LegalityContext) => Checked | undefined;
}

/** `plan` with `unit` added, numbered last. */
function withUnit(plan: BoundaryPlan, unit: Omit<Unit, 'id'>): BoundaryPlan {
  return { ...plan, units: [...plan.units, { ...unit, id: plan.units.length }] };
}

/** `plan` with each statement `moved` answers yes of run by `unit`. */
function moved(
  plan: BoundaryPlan,
  unit: number,
  moves: (statement: BrowserStatement) => boolean,
): BoundaryPlan {
  const owner = new Map(plan.owner);
  for (const statement of owner.keys()) if (moves(statement)) owner.set(statement, unit);
  return { ...plan, owner };
}

/** `plan` with `unit` changed. */
function changed(plan: BoundaryPlan, unit: Unit): BoundaryPlan {
  return { ...plan, units: plan.units.map((each) => (each.id === unit.id ? unit : each)) };
}

/** The JSX elements of the component's return, in the order written. */
function elementsOf(context: LegalityContext): readonly Node[] {
  const elements: Node[] = [];
  const returned = context.component.render?.exits[0];
  const pending: Node[] = returned === undefined ? [] : [returned];
  for (let node = pending.shift(); node !== undefined; node = pending.shift()) {
    if (isJsxElement(node) || isJsxSelfClosingElement(node)) elements.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return elements;
}

/** Whether `node` is an element of an intrinsic tag, mounted on each render: JSX alone above it. */
function mountedHost(node: Node): boolean {
  const tag = isJsxElement(node)
    ? node.openingElement.tagName
    : isJsxSelfClosingElement(node) && node.tagName;
  if (tag === false || !isIdentifier(tag) || !isIntrinsicTag(tag.text)) return false;
  return isJsxElement(node.parent) || isJsxFragment(node.parent);
}

/** The private units of `plan`. */
function privateUnits(plan: BoundaryPlan): readonly Unit[] {
  return plan.units.filter((unit) => unit.parent !== undefined);
}

/**
 * A private unit of the root, standing for `node`, which runs the statements `moves` answers yes
 * of.
 */
function addedUnit(
  plan: BoundaryPlan,
  node: Node,
  moves: (statement: BrowserStatement) => boolean,
): BoundaryPlan {
  const added = withUnit(plan, {
    at: [node as JsxChild],
    elements: [],
    exported: undefined,
    fragments: [],
    name: 'Mutated',
    parent: 0,
  });
  return moved(added, added.units.length - 1, moves);
}

/** The statements that declare a binding `node`'s code reads. */
function readBy(node: Node, context: LegalityContext): ReadonlySet<Node> {
  const { bindingAt, definitions } = bindingsOf(context.component);
  const read = new Set<Node>();
  for (const [identifier, binding] of bindingAt) {
    const definition = definitions.get(binding);
    if (definition !== undefined && holds(node, identifier)) read.add(definition);
  }
  return read;
}

/** Whether each of `some` is one of `all`. */
function within(some: ReadonlySet<Node | undefined>, all: ReadonlySet<Node | undefined>): boolean {
  for (const each of some) if (!all.has(each)) return false;
  return true;
}

/** Whether `node` is a controlled host: an `input`, given its value or its check. */
function controlledHost(node: Node): boolean {
  if (!isJsxSelfClosingElement(node) || !isIdentifier(node.tagName)) return false;
  return (
    node.tagName.text === 'input' &&
    node.attributes.properties.some((attribute) => {
      return (
        isJsxAttribute(attribute) &&
        isIdentifier(attribute.name) &&
        ['checked', 'value'].includes(attribute.name.text)
      );
    })
  );
}

/** Whether `node` is written in a value in braces, mounted on what the value reads. */
function inBraces(node: Node): boolean {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isJsxExpression(at)) return true;
    if (isJsxElement(at) || isJsxFragment(at)) return false;
  }
  return false;
}

const VIEW: Mutation = {
  check: 'view',
  inputs: ['client-regions/optional', 'client-subtree/controls-2', 'filtered-list/writable'],
  mutate: (plan, context) => {
    const unit = plan.units.find((each) => {
      return (
        each.exported !== undefined &&
        each.at !== 'return' &&
        each.at.filter((node) => isRenderedChild(node)).length > 1
      );
    });
    if (unit === undefined || unit.at === 'return' || plan.view === undefined) return;
    return { context, plan: changed(plan, { ...unit, at: unit.at.slice(0, 1) }) };
  },
  name: 'leaves the view the rest of a unit’s run',
};

const OWNED_TWICE: Mutation = {
  check: 'partition',
  inputs: ['client-regions/site', 'client-subtree/retained', 'constant-placement/manual'],
  mutate: (plan, context) => {
    const entry = [...plan.owner].find(([statement]) => ownedState(statement) !== undefined);
    const node = entry === undefined ? undefined : statementNode(entry[0]);
    if (entry === undefined || node === undefined) return;
    return { context, plan: { ...plan, owner: new Map([...plan.owner, [node, entry[1]]]) } };
  },
  name: 'runs a state twice, by its statement too',
};

const OUTSIDE_PARENT: Mutation = {
  check: 'partition',
  inputs: ['client-regions/panel', 'fixed-region-child/nested', 'independent-controls/adjacent'],
  mutate: (plan, context) => {
    const [first, ...others] = privateUnits(plan);
    const last = others.at(-1);
    if (first === undefined || last === undefined) return;
    return { context, plan: changed(plan, { ...last, parent: first.id }) };
  },
  name: 'renders a unit by one whose JSX does not hold it',
};

const OUT_OF_SCOPE: Mutation = {
  check: 'hygiene',
  inputs: ['client-regions/counter', 'independent-controls/shared-2', 'client-regions/attributes'],
  mutate: (plan, context) => {
    const last = privateUnits(plan).at(-1);
    const constant = [...plan.owner].find(
      ([statement, unit]) =>
        unit === 0 && ownedState(statement) === undefined && statementNode(statement) !== undefined,
    );
    if (last === undefined || constant === undefined) return;
    return { context, plan: moved(plan, last.id, (statement) => statement === constant[0]) };
  },
  name: 'runs a constant of the root in a unit below it',
};

const SHIFTED: Mutation = {
  check: 'positions',
  inputs: ['client-regions/before', 'client-subtree/retained', 'field-form-inputs/crossed'],
  mutate: (plan, context) => {
    const unit = plan.units.find((each) => each.exported !== undefined && each.at !== 'return');
    if (unit?.exported === undefined || plan.view === undefined) return;
    const exported = { ...unit.exported, padding: unit.exported.padding + 1 };
    return { context, plan: changed(plan, { ...unit, exported }) };
  },
  name: 'pads a unit’s run with one more empty child',
};

const EFFECT_BELOW: Mutation = {
  check: 'effects',
  inputs: ['client-regions/id', 'client-subtree/hook'],
  mutate: (plan, context) => {
    const effects = new Set<Node | undefined>(
      [...plan.owner.keys()]
        .filter((statement) => effectful(statement))
        .map((statement) => statementNode(statement)),
    );
    if (effects.size === 0) return;
    const hosts = elementsOf(context).filter(
      (node) => mountedHost(node) && within(readBy(node, context), effects),
    );
    const host = hosts.find((node) => readBy(node, context).size > 0) ?? hosts[0];
    return host && { context, plan: addedUnit(plan, host, (statement) => effectful(statement)) };
  },
  name: 'runs the effects in a new unit below the root',
};

const UNRESOLVED: Mutation = {
  check: 'subscriptions',
  inputs: ['controlled-fields/notes', 'readonly-heading/later-guard', 'controlled-fields/names'],
  mutate: (plan, context) =>
    plan.resolver.size === 0 ? undefined : { context, plan: { ...plan, resolver: new Map() } },
  name: 'subscribes each state where it runs, resolving none',
};

const RESOLVED_NOWHERE: Mutation = {
  check: 'subscriptions',
  inputs: ['controlled-fields/notes', 'readonly-heading/later-guard', 'controlled-fields/names'],
  mutate: (plan, context) => {
    if (plan.resolver.size === 0) return;
    const resolver = new Map([...plan.resolver.keys()].map((state) => [state, plan.units.length]));
    return { context, plan: { ...plan, resolver } };
  },
  name: 'resolves each state at a unit the plan has not',
};

const RESOLVED_APART: Mutation = {
  check: 'subscriptions',
  inputs: ['local-disclosure/counter', 'readonly-heading/first', 'readonly-heading/display'],
  mutate: (plan, context) => {
    const resolver = new Map(plan.resolver);
    for (const state of resolver.keys()) {
      const owner = plan.owner.get(state);
      const apart = plan.units.find((unit) => !standsWithin(plan, owner, unit.id));
      if (apart !== undefined) resolver.set(state, apart.id);
    }
    const changedAny = [...resolver].some(([state, unit]) => plan.resolver.get(state) !== unit);
    return changedAny ? { context, plan: { ...plan, resolver } } : undefined;
  },
  name: 'resolves each state at a unit not above its owner',
};

const MADE_EAGER: Mutation = {
  check: 'inertness',
  inputs: [
    'field-form-inputs/commented',
    'field-form-inputs/occupied',
    'field-form-inputs/collision',
  ],
  mutate: (plan, context) => {
    const unit = plan.units.find((each) => each.elements.some((prop) => prop.lazy));
    if (unit === undefined) return;
    const elements = unit.elements.map((prop) => ({ ...prop, lazy: undefined }));
    return { context, plan: changed(plan, { ...unit, elements }) };
  },
  name: 'makes a lazy element prop in the parent, eagerly',
};

const RESOLVED_ABOVE_LAZY: Mutation = {
  check: 'printing',
  inputs: [
    'field-form-inputs/commented',
    'field-form-inputs/occupied',
    'field-form-inputs/collision',
  ],
  mutate: (plan, context) => {
    const unit = plan.units.find((each) => each.elements.some((prop) => prop.lazy));
    if (unit?.parent === undefined) return;
    const resolver = new Map(plan.resolver);
    for (const input of context.sides.evaluated) {
      const { state } = input;
      if (canBindField(input) && state.kind === 'state' && plan.owner.get(state) === unit.id) {
        resolver.set(state, unit.parent);
      }
    }
    return resolver.size === plan.resolver.size
      ? undefined
      : { context, plan: { ...plan, resolver } };
  },
  name: 'hands a unit that takes an element lazily a state’s input',
};

const FIELD_APART: Mutation = {
  check: 'fields',
  inputs: [
    'direct-state-inputs/fields',
    'independent-controls/radios',
    'direct-state-inputs/fields-2',
  ],
  mutate: (plan, context) => {
    const field = elementsOf(context).findLast((node) => controlledHost(node));
    if (field === undefined || !mountedHost(field)) return;
    const read = readBy(field, context);
    return {
      context,
      plan: addedUnit(plan, field, (statement) =>
        within(new Set([statementNode(statement)]), read),
      ),
    };
  },
  name: 'gives the last controlled field a unit of its own',
};

const SITES_APART: Mutation = {
  check: 'sites',
  // A private unit that runs the sites is handed the part, which the printer prints none of.
  also: ['printing'],
  inputs: [
    'client-subtree/board-static',
    'client-subtree/board-outsideSlot',
    'client-subtree/board-twoBranches',
  ],
  mutate: (plan, context) => {
    if (context.sides.sites.length === 0) return;
    const host = elementsOf(context).find(
      (node) => mountedHost(node) && readBy(node, context).size === 0,
    );
    return (
      host && {
        context,
        plan: addedUnit(plan, host, (statement) => statementNode(statement) === undefined),
      }
    );
  },
  name: 'runs the sites in a new unit that holds none of them',
};

const SLOTS_DROPPED: Mutation = {
  check: 'sites',
  inputs: ['client-regions/shared', 'client-subtree/board-direct', 'independent-controls/capture'],
  mutate: (plan, context) => {
    const unit = plan.units.find((each) => each.exported?.input.kind === 'part');
    const input = unit?.exported?.input;
    if (unit?.exported === undefined || input?.kind !== 'part' || context.sides.slots.length === 0)
      return;
    const exported = { ...unit.exported, input: { ...input, emptySlots: true } };
    return { context, plan: changed(plan, { ...unit, exported }) };
  },
  name: 'hands a unit that renders a slot a part of none',
};

const NOT_PACKAGED: Mutation = {
  check: 'admission',
  inputs: ['client-regions/anchored', 'controlled-fields/notes', 'direct-state-inputs/local'],
  mutate: (plan, context) => {
    return plan.lowering.native.length === 0
      ? undefined
      : { context: { ...context, packageReact: false }, plan };
  },
  name: 'lowers a state with no React of the package',
};

const NO_RUNTIME: Mutation = {
  check: 'admission',
  inputs: [
    'client-regions/adjacent',
    'client-regions/two-sites',
    'controlled-fields/notes',
    'editor-fields/args',
  ],
  mutate: (plan, context) => {
    return privateUnits(plan).length === 0
      ? undefined
      : { context: { ...context, regionRuntime: false }, plan };
  },
  name: 'moves states on a runtime not proved',
};

const SCOPE_PARTED: Mutation = {
  check: 'hygiene',
  inputs: [
    'single-button-inputs/fixed-args',
    'single-button-inputs/fixed-eval',
    'single-button-inputs/fixed-part',
  ],
  mutate: (plan, context) => {
    const [only, ...others] = plan.units;
    if (only === undefined || others.length > 0) return;
    const host = elementsOf(context).find((node) => {
      return (
        mountedHost(node) &&
        readBy(node, context).size === 0 &&
        (only.at === 'return' || only.at.some((each) => each !== node && holds(each, node)))
      );
    });
    return host && { context, plan: addedUnit(plan, host, () => false) };
  },
  name: 'gives a host beside what reads its whole scope a unit',
};

/**
 * A hook of React's by an alias of no hook's spelling (`useState as Control3`) is a hook to both
 * checks that read one: the tree's, of a unit mounted on a condition, and the inertness of what
 * its renders skip — the condition its parent renders. No input of the corpus lets one alone
 * report it.
 */
const ALIAS_ON_CONDITION: Mutation = {
  also: ['inertness'],
  check: 'partition',
  inputs: ['independent-controls/conditional'],
  mutate: (plan, context) => {
    const host = elementsOf(context).find((node) => inBraces(node));
    if (host === undefined) return;
    const read = readBy(host, context);
    const moves = (statement: BrowserStatement) => read.has(statementNode(statement) ?? host);
    return { context, plan: addedUnit(plan, host, moves) };
  },
  name: 'mounts a state of an alias of `useState` on a condition',
};

const PAST_BOUND: Mutation = {
  check: 'bounds',
  inputs: [
    'field-form-inputs/crossed',
    'field-form-inputs/suffix-field',
    'field-form-inputs/interleaved',
  ],
  mutate: (plan, context) => {
    return plan.view === undefined
      ? undefined
      : { context, plan: { ...plan, view: { ...plan.view, resolveRegistered: true } } };
  },
  name: 'cuts a public plan of a tree past the bound',
};

/** Whether `node` holds a node `answers` says yes of, itself too, as it renders: no function's. */
function rendersAny(node: Node, answers: (each: Node) => boolean): boolean {
  const pending: Node[] = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (answers(each)) return true;
    each.forEachChild((child) => {
      if (!isArrowFunction(child) && !isFunctionExpression(child)) pending.push(child);
    });
  }
  return false;
}

/** Whether `node` reads a state's value. */
function readsState(node: Node, context: LegalityContext): boolean {
  const states = new Set<Node>(context.component.states.map((state) => state.statement));
  for (const read of readBy(node, context)) if (states.has(read)) return true;
  return false;
}

/** `plan` with a private unit of the root standing for `node`, which runs what its code reads. */
function ownUnit(plan: BoundaryPlan, node: Node, context: LegalityContext): BoundaryPlan {
  const read = readBy(node, context);
  return addedUnit(plan, node, (statement) => {
    const declared = statementNode(statement);
    return declared !== undefined && read.has(declared);
  });
}

/** The last host of the return `pick` answers yes of, mounted on each render, but the root. */
function lastHost(context: LegalityContext, pick: (node: Node) => boolean): Node | undefined {
  const root: Node | undefined = returnedRoot(context.component);
  return elementsOf(context).findLast((node) => node !== root && mountedHost(node) && pick(node));
}

/**
 * The mutation that gives the last host `pick` answers yes of a private unit of its own, of a plan
 * of no private unit.
 */
function ownedLast(pick: (node: Node, context: LegalityContext) => boolean): Mutation['mutate'] {
  return (plan, context) => {
    if (privateUnits(plan).length > 0) return;
    const host = lastHost(context, (node) => pick(node, context));
    return host && { context, plan: ownUnit(plan, host, context) };
  };
}

/** Whether `node` reads what nothing tracks as it renders, or a statement it reads does. */
function readsUntracked(node: Node, context: LegalityContext): boolean {
  const untracked = (each: Node): boolean => context.untracked(each) !== undefined;
  return [node, ...readBy(node, context)].some((each) => rendersAny(each, untracked));
}

const CLOCK_BELOW: Mutation = {
  check: 'renders',
  inputs: ['controlled-fields/timing', 'readonly-heading/effect', 'client-regions/opaque'],
  mutate: ownedLast((node, context) => readsUntracked(node, context)),
  name: 'gives what reads the clock a unit of its own',
};

const REF_SKIPPED: Mutation = {
  check: 'inertness',
  inputs: ['readonly-heading/ref', 'readonly-heading/referenced', 'client-subtree/ref'],
  mutate: (plan, context) => {
    const root = returnedRoot(context.component);
    const called = (each: Node): boolean => calledRef(context.component, each);
    if (root === undefined || !rendersAny(root, called)) return;
    const own = (node: Node): boolean => !rendersAny(node, called);
    return ownedLast((node) => readsState(node, context) && own(node))(plan, context);
  },
  name: 'gives an element beside a ref React calls again a unit',
};

const COLUMNS_APART: Mutation = {
  check: 'subscriptions',
  inputs: [
    'readonly-heading/heading-alias',
    'readonly-heading/later-guard',
    'readonly-tail/aliased',
  ],
  mutate: (plan, context) => {
    const runs = privateUnits(plan).flatMap((unit) => (unit.at === 'return' ? [] : unit.at));
    const apart = (node: Node): boolean =>
      runs.length > 0 && runs.every((run) => !holds(run, node) && !holds(node, run));
    const host = lastHost(context, (node) => readsState(node, context) && apart(node));
    return host && { context, plan: ownUnit(plan, host, context) };
  },
  name: 'subscribes beside a unit to one of its columns',
};

const TYPE_APART: Mutation = {
  check: 'hygiene',
  inputs: ['readonly-heading/typeQuery', 'readonly-tail/type-read'],
  mutate: ownedLast((node, context) => readsState(node, context)),
  name: 'moves a state a type reads to another unit',
};

const SENT_BELOW: Mutation = {
  check: 'hygiene',
  inputs: ['client-regions/site-2', 'client-subtree/text-site', 'client-subtree/with-site'],
  mutate: ownedLast((node, context) => readsState(node, context)),
  name: 'moves a state a site sends below the sites',
};

const KEYED_SLOT: Mutation = {
  check: 'flight',
  inputs: ['slot-boundary/fragment', 'slot-boundary/attributed'],
  mutate: (plan, context) => {
    const root = returnedRoot(context.component);
    const [slot] = context.sides.slots;
    const child = slot && slotChild(slot);
    const [whole] = plan.units;
    if (child === undefined || whole === undefined || plan.view !== undefined) return;
    if (root === undefined || (!isJsxElement(root) && !isJsxFragment(root))) return;
    const kept = root.children.filter((each) => isRenderedChild(each) && !holds(each, child));
    if (kept.length !== 1) return;
    const view = { resolveRegistered: false, textProps: [] };
    return { context, plan: { ...plan, direct: undefined, units: [{ ...whole, at: kept }], view } };
  },
  name: 'cuts the whole client beside its slot',
};

/** The fragment of `roots` that holds every site, the innermost; none where none does. */
function sitesFragment(roots: readonly Node[], context: LegalityContext): Node | undefined {
  const sites = context.sides.sites.map((site) => site.element);
  let fragment: Node | undefined;
  const pending = [...roots];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isJsxFragment(node) && sites.every((site) => holds(node, site))) fragment = node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return sites.length === 0 ? undefined : fragment;
}

const SITES_LOOSE: Mutation = {
  check: 'flight',
  inputs: ['direct-state-inputs/site'],
  mutate: (plan, context) => {
    const root = returnedRoot(context.component);
    const [whole] = plan.units;
    if (root === undefined || whole?.exported === undefined || plan.view !== undefined) return;
    const fragment = sitesFragment([root], context);
    if (fragment === undefined || !isJsxFragment(fragment)) return;
    const view = { resolveRegistered: false, textProps: [] };
    const unit = { ...whole, at: fragment.children, exported: { ...whole.exported, padding: 0 } };
    return { context, plan: { ...plan, direct: undefined, units: [unit], view } };
  },
  name: 'runs the sites in a fragment’s children',
};

/**
 * The host registers the whole client with the states map alone, though the client is handed the
 * part and reads props, which no shape of today's registers so.
 */
const REGISTERED_STATES: Mutation = {
  check: 'registration',
  inputs: ['client-subtree/echo', 'constant-placement/client', 'client-subtree/text-call'],
  mutate: (plan, context) => {
    if (plan.view !== undefined || plan.direct !== undefined) return;
    return { context, plan: { ...plan, direct: 'states' } };
  },
  name: 'registers the whole client with the states map alone',
};

/**
 * The host registers a client the view renders, handed the states map, with the map: the view
 * renders it, and today registers none of the component.
 */
const REGISTERED_VIEWED: Mutation = {
  check: 'registration',
  inputs: ['filtered-list/filtered', 'filtered-list/renamed', 'filtered-list/direct'],
  mutate: (plan, context) => {
    const handed = plan.units.some((unit) => unit.exported?.input.kind === 'states');
    if (!handed || plan.view === undefined || plan.direct !== undefined) return;
    return { context, plan: { ...plan, direct: 'states' } };
  },
  name: 'registers a client the view renders',
};

/** An input of the rows' own, `legality-rows/<name>`, of `source`. */
function rowInput(name: string, source: readonly string[]): CorpusInput {
  const test = 'reports what an element prop holds';
  return {
    file: `${name}.reactive.tsx`,
    name: `legality-rows/${name}`,
    planner: 'unread',
    source,
    suite: 'legality-rows',
    test,
  };
}

/** A counter beside a span whose attribute holds an element of a `ref` written in place. */
const ATTRIBUTE_REF = rowInput('attribute-ref', [
  "import { useState } from 'react';",
  'export default function Measured() {',
  '  const [count, setCount] = useState(0);',
  "  return <section><span children={<i ref={(node) => { if (node) node.title = 'seen'; }} />} /><button onClick={() => setCount(count + 1)}>{count}</button></section>;",
  '}',
]);

/** A counter beside a field whose `ref` is a constant, of a function made at each render. */
const HELD_REF = rowInput('held-ref', [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export default function Focused() {',
  '  const [count, setCount] = useReactiveState(0);',
  '  const focus = (node: HTMLInputElement | null) => { node?.focus(); };',
  '  return <section><input ref={focus} /><button onClick={() => setCount(count + 1)}>{count}</button></section>;',
  '}',
]);

/** A draft's field beside a paragraph of a widget of none. */
const KEPT_WIDGET = rowInput('kept-widget', [
  "import { useState } from 'react';",
  "import { TextInput } from '@/ui';",
  'export default function Note() {',
  "  const [draft, setDraft] = useState('');",
  '  return <section><textarea value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /><p><TextInput aria-label="Search" /></p></section>;',
  '}',
]);

/** A draft's field, whose `ref` calls a hook in the JSX itself, before a fixed slot. */
const INLINE_EFFECT = rowInput('inline-effect', [
  "import { useRef, useState } from 'react';",
  "import Commands from '@/components/todo-commands.reactive';",
  'export default function Draft() {',
  "  const [draft, setDraft] = useState('');",
  '  return <section><textarea ref={useRef<HTMLTextAreaElement>(null)} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /><Commands projectId="p" id="fixed" /></section>;',
  '}',
]);

/**
 * The inputs of the rows' own, beside the corpus, which mutations are made of: compiled in an
 * application of their own, their plans of today checked as the corpus's are, counted in no variant.
 */
export const ROWS: readonly CorpusInput[] = [ATTRIBUTE_REF, HELD_REF, INLINE_EFFECT, KEPT_WIDGET];

/** Whether `reads` holds one of `statements`. */
function readsAny(reads: ReadonlySet<Node>, statements: ReadonlySet<Node | undefined>): boolean {
  for (const read of reads) if (statements.has(read)) return true;
  return false;
}

/** How a unit takes an element prop: as made, or lazily. */
type Taken = Unit['elements'][number]['lazy'];

/**
 * `plan` with a private unit of the root standing for the run of its parent's children from `made`
 * to the element beside it that reads a browser statement, which runs the statements that element
 * reads, and is handed `made`, taken as `taken` says; none where no element beside it reads one.
 */
function handing(
  plan: BoundaryPlan,
  context: LegalityContext,
  made: Node,
  taken: Taken,
): Checked | undefined {
  const { parent } = made;
  if (!isJsxElement(parent) && !isJsxFragment(parent)) return;
  const statements = new Set<Node | undefined>(
    [...plan.owner.keys()].map((statement) => statementNode(statement)),
  );
  const siblings: readonly JsxChild[] = parent.children;
  const at = siblings.indexOf(made as JsxChild);
  if (at === -1) return;
  const reader = siblings.findIndex(
    (each, index) =>
      index !== at && mountedHost(each) && readsAny(readBy(each, context), statements),
  );
  const reading = siblings[reader];
  if (reading === undefined) return;
  const prop = {
    lazy: taken,
    local: 'made',
    prop: taken === undefined ? 'children' : 'renderMade',
  };
  const added = withUnit(plan, {
    at: siblings.slice(Math.min(at, reader), Math.max(at, reader) + 1),
    elements: [{ ...prop, run: [made as JsxChild] }],
    exported: undefined,
    fragments: [],
    name: 'Mutated',
    parent: 0,
  });
  const read = readBy(reading, context);
  const moves = (statement: BrowserStatement): boolean =>
    read.has(statementNode(statement) ?? made);
  return { context, plan: moved(added, added.units.length - 1, moves) };
}

/**
 * Whether `node` is an element one of whose attributes holds a `ref` React calls again, in its
 * value.
 */
function refInAttribute(node: Node, { component }: LegalityContext): boolean {
  const opening = isJsxElement(node) ? node.openingElement : node;
  if (!isJsxOpeningElement(opening) && !isJsxSelfClosingElement(opening)) return false;
  const called = (each: Node): boolean => calledRef(component, each);
  return opening.attributes.properties.some(
    (attribute) => !called(attribute) && rendersAny(attribute, called),
  );
}

const REF_IN_ATTRIBUTE: Mutation = {
  check: 'inertness',
  inputs: [ATTRIBUTE_REF.name],
  mutate: (plan, context) => {
    const made = elementsOf(context).find(
      (node) => mountedHost(node) && refInAttribute(node, context),
    );
    return made && handing(plan, context, made, undefined);
  },
  name: 'hands a unit an element of a ref in an attribute',
};

const HELD_REF_SKIPPED: Mutation = {
  ...REF_SKIPPED,
  inputs: [HELD_REF.name],
  name: 'gives an element beside a ref a constant holds a unit',
};

const WIDGET_KEPT: Mutation = {
  check: 'inertness',
  inputs: [KEPT_WIDGET.name],
  mutate: (plan, context) => {
    const made = elementsOf(context).find(
      (node) =>
        mountedHost(node) && rendersAny(node, (each) => each !== node && opaqueElement(each)),
    );
    const taken = { first: [], made: 'kept', memo: 'useKept' };
    return made && handing(plan, context, made, taken);
  },
  name: 'hands a unit a widget its memo keeps',
};

const SLOT_APART: Mutation = {
  check: 'effects',
  inputs: [INLINE_EFFECT.name],
  mutate: (plan, context) => {
    const root = returnedRoot(context.component);
    const [whole] = plan.units;
    if (root === undefined || !isJsxElement(root) || whole?.exported === undefined) return;
    const field = root.children.find((node) => mountedHost(node));
    if (field === undefined || plan.view !== undefined) return;
    const unit = { ...whole, at: [field], exported: { ...whole.exported, padding: 0 } };
    const view = { resolveRegistered: false, textProps: [] };
    return { context, plan: { ...plan, direct: undefined, units: [unit], view } };
  },
  name: 'mounts a slot in the view beside a hook its JSX calls',
};

export const MUTATIONS: readonly Mutation[] = [
  VIEW,
  OWNED_TWICE,
  OUTSIDE_PARENT,
  OUT_OF_SCOPE,
  SHIFTED,
  EFFECT_BELOW,
  SLOT_APART,
  UNRESOLVED,
  RESOLVED_NOWHERE,
  RESOLVED_APART,
  MADE_EAGER,
  RESOLVED_ABOVE_LAZY,
  FIELD_APART,
  SITES_APART,
  SLOTS_DROPPED,
  NOT_PACKAGED,
  NO_RUNTIME,
  PAST_BOUND,
  CLOCK_BELOW,
  REF_SKIPPED,
  COLUMNS_APART,
  TYPE_APART,
  SENT_BELOW,
  KEYED_SLOT,
  SITES_LOOSE,
  SCOPE_PARTED,
  ALIAS_ON_CONDITION,
  REF_IN_ATTRIBUTE,
  HELD_REF_SKIPPED,
  WIDGET_KEPT,
  REGISTERED_STATES,
  REGISTERED_VIEWED,
];
