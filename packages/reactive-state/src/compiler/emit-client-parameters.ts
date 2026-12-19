/** The parameter declarations that bind a generated client owner's Flight inputs. */
import type { Component } from './analyze.ts';
import type { ClientSubtree } from './client-subtree.ts';
import type { DirectClientInput } from './direct-state-inputs.ts';
import { memoFunctionLines } from './memo-directives.ts';
import { spelledIn } from './spelled-in.ts';
import { propertyName, unusedName } from './splice.ts';

/** The type of the part's states map, as a function of the client is handed it. */
export const STATES_MAP = "ClientPartProps['part']['states']";

/** A property destructured under a name: `id`, or `id: todoId`. */
export function named(property: string, name: string): string {
  return property === name ? property : `${propertyName(property)}: ${name}`;
}

/** A prop a function takes destructured: the key it is handed by, the name it holds it by, its type. */
interface Destructured {
  readonly key: string;
  readonly local: string;
  readonly type: string;
}

function propBindings(props: readonly Destructured[]): string {
  return props.map((prop) => named(prop.key, prop.local)).join(', ');
}

function propFields(props: readonly Destructured[]): string[] {
  return props.map((prop) => `readonly ${propertyName(prop.key)}: ${prop.type}`);
}

/** Destructure the projected props under the names used in the authored hook and JSX. */
export function controlParameter(props: readonly Destructured[]): string {
  if (props.length === 0) return '';
  return `{ ${propBindings(props)} }: { ${propFields(props).join('; ')} }`;
}

/**
 * What the view or the host hands a function of the client's, as a subtree's fields name it: its
 * input, or the scalars it is handed (`projection`), the props the view shows as text, and the
 * slots the view renders.
 */
export interface PublicShape extends Pick<ClientSubtree, 'projection' | 'slots' | 'textProps'> {
  readonly input?: Extract<ClientSubtree['input'], string>;
}

/** What a function of a client's module is declared by, before its parameters, and the rest. */
export interface Declared {
  /** `export default function Name`, or `function Name`. */
  readonly declaration: string;
  /** The narrower input, beside the part, the host registers it with, where there is one. */
  readonly direct: DirectClientInput | undefined;
  readonly readsPart: boolean;
  readonly indent: string;
}

/**
 * The signature of a function of `component`'s client, handed what `shape` names: `owner`'s
 * declaration, the React Compiler's directive its body opens with where the component gives
 * `'use memo'` (`memo-directives.ts`), and the part's bindings.
 */
export function unitSignature(component: Component, shape: PublicShape, owner: Declared): string[] {
  const [declaration = '', ...rest] = signatureLines(component, shape, owner);
  return [declaration, ...memoFunctionLines(component, owner.indent), ...rest];
}

/** The owner's declaration and the part its generated state reads use. */
function signatureLines(
  component: Component,
  { input, projection }: PublicShape,
  { declaration, direct, indent, readsPart }: Declared,
): string[] {
  const stateField = `readonly states: ${STATES_MAP}`;
  if (projection !== undefined) {
    const props = projection.retained;
    if (!projection.states) return [`${declaration}(${controlParameter(props)}) {`];
    const fields = [...propFields(props), stateField];
    return [
      `${declaration}(part: { ${fields.join('; ')} }) {`,
      `${indent}const { ${propBindings(props)} } = part;`,
    ];
  }
  if (input === 'none') return [`${declaration}() {`];
  const stateProps = `{ ${stateField} }`;
  const propsAndStates = `{ readonly props: ClientPartProps['part']['props']; ${stateField} }`;
  if (direct !== undefined) {
    const names = spelledIn(component.sourceFile, new Set());
    const props = unusedName('clientInput', (name) => names.has(name));
    const projected = direct === 'states' ? stateProps : propsAndStates;
    return [
      `${declaration}(${props}: ClientPartProps | ${projected}) {`,
      `${indent}const part = 'part' in ${props} ? ${props}.part : ${props};`,
    ];
  }
  if (input === 'props-and-states') return [`${declaration}(part: ${propsAndStates}) {`];
  if (input === 'states') return [`${declaration}(part: ${stateProps}) {`];
  return [`${declaration}(${readsPart ? '{ part }' : '{}'}: ClientPartProps) {`];
}
