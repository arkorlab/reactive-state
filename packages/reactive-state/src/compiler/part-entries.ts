import type { Node, SourceFile } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { reads, type Sides } from './sides.ts';
import { operand } from './sites.ts';
import { indentAt, literal, propertyName, reindented, type Rewrite, textOf } from './splice.ts';

/**
 * What a component's server part answers of its client part, as each output that runs the server
 * part writes it — the authority's program (`emit-authority.ts`), and the root of a build that runs
 * no authority (`no-authority-root.ts`): the props the browser reads, what each state the server
 * part evaluates starts from, and each slot it renders, the server part's code written as the
 * output's rewrite writes it.
 */

/** The widest an object literal is written on one line, past which its entries go one to a line. */
const WIDTH = 100;

/** How an output writes the component's code: the rewrite of its nodes, and the file they are in. */
export interface Writing {
  readonly rewrite: Rewrite;
  readonly sourceFile: SourceFile;
}

/** The text of `node`, rewritten, its lines after the first indented from `indent`. */
export function moved(node: Node, indent: string, writing: Writing): string {
  const { rewrite, sourceFile } = writing;
  return reindented(
    textOf(node, sourceFile, rewrite),
    indentAt(sourceFile.text, node.getStart(sourceFile)),
    indent,
  );
}

/** An object literal of `entries`: on one line where it is short, else one entry to a line. */
export function objectOf(entries: readonly string[], indent: string): string {
  if (entries.length === 0) {
    return '{}';
  }
  const flat = `{ ${entries.join(', ')} }`;
  if (!flat.includes('\n') && indent.length + flat.length <= WIDTH) {
    return flat;
  }
  const inner = `${indent}  `;
  return [
    '{',
    ...entries.map((entry) => `${inner}${reindented(entry, indent, inner)},`),
    `${indent}}`,
  ].join('\n');
}

/**
 * The parameter of the function an output runs the server part in: the props either side reads,
 * destructured as the component destructures them, and typed as it types them; of a component of
 * no parameter, props it reads none of.
 */
export function propsParameter(component: Component, sides: Sides, rewrite?: Rewrite): string {
  const { parameter, propsType, sourceFile } = component;
  if (parameter === undefined) {
    return '_props: Readonly<Record<string, unknown>>';
  }
  const read = component.props.filter(
    (prop) => reads(sides.authority, prop.local.text) || reads(sides.browser, prop.local.text),
  );
  const written = (node: Node) =>
    rewrite === undefined ? node.getText(sourceFile) : textOf(node, sourceFile, rewrite);
  const pattern = `{ ${read.map((prop) => written(prop.element)).join(', ')} }`.replace(
    '{  }',
    '{}',
  );
  return propsType === undefined ? pattern : `${pattern}: ${written(propsType)}`;
}

/** The entries of a client part's props, states and slots, each as its object literal holds it. */
export interface PartEntries {
  /** Where the part is written: the indentation of the component's first state, or its return. */
  readonly indent: string;
  /** The indentation of the part's members, one level in. */
  readonly inner: string;
  readonly props: readonly string[];
  readonly states: readonly string[];
  readonly slots: readonly string[];
}

/**
 * The props a component's client part carries: each the browser reads; none the server part reads
 * alone, as a state's input it evaluates.
 */
export function carriedProps(component: Component, sides: Sides): Component['props'] {
  return component.props.filter((prop) => reads(sides.browser, prop.local.text));
}

/**
 * What a component with state answers of its client part, written by `rewrite`: each prop the
 * browser reads (`carriedProps`) — one it reads as a boolean, made one — each state the server
 * part evaluates, as the value it starts from, typed as the component types it where its type says
 * more than the value, and each slot.
 */
export function partEntries(
  component: Component,
  sides: Sides,
  rewrite: Rewrite,
  nativeInitial?: string,
): PartEntries {
  const { firstClient, sourceFile } = component;
  const first = component.states[0]?.statement ?? firstClient;
  const indent = first === undefined ? '' : indentAt(sourceFile.text, first.getStart(sourceFile));
  const inner = `${indent}  `;
  const props = carriedProps(component, sides).map((prop) => {
    const local = prop.local.text;
    const value = component.inferredBooleanProps?.has(local) === true ? `!!${local}` : local;
    if (prop.name === '__proto__') {
      return `[${literal(prop.name)}]: ${value}`;
    }
    return prop.name === value ? prop.name : `${propertyName(prop.name)}: ${value}`;
  });
  const writing = { rewrite, sourceFile };
  const states = sides.evaluated.map((state) => {
    const start = moved(state.input, inner, writing);
    if (state.kind === 'initial') {
      if (nativeInitial === undefined) throw new Error('Missing initial value guard');
      return `${propertyName(state.key)}: ${nativeInitial}(${start}, ${literal(state.key)})`;
    }
    const value =
      state.type === undefined ? start : `${operand(state.input, start)} as ${state.type}`;
    return `${propertyName(state.key)}: ${value}`;
  });
  const slots = sides.slots.map((slot) => `${slot.name}: ${moved(slot.unit, inner, writing)}`);
  return { indent, inner, props, slots, states };
}
