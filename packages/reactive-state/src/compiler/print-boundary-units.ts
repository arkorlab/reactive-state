import { isJsxExpression, type JsxChild, type Node, type ReturnStatement } from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  ownedState,
  positionsOf,
  type PublicInput,
  statementNode,
  type Unit,
  unitIndex,
  unitOf,
} from './boundary-plan.ts';
import { declaredState, propsLines, sitesLine, subscription } from './client-lines.ts';
import { bindingsOf } from './component-bindings.ts';
import { elementsParameter, runJsx, runsRewrite, unitCall } from './emit-client-jsx.ts';
import { type PublicShape, unitSignature } from './emit-client-parameters.ts';
import {
  type ClientInput,
  clientProps,
  clientPropsType,
  clientStatementLines,
  stateLine,
} from './emit-client.ts';
import {
  lazyAttribute,
  madeLines,
  madeNode,
  makerLines,
  PART_ATTRIBUTE,
} from './emit-publication-fields.ts';
import { memoFunctionLines } from './memo-directives.ts';
import {
  heldAttributes,
  heldInput,
  heldMember,
  heldSignature,
  type Holder,
  lazyParameter,
  takesLazily,
  valueLines,
} from './print-boundary-handed.ts';
import { type Rewrite, splicedFrom, textOf } from './splice.ts';

/**
 * The functions of a client's module, printed of a plan of its boundary (`print-boundary.ts`):
 * each unit a function component — its signature of what it is handed, the statements it runs in
 * the order the plan gives them, and its return: its run of the component's JSX, or the whole
 * return, with each unit it renders written as its call at the unit's run, and each element prop
 * it takes as the name it holds it by. An element prop made lazily, its parent declares as a
 * function before its return, and the unit calls it after its statements and the elements it makes
 * first, rendering each node made at its place (`emit-publication-fields.ts`).
 */

/** What a plan's units are printed with. */
export interface Printing {
  readonly plan: BoundaryPlan;
  /** The input its client is emitted with. */
  readonly input: ClientInput;
  readonly returned: ReturnStatement;
  /** The browser's code rewritten: slots, sites, registered updates, lowered states. */
  readonly rewrite: Rewrite;
  readonly indent: string;
  /** The browser statements, in the order a client writes them. */
  readonly statements: readonly BrowserStatement[];
  /** The slots the view renders, those of no unit's code: each by the JSX child it stands at. */
  readonly viewSlots: readonly ViewSlot[];
  /** What each private unit's parameter holds, of each handed more than elements. */
  readonly holders: ReadonlyMap<Unit, Holder>;
}

/** What a unit's parameter holds: none of a unit handed elements alone, or nothing. */
type Held = Holder | undefined;

/** An element prop a unit takes. */
type ElementProp = Unit['elements'][number];

/** A slot the view renders, by the JSX child it stands at. */
export interface ViewSlot {
  readonly child: JsxChild;
  readonly name: string;
}

/** `input`, as a subtree's fields name what the view or the host hands a unit. */
export function publicShape(printing: Printing, input: PublicInput): PublicShape {
  const { plan } = printing;
  const textProps = plan.view?.textProps ?? [];
  switch (input.kind) {
    case 'none':
    case 'states':
    case 'props-and-states': {
      return { input: input.kind, textProps };
    }
    case 'scalars': {
      const projection = {
        retained: input.props,
        states: input.states,
        typeOnly: plan.lowering.typeOnly,
      };
      return { projection, textProps };
    }
    case 'part': {
      // The props the view shows as text and hands the client none of: those the part is without.
      const without = new Set(input.withoutProps);
      const moved = textProps.map((prop) => ({ ...prop, viewOnly: without.has(prop.name) }));
      return { slots: input.emptySlots ? printing.viewSlots : [], textProps: moved };
    }
  }
}

/** Whether `names`, a unit's exports, are its default alone, which it is declared as. */
export function defaultAlone(names: readonly string[]): boolean {
  return names.length === 1 && names[0] === 'default';
}

