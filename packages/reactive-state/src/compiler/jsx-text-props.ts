import {
  type Identifier,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientSubtree } from './client-subtree.ts';
import { readOnce } from './read-once.ts';
import { readsBinding } from './scope.ts';
import type { Reads, Sides } from './sides.ts';
import { typeNames } from './type-names.ts';
import { propType } from './types.ts';
import { writeOf } from './write-targets.ts';

/** The original wire key, its text reads and whether the view can omit it from the client part. */
export interface TextProp {
  readonly name: string;
  readonly reads: readonly Identifier[];
  readonly viewOnly: boolean;
}

interface RetainedClientProps {
  readonly values: Component['props'];
  readonly types: Component['props'];
}

const NO_PROPS: RetainedClientProps = { values: [], types: [] };

/** The names `readsNamedBinding` is asked of. */
const NAMED: ReadonlySet<string> = new Set(['arguments', 'eval', 'part']);

/** Source bindings used by client code after the view takes its text, in declaration order. */
export function retainedClientProps(
  component: Component,
  browser: Reads,
  textProps: readonly TextProp[] = [],
): RetainedClientProps {
  if (component.props.length === 0) return NO_PROPS;
  const omitted =
    textProps.length === 0
      ? undefined
      : new Set(textProps.filter((prop) => prop.viewOnly).map((prop) => prop.name));
  type Prop = Component['props'][number];
  const values: Prop[] = [];
  const types: Prop[] = [];
  for (const prop of component.props) {
    if (omitted?.has(prop.name) === true) continue;
    const local = prop.local.text;
    if (browser.values.has(local)) values.push(prop);
    if (browser.types.has(local)) types.push(prop);
  }
  return { values, types };
}

/** Existing whole-part and state-only owners also account for bindings named in a type. */
export function retainsProps(
  component: Component,
  sides: Sides,
  textProps?: readonly TextProp[],
): boolean {
  const { values, types } = retainedClientProps(component, sides.browser, textProps);
  return values.length > 0 || types.length > 0;
}

/** A complete JSX child expression whose value is precisely this read of the prop. */
export function isTextRead(read: Identifier): boolean {
  const child = read.parent;
  return (
    isJsxExpression(child) &&
    child.expression === read &&
    child.dotDotDotToken === undefined &&
    (isJsxElement(child.parent) || isJsxFragment(child.parent))
  );
}

/** The names whose read makes a component's scope opaque to a narrowing. */
type Named = 'arguments' | 'eval' | 'part';

/** Which of those names the code of a node reads. */
const namesRead = readOnce((node: Node): ReadonlySet<string> => {
  const read = new Set<string>();
  const pending = [node];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (isIdentifier(at) && NAMED.has(at.text) && readsBinding(at)) read.add(at.text);
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return read;
});

/** A lexical read, including an eval whose direct call emerges after TypeScript erases its wrappers. */
export function readsNamedBinding(node: Node, names: readonly Named[]): boolean {
  const read = namesRead(node);
  return names.some((name) => read.has(name));
}

/** Direct text reads of required string props the authority already forwards by their original key. */
export function textPropCandidates(
  component: Component,
  sides: Sides,
  root: Node,
  results: readonly Node[] = [root],
): readonly TextProp[] {
  const candidates: TextProp[] = [];
  // A retained prop's declaration may need another local binding, as in echo: typeof label.
  const parameterTypes = typeNames(component.propsType);
  for (const prop of component.props) {
    const { name, local } = prop;
    const uses = sides.browser.values.get(local.text);
    if (
      uses === undefined ||
      prop.node ||
      parameterTypes.has(local.text) ||
      Object.hasOwn(Object.prototype, name) ||
      component.inferredBooleanProps?.has(local.text) === true ||
      component.props.some((other) => other !== prop && other.name === name)
    )
      continue;
    const reads = new Set(
      uses.filter((read) => {
        return (
          results.some((result) => result.pos <= read.pos && read.end <= result.end) &&
          isTextRead(read) &&
          read.getSourceFile() === component.sourceFile
        );
      }),
    );
    if (
      reads.size === 0 ||
      propType(component.propsType, name, component) !== 'string' ||
      uses.some((use) => writeOf(use) !== undefined)
    )
      continue;
    candidates.push({
      name,
      reads: [...reads],
      viewOnly: !sides.browser.types.has(local.text) && uses.every((use) => reads.has(use)),
    });
  }
  // A direct eval in a handler or render can read its owner's prop bindings by name.
  return candidates.length > 0 && readsNamedBinding(component.declaration, ['eval'])
    ? []
    : candidates;
}

/** A client range or a fixed slot replaces everything it contains, including any text reads. */
export function withViewText(
  kept: ClientSubtree | undefined,
  candidates: readonly TextProp[],
): ClientSubtree | undefined {
  if (kept === undefined) return undefined;
  const children = kept.kind === 'element' ? [kept.element] : kept.children;
  const first = children[0];
  const last = children.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const textProps = candidates.flatMap((candidate) => {
    const reads = candidate.reads.filter((read) => {
      if (first.pos <= read.pos && read.end <= last.end) return false;
      return (
        kept.slots?.some(({ child }) => child.pos <= read.pos && read.end <= child.end) !== true
      );
    });
    return reads.length === 0
      ? []
      : [
          {
            name: candidate.name,
            reads,
            viewOnly: candidate.viewOnly && reads.length === candidate.reads.length,
          },
        ];
  });
  return textProps.length === 0 ? undefined : { ...kept, textProps };
}
