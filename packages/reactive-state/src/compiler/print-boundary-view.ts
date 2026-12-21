import type { BoundaryPlan, Unit } from './boundary-plan.ts';
import {
  CLIENT,
  clientElement,
  importedClients,
  padded,
  type Replacement,
  replacedText,
  viewInput,
  type ViewNames,
  type ViewText,
  viewText,
  viewReplacements,
} from './emit-view.ts';
import { childStart } from './jsx.ts';
import { type Printing, publicShape } from './print-boundary-units.ts';
import { literal, spliced } from './splice.ts';
import type { ViewDisplay } from './view-display.ts';

/**
 * A component's view, printed of a plan of its boundary (`print-boundary.ts`): the component's
 * return, with each unit the view renders written as its element where its run stood — handed
 * what the plan says, and the empty children after it its padding says — each slot of no unit's
 * code as the element the authority rendered, and each prop it shows as text in place
 * (`emit-view.ts`).
 */

/** The name the view renders `unit` by: the first it is exported by but `default`, else `CLIENT`. */
function renderedName(unit: Unit): string {
  return unit.exported?.names.find((name) => name !== 'default') ?? CLIENT;
}

/** What the view writes of each unit it renders, and the lines it declares before its return. */
interface Rendered {
  readonly replacements: Replacement[];
  /** In the order first asked for, each once, whatever units are handed what it names. */
  readonly declarations: Set<string>;
  readonly locals: Map<string, string>;
  /** Whether an element of a unit reads the part. */
  readsPart: boolean;
}

/** Has `rendered` write `unit` as its element where its run stood. */
function render(
  printing: Printing,
  unit: Unit,
  rendered: Rendered,
  binding: ViewNames['local'],
): void {
  const { component, sides } = printing.input;
  const { exported } = unit;
  if (exported === undefined || unit.at === 'return') return;
  const given = viewInput(component, publicShape(printing, exported.input), sides);
  for (const line of given.declarations) rendered.declarations.add(line);
  for (const [name, local] of given.locals) rendered.locals.set(name, local);
  rendered.readsPart ||= given.attributes !== '';
  const [first] = unit.at;
  const last = unit.at.at(-1);
  if (first === undefined || last === undefined) return;
  const element = clientElement(binding(renderedName(unit)), given.attributes);
  rendered.replacements.push({
    end: last.end,
    jsx: padded(element, exported.padding),
    start: childStart(first),
  });
}

/** The view declares each shared display value once, using only the props already in the part. */
function renderDisplay(printing: Printing, rendered: Rendered, display: ViewDisplay): void {
  const { sourceFile } = printing.input.component;
  const { declarations, locals, replacements } = rendered;
  rendered.readsPart ||= display.props.size > 0;
  for (const statement of display.statements) {
    const line = spliced(statement, sourceFile, (node) => {
      const prop = display.props.get(node);
      if (!prop) return display.names.get(node);
      const source = locals.get(prop.name) ?? `part.props[${literal(prop.name)}]`;
      return `(${source} as ${prop.type})`;
    });
    declarations.add(`  ${line}`);
  }
  for (const read of display.reads) {
    const name = display.names.get(read);
    if (name !== undefined)
      replacements.push({ start: read.getStart(sourceFile), end: read.end, jsx: name });
  }
}

/** The view of `printing`'s plan, which renders what `view` says of its own. */
export function printView(
  printing: Printing,
  view: NonNullable<BoundaryPlan['view']>,
  bindings: ViewNames,
): ViewText {
  const { input, plan, returned, viewSlots } = printing;
  const { sourceFile } = input.component;
  const rendered: Rendered = {
    declarations: new Set(),
    locals: new Map(),
    readsPart: viewSlots.length > 0 || view.textProps.length > 0,
    replacements: [],
  };
  const shown = plan.units.filter((unit) => unit.parent === undefined);
  for (const unit of shown) render(printing, unit, rendered, bindings.local);
  if (view.display) renderDisplay(printing, rendered, view.display);
  const { locals, replacements } = rendered;
  replacements.push(
    ...viewReplacements(sourceFile, { slots: viewSlots, textProps: view.textProps }, locals),
  );
  // Equivalent reads on the other exits occupy the same position in the view.
  const first = replacements.filter(
    (entry) => returned.pos <= entry.start && entry.end <= returned.end,
  );
  const names = shown.map((unit) => renderedName(unit));
  const named = names.filter((name) => name !== CLIENT);
  return viewText(input, bindings, {
    slots: viewSlots,
    body: [...rendered.declarations, `  ${replacedText(returned, sourceFile, first)}`],
    imported: importedClients(
      view.resolveRegistered || names.includes(CLIENT),
      named,
      bindings.local,
    ),
    readsPart: rendered.readsPart,
    resolves: view.resolveRegistered,
  });
}