/** Whether a slot of the client's is in a unit's code, which reads it of the part (`slotOf`). */
export function readsSlots(printing: Printing): boolean {
  return printing.viewSlots.length < printing.input.sides.slots.length;
}

/** Whether code of `unit`'s own reads `prop`: a statement it runs, its JSX, an element it makes. */
function readsProp(printing: Printing, unit: Unit, prop: Component['props'][number]): boolean {
  const { input, plan } = printing;
  const index = unitIndex(plan);
  const reads = bindingsOf(input.component).reads.get(prop.element) ?? [];
  return [...reads].some((read) => unitOf(plan, index, read, input.component) === unit.id);
}

/**
 * The props an exported `unit`, handed `input`, reads of what it is handed: none of nothing; of a
 * plan of one exported unit, each the client keeps (`clientProps`) but those the view alone shows,
 * though the part it is handed carries them; of more, each its own code reads.
 */
export function unitProps(printing: Printing, unit: Unit, input: PublicInput): Component['props'] {
  if (input.kind === 'none') return [];
  const textProps = printing.plan.view?.textProps ?? [];
  const read = clientProps(printing.input, { ...publicShape(printing, input), textProps });
  const exported = printing.plan.units.filter((each) => each.exported !== undefined);
  return exported.length > 1 ? read.filter((prop) => readsProp(printing, unit, prop)) : read;
}

/** The lines a unit opens with, of what the view or the host hands it. */
function publicOpening(printing: Printing, unit: Unit, input: PublicInput): readonly string[] {
  const { indent, plan } = printing;
  const { component, sides } = printing.input;
  const shape = publicShape(printing, input);
  const read = unitProps(printing, unit, input);
  const readsPart =
    readsSlots(printing) || read.length > 0 || sides.evaluated.length > 0 || sides.sites.length > 0;
  const declaration = defaultAlone(unit.exported?.names ?? [])
    ? `export default function ${unit.name}`
    : `function ${unit.name}`;
  return [
    ...unitSignature(component, shape, { declaration, direct: plan.direct, indent, readsPart }),
    ...propsLines(
      read,
      clientPropsType(
        component,
        read.map((prop) => prop.name),
      ).text,
      indent,
      printing.input,
    ),
  ];
}

/** The lines a private unit opens with, of what it is handed (`holder`). */
function privateOpening(printing: Printing, unit: Unit, held: Held): readonly string[] {
  const { indent, input } = printing;
  const memo = memoFunctionLines(input.component, indent);
  if (takesLazily(unit)) return [`function ${unit.name}(${lazyParameter(unit, held)}) {`, ...memo];
  if (held === undefined) {
    return [`function ${unit.name}(${elementsParameter(unit.elements)}) {`, ...memo];
  }
  return [heldSignature(unit, held), ...memo, ...valueLines(held, indent)];
}

/**
 * The lines of `statement` in a unit of `held`, which runs it: of a state whose input an
 * ancestor resolved, a subscription to what the unit holds it by.
 */
function statementLines(printing: Printing, statement: BrowserStatement, held: Held) {
  const { indent, input, rewrite } = printing;
  const state = ownedState(statement);
  if (state?.kind === 'state') {
    const handed = heldInput(held, state);
    if (handed !== undefined) return [declaredState(state, input, subscription(handed))];
  }
  if (state !== undefined) return [stateLine(state, input, rewrite, false)];
  const node = statementNode(statement);
  return node === undefined ? [sitesLine(indent)] : clientStatementLines(node, input, rewrite);
}

/**
 * The lines of the statements `unit` runs, in the order a client writes them, and of each input it
 * resolves for a unit below it, where its state is declared.
 */
function ownLines(printing: Printing, unit: Unit, held: Held): readonly string[] {
  const { input, plan, rewrite } = printing;
  return printing.statements.flatMap((statement) => {
    if (plan.owner.get(statement) === unit.id) return statementLines(printing, statement, held);
    const state = ownedState(statement);
    return state !== undefined && plan.resolver.get(state) === unit.id
      ? [stateLine(state, input, rewrite, true)]
      : [];
  });
}

