import {
  isJsxElement,
  isJsxFragment,
  isJsxText,
  type JsxChild,
  type JsxElement,
  type JsxFragment,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { movableMarkup } from './client-subtree.ts';
import { bindingsOf } from './component-bindings.ts';
import { isIntrinsicTag, isRenderedChild, literalTagName } from './jsx.ts';
import { readOnce } from './read-once.ts';
import { regionHasToolDirective } from './region-tool-directives.ts';
import { freeReads } from './scope.ts';

type Root = JsxElement | JsxFragment;
type Run = readonly JsxChild[];

/**
 * A position is addressed in the first result, with its occurrences in exit order.
 * This describes the tree actually returned, not every element constructed on the way.
 * An unknown position stays inside its controlling unit.
 */
export interface RenderLayout {
  readonly root: Root;
  readonly roots: readonly Root[];
  /** Outermost differing positions. One unit must evaluate the controls for them all. */
  readonly varying: ReadonlySet<JsxChild>;
  readonly positions: (run: Run) => readonly Run[] | undefined;
  /** Whether one body may stand for the run at every exit, outside the guard's scope. */
  readonly stable: (run: Run) => boolean;
}

/** Only descend through hosts with the same identity and literal attributes, or fragments. */
function commonParent(first: Root, node: JsxChild, { sourceFile }: Component): node is Root {
  if (isJsxFragment(first)) return isJsxFragment(node);
  if (!isJsxElement(node)) return false;
  const tag = literalTagName(first);
  if (tag === undefined || !isIntrinsicTag(tag) || literalTagName(node) !== tag) return false;
  const other = node.openingElement.attributes.properties;
  const attributes = first.openingElement.attributes.properties;
  return (
    attributes.length === other.length &&
    attributes.every((attr, at) => attr.getText(sourceFile) === other[at]?.getText(sourceFile))
  );
}

/** Equal source is insufficient. The same spelling in sibling blocks can bind different values. */
function equivalent(component: Component, first: JsxChild, node: JsxChild): boolean {
  if (first === node) return true;
  if (first.kind !== node.kind) return false;
  if (isJsxText(first)) return isJsxText(node) && first.text === node.text;
  if (first.getText(component.sourceFile) !== node.getText(component.sourceFile)) return false;
  const { bindingAt } = bindingsOf(component);
  const other = freeReads(node);
  const reads = freeReads(first);
  return (
    reads.length === other.length &&
    reads.every((read, at) => {
      const target = bindingAt.get(read);
      const peer = other[at];
      return target !== undefined && peer !== undefined && bindingAt.get(peer) === target;
    })
  );
}

/** Project the endpoints back to real siblings, retaining all intervening JSX trivia. */
function project(run: Run, aligned: ReadonlyMap<JsxChild, Run>): readonly Run[] | undefined {
  const first = run[0];
  const last = run.at(-1);
  if (!first || !last) return undefined;
  const starts = aligned.get(first);
  const ends = aligned.get(last);
  if (!starts || !ends) return undefined;
  const runs: Run[] = [];
  for (const [at, start] of starts.entries()) {
    const end = ends[at];
    if (start === end) runs.push([start]);
    else {
      const { parent } = start;
      if (parent !== end?.parent || (!isJsxElement(parent) && !isJsxFragment(parent)))
        return undefined;
      runs.push(
        parent.children.slice(parent.children.indexOf(start), parent.children.indexOf(end) + 1),
      );
    }
  }
  return runs;
}

/** Child rows must agree in width before a position can be mounted independently. */
function alignedChildren(
  component: Component,
  first: JsxChild,
  peers: Run,
): readonly Run[] | undefined {
  if (!isJsxElement(first) && !isJsxFragment(first)) return;
  if (!peers.every((node): node is Root => commonParent(first, node, component))) return;
  const children = peers.map((node) => node.children.filter(isRenderedChild));
  const width = children[0]?.length;
  if (width === undefined || children.some((row) => row.length !== width)) return;
  return Array.from({ length: width }, (_, at) => children.flatMap((row) => row[at] ?? []));
}

/**
 * Align siblings by their React positions. A disagreement stops the descent at that
 * position, never a request to evaluate the condition in the view or in two units.
 */
export function renderLayout(component: Component): RenderLayout | undefined {
  const flow = component.render;
  if (!flow) return undefined;
  const roots = flow.exits.flatMap((exit) => movableMarkup(component, exit) ?? []);
  const [root] = roots;
  if (!root || roots.length !== flow.exits.length) return undefined;
  if (flow.controls.length > 0 && roots.some((node) => regionHasToolDirective([node])))
    return undefined;
  const varying = new Set<JsxChild>();
  const aligned = new Map<JsxChild, Run>();
  const pending: Run[] = flow.controls.length > 0 ? [roots] : [];
  for (let peers = pending.pop(); peers; peers = pending.pop()) {
    const [first] = peers;
    if (!first) continue;
    aligned.set(first, peers);
    const children = alignedChildren(component, first, peers);
    if (children) {
      for (const row of children) pending.push(row);
    } else if (peers.some((other) => !equivalent(component, first, other))) varying.add(first);
  }
  const positions = (run: Run) => (roots.length === 1 ? [run] : project(run, aligned));
  const start = flow.statements[0]?.pos ?? Infinity;
  const invariant = readOnce((node: JsxChild) => {
    if (!isRenderedChild(node)) return true;
    const peers = aligned.get(node);
    if (peers?.some((other) => !equivalent(component, node, other)) !== false) return false;
    const { bindingAt } = bindingsOf(component);
    return freeReads(node).every((read) => (bindingAt.get(read)?.pos ?? Infinity) < start);
  });
  const stable = (run: Run) => flow.controls.length === 0 || run.every((node) => invariant(node));
  return { root, roots, positions, stable, varying };
}
