import { type CallExpression, isSourceFile, type Node } from 'typescript/ast';

import { opaqueNodes, printedPath, unitPath } from './boundary-legality-positions.ts';
import {
  codeUnit,
  type PlanReading,
  returnedRoots,
  statementsByUnit,
} from './boundary-legality-reading.ts';
import { type BrowserStatement, ownedState, statementNode, type Unit } from './boundary-plan.ts';
import { namesHook, reactRenderHook } from './browser-only.ts';
import { readOnce } from './read-once.ts';
import { stateOnlyHook } from './region-owner.ts';
import { hooksCalled } from './render-hooks.ts';

/**
 * Where React asks for the ids of a plan's printed tree (`useId`): the path of forks it counts down
 * to each opaque node (`boundary-legality-positions.ts`), and to the unit that runs each call of
 * the component's own that may ask for an id, with the calls the unit runs before it, which React
 * counts; and, above each, the units that ask for one, below each of which React adds a level. The
 * compile writes a generic plan only where each is today's plan's (`genericChoice`), by which an
 * earlier render of today's hydrates.
 */

/** React's hooks that ask for no id: all but `useId`. */
const NO_ID: ReadonlySet<string> = new Set([
  'use',
  'useActionState',
  'useCallback',
  'useContext',
  'useDebugValue',
  'useDeferredValue',
  'useEffect',
  'useEffectEvent',
  'useImperativeHandle',
  'useInsertionEffect',
  'useLayoutEffect',
  'useMemo',
  'useOptimistic',
  'useReducer',
  'useRef',
  'useState',
  'useSyncExternalStore',
  'useTransition',
]);

/** Whether the hook `call` calls may ask for an id: React's `useId`, or a custom hook. */
function asksId({ expression }: CallExpression): boolean {
  return !namesHook(expression, NO_ID) && reactRenderHook(expression) === undefined;
}

/**
 * The calls of `statement`'s that may ask for an id: none of the framework's own state, nor of a
 * custom hook of its state alone (`stateOnlyHook`).
 */
function askingCalls(statement: BrowserStatement): readonly CallExpression[] {
  const node = statementNode(statement);
  if (node === undefined) return [];
  const state = ownedState(statement);
  const other = state?.kind === 'hook' && !stateOnlyHook(state);
  return hooksCalled(node).filter((call) => (call === state?.call ? other : asksId(call)));
}

/** The calls that may ask for an id each unit runs, by the unit, in the order written. */
const askedBy = readOnce((reading: PlanReading): ReadonlyMap<number, readonly CallExpression[]> => {
  const asked = new Map<number, CallExpression[]>();
  const add = (unit: number, calls: readonly CallExpression[]): void => {
    if (calls.length > 0) asked.set(unit, [...(asked.get(unit) ?? []), ...calls]);
  };
  for (const [unit, statements] of statementsByUnit(reading.plan)) {
    for (const statement of statements) add(unit, askingCalls(statement));
  }
  const rendered = returnedRoots(reading.context.component).flatMap((root) => hooksCalled(root));
  for (const call of rendered) {
    const unit = asksId(call) ? codeUnit(reading, call) : undefined;
    if (unit !== undefined) add(unit, [call]);
  }
  return new Map([...asked].map(([at, calls]) => [at, calls.toSorted((a, b) => a.pos - b.pos)]));
});

/** The innermost unit `node` renders in, where it is written; none of the view's. */
function standingIn(reading: PlanReading, node: Node): Unit | undefined {
  const { runs } = reading.index;
  for (let at = node; !isSourceFile(at); at = at.parent) {
    const unit = runs.get(at);
    if (unit !== undefined) return unit;
  }
  return reading.plan.units.find((unit) => unit.at === 'return');
}

/** The paths of the units that ask for an id from `unit` up, the outermost first. */
function askingAbove(reading: PlanReading, unit: Unit | undefined): readonly string[] {
  const paths: string[] = [];
  for (let at = unit; at !== undefined; at = reading.plan.units[at.parent ?? -1]) {
    if (askedBy(reading).has(at.id)) paths.push(unitPath(reading, at));
  }
  return paths.toReversed();
}

/**
 * Where React asks for an id in the printed tree of `reading`'s plan: of each opaque node, its
 * path below the units that ask; of each call of the component's own that may ask, its unit's, and
 * its place among the unit's.
 */
export function idPaths(reading: PlanReading): ReadonlyMap<Node, string> {
  const paths = new Map<Node, string>();
  for (const node of opaqueNodes(reading.context)) {
    const above = askingAbove(reading, standingIn(reading, node));
    paths.set(node, [...above, printedPath(reading, node)].join(' > '));
  }
  for (const [unit, calls] of askedBy(reading)) {
    const above = askingAbove(reading, reading.plan.units[unit]);
    for (const [at, call] of calls.entries()) paths.set(call, [...above, String(at)].join(' > '));
  }
  return paths;
}
