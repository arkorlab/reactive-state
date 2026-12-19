import path from 'node:path';

import type { ReturnStatement, SourceFile } from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientSubtree } from './client-subtree.ts';
import type { CompiledComponent } from './emit-app.ts';
import { header } from './emit-authority.ts';
import type { PublicShape } from './emit-client-parameters.ts';
import { type ClientInput, runtimeModuleOf } from './emit-client.ts';
import { renderChild } from './fixed-slot-owner.ts';
import type { ControlProp } from './independent-controls.ts';
import { readsNamedBinding, retainsProps } from './jsx-text-props.ts';
import { canOmit } from './omitted-work.ts';
import type { Sides } from './sides.ts';
import { literal, specifierLiteral } from './splice.ts';

/**
 * What a component's view is printed of (`print-boundary-view.ts`): what it hands
 * each client it places, what it writes in place of each slot and of each prop it shows as text,
 * and its module. And what the planners ask of it: whether its path is free, and whether it hands a
 * client the states map alone.
 */

/** Whether a file of the application's or another output stands at the path of a view, `view`. */
export function viewOccupied(view: string, occupied: ReadonlySet<string>): boolean {
  const stem = view.toLowerCase();
  return occupied.has(stem) || occupied.has(`${stem}.tsx`);
}

/**
 * `compiled` as its client is written where another file stands at its view's path: with no plan of
 * a view. A plan of a private child alone, which has no view, stays.
 */
export function withoutView(compiled: CompiledComponent): CompiledComponent {
  const { subtree } = compiled;
  return subtree === undefined || subtree.kind === 'private'
    ? compiled
    : { ...compiled, directInput: undefined, regions: undefined, subtree: undefined };
}

/** The hook owners whose retained render work can use the authority's state map. */
function supportsStateInput(component: Component, sides: Sides, subtree: ClientSubtree): boolean {
  if (sides.slots.length > 0) {
    // Moving all fixed slots into the view already checked the owner's hooks and retained JSX.
    return sides.evaluated.length > 0 && subtree.slots?.length === sides.slots.length;
  }
  const [state] = component.states;
  if (
    component.states.length !== 1 ||
    state?.kind !== 'state' ||
    sides.evaluated.length !== 1 ||
    sides.evaluated[0]?.state !== state
  )
    return false;
  const children = subtree.kind === 'element' ? [subtree.element] : subtree.children;
  return (
    component.constants.every((statement) => sides.dropped.has(statement) || canOmit(statement)) &&
    children.every((child) => renderChild(child))
  );
}

/**
 * Whether the view hands the client of `subtree`, which names no input yet, the states map alone:
 * of a component that declares a state and renders no site, whose browser keeps no prop but those
 * the view alone shows and reads no `eval` or `part` — nor `arguments`, beside a private child or a
 * slot — where a private child stands beside the client (`hasPrivateChild`), or else where the hook
 * owners' retained render work can use the map (`supportsStateInput`). The generic planner asks it
 * too (`plan-boundary-inputs.ts`).
 */
export function handsStatesAlone(
  component: Component,
  sides: Sides,
  subtree: ClientSubtree,
  hasPrivateChild: boolean,
): boolean {
  if (subtree.projection !== undefined || subtree.input !== undefined || sides.sites.length > 0)
    return false;
  if (component.states.length === 0) return false;
  if (!hasPrivateChild && !supportsStateInput(component, sides, subtree)) return false;
  const moved = subtree.textProps?.filter((prop) => prop.viewOnly) ?? [];
  const names =
    hasPrivateChild || sides.slots.length > 0
      ? (['arguments', 'eval', 'part'] as const)
      : (['eval', 'part'] as const);
  return !retainsProps(component, sides, moved) && !readsNamedBinding(component.declaration, names);
}

/** The authority's original prop rendered as a statically named JSX attribute. */
function controlAttribute(prop: ControlProp): string {
  return ` ${prop.key}={part.props[${literal(prop.name)}] as ${prop.type}}`;
}