/** The text of `run`, as its parent writes it where it hands it: each node as written. */
function runText(printing: Printing, run: readonly JsxChild[]): string {
  const { input, rewrite } = printing;
  return run.map((node) => textOf(node, input.component.sourceFile, rewrite)).join('');
}

/** The text of `run` as an attribute's value: an expression as written, else in braces. */
function attributeText(printing: Printing, run: readonly JsxChild[]): string {
  const [only] = run;
  const text = runText(printing, run);
  return only !== undefined && run.length === 1 && isJsxExpression(only) ? text : `{${text}}`;
}

/** What `parent` hands a unit below it as `state`'s input: the input it resolved, or holds. */
function inputIn(printing: Printing, parent: Unit, state: OwnedState): string {
  const held =
    printing.plan.resolver.get(state) === parent.id ? undefined : printing.holders.get(parent);
  return heldInput(held, state) ?? (state.kind === 'state' ? state.value.text : '');
}

/**
 * The attribute a parent hands `prop` by, of a unit that takes it destructured: of one made lazily,
 * the function, by the name both hold it by; none of children, which it hands as the call's own.
 */
function elementAttribute(printing: Printing, prop: ElementProp): string {
  if (prop.lazy !== undefined) return lazyAttribute(prop.prop, prop.local);
  return prop.prop === 'children' ? '' : ` ${prop.prop}=${attributeText(printing, prop.run)}`;
}

/**
 * The attributes `parent` hands `unit` by: of what its parameter holds; else of each element it
 * takes destructured, after the part of a unit that takes an element lazily beside the states map.
 */
function attributesOf(printing: Printing, parent: Unit, unit: Unit): string {
  const held = printing.holders.get(unit);
  if (held !== undefined && !takesLazily(unit)) {
    return heldAttributes(
      held,
      (state) => inputIn(printing, parent, state),
      ({ handed }) => (handed.kind === 'element' ? attributeText(printing, handed.prop.run) : ''),
    );
  }
  const part = held === undefined ? '' : PART_ATTRIBUTE;
  return part + unit.elements.map((prop) => elementAttribute(printing, prop)).join('');
}

/** Where `parent` renders `unit`: its call, handed what it takes. */
function callOf(printing: Printing, parent: Unit, unit: Unit): string {
  const children = unit.elements.find(
    ({ lazy, prop }) => prop === 'children' && lazy === undefined,
  );
  const attributes = attributesOf(printing, parent, unit);
  return unitCall(unit.name, attributes, children && runText(printing, children.run));
}

/**
 * Where `unit` renders an element prop it takes: the name it holds it by, at its run; of one made
 * lazily, each node made, at its own place.
 */
function elementRuns(prop: ElementProp, held: Held) {
  const { lazy, run } = prop;
  if (lazy !== undefined) {
    return run.map((node, index) => ({ call: madeNode(lazy.made, index), children: [node] }));
  }
  const local = held === undefined ? prop.local : heldMember(held, prop.prop);
  return [{ call: `{${local}}`, children: run }];
}

/**
 * The rewrite of `unit`'s code: each unit it renders as its call, each element it is handed by
 * what it holds it by, and each run it renders as a Fragment of its own as one.
 */
function unitRewrite(printing: Printing, unit: Unit, held: Held): Rewrite {
  const { input, plan, rewrite } = printing;
  const { sourceFile } = input.component;
  const own = [
    ...unit.elements.flatMap((prop) => elementRuns(prop, held)),
    ...unit.fragments.map((run) => ({ call: runJsx(run, sourceFile, rewrite), children: run })),
  ];
  const runs = plan.units.flatMap((child) => {
    if (child.parent !== unit.id) return [];
    const call = callOf(printing, unit, child);
    return positionsOf(child).map((children) => ({ call, children }));
  });
  return runsRewrite(runs, sourceFile, runsRewrite(own, sourceFile, rewrite));
}

