import type { OwnedState } from './analyze.ts';
import {
  type BoundaryPlan,
  type Handed,
  handedTo,
  type PlanContext,
  type Unit,
  unitIndex,
  unitOf,
} from './boundary-plan.ts';
import { slotChild } from './client-subtree.ts';
import { ELEMENT } from './emit-client-jsx.ts';
import { controlParameter, named, STATES_MAP } from './emit-client-parameters.ts';
import { LAZY_ELEMENTS } from './emit-publication-fields.ts';
import { STATES_ATTRIBUTE } from './emit-view.ts';
import type { Printing } from './print-boundary-units.ts';
import type { Sides } from './sides.ts';
import { spelledIn } from './spelled-in.ts';
import { literal, unusedName } from './splice.ts';

/**
 * What a private unit is handed beside its elements, as its parameter holds it (`handedTo`): one
 * object — `part`, of a unit handed the states map, which reads its states off it as the root reads
 * its own (`stateOf(part, …)`); else `inputs` — of a member for each thing handed: the states map
 * as `states`, each state's value and input by its place (`value0`, `input0`), and each element by
 * its own prop. Its code binds each value by the state's name, subscribes to each input where the
 * state is declared, and renders each element where it stood, read off the object. A unit handed
 * elements alone takes them destructured, by the names the plan holds them by
 * (`elementsParameter`); so does a unit that takes an element lazily, beside the states map where
 * it is handed it (`lazyParameter`).
 */

/** A member of a unit's parameter: the prop its parent hands it as, its type, and what it is. */
export interface Member {
  readonly prop: string;
  readonly type: string;
  readonly handed: Handed;
}

/** A unit's parameter, by the name it holds it by. */
export interface Holder {
  readonly name: string;
  readonly members: readonly Member[];
}

/** The order of a parameter's members, by what each is. */
const ORDER: readonly Handed['kind'][] = ['states', 'value', 'input', 'element'];

/** The key of `state`, of a state the authority evaluates: none of another. */
function keyOf(sides: Sides, state: OwnedState): string | undefined {
  return sides.evaluated.find((each) => each.state === state)?.key;
}

/** The member of a state's value or input `handed`, at its place among those of its kind. */
function placed(
  printing: Printing,
  handed: Extract<Handed, { readonly kind: 'input' | 'value' }>,
  place: number,
): Member | undefined {
  const key = keyOf(printing.input.sides, handed.state);
  if (key === undefined) return undefined;
  const value = `States[${literal(key)}]`;
  return {
    handed,
    // By its place, as a state's own name may be `key`, `ref` or `children`.
    prop: `${handed.kind}${String(place)}`,
    type: handed.kind === 'value' ? value : `StateInput<${value}>`,
  };
}

/** The member `handed` is, at its place among those of its kind: none of a state of no key. */
function memberOf(printing: Printing, handed: Handed, place: number): Member | undefined {
  switch (handed.kind) {
    case 'states': {
      return { handed, prop: 'states', type: STATES_MAP };
    }
    case 'element': {
      // An element made lazily is taken beside the object (`lazyParameter`).
      return handed.prop.lazy === undefined
        ? { handed, prop: handed.prop.prop, type: ELEMENT }
        : undefined;
    }
    case 'input':
    case 'value': {
      return placed(printing, handed, place);
    }
    case 'part':
    case 'public': {
      return undefined;
    }
  }
}

/** The members of what `handed` holds, each kind in its order. */
function membersOf(printing: Printing, handed: readonly Handed[]): readonly Member[] {
  return ORDER.flatMap((kind) => {
    const kept = handed.filter((one) => one.kind === kind);
    return kept.flatMap((each, place) => memberOf(printing, each, place) ?? []);
  });
}

/** What `unit` is handed (`handedTo`). */
function handedOf(printing: Printing, unit: Unit): readonly Handed[] {
  const { component, sides } = printing.input;
  return handedTo(printing.plan, unit, { component, sides });
}

/** Whether `unit` takes an element its parent makes lazily. */
export function takesLazily(unit: Unit): boolean {
  return unit.elements.some((prop) => prop.lazy !== undefined);
}

/**
 * Whether a parameter holds each thing `unit` of `plan` is handed: none holds the part, or a value
 * or an input of a state the authority does not evaluate; and, of a unit that takes an element
 * lazily, none holds more than elements, or than the states map beside elements made lazily
 * (`lazyParameter`).
 */
function holdsAll(plan: BoundaryPlan, context: PlanContext, unit: Unit): boolean {
  const handed = handedTo(plan, unit, context);
  const lazily = takesLazily(unit);
  const states = handed.some((each) => each.kind === 'states');
  return handed.every((each) => {
    // States[key] describes the server seed. An explicit React type can widen the value
    // after an edit and can name locals unavailable in a child's signature.
    if (each.kind === 'value' && context.sides.initials.get(each.state)?.valueType === 'owner')
      return false;
    if (each.kind === 'input' || each.kind === 'value') {
      return !lazily && keyOf(context.sides, each.state) !== undefined;
    }
    if (each.kind === 'element') return !lazily || !states || each.prop.lazy !== undefined;
    return each.kind !== 'part';
  });
}

/** What of a plan the printer prints none of: the unit it is of, none of the view's, and why. */
export interface Unprinted {
  readonly unit: number | undefined;
  readonly reason: string;
}

