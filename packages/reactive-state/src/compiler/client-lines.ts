import type { Identifier, ReturnStatement } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { named } from './emit-client-parameters.ts';
import type { ClientInput } from './emit-client.ts';
import { reads, type Sides } from './sides.ts';
import { indentAt, propertyName } from './splice.ts';
import type { StateDeclaration } from './statements.ts';

/**
 * Lines a client's module writes of its own, beside the component's code: where it subscribes to a
 * state or holds its sites, the props it binds of the part, the indent it writes them at, and the
 * statement it exports its functions by.
 */

/**
 * The statement a module ends with that exports each function it declares by a name of its own
 * (`local`) by the names it is exported by: `export { FirstControl, Control as SecondControl };`.
 */
export function exportStatement(
  declared: readonly { readonly local: string; readonly exports: readonly string[] }[],
): string {
  const exports = declared.flatMap(({ exports: names, local }) =>
    names.map((name) => (local === name ? name : `${local} as ${name}`)),
  );
  return `export { ${exports.join(', ')} };`;
}

/** The indent of a client's lines: of the component's first state, else of its return. */
export function clientIndent(component: Component, returned: ReturnStatement): string {
  const { sourceFile } = component;
  return indentAt(
    sourceFile.text,
    (component.states[0]?.statement ?? returned).getStart(sourceFile),
  );
}

/** The line that binds the props `read` of the part, typed `type`: none of none. */
export function propsLines(
  read: Component['props'],
  type: string,
  indent: string,
  { sides }: ClientInput,
): readonly string[] {
  if (read.length === 0) return [];
  const fields = read.flatMap((prop) => {
    const narrowed = sides.browser.refinements?.get(prop.local);
    return narrowed === undefined ? [] : [`readonly ${propertyName(prop.name)}: ${narrowed}`];
  });
  const refinement = fields.length > 0 ? ` & { ${fields.join('; ')} }` : '';
  const bindings = read.map((prop) => named(prop.name, prop.local.text)).join(', ');
  return [`${indent}const { ${bindings} } = part.props as ${type}${refinement};`];
}

/** The line a client holds its sites by, of none of the source's statements. */
export function sitesLine(indent: string): string {
  return `${indent}const sites = useSites(part);`;
}

/** The name `identifier` spells, where the browser reads it: else none. */
export function browserName(sides: Sides, identifier: Identifier | undefined): string {
  return identifier !== undefined && reads(sides.browser, identifier.text) ? identifier.text : '';
}

/** A call of `useReactiveState` of `input`, a state's input: what a client subscribes to it by. */
export function subscription(input: string): string {
  return `useReactiveState(${input})`;
}

/** The line `state` is declared by of `call`: its value and its setter, those the browser reads. */
export function declaredState(
  state: StateDeclaration,
  { component, sides }: Pick<ClientInput, 'component' | 'sides'>,
  call: string,
): string {
  const { sourceFile } = component;
  const indent = indentAt(sourceFile.text, state.statement.getStart(sourceFile));
  const value = browserName(sides, state.value);
  const setter = browserName(sides, state.setter);
  const names = setter === '' ? value : `${value}, ${setter}`;
  return names === '' ? `${indent}${call};` : `${indent}const [${names}] = ${call};`;
}
