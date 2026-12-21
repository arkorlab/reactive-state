/** Private subscription ownership inside a proven props-and-states field form. */
import {
  type Identifier,
  isCallExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  type JsxChild,
  type JsxElement,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { expressionOf, importedControl } from './controlled-fields.ts';
import { knownFieldFormTags } from './field-form-inputs.ts';
import { isRenderedChild, literalAttribute } from './jsx.ts';
import { plainHookSource } from './projected-hook-expression.ts';
import { privateClientName } from './read-only-tail.ts';
import { regionHasToolDirective } from './region-tool-directives.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';

export interface FieldFormRegion {
  readonly name: string;
  readonly suffix: readonly JsxElement[];
}

/** The direct setter and value of this field belong to the same imported control. */
function controlTag(
  setter: Identifier,
  values: ReadonlySet<Identifier>,
  component: Component,
): Identifier | undefined {
  const expression = setter.parent;
  const change = expression.parent;
  if (
    !isJsxExpression(expression) ||
    !isJsxAttribute(change) ||
    !isIdentifier(change.name) ||
    change.name.text !== 'onChange' ||
    expressionOf(change) !== setter
  )
    return undefined;
  const control = change.parent.parent;
  if (!isJsxSelfClosingElement(control) || !importedControl(control, component)) return undefined;
  const dynamic = control.attributes.properties.filter((attr) => !literalAttribute(attr));
  if (dynamic.length !== 2 || !isIdentifier(control.tagName)) return undefined;
  const paired = dynamic.some((attr) => {
    if (!isJsxAttribute(attr) || !isIdentifier(attr.name) || attr.name.text !== 'value')
      return false;
    const value = expressionOf(attr);
    return value !== undefined && isIdentifier(value) && values.has(value);
  });
  return paired ? control.tagName : undefined;
}

/** Gather every field read, including setters. Every imported widget must be a paired control. */
function fieldReads(
  component: Component,
  states: readonly StateDeclaration[],
  graph: ComponentDependencies,
  elements: readonly JsxElement[],
): readonly Identifier[] | undefined {
  const tags = new Set<Identifier>();
  const reads: Identifier[] = [];
  for (const state of states) {
    const values = graph.readsOf(state.value, 'browser');
    if (values.size === 0) return undefined;
    for (const value of values) reads.push(value);
    if (state.setter === undefined) continue;
    const [setter, ...rest] = graph.readsOf(state.setter, 'browser');
    if (setter === undefined || rest.length > 0) return undefined;
    const tag = controlTag(setter, values, component);
    if (tag === undefined) return undefined;
    tags.add(tag);
    reads.push(setter);
  }
  return elements.every((element) => knownFieldFormTags(element, tags)) ? reads : undefined;
}

/** After fieldFormInputs certifies the expressions, separate an updating prefix from a suffix of
 * bound actions and scalar links. Both kinds of work must be present to introduce a private owner. */
export function fieldFormRegion(
  component: Component,
  sides: Sides,
  children: readonly JsxChild[],
  getGraph: () => ComponentDependencies,
): FieldFormRegion | undefined {
  const [prop] = component.props;
  const states = component.states.filter((state) => state.kind === 'state');
  if (
    prop === undefined ||
    sides.browser.types.has(prop.local.text) ||
    states.length !== component.states.length ||
    states.every((state) => state.setter === undefined) ||
    states.some((state) => {
      return (
        state.call.typeArguments !== undefined ||
        sides.browser.types.has(state.value.text) ||
        (state.setter !== undefined && sides.browser.types.has(state.setter.text))
      );
    }) ||
    !plainHookSource(component.sourceFile)
  )
    return undefined;
  const elements = children.filter(isRenderedChild);
  if (!elements.every(isJsxElement)) return undefined;
  const uses = sides.browser.values.get(prop.local.text) ?? [];
  const hasLink = uses.some((use) => {
    const call = use.parent;
    return (
      isCallExpression(call) &&
      isIdentifier(call.expression) &&
      call.expression.text === 'encodeURIComponent'
    );
  });
  if (!hasLink) return undefined;
  const graph = getGraph();
  if (graph.hasOpaqueScope(elements)) return undefined;
  const reads = fieldReads(component, states, graph, elements);
  if (reads === undefined) return undefined;
  const fields = new Set<Node>(states.map((state) => state.statement));
  const cut = elements.findIndex((element) => {
    for (const node of graph.dependenciesOf(element, 'browser')) {
      if (fields.has(node)) return false;
    }
    return true;
  });
  if (cut < 1) return undefined;
  const first = elements.at(0);
  const lastField = elements.at(cut - 1);
  const last = elements.at(-1);
  if (first === undefined || lastField === undefined || last === undefined) return undefined;
  if (
    reads.some((read) => read.pos < first.pos || read.end > lastField.end) ||
    uses.some((use) => use.pos < lastField.end || use.end > last.end)
  )
    return undefined;
  const name = privateClientName(component, 'PublicationFields');
  // A directive beside an element must still target its markup when the client is generated.
  if (name === undefined || regionHasToolDirective(children)) return undefined;
  return { name, suffix: elements.slice(cut) };
}
