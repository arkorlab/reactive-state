import {
  type Identifier,
  isArrayBindingPattern,
  isBindingElement,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  type JsxChild,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import { effectful } from './boundary-legality-order.ts';
import { runHolds, standsIn } from './boundary-legality-reading.ts';
import { scopeObservers } from './boundary-legality-scope.ts';
import { type BrowserStatement, ownedState, statementNode } from './boundary-plan.ts';
import { unwrapped } from './bounded.ts';
import { isReactUseState } from './browser-only.ts';
import { slotChild } from './client-subtree.ts';
import { bindingsOf } from './component-bindings.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { jsxTextChild } from './entities.ts';
import { readOnce } from './read-once.ts';
import { stateOnlyHook } from './region-owner.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';

/**
 * What a run of a public unit's JSX claims, of the private units the generic planner draws inside it
 * (`plan-boundary-private.ts`), by bindings, not by positions. The sources are the statements of
 * state: an authority's subscription, which may change at any time; and a local state — the
 * framework's, React's own `useState`, a custom hook's of its state alone (`stateOnlyHook`) — which
 * changes where its setter is reached from the run, or of React's state kept as its tuple, where the
 * run calls its element 1. A run claims each statement its unit runs that the run reaches, but for
 * one whose effects keep their order (`effectful`), whose every read of its value lies in the run or
 * in a statement it claims; and a run is no private unit's where what its code — but the JSX its
 * parent makes for it (`plan-boundary-elements.ts`) — reads besides is none a private unit may be
 * handed — a prop, a constant, a hook's value, the value of a state the authority does not start —
 * or where it renders a slot or a site, which it would read of the part, or its code holds what may
 * observe its scope as a whole, as the hygiene of a plan reads it — what the authority evaluates
 * aside (`scopeObservers`) — or nothing it claims changes. What a site sends and what a type reads,
 * which no dependency follows, the checks of a plan read (`boundary-legality-scope.ts`), as the
 * private units' legality loop asks them.
 */

/** What runs' claims are read with: the component, its sides and its dependencies. */
export interface ClaimReading {
  readonly component: Component;
  readonly sides: Sides;
  readonly graph: ComponentDependencies;
  /** The reads the browser runs. */
  readonly browser: ReadonlySet<Node>;
  /** The nodes a run renders of the part: each slot's, each site. */
  readonly part: readonly Node[];
  /** The nodes of its body that may observe their scope as a whole (`scopeObservers`). */
  readonly observers: readonly Node[];
}

/** What a run claims: the statements its unit runs, how many of them change, how it resolves. */
export interface Claim {
  /** In the order a client writes them. */
  readonly statements: readonly BrowserStatement[];
  /** How many of them may change: each a re-render of the unit alone. */
  readonly changes: number;
  /**
   * Whether the unit resolves a state of the authority's itself, of the states map: a local state
   * the authority starts, a custom hook's call it evaluates — whose input no unit above hands it.
   */
  readonly resolves: boolean;
}

/** What `component`'s runs' claims are read with. */
export function claimReading(
  component: Component,
  sides: Sides,
  graph: ComponentDependencies,
): ClaimReading {
  const part: Node[] = [
    ...sides.slots.map((slot) => slotChild(slot) ?? slot.unit),
    ...sides.sites.map((site) => site.element),
  ];
  const browser = new Set<Node>([...sides.browser.values.values()].flat());
  const observers = scopeObservers({ component, sides });
  return { browser, component, graph, observers, part, sides };
}

/** The entry of the authority's of `statement`'s state; none of a state the browser starts. */
function evaluatedOf(reading: ClaimReading, statement: BrowserStatement) {
  const state = ownedState(statement);
  return state && reading.sides.evaluated.find((each) => each.state === state);
}

/**
 * The state of the authority's `statement` declares whose input the public unit resolves for the
 * private unit that subscribes to it, as today's heading's: none of another.
 */
export function resolvedAbove(
  reading: ClaimReading,
  statement: BrowserStatement,
): OwnedState | undefined {
  const entry = evaluatedOf(reading, statement);
  return entry !== undefined && canBindField(entry) && entry.state.kind === 'state'
    ? entry.state
    : undefined;
}

/** The declaration of `statement` of a call of React's own `useState`; none of another. */
function nativeDeclaration(statement: BrowserStatement): VariableDeclaration | undefined {
  const node = statementNode(statement);
  if (node === undefined || !isVariableStatement(node)) return;
  const [declaration] = node.declarationList.declarations;
  const call = declaration?.initializer && unwrapped(declaration.initializer);
  return call !== undefined && isCallExpression(call) && isReactUseState(call.expression)
    ? declaration
    : undefined;
}

/** Whether `statement` declares a state: of the authority, the framework's, or React's own. */
export function stateSource(statement: BrowserStatement): boolean {
  return ownedState(statement) !== undefined || nativeDeclaration(statement) !== undefined;
}

/** The setter of React's own `useState` that `statement` declares: none of another statement. */
function nativeSetter(statement: BrowserStatement): Identifier | undefined {
  const name = nativeDeclaration(statement)?.name;
  const setter = name !== undefined && isArrayBindingPattern(name) ? name.elements[1] : undefined;
  const local = setter !== undefined && isBindingElement(setter) ? setter.name : undefined;
  return local !== undefined && isIdentifier(local) ? local : undefined;
}

/**
 * Whether `code`, which reaches `reached`, sets the state React's own `useState` keeps whole in
 * `statement`'s tuple, `counter` of `const counter = useState(0)`: by a call of its element 1,
 * `counter[1](…)`, or by a name bound to that element, `const set = counter[1]`, that it reaches —
 * not by a read of its value, `counter[0]`.
 */
function setsTuple(
  reading: ClaimReading,
  statement: BrowserStatement,
  code: readonly Node[],
  reached: ReadonlySet<Node>,
): boolean {
  const tuple = nativeDeclaration(statement)?.name;
  if (tuple === undefined || !isIdentifier(tuple)) return false;
  for (const read of reading.graph.readsOf(tuple, 'browser')) {
    const access = read.parent;
    if (!isElementAccessExpression(access)) continue;
    const index = access.argumentExpression;
    if (!isNumericLiteral(index) || index.text !== '1') continue;
    const use = access.parent;
    if (isCallExpression(use) && use.expression === access && runHolds(code, use)) return true;
    if (isVariableDeclaration(use) && use.initializer === access && reached.has(use.name))
      return true;
  }
  return false;
}

/** The binding that changes the local state `statement` declares; none of another statement. */
function setterOf(statement: BrowserStatement): Identifier | undefined {
  const state = ownedState(statement);
  if (state?.kind === 'state') return state.setter;
  if (state === undefined) return nativeSetter(statement);
  return state.binding.kind === 'items' && stateOnlyHook(state)
    ? state.binding.names.get('1')
    : undefined;
}

/**
 * Whether `statement`'s state may change, of a run that reaches `reached`, whose code with what it
 * reaches is `code`: an authority's always; a local one where the run reaches its setter, or sets
 * the tuple React's `useState` keeps it in (`setsTuple`).
 */
function changes(
  reading: ClaimReading,
  statement: BrowserStatement,
  code: readonly Node[],
  reached: ReadonlySet<Node>,
): boolean {
  const entry = evaluatedOf(reading, statement);
  if (entry !== undefined && canBindField(entry)) return true;
  const setter = setterOf(statement);
  if (setter !== undefined && reached.has(setter)) return true;
  return setsTuple(reading, statement, code, reached);
}

/**
 * Whether a local state of the authority's — or a custom hook's call it evaluates — is declared by
 * `statement`, whose unit resolves it itself.
 */
function resolvesItself(reading: ClaimReading, statement: BrowserStatement): boolean {
  const entry = evaluatedOf(reading, statement);
  return entry !== undefined && (!canBindField(entry) || entry.state.kind === 'hook');
}

/** The nodes of `statements`, as written: none of `SITES`. */
export function statementNodes(statements: readonly BrowserStatement[]): readonly Node[] {
  return statements.flatMap((statement) => statementNode(statement) ?? []);
}

/** What `run` reaches, of the browser's dependencies of each of its nodes. */
export function reachedBy(reading: ClaimReading, run: readonly JsxChild[]): ReadonlySet<Node> {
  const reached = new Set<Node>();
  for (const node of run) {
    for (const dependency of reading.graph.dependenciesOf(node, 'browser')) reached.add(dependency);
  }
  return reached;
}

/** Each read the browser runs of what `statement` declares. */
function readsOf(reading: ClaimReading, statement: BrowserStatement): readonly Node[] {
  const node = statementNode(statement);
  return node === undefined ? [] : [...reading.graph.readsOf(node, 'browser')];
}

/** A read the browser runs of what the component declares. */
interface CodeRead {
  readonly read: Node;
  readonly definition: Node;
  /** Whether it reads the value of a state the authority starts, which a unit below is handed. */
  readonly handed: boolean;
}

/** The reads the browser runs, in the code of `root`, of what the component declares. */
function readsIn(reading: ClaimReading, root: Node): readonly CodeRead[] {
  const { component, sides } = reading;
  const { bindingAt, definitions } = bindingsOf(component);
  const found: CodeRead[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    node.forEachChild((child) => {
      pending.push(child);
    });
    const read = isIdentifier(node) && reading.browser.has(node) ? bindingAt.get(node) : undefined;
    const definition = read && definitions.get(read);
    if (definition === undefined) continue;
    const value = component.states.find((state) => state.kind === 'state' && state.value === read);
    const handed = value !== undefined && sides.evaluated.some((each) => each.state === value);
    found.push({ definition, handed, read: node });
  }
  return found;
}

/** The reads in the code of a node (`readsIn`), once of each node. */
const readsUnder = readOnce((reading: ClaimReading) => {
  const read = (root: Node): readonly CodeRead[] => readsIn(reading, root);
  return readOnce(read);
});

/**
 * Whether what `code`, a private unit's, reads of the component may be handed it, of the
 * statements it runs (`claimed`): what it runs, an import, and the value of a state the authority
 * starts, which a unit above holds (`handedTo`) — but in `made`, which its parent makes.
 */
function handable(
  reading: ClaimReading,
  code: readonly Node[],
  claimed: ReadonlySet<Node>,
  made: ReadonlySet<Node>,
): boolean {
  const reads = code.flatMap((root) => readsUnder(reading)(root));
  return reads.every(
    ({ definition, handed, read }) => handed || claimed.has(definition) || standsIn(made, read),
  );
}

/** What JSX writes: how many elements, and how many characters of static text. */
interface Written {
  readonly elements: number;
  readonly text: number;
}

/**
 * The static text `node` renders, as React's transform makes it a child: JSX text, or a string in
 * braces among the children of an element or a fragment; none of another node.
 */
function staticText(node: Node): string {
  if (isJsxText(node)) return jsxTextChild(node.text) ?? '';
  if (!isJsxExpression(node) || node.expression === undefined) return '';
  if (!isJsxElement(node.parent) && !isJsxFragment(node.parent)) return '';
  const value = unwrapped(node.expression);
  return isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value) ? value.text : '';
}