/** `rewrite`, with each element `unit` makes first, before a lazy element prop, as its name. */
function firstRewrite(printing: Printing, unit: Unit, rewrite: Rewrite): Rewrite {
  const { sourceFile } = printing.input.component;
  const first = unit.elements.flatMap(({ lazy }) => lazy?.first ?? []);
  const runs = first.map(({ local, node }) => ({ call: `{${local}}`, children: [node] }));
  return runs.length === 0 ? rewrite : runsRewrite(runs, sourceFile, rewrite);
}

/**
 * The lines `unit` writes after its statements of each element prop it takes lazily: the elements
 * it makes first, and the call of the function that makes the prop's nodes (`madeLines`).
 */
function madeLinesOf(printing: Printing, unit: Unit, held: Held): readonly string[] {
  const { indent, input } = printing;
  const { sourceFile } = input.component;
  const rewrite = unitRewrite(printing, unit, held);
  const text = (node: JsxChild): string => textOf(node, sourceFile, rewrite);
  return unit.elements.flatMap(({ lazy, local }) => {
    if (lazy === undefined) return [];
    const first = lazy.first.map((each) => ({ local: each.local, text: text(each.node) }));
    return madeLines(first, { make: local, memo: lazy.memo, suffix: lazy.made }, indent);
  });
}

/**
 * The lines `unit` declares, before its return, the function of each element prop a unit it renders
 * takes lazily by, which makes its run's nodes (`makerLines`).
 */
function makerLinesOf(printing: Printing, unit: Unit): readonly string[] {
  const { indent, input, plan, rewrite } = printing;
  return plan.units.flatMap((child) => {
    if (child.parent !== unit.id) return [];
    return child.elements.flatMap(({ lazy, local, run }) => {
      if (lazy === undefined) return [];
      const nodes = run.map((node) => textOf(node, input.component.sourceFile, rewrite));
      return makerLines(local, nodes, indent);
    });
  });
}

/** Whether `a` and `b` are one run. */
function sameRun(a: readonly JsxChild[], b: Unit['at']): boolean {
  return b !== 'return' && a.length === b.length && a.every((node, at) => node === b[at]);
}

/**
 * What `unit` returns: its run, or the whole return, of its rewrite — of a run that is wholly a
 * unit's it renders, that unit's call.
 */
function returnLine(printing: Printing, unit: Unit, held: Held): string {
  const { indent, input, plan } = printing;
  const { component } = input;
  const rewrite = firstRewrite(printing, unit, unitRewrite(printing, unit, held));
  const { at } = unit;
  const { render, sourceFile } = component;
  if (at === 'return' || unit.flow) {
    const moved: ReadonlySet<Node> | undefined = plan.view?.display?.statements;
    const choose: Rewrite = (node) => {
      if (moved?.has(node) === true) return '';
      const run = unit.flow?.get(node);
      return run ? runJsx(run, sourceFile, rewrite) : rewrite(node);
    };
    return (render?.statements ?? [])
      .filter((statement) => moved?.has(statement) !== true)
      .map((statement) => splicedFrom(statement, statement.pos, sourceFile, choose))
      .join('')
      .replace(/^\n(?=\n)/u, '');
  }
  const whole = plan.units.find((child) => child.parent === unit.id && sameRun(at, child.at));
  const returns = whole ? callOf(printing, unit, whole) : runJsx(at, component.sourceFile, rewrite);
  return `${indent}return ${returns};`;
}

/** The lines of `unit`'s function, to the blank line after it. */
export function unitLines(printing: Printing, unit: Unit): readonly string[] {
  const { exported } = unit;
  const held = printing.holders.get(unit);
  return [
    ...(exported === undefined
      ? privateOpening(printing, unit, held)
      : publicOpening(printing, unit, exported.input)),
    ...ownLines(printing, unit, held),
    ...madeLinesOf(printing, unit, held),
    ...makerLinesOf(printing, unit),
    returnLine(printing, unit, held),
    '}',
    '',
  ];
}