/** The name the view imports the client's default export by, and renders it by. */
export const CLIENT = 'Client';

/** What a view renders a function of the client by: `<Client part={part} />`. */
export function clientElement(name: string, attributes: string): string {
  return `<${name}${attributes} />`;
}

/** The attribute a function of the client is handed the states map by. */
export const STATES_ATTRIBUTE = ' states={part.states}';

/** What the view hands a function of the client's, as the attributes of its element. */
export interface ViewInput {
  /** Each written as it is, a space before it: ` states={part.states}`. */
  readonly attributes: string;
  readonly locals: ReadonlyMap<string, string>;
  readonly declarations: readonly string[];
}

/**
 * What the view hands a function of the client's of `shape`, and any declarations that keep
 * view-only values out of it.
 */
export function viewInput(
  component: Component,
  { input, projection, slots, textProps }: PublicShape,
  sides: Sides,
): ViewInput {
  const locals = new Map<string, string>();
  const declarations: string[] = [];
  if (projection !== undefined) {
    const attributes = projection.retained.map((prop) => controlAttribute(prop));
    if (projection.states) attributes.push(STATES_ATTRIBUTE);
    return { attributes: attributes.join(''), declarations, locals };
  }
  if (input === 'props-and-states')
    return { attributes: ' props={part.props} states={part.states}', declarations, locals };
  if (input === 'none') return { attributes: '', declarations, locals };
  if (input === 'states') return { attributes: STATES_ATTRIBUTE, declarations, locals };
  const moved = textProps?.filter((prop) => prop.viewOnly) ?? [];
  const fields: string[] = [];
  if (moved.length > 0) {
    if (retainsProps(component, sides, moved)) {
      const bindings = moved.map(({ name }, index) => {
        const local = `text${String(index)}`;
        locals.set(name, local);
        return `[${literal(name)}]: ${local}`;
      });
      declarations.push(`  const { ${bindings.join(', ')}, ...props } = part.props;`);
      fields.push('props');
    } else {
      fields.push('props: {}');
    }
  }
  if ((slots?.length ?? 0) > 0) fields.push('slots: {}');
  const argument = fields.length === 0 ? 'part' : `{ ...part, ${fields.join(', ')} }`;
  return { attributes: ` part={${argument}}`, declarations, locals };
}

/** What replaces the text of the source from `start` to `end`. */
export interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly jsx: string;
}

/** `element`, and the empty children the view writes after it. */
export function padded(element: string, padding: number): string {
  // React counts empty strings when assigning useId paths to siblings, and renders no text
  // for them. Keep the opaque slot's position and the original width of the host's child list.
  return element + "{''}".repeat(padding);
}

/** What the view writes in place of a slot it renders: the element the authority rendered. */
function viewSlot(name: string): string {
  return `{part.slots[${literal(name)}]}`;
}

/** The view's replacements of the slots it renders and of the reads of the props it shows as text. */
export function viewReplacements(
  sourceFile: SourceFile,
  { slots = [], textProps = [] }: Pick<ClientSubtree, 'slots' | 'textProps'>,
  locals: ReadonlyMap<string, string>,
): Replacement[] {
  const replacements = slots.map(({ child, name }) => {
    return {
      start: child.getStart(sourceFile),
      end: child.end,
      jsx: viewSlot(name),
    };
  });
  for (const prop of textProps) {
    const value = locals.get(prop.name) ?? `part.props[${literal(prop.name)}]`;
    for (const read of prop.reads) {
      replacements.push({
        start: read.getStart(sourceFile),
        end: read.end,
        jsx: `${value} as string`,
      });
    }
  }
  return replacements;
}

/** The text of `returned`, from its first token, with `replacements` made. */
export function replacedText(
  returned: ReturnStatement,
  sourceFile: SourceFile,
  replacements: readonly Replacement[],
): string {
  let from = returned.getStart(sourceFile);
  let body = '';
  const ordered = replacements.toSorted((a, b) => a.start - b.start);
  for (const change of ordered) {
    body += sourceFile.text.slice(from, change.start) + change.jsx;
    from = change.end;
  }
  return body + sourceFile.text.slice(from, returned.end);
}

