import type { Comparison } from './boundary-comparison.ts';
import type { BoundaryDescription } from './boundary-description.ts';

/**
 * Edits of a description, for `compiler-boundaries-yardstick.test.ts` to hold the yardstick to: of
 * which units render which, a copy of a unit, every unit renamed; those that draw another boundary
 * (`EDITS`); and those whose boundary compares with the original's as each answer of
 * `compareBoundaries` says (`COMPARISONS`).
 */

/** Throws where `description` has no unit `name`: an edit of none would leave it as it is. */
function requireUnit(description: BoundaryDescription, name: string): void {
  if (description.units.some((each) => each.name === name)) return;
  throw new Error(`${description.component} has no unit ${name}.`);
}

/** `description` with the unit `name` changed by `change`. */
export function withUnit(
  description: BoundaryDescription,
  name: string,
  change: (unit: BoundaryDescription['units'][number]) => BoundaryDescription['units'][number],
): BoundaryDescription {
  requireUnit(description, name);
  const units = description.units.map((each) => (each.name === name ? change(each) : each));
  return { ...description, units };
}

/** `description` with the units `renders` names rendering those it lists, by name. */
export function rendering(
  description: BoundaryDescription,
  renders: Readonly<Record<string, readonly string[]>>,
): BoundaryDescription {
  for (const name of Object.keys(renders)) requireUnit(description, name);
  const units = description.units.map((each) => {
    const rendered = renders[each.name];
    return rendered === undefined ? each : { ...each, renders: rendered };
  });
  return { ...description, units };
}

/**
 * `description` with a copy of its unit `of`, named `name`, rendering none, beside it: the states
 * the unit declares declared again by the copy, each after the copy's name (`open$Child`).
 */
export function withCopy(
  description: BoundaryDescription,
  of: string,
  name: string,
): BoundaryDescription {
  const unit = description.units.find((each) => each.name === of);
  if (unit === undefined) throw new Error(`${description.component} has no unit ${of}.`);
  const anew = (states: readonly string[]) => states.map((state) => `${state}$${name}`);
  const copy = { ...unit, locals: anew(unit.locals), name, natives: anew(unit.natives) };
  return { ...description, units: [...description.units, { ...copy, renders: [] }] };
}

/** `description` with each unit renamed wherever it is named, and its units in reverse order. */
export function renamedCopy(description: BoundaryDescription): BoundaryDescription {
  const names = new Map(description.units.map((each, at) => [each.name, `Renamed${String(at)}`]));
  const renamed = (name: string): string => names.get(name) ?? name;
  const units = description.units.map((each) => {
    const renders = each.renders.map((name) => renamed(name));
    return { ...each, name: renamed(each.name), renders };
  });
  const { view } = description;
  const clients = view?.clients.map((each) => {
    const unit = renamed(each.unit);
    return { ...each, unit };
  });
  return {
    ...description,
    units: units.toReversed(),
    view: view && clients && { ...view, clients },
  };
}

/**
 * Small edits of a real description, each another boundary: a read-only item, whose private units
 * render its heading (`ClientRegion`) and its paragraph's values (`ClientRegion$2`).
 */
export const EDITS: readonly {
  readonly what: string;
  readonly edit: (description: BoundaryDescription) => BoundaryDescription;
}[] = [
  {
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const { view } = description;
      const moved = withUnit(description, 'ClientRegion$2', (each) => {
        const elements = [...each.elements, 'p'];
        return { ...each, elements };
      });
      return {
        ...moved,
        view: view && { ...view, elements: view.elements.filter((tag) => tag !== 'p') },
      };
    },
    what: 'an element moved across the boundary',
  },
  {
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const unsubscribed = withUnit(description, 'ClientRegion', (each) => {
        const subscribes: readonly string[] = [];
        return { ...each, subscribes };
      });
      return withUnit(unsubscribed, 'ClientRegion$2', (each) => {
        const subscribes = [...each.subscribes, 'title'];
        return { ...each, subscribes };
      });
    },
    what: 'a state another unit subscribes to',
  },
  {
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const { view } = description;
      const clients = view?.clients.map((each) => {
        const given = { ...each.given, props: ['id'] };
        return { ...each, given };
      });
      return { ...description, view: view && clients && { ...view, clients } };
    },
    what: 'a prop added to what crosses',
  },
  {
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const { view } = description;
      const clients = view?.clients.map((each) => {
        const unit = 'ClientRegion';
        return { ...each, unit };
      });
      return { ...description, view: view && clients && { ...view, clients } };
    },
    what: 'another unit the view names its client',
  },
  {
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const heading = ['ClientRegion'];
      return rendering(description, {
        ClientRegion: ['ClientRegion$2'],
        TodoReadOnly: heading,
      });
    },
    what: 'a unit rendered by another',
  },
];

/** `description` with the state of React's own `state` declared by the panel in place of `from`. */
function raised(
  description: BoundaryDescription,
  state: string,
  from: string,
): BoundaryDescription {
  const taken = withUnit(description, from, (each) => {
    const natives = each.natives.filter((name) => name !== state);
    return { ...each, natives };
  });
  return withUnit(taken, 'Panel', (each) => ({ ...each, natives: [...each.natives, state] }));
}

/** `description` with the strong label written by the panel, out of the unit whose state it shows. */
function labelMoved(description: BoundaryDescription): BoundaryDescription {
  const taken = withUnit(description, 'ClientRegion', (each) => {
    const elements = each.elements.filter((tag) => tag !== 'strong');
    return { ...each, elements };
  });
  return withUnit(taken, 'Panel', (each) => ({ ...each, elements: [...each.elements, 'strong'] }));
}

/**
 * Edits of a real description — a panel's two private units, each declaring a state of React's own
 * (`client-regions`) — each with how the boundary it draws compares with the original's.
 */
export const COMPARISONS: readonly {
  readonly what: string;
  readonly answer: Comparison;
  readonly edit: (description: BoundaryDescription) => BoundaryDescription;
}[] = [
  {
    answer: 'identical',
    edit: (description: BoundaryDescription): BoundaryDescription => structuredClone(description),
    what: 'a copy',
  },
  {
    answer: 'same',
    edit: (description: BoundaryDescription): BoundaryDescription => {
      const shown = withUnit(description, 'ClientRegion', (each) => {
        const natives = ['shown'];
        return { ...each, natives };
      });
      return renamedCopy(shown);
    },
    what: 'its units and a state renamed',
  },
  {
    answer: 'equal',
    edit: (description: BoundaryDescription): BoundaryDescription => {
      return withUnit(description, 'ClientRegion', (each) => {
        const elements = each.elements.map((tag) => (tag === 'strong' ? 'em' : tag));
        return { ...each, elements };
      });
    },
    what: 'an element of another tag',
  },
  {
    answer: 'better',
    edit: (description: BoundaryDescription): BoundaryDescription => labelMoved(description),
    what: 'an element its state renders again no more',
  },
  {
    answer: 'worse',
    edit: (description: BoundaryDescription): BoundaryDescription =>
      raised(description, 'open', 'ClientRegion'),
    what: 'a state declared by the parent',
  },
  {
    answer: 'mixed',
    edit: (description: BoundaryDescription): BoundaryDescription =>
      raised(labelMoved(description), 'pinned', 'ClientRegion$2'),
    what: 'an element out, a state up',
  },
];
