import {
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  type JsxChild,
  type Node,
} from 'typescript/ast';

import { holds, type LegalityContext } from './boundary-legality-reading.ts';
import type { BrowserStatement, ElementProp } from './boundary-plan.ts';
import { madeFirst, SUFFIX_PROP } from './emit-publication-fields.ts';
import { fieldFormInputs } from './field-form-inputs.ts';
import { fieldFormRegion } from './field-form-region.ts';
import { isRenderedChild } from './jsx.ts';
import { type ClaimReading, elementsIn, statementNodes } from './plan-boundary-claim.ts';

/**
 * The element props of the generic planner's private units (`plan-boundary-private.ts`): of a run
 * and the statements it claims, the JSX its parent makes and hands it, by one rule — each node of
 * the run, the outermost, that writes an element, reads nothing the run claims, renders nothing of
 * the part, and is inert as the check of what a plan skips reads an element prop (`inertElements`);
 * of more such nodes than `LIMITS.eager`, none, so that no module takes a prop of each: the unit
 * renders them as its own JSX. Such a node the parent makes as it renders the unit: before the
 * unit's statements and its JSX before the node, none of which an inert node can observe. Where
 * only today's data proves the nodes inert — a field form's (`fieldFormInputs`), whose bound
 * actions and links call functions — making them first would run that work out of order: the
 * parent hands a function that makes them, which the unit calls after its statements and its
 * elements before them (`Lazily`), and keeps by its memo as it renders alone. Those it makes so
 * are the run's last rendered children, each an element that reads nothing the run claims, of the
 * suffix today's field form makes (`fieldFormRegion`), that holds nothing a render the memo keeps
 * loses (`keptElements`) — and one at least inert by that data alone; a unit that takes them
 * lazily takes no other.
 */

/** What a run's parent makes of it: the nodes it makes as they are, and the run it makes lazily. */
export interface Made {
  readonly eager: readonly JsxChild[];
  readonly lazy: readonly JsxChild[];
}

/** Nothing a run's parent makes. */
export const NOTHING_MADE: Made = { eager: [], lazy: [] };

/** How many element props a unit takes at most of the nodes its parent makes as they are. */
const LIMITS = { eager: 32 } as const;

/** What a run's element props are read with. */
export interface ElementReading {
  readonly claims: ClaimReading;
  readonly context: LegalityContext;
  /** Whether JSX renders nothing a skipped render would have run (`inertElements`). */
  readonly inert: (node: Node) => boolean;
  /** Whether JSX holds nothing a render its memo keeps loses (`keptElements`). */
  readonly kept: (node: Node) => boolean;
}

/** Each node of `made`, eager and lazy. */
export function madeNodes(made: Made): readonly JsxChild[] {
  return [...made.eager, ...made.lazy];
}

/**
 * Whether a node may be made by a run's parent, of the nodes of what the run claims (`claimed`):
 * it writes an element, renders nothing of the part, and reads nothing claimed.
 */
function freeOf(reading: ElementReading, claimed: ReadonlySet<Node>) {
  const { claims } = reading;
  return (node: Node): boolean => {
    if (elementsIn(claims, [node]) === 0 || claims.part.some((each) => holds(node, each))) {
      return false;
    }
    for (const dependency of claims.graph.dependenciesOf(node, 'browser')) {
      if (claimed.has(dependency)) return false;
    }
    return true;
  };
}

/** The outermost nodes of `run` its parent may make (`free`) that are inert, in the order written. */
function eagerOf(
  reading: ElementReading,
  run: readonly JsxChild[],
  free: (node: Node) => boolean,
): readonly JsxChild[] {
  const found: JsxChild[] = [];
  const pending = [...run];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isJsxText(node)) continue;
    if (free(node) && reading.inert(node)) found.push(node);
    else if (isJsxElement(node) || isJsxFragment(node)) pending.push(...node.children);
  }
  return found.toSorted((a, b) => a.pos - b.pos);
}

/**
 * The run of `run`'s last rendered children its parent makes lazily: of a run a field form's data
 * proves (`fieldFormInputs`) and today's field form makes a suffix of (`fieldFormRegion`) — whose
 * every widget is a field's control — in a client that imports React's own package, each an element
 * of that suffix its parent may make (`free`) that holds nothing a render its memo keeps loses
 * (`keptElements`), of which one at least is not inert; none of another run.
 */
function lazyOf(
  reading: ElementReading,
  run: readonly JsxChild[],
  free: (node: Node) => boolean,
): readonly JsxChild[] {
  const { claims, context } = reading;
  if (!context.packageReact) return [];
  const subtree = { children: run, kind: 'siblings' } as const;
  if (!fieldFormInputs(claims.component, claims.sides, subtree, context.database)) return [];
  const region = fieldFormRegion(claims.component, claims.sides, run, () => claims.graph);
  if (region === undefined) return [];
  const suffix = new Set<Node>(region.suffix);
  const rendered = run.filter((child) => isRenderedChild(child));
  let first = rendered.length;
  for (let node = rendered[first - 1]; node !== undefined; node = rendered[first - 1]) {
    if ((!isJsxElement(node) && !isJsxSelfClosingElement(node)) || !free(node)) break;
    first -= 1;
  }
  const last = rendered.slice(first).filter((node) => suffix.has(node));
  const work = last.some((node) => !reading.inert(node));
  return work && last.every((node) => reading.kept(node)) ? last : [];
}

/**
 * What the parent of a unit of `run`, which claims `claimed`, makes of it: nothing as it is of more
 * nodes than `LIMITS.eager`, each of which the unit renders as its own JSX then.
 */
export function madeOf(
  reading: ElementReading,
  run: readonly JsxChild[],
  claimed: readonly BrowserStatement[],
): Made {
  const free = freeOf(reading, new Set(statementNodes(claimed)));
  const lazy = lazyOf(reading, run, free);
  if (lazy.length > 0) return { eager: [], lazy };
  const eager = eagerOf(reading, run, free);
  return eager.length > LIMITS.eager ? NOTHING_MADE : { eager, lazy: [] };
}

/**
 * The element props a unit of `run` takes of `made`, named by `fresh`: of what is made lazily, one
 * prop by the names today's field form writes it by (`writtenFieldForm`) — the function that makes
 * it, React's `useMemo`, the nodes made, each element made before them (`madeFirst`); of each node
 * made as it is, a prop — `children` the first, `element1` and on the others — held by a fresh name,
 * as today's region holds its fixed child.
 */
export function elementProps(
  made: Made,
  run: readonly JsxChild[],
  fresh: (base: string) => string,
): readonly ElementProp[] {
  if (made.lazy.length > 0) {
    const local = fresh('renderFieldSuffix');
    const memo = fresh('useFieldSuffix');
    const nodes = fresh('fieldSuffix');
    const lazy = { first: madeFirst(run, made.lazy, fresh), made: nodes, memo };
    return [{ lazy, local, prop: SUFFIX_PROP, run: made.lazy }];
  }
  return made.eager.map((node, at) => {
    const prop = at === 0 ? 'children' : `element${String(at)}`;
    return { lazy: undefined, local: fresh('fixedMarkup'), prop, run: [node] };
  });
}