/** Names in the module that will hold a view. A root can already bind the names a view uses. */
export interface ViewNames {
  readonly local: (name: string) => string;
  readonly builtin: (name: 'Object' | 'Error') => string;
}

/** An exported binding under its name in the importing module. */
export function named(exported: string, local: string): string {
  return exported === local ? local : `${exported} as ${local}`;
}

/** The view's import clause, using the same locals as its JSX. */
export function importedClients(
  client: boolean,
  names: readonly string[],
  local: ViewNames['local'],
): string {
  const imports = names.map((name) => named(name, local(name)));
  const bindings = imports.length === 0 ? [] : [`{ ${imports.join(', ')} }`];
  return [...(client ? [local(CLIENT)] : []), ...bindings].join(', ');
}

/** The checks a view opens with that the authority rendered each slot it renders. */
function slotChecks(
  slots: readonly { readonly name: string }[],
  names: ViewNames,
): readonly string[] {
  return slots.flatMap(({ name }) => {
    const message = `The authority rendered no slot "${name}" for this component: compile the application again.`;
    return [
      `  if (!${names.builtin('Object')}.hasOwn(part.slots, ${literal(name)})) {`,
      `    throw new ${names.builtin('Error')}(${literal(message)});`,
      '  }',
    ];
  });
}

/** The same imports and declaration go into a standalone module or a server root. */
export interface ViewText {
  readonly imports: readonly string[];
  readonly declaration: string;
  /** Whether a built-in needs qualification in this scope. */
  readonly usesGlobalThis: boolean;
  readonly name: string;
  /** Where a public client can be overridden, choose it once at module initialization. */
  readonly registration: string | undefined;
}

/** The view of a client, before deciding where to place it and what to export. */
export function viewText(
  input: ClientInput,
  names: ViewNames,
  view: {
    readonly imported: string;
    readonly resolves: boolean;
    readonly readsPart: boolean;
    readonly body: readonly string[];
    readonly slots: readonly { readonly name: string }[];
  },
): ViewText {
  const { local, builtin } = names;
  const name = local('View');
  const props = local('ClientPartProps');
  const registered = local('Registered');
  const stem = `./${path.basename(input.component.id)}.client`;
  const imports = [
    `import type { ${named('ClientPartProps', props)} } from '${runtimeModuleOf(input)}';`,
  ];
  // The bundler resolves an application-supplied client even if it appeared after this compile.
  if (view.resolves) imports.push(`import ${registered} from ${specifierLiteral(stem)};`);
  const client = specifierLiteral(`${stem}.tsx`);
  imports.push(`import ${view.imported} from ${client};`);
  const declaration = [
    `function ${name}(${view.readsPart ? '{ part }' : '_props'}: ${props}) {`,
    ...slotChecks(view.slots, names),
    ...view.body,
    '}',
  ].join('\n');
  const registration = view.resolves
    ? `(${builtin('Object')}.is(${registered}, ${local(CLIENT)}) ? ${name} : ${registered}) as typeof ${name}`
    : undefined;
  const usesGlobalThis =
    ((view.resolves || view.slots.length > 0) && builtin('Object') !== 'Object') ||
    (view.slots.length > 0 && builtin('Error') !== 'Error');
  return { imports, declaration, name, registration, usesGlobalThis };
}

/** The authority registers the view by its own module's default export. */
export function viewModule(input: ClientInput, view: ViewText): string {
  const { declaration, registration } = view;
  return [
    header(`${input.component.id}.reactive.tsx`),
    ...view.imports,
    '',
    ...(registration === undefined
      ? [`export default ${declaration}`]
      : [declaration, '', `export default ${registration};`]),
    '',
  ].join('\n');
}
