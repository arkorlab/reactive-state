import { type JsxChild, type VariableStatement, isVariableStatement } from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import { type BrowserStatement, statementNode, type Unit } from './boundary-plan.ts';
import type { ControlledFields } from './controlled-fields.ts';
import type { EditorFields } from './editor-fields.ts';
import {
  controlledFieldsNames,
  disclosureName,
  editorFieldsName,
  headingNames,
} from './emit-client-jsx.ts';
import { madeFirst, SUFFIX_PROP, type WrittenFieldForm } from './emit-publication-fields.ts';
import type { FilteredList } from './filtered-list.ts';
import type { LocalDisclosure } from './local-disclosure.ts';
import type { ReadOnlyHeading } from './read-only-heading.ts';
import type { ReadOnlyTail } from './read-only-tail.ts';
import type { Sides } from './sides.ts';

/**
 * The private children today's plans write inside a client — a heading and its paragraphs, a local
 * disclosure and its counter, a filtered list's controls, a field form's fields, a row's read-only
 * tail, and the fields of a whole client — added to a plan as `boundary-plan-adapters.ts` writes
 * it: each a unit its parent renders, with the statements it runs and the inputs its parent
 * resolves for it.
 */

/** A plan as an adapter writes it: its units so far, and the unit that runs each statement. */
export interface Draft {
  readonly component: Component;
  readonly sides: Sides;
  readonly units: Unit[];
  /** Each browser statement, the first unit's until another claims it. */
  readonly owner: Map<BrowserStatement, number>;
  readonly resolver: Map<OwnedState, number>;
}

/** What a private unit is, which the first unit renders: with no element props of none said. */
type Child = Partial<Pick<Unit, 'elements'>> & Pick<Unit, 'at' | 'name'>;

/** Adds the unit `child` stands for, and answers its id. */
function added(draft: Draft, child: Child): number {
  const id = draft.units.length;
  draft.units.push({
    elements: [],
    exported: undefined,
    fragments: [],
    id,
    parent: 0,
    ...child,
  });
  return id;
}

/** Has `unit` run each browser statement `claims` answers yes of, by the node it stands at. */
export function claimed(
  draft: Draft,
  unit: number,
  claims: (node: VariableStatement) => boolean,
): void {
  for (const statement of draft.owner.keys()) {
    const node = statementNode(statement);
    if (node !== undefined && isVariableStatement(node) && claims(node))
      draft.owner.set(statement, unit);
  }
}

/** Has `unit` subscribe to `state`, whose input the first unit resolves. */
function subscribed(draft: Draft, unit: number, state: OwnedState | undefined): void {
  if (state === undefined) return;
  draft.owner.set(state, unit);
  // Native useState reads its initial value from the states map in the owning unit.
  if (draft.sides.subscriptions.has(state)) draft.resolver.set(state, 0);
}

/** The state of `key`, as a record of today's names a state it moves. */
function keyed(draft: Draft, key: string): OwnedState | undefined {
  return draft.sides.evaluated.find((each) => each.key === key)?.state;
}

/** A heading and each paragraph beside it, which subscribe to the inputs the first unit resolves. */
export function headingUnits(draft: Draft, heading: ReadOnlyHeading): void {
  const named = headingNames(draft.component, heading);
  subscribed(draft, added(draft, { at: [heading.element], name: named.name }), heading.state);
  for (const { name, paragraph } of named.paragraphs) {
    const unit = added(draft, { at: [paragraph.element], name });
    for (const key of paragraph.fields) subscribed(draft, unit, keyed(draft, key));
  }
}

/**
 * A disclosure of `children`, its button through its panel, which runs the state it shows by, and
 * the counter before or after it, which subscribes to the input the first unit resolves.
 */
export function disclosureUnits(
  draft: Draft,
  children: readonly JsxChild[],
  disclosure: LocalDisclosure,
): void {
  const start = children.indexOf(disclosure.button);
  const end = children.indexOf(disclosure.panel) + 1;
  const { counter } = disclosure;
  if (counter !== undefined) {
    const at = counter.before ? children.slice(0, start) : children.slice(end);
    subscribed(draft, added(draft, { at, name: counter.name }), counter.state);
  }
  const unit = added(draft, {
    at: children.slice(start, end),
    name: disclosureName(draft.component),
  });
  claimed(draft, unit, (node) => node === disclosure.statement);
}

/**
 * The controls of a filtered list, which render all of `children` and run the statements the list
 * names by their positions: the first unit holds the rows they are handed.
 */
export function filterUnits(draft: Draft, children: readonly JsxChild[], list: FilteredList): void {
  const unit = added(draft, { at: children, name: list.name });
  claimed(draft, unit, (node) => list.childStatements.has(node.pos));
}

/**
 * The fields of a field form, which render all of `children` and run every statement: the suffix
 * after them, the first unit makes lazily, by the names the client writes it by.
 */
export function fieldFormUnits(
  draft: Draft,
  children: readonly JsxChild[],
  written: WrittenFieldForm,
): void {
  const { fieldForm, names } = written;
  const first = madeFirst(children, fieldForm.suffix, names.fresh);
  const lazy = { first, made: names.suffix, memo: names.memo };
  const suffix = { lazy, local: names.make, prop: SUFFIX_PROP, run: fieldForm.suffix };
  const unit = added(draft, { at: children, elements: [suffix], name: fieldForm.name });
  claimed(draft, unit, () => true);
}

/**
 * A row's read-only tail, the root's children between the positions the tail names: of the
 * subscriptions it moves, a summary of its own that subscribes to them; else a Fragment of the
 * first unit.
 */
export function tailUnits(draft: Draft, tail: ReadOnlyTail): void {
  const run = tail.root.children.filter(
    (child) => tail.start <= child.pos && child.end <= tail.end,
  );
  const { subscriptions } = tail;
  const [first] = draft.units;
  if (subscriptions === undefined) {
    if (first !== undefined) draft.units[0] = { ...first, fragments: [run] };
    return;
  }
  const unit = added(draft, { at: run, name: tail.name });
  for (const key of subscriptions) subscribed(draft, unit, keyed(draft, key));
}

/**
 * Controlled fields: the root's children, which run the draft and subscribe to the saved field's
 * input, with the heading the first unit makes.
 */
export function controlledFieldsUnits(draft: Draft, fields: ControlledFields): void {
  const { children, name } = controlledFieldsNames(draft.component);
  const heading = { lazy: undefined, local: children, prop: 'children', run: [fields.heading] };
  const unit = added(draft, { at: fields.root.children, elements: [heading], name });
  claimed(draft, unit, (node) => node === fields.draft);
  subscribed(draft, unit, fields.saved.state);
}

/**
 * An editor's fields: the root's children, which run every statement but the state the toggle
 * shows by, with the toggle and the detail the first unit makes — which they hold by the props'
 * own names, as members of what they are handed (`part.toggle`).
 */
export function editorFieldsUnits(draft: Draft, fields: EditorFields): void {
  const { detail, local, toggle } = fields;
  const elements = [
    { lazy: undefined, local: 'toggle', prop: 'toggle', run: [toggle] },
    { lazy: undefined, local: 'detail', prop: 'detail', run: [detail] },
  ];
  const name = editorFieldsName(draft.component);
  const unit = added(draft, { at: fields.root.children, elements, name });
  claimed(draft, unit, (node) => node !== local);
}
