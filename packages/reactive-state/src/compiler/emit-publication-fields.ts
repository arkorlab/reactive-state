/** Keep a field editor's subscriptions together while reusing its forms and links on field updates. */
import { isJsxElement, type JsxChild, type JsxElement, type Node } from 'typescript/ast';

import type { ClientSubtree } from './client-subtree.ts';
import type { ClientInput } from './emit-client.ts';
import type { FieldFormRegion } from './field-form-region.ts';
import { spelledIn } from './spelled-in.ts';
import { unusedName } from './splice.ts';

/** The prop the fields are handed the function that makes the suffix by. */
export const SUFFIX_PROP = 'renderSuffix';

/** The type of a function a parent hands that makes a run of elements: a lazy element prop's. */
export const LAZY_ELEMENTS = "() => readonly import('react').ReactElement[]";

/** The attribute a parent hands its own part by, which holds the states map as `states`. */
export const PART_ATTRIBUTE = ' part={part}';

/** A field form as the client writes it: the subtree's children, and the names it writes it by. */
export interface WrittenFieldForm {
  readonly children: readonly JsxChild[];
  readonly fieldForm: FieldFormRegion;
  readonly names: Names;
}

/**
 * The field form the client writes of `subtree`, with the names it writes it by: none where the
 * client writes the subtree whole, as of a client that imports no React package of its own.
 */
export function writtenFieldForm(
  input: Pick<ClientInput, 'component' | 'packageReact'>,
  subtree: ClientSubtree | undefined,
): WrittenFieldForm | undefined {
  if (subtree?.kind !== 'siblings' || subtree.fieldForm === undefined || !input.packageReact())
    return undefined;
  const { children, fieldForm } = subtree;
  const taken = spelledIn(input.component.sourceFile, new Set());
  const fresh = (base: string): string => {
    const name = unusedName(base, (candidate) => taken.has(candidate));
    taken.add(name);
    return name;
  };
  const names = {
    make: fresh('renderFieldSuffix'),
    memo: fresh('useFieldSuffix'),
    suffix: fresh('fieldSuffix'),
    fresh,
  };
  return { children, fieldForm, names };
}

interface Names {
  readonly make: string;
  readonly memo: string;
  readonly suffix: string;
  readonly fresh: (base: string) => string;
}

/** The import of React's `useMemo` by `memo`, which a function keeps what it made lazily by. */
export function memoImport(memo: string): string {
  return `import { useMemo as ${memo} } from 'react';`;
}

/** The attribute a parent hands the function `local`, which makes a lazy element prop, by. */
export function lazyAttribute(prop: string, local: string): string {
  return ` ${prop}={${local}}`;
}

/** The lines a parent declares the function `local` by, which makes `nodes`, each of its text. */
export function makerLines(
  local: string,
  nodes: readonly string[],
  indent: string,
): readonly string[] {
  return [
    `${indent}const ${local} = () => [`,
    ...nodes.map((node) => `${indent}  ${node},`),
    `${indent}];`,
  ];
}

/** Where a function renders the node at `index` of those it holds by `made`: `{fieldSuffix[0]}`. */
export function madeNode(made: string, index: number): string {
  return `{${made}[${String(index)}]}`;
}

/** An element a function makes before it calls the function of a lazy element prop. */
interface MadeFirst {
  readonly node: JsxElement;
  /** The name it holds it by. */
  readonly local: string;
}

/**
 * Each JSX element of `children` outside `suffix`, which the fields make before they call the
 * function that makes the suffix, by a fresh name of its place among `children`.
 */
export function madeFirst(
  children: readonly JsxChild[],
  suffix: readonly Node[],
  fresh: (base: string) => string,
): readonly MadeFirst[] {
  const lazy = new Set<Node>(suffix);
  return children.flatMap((node, index) => {
    return isJsxElement(node) && !lazy.has(node)
      ? [{ local: fresh(`fieldElement${String(index)}`), node }]
      : [];
  });
}

/**
 * The lines a function writes before its return, after its own statements, where it takes a lazy
 * element prop: each element it makes first, of its text, then a call of the function `make`, whose
 * nodes it keeps between renders by `memo` and holds by `suffix`.
 */
export function madeLines(
  first: readonly { readonly local: string; readonly text: string }[],
  names: Pick<Names, 'make' | 'memo' | 'suffix'>,
  indent: string,
): readonly string[] {
  const { make, memo, suffix } = names;
  return [
    ...first.map(({ local, text }) => `${indent}const ${local} = ${text};`),
    // An inline function, as the React Compiler takes a memo's: of a name, it compiles none of this.
    `${indent}const ${suffix} = ${memo}(() => ${make}(), [${make}]);`,
  ];
}