/** What the JSX of `root` writes, but for what it renders of the part (`part`). */
function writtenIn(reading: ClaimReading, root: Node): Written {
  let [elements, text] = [0, 0];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (reading.part.includes(node)) continue;
    if (isJsxElement(node) || isJsxSelfClosingElement(node)) elements += 1;
    text += staticText(node).length;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return { elements, text };
}

/** What each node writes (`writtenIn`), counted once of each. */
const writtenBy = readOnce((reading: ClaimReading) => {
  const count = (root: Node): Written => writtenIn(reading, root);
  return readOnce(count);
});

/** How many JSX elements `roots` write, but for what they render of the part (`part`). */
export function elementsIn(reading: ClaimReading, roots: readonly Node[]): number {
  let count = 0;
  for (const root of roots) count += writtenBy(reading)(root).elements;
  return count;
}

/** How many characters of static text `roots` write, but for what they render of the part. */
export function textIn(reading: ClaimReading, roots: readonly Node[]): number {
  let count = 0;
  for (const root of roots) count += writtenBy(reading)(root).text;
  return count;
}

/**
 * The statements claimed by a stable run of JSX. A claim covers every instance
 * of the run in the source, so all reads across exits must either lie in those
 * instances or in other statements the run claims. A guard, a declaration that
 * stays in its block or any sibling can therefore keep a state in the parent.
 */