/**
 * What of `plan`, read with `context`, the printer prints none of (`print-boundary.ts`): an
 * exported unit handed more than its input; a private unit handed what no parameter holds
 * (`holdsAll`); a slot the view renders — of no unit's code — that stands at no JSX child of its
 * own (`slotChild`). None of a plan it prints.
 */
export function unprintedOf(plan: BoundaryPlan, context: PlanContext): readonly Unprinted[] {
  const found: Unprinted[] = [];
  for (const unit of plan.units) {
    if (unit.exported !== undefined) {
      const handed = handedTo(plan, unit, context);
      if (handed.some((each) => each.kind !== 'public')) {
        found.push({ reason: 'is exported, and handed more than its input', unit: unit.id });
      }
    } else if (!holdsAll(plan, context, unit)) {
      found.push({ reason: 'is handed what no parameter of a unit holds', unit: unit.id });
    }
  }
  if (plan.view !== undefined) {
    const index = unitIndex(plan);
    for (const slot of context.sides.slots) {
      const own = unitOf(plan, index, slot.unit, context.component) !== undefined;
      if (!own && slotChild(slot) === undefined) {
        found.push({
          reason: `renders the slot ${slot.name} at no child of its own`,
          unit: undefined,
        });
      }
    }
  }
  return found;
}

/**
 * `unit`'s parameter, of a private unit handed more than elements, each a member a parameter
 * holds (`holdsAll`); none of one handed elements alone, or nothing.
 */
export function holderOf(printing: Printing, unit: Unit): Holder | undefined {
  const { component } = printing.input;
  const handed = handedOf(printing, unit);
  if (handed.every((each) => each.kind === 'element' || each.kind === 'public')) return undefined;
  const members = membersOf(printing, handed);
  const spelled = spelledIn(component.declaration, new Set());
  const name = handed.some((each) => each.kind === 'states')
    ? 'part'
    : unusedName('inputs', (candidate) => spelled.has(candidate));
  return { members, name };
}

/** The type of what `holder` holds: `{ readonly input0: …; readonly children: … }`. */
function holderType(holder: Holder): string {
  const types = holder.members.map(({ prop, type }) => `readonly ${prop}: ${type}`);
  return `{ ${types.join('; ')} }`;
}

/** The signature of a unit of `holder`, before its body: `function Name(inputs: { … }) {`. */
export function heldSignature(unit: Unit, holder: Holder): string {
  return `function ${unit.name}(${holder.name}: ${holderType(holder)}) {`;
}

/**
 * The parameter of a unit that takes an element lazily, destructured (`holdsAll`): its holder of
 * the states map, where it has one, as `part` — its parent hands its own part, which holds it
 * (`PART_ATTRIBUTE`) — and each element by the name it holds it by, one made lazily typed as the
 * function that makes it.
 */
export function lazyParameter(unit: Unit, holder: Holder | undefined): string {
  const held = holder && { key: holder.name, local: holder.name, type: holderType(holder) };
  const elements = unit.elements.map(({ lazy, local, prop }) => {
    const type = lazy === undefined ? ELEMENT : LAZY_ELEMENTS;
    return { key: prop, local, type };
  });
  return controlParameter(held === undefined ? elements : [held, ...elements]);
}

/** The line that binds each value `holder` holds by its state's name; none of none. */
export function valueLines(holder: Holder, indent: string): readonly string[] {
  const values = holder.members.flatMap(({ handed, prop }) =>
    handed.kind === 'value' ? [named(prop, handed.state.value.text)] : [],
  );
  return values.length === 0 ? [] : [`${indent}const { ${values.join(', ')} } = ${holder.name};`];
}

/** What `holder` holds its member `prop` by: `inputs.input0`. */
export function heldMember(holder: Holder, prop: string): string {
  return `${holder.name}.${prop}`;
}

/** What `holder` holds `state`'s input by: `inputs.input0`; none where it holds none of it. */
export function heldInput(holder: Holder | undefined, state: OwnedState): string | undefined {
  if (holder === undefined) return undefined;
  const member = holder.members.find(
    ({ handed }) => handed.kind === 'input' && handed.state === state,
  );
  return member && heldMember(holder, member.prop);
}

/**
 * The attribute a parent hands `member` by, beside the children it hands: each value by its
 * state's name, each input by what the parent holds it by (`inputOf`), and each element as its
 * value is written (`elementOf`).
 */
function attributeOf(
  member: Member,
  inputOf: (state: OwnedState) => string,
  elementOf: (member: Member) => string,
): string {
  const { handed, prop } = member;
  switch (handed.kind) {
    case 'states': {
      return STATES_ATTRIBUTE;
    }
    case 'value': {
      return ` ${prop}={${handed.state.value.text}}`;
    }
    case 'input': {
      return ` ${prop}={${inputOf(handed.state)}}`;
    }
    case 'element': {
      return prop === 'children' ? '' : ` ${prop}=${elementOf(member)}`;
    }
    case 'part':
    case 'public': {
      return '';
    }
  }
}

/** The attributes a parent hands a unit of `holder` beside its children (`attributeOf`). */
export function heldAttributes(
  holder: Holder,
  inputOf: (state: OwnedState) => string,
  elementOf: (member: Member) => string,
): string {
  return holder.members.map((member) => attributeOf(member, inputOf, elementOf)).join('');
}
