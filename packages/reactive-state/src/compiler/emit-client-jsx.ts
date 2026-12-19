import {
  isJsxElement,
  isJsxFragment,
  type JsxChild,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { childStart } from './jsx.ts';
import type { ReadOnlyHeading, ReadOnlyParagraph } from './read-only-heading.ts';
import { type Rewrite, splicedFrom, textOf, unusedName } from './splice.ts';

/**
 * What a client's JSX is printed of (`print-boundary-units.ts`): what a function of its module
 * returns, with each unit it renders written as its call at the unit's run, and the parameter it
 * takes the elements its parent makes by. And the names today's plans declare their private
 * children by (`boundary-plan-children.ts`).
 */

/** Preserve the original whitespace, comments and registered updates between sibling elements. */
function siblings(children: readonly JsxChild[], source: SourceFile, rewrite: Rewrite): string {
  return children
    .map((child) => rewrite(child) ?? splicedFrom(child, childStart(child), source, rewrite))
    .join('');
}

/** The name the client declares the private child of a local disclosure by. */
export function disclosureName(component: Component): string {
  return unusedName('LocalDisclosure', (candidate) => component.declared.has(candidate));
}

/** The names the client declares a heading's private children by: the heading's, each paragraph's. */
export function headingNames(
  component: Component,
  heading: ReadOnlyHeading,
): {
  readonly name: string;
  readonly paragraphs: readonly { readonly name: string; readonly paragraph: ReadOnlyParagraph }[];
} {
  const taken = new Set(component.declared);
  const paragraphs = (heading.paragraphs ?? []).map((paragraph) => {
    const name = unusedName('ReadOnlyParagraph', (candidate) => taken.has(candidate));
    taken.add(name);
    return { name, paragraph };
  });
  const name = unusedName('ReadOnlyHeading', (candidate) => component.declared.has(candidate));
  return { name, paragraphs };
}

/**
 * The names the client declares the private child of controlled fields by, and the one it holds the
 * heading its parent makes by.
 */
export function controlledFieldsNames(component: Component): {
  readonly children: string;
  readonly name: string;
} {
  const taken = (name: string): boolean => component.declared.has(name);
  return { children: unusedName('children', taken), name: unusedName('ControlledFields', taken) };
}

/** The name the client declares the private child of an editor's fields by. */
export function editorFieldsName(component: Component): string {
  return unusedName('EditorFields', (candidate) => component.declared.has(candidate));
}

/**
 * Where a function of the module renders another: `<Name />`, or, of what it hands it as its
 * children, `<Name>…</Name>`, each with `attributes` (` input0={title}`).
 */
export function unitCall(name: string, attributes: string, children?: string): string {
  return children === undefined
    ? `<${name}${attributes} />`
    : `<${name}${attributes}>${children}</${name}>`;
}

/**
 * `rewrite`, with each run of siblings written as its call: the call at its first child, nothing
 * for the rest — whose parent is written again of its children, without the leading spaces of any
 * JSX text between the run's ends.
 */
export function runsRewrite(
  runs: readonly { readonly children: readonly JsxChild[]; readonly call: string }[],
  source: SourceFile,
  rewrite: Rewrite,
): Rewrite {
  const replacements = new Map<Node, string>();
  const parents = new Set<Node>();
  for (const { call, children } of runs) {
    for (const [i, child] of children.entries()) {
      replacements.set(child, i === 0 ? call : '');
      if (i > 0) parents.add(child.parent);
    }
  }
  const parent: Rewrite = (node) => {
    const replacement = replacements.get(node);
    if (replacement !== undefined) return replacement;
    if (parents.has(node)) {
      if (isJsxElement(node))
        return (
          textOf(node.openingElement, source, rewrite) +
          siblings(node.children, source, parent) +
          node.closingElement.getText(source)
        );
      if (isJsxFragment(node))
        return (
          node.openingFragment.getText(source) +
          siblings(node.children, source, parent) +
          node.closingFragment.getText(source)
        );
    }
    return rewrite(node);
  };
  return parent;
}

/** What a function returns of a run of siblings: its one node, or a Fragment of them all. */
export function runJsx(
  children: readonly JsxChild[],
  source: SourceFile,
  rewrite: Rewrite,
): string {
  const [first] = children;
  return first !== undefined && children.length === 1
    ? textOf(first, source, rewrite)
    : `<>${siblings(children, source, rewrite)}</>`;
}

/** The type of an element a function's parent makes and hands it. */
export const ELEMENT = "import('react').ReactNode";

/**
 * The parameter a function takes the elements its parent makes by, each a prop held by a local
 * name: `{ children: fixedMarkup }: { readonly children: import('react').ReactNode }`; none of none.
 */
export function elementsParameter(
  elements: readonly { readonly prop: string; readonly local: string }[],
): string {
  if (elements.length === 0) return '';
  const bindings = elements.map(({ local, prop }) => `${prop}: ${local}`);
  const types = elements.map(({ prop }) => `readonly ${prop}: ${ELEMENT}`);
  return `{ ${bindings.join(', ')} }: { ${types.join('; ')} }`;
}