export function claimedOf(
  reading: ClaimReading,
  positions: readonly (readonly JsxChild[])[],
  owned: readonly BrowserStatement[],
): readonly BrowserStatement[] | undefined {
  const run = positions.flat();
  if (reading.part.some((node) => runHolds(run, node))) return undefined;
  const reached = reachedBy(reading, run);
  let claimed = owned.filter((statement) => {
    const node = statementNode(statement);
    return node !== undefined && reached.has(node) && !effectful(statement);
  });
  for (let size = -1; size !== claimed.length;) {
    size = claimed.length;
    const nodes: readonly Node[] = [...run, ...statementNodes(claimed)];
    const code = new Set(nodes);
    claimed = claimed.filter((statement) =>
      readsOf(reading, statement).every((read) => standsIn(code, read)),
    );
  }
  return claimed;
}

/**
 * What `run` claims of `claimed`, the statements it claims (`claimedOf`), its parent making the
 * JSX of `made` for it (`plan-boundary-elements.ts`): none where it may observe its scope, reads —
 * but in `made` — what no private unit may be handed, or claims nothing that changes.
 */
export function claimOf(
  reading: ClaimReading,
  run: readonly JsxChild[],
  claimed: readonly BrowserStatement[],
  made: ReadonlySet<Node>,
): Claim | undefined {
  const nodes = statementNodes(claimed);
  const code = [...run, ...nodes];
  const opaque = reading.observers.some((node) => runHolds(code, node));
  if (opaque || !handable(reading, code, new Set(nodes), made)) {
    return undefined;
  }
  const reached = reachedBy(reading, run);
  const reaching = [...run, ...reached];
  const changing = claimed.filter((statement) =>
    changes(reading, statement, reaching, reached),
  ).length;
  if (changing === 0) return undefined;
  const resolves = claimed.some((statement) => resolvesItself(reading, statement));
  return { changes: changing, resolves, statements: claimed };
}
