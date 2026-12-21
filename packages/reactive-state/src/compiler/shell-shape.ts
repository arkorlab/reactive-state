import { realpathSync } from 'node:fs';

import {
  type AsExpression,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isNonNullExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSourceFile,
  isTypeAssertion,
  isVariableDeclarationList,
  type JsxElement,
  type JsxSelfClosingElement,
  type Node,
  type NonNullExpression,
  type ParenthesizedExpression,
  type SatisfiesExpression,
  SyntaxKind,
  type TypeAssertion,
} from 'typescript/ast';

import type { ShellRegistration } from '../routing.ts';
import { isFunctionLike } from './answers.ts';
import { callsDirectEval } from './direct-eval.ts';
import type { CompiledComponent } from './emit-app.ts';
import type { ChildJudgement } from './manifest.ts';
import {
  identifierAttributes,
  isBlank,
  isSuspense,
  namesOf,
  type PageNames,
  returnedElement,
  tagOf,
} from './page-shape.ts';
import { freeReads } from './scope.ts';
import {
  aroundReason,
  besideReason,
  besideRoot,
  clientReason,
  componentFacts,
  heldReason,
  type Judging,
  reachedReason,
  type RouteAround,
  saidOf,
  writtenReason,
} from './shareability.ts';
import { byCodeUnits } from './splice.ts';

/**
 * Whether a route whose document is no one artifact for every visitor may be a shell
 * (`ShellRegistration`): the document the route's page renders, prerendered once for every visitor
 * with the parts each visitor's own left to come, which each visitor's gate decides of before a byte
 * of it is sent, and each visitor's resume completes. Judged of its code, as conservatively as a
 * shared route is (`judgeRoute`), of all but what runs for each visitor:
 *
 * - its root decides the visitor and answers one element alone: its statements — its guards, which
 *   the gate runs for each visitor, reading what they will — then `return <Child … />`, a reactive
 *   component given the root's props alone, each as it is, no key, no children — so that the
 *   element is the same for every visitor the root lets past;
 * - what that element renders, of every component it reaches — a component directly inside a
 *   `<Suspense>` that is no shared child aside (`childJudgements`): a hole, each visitor's, whose own
 *   code is not judged — reads nothing a shared route may not (`SAYINGS`), and holds no state the
 *   page writes, nor renders a site of one (`clientReason`), and neither does the page nor what
 *   renders around it (`aroundReason`, `besideReason`, `writtenReason`);
 * - and it leaves at least one hole: a document with none is no shell, every visitor's whole.
 *
 * The guards of the route's middleware run for each visitor at the gate as the root's do: what they
 * read is not judged. Where the route may not be a shell, why, in a few words: it is rendered for
 * each request, as before.
 */

export type ShellJudgement = { readonly shell: ShellRegistration } | { readonly reason: string };

/** The element a root answers, with the root props it hands it by the child's prop. */
interface Answered {
  readonly child: string;
  readonly props: ReadonlyMap<string, string>;
}

/** Each node of `body`, but what a function inside it holds, which runs at no time of the root's. */
function visitOwn(body: Node, visit: (node: Node) => void): void {
  const walk = (node: Node): void => {
    visit(node);
    if (!isFunctionLike(node)) {
      node.forEachChild(walk);
    }
  };
  body.forEachChild(walk);
}

/** The prefix operators that write what they stand before: `++name`, `--name`; `!name` reads it. */
const INCREMENTING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.MinusMinusToken,
  SyntaxKind.PlusPlusToken,
]);

/** Whether `kind` is an assignment's operator: `=`, and every one that computes and assigns. */
function assigns(kind: SyntaxKind): boolean {
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
}

/**
 * Whether `target` — what an assignment, an increment or a `for…in`/`for…of` writes — is `name`, or
 * a pattern that destructures into it. A property of something, or an element, is no write of the
 * name; a pattern's key names a property, not what it writes. Any other name it holds counts: a
 * default's reading of it among them, which only costs the route its shell.
 */
function targets(target: Node, name: string): boolean {
  if (isIdentifier(target)) {
    return target.text === name;
  }
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target)) {
    return false;
  }
  let found = false;
  target.forEachChild((child) => {
    if (!isPropertyAssignment(target) || child !== target.name) {
      found ||= targets(child, name);
    }
  });
  return found;
}

/**
 * Whether `body` writes `name`: an assignment to it, by itself or destructured, an increment of it,
 * or a `for…in`/`for…of` that sets it — the functions it declares among it, any of which may run
 * before the root answers — or runs code made of text where it sees the name (a direct `eval`),
 * which may write it. A function's own of the same name counts as well: never a shell missed for a
 * write, at the cost of one for a name it shadows.
 */
function writes(body: Node, name: string): boolean {
  let found = false;
  const walk = (node: Node): void => {
    if (callsDirectEval(node)) {
      found = true;
    } else if (isBinaryExpression(node) && assigns(node.operatorToken.kind)) {
      found ||= targets(node.left, name);
    } else if (
      (isPrefixUnaryExpression(node) && INCREMENTING.has(node.operator)) ||
      isPostfixUnaryExpression(node)
    ) {
      found ||= targets(node.operand, name);
    } else if (
      (isForInStatement(node) || isForOfStatement(node)) &&
      !isVariableDeclarationList(node.initializer)
    ) {
      found ||= targets(node.initializer, name);
    }
    node.forEachChild(walk);
  };
  body.forEachChild(walk);
  return found;
}

/** How many `return`s the root's own body has. */
function returnsIn(body: Node): number {
  let count = 0;
  visitOwn(body, (node) => {
    if (isReturnStatement(node)) {
      count += 1;
    }
  });
  return count;
}

/**
 * The element `root` answers (see above), or why it answers no one element for every visitor it
 * lets past.
 */
function answeredOf(
  root: CompiledComponent,
): { readonly answered: Answered } | { readonly reason: string } {
  const { component, sides } = root;
  const { declaration, props, server, states } = component;
  if (component.render !== undefined && states.length === 0 && component.native.size === 0) {
    return { reason: 'has a client part, which a shell root cannot contain' };
  }
  const body = declaration.body;
  if (body === undefined || states.length > 0 || component.render !== undefined) {
    return { reason: 'holds a state, which each session’s frame carries' };
  }
  const element = returnedElement(server.at(-1));
  if (element === undefined || !isJsxSelfClosingElement(element) || returnsIn(body) !== 1) {
    return { reason: 'answers otherwise than with one element, last' };
  }
  const tag = tagOf(element);
  const child = isIdentifier(tag) ? sides.refs.components.get(tag.text) : undefined;
  if (child === undefined) {
    return { reason: 'answers an element of no reactive component' };
  }
  const attributes = identifierAttributes(element.attributes);
  if (attributes === undefined || attributes.has('key')) {
    return { reason: `hands \`${child}\` what is no prop of its own as it is` };
  }
  const given = new Map<string, string>();
  for (const [name, local] of attributes) {
    const prop = props.find((each) => each.local.text === local);
    if (prop === undefined || prop.node || writes(body, local)) {
      return { reason: `hands \`${child}\` \`${local}\`, which is no prop of its own as it is` };
    }
    given.set(name, prop.name);
  }
  return { answered: { child, props: given } };
}

/** The component of an element's tag, where it is a reactive component's. */
function componentOf(
  element: JsxElement | JsxSelfClosingElement,
  compiled: CompiledComponent,
): string | undefined {
  const tag = tagOf(element);
  return isIdentifier(tag) ? compiled.sides.refs.components.get(tag.text) : undefined;
}

/** The operators whose answer is one of their operands: `&&`, `||`, `??`. */
const SELECTING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * Whether `node` holds what it wraps as it is, the build erasing the rest: parentheses, `as`,
 * `satisfies`, `!` and a type written before it, `<T>x`.
 */
function wraps(
  node: Node,
): node is
  | AsExpression
  | NonNullExpression
  | ParenthesizedExpression
  | SatisfiesExpression
  | TypeAssertion {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node) ||
    isTypeAssertion(node)
  );
}

/**
 * Whether `parent` answers `child` as it stands, as an element's child: the expression of `{…}`,
 * one wrapped (`wraps`), a branch of a condition, an operand of `&&`, `||` or `??`, an element of an
 * array's literal — each a child as the authority renders a list (`treeOf`).
 */
function selects(parent: Node, child: Node): boolean {
  if (isJsxExpression(parent) || wraps(parent)) {
    return true;
  }
  if (isArrayLiteralExpression(parent)) {
    return !isSpreadElement(child);
  }
  if (isConditionalExpression(parent)) {
    return child === parent.whenTrue || child === parent.whenFalse;
  }
  return isBinaryExpression(parent) && SELECTING.has(parent.operatorToken.kind);
}

/**
 * What a child `{…}` of an element answers of what it holds, as the authority renders it there:
 * an element or a fragment, as it is wrapped too (`wraps`), a branch of a condition, an operand of
 * `&&`, `||` or `??`, each element of an array's literal.
 */
function selectedBy(expression: Node | undefined): readonly Node[] {
  const selected: Node[] = [];
  const queue: Node[] = expression === undefined ? [] : [expression];
  for (let node = queue.shift(); node !== undefined; node = queue.shift()) {
    if (wraps(node)) {
      queue.push(node.expression);
    } else if (isConditionalExpression(node)) {
      queue.push(node.whenTrue, node.whenFalse);
    } else if (isBinaryExpression(node) && SELECTING.has(node.operatorToken.kind)) {
      queue.push(node.left, node.right);
    } else if (isArrayLiteralExpression(node)) {
      queue.push(...node.elements.filter((element) => !isSpreadElement(element)));
    } else {
      selected.push(node);
    }
  }
  return selected;
}

/** How a component reads React's `<Suspense>`: the file's names, and its own reads of them. */
interface SuspenseNames {
  readonly names: PageNames;
  /** The component's reads no declaration of its own answers (`freeReads`). */
  readonly free: ReadonlySet<Node>;
}

/**
 * Whether `node` is React's `<Suspense>` as the component reads it where it stands: its tag the
 * file's name of it (`isSuspense`), read of the file's top level — no scope of the component's
 * declaring it again, as a wrapper of its own that defers nothing.
 */
function isSuspenseOf(node: Node, { free, names }: SuspenseNames): node is JsxElement {
  if (!isJsxElement(node) || !isSuspense(tagOf(node), names)) {
    return false;
  }
  let tag = tagOf(node);
  while (isPropertyAccessExpression(tag)) {
    tag = tag.expression;
  }
  return free.has(tag);
}

/**
 * Whether `node` stands directly inside a `<Suspense>` (`isSuspenseOf`), through fragments and
 * what a child `{…}` selects alone (`selects`): a fragment, or a selection, that stands anywhere
 * else holds nothing a `<Suspense>` defers.
 */
function heldBySuspense(node: Node, suspense: SuspenseNames): boolean {
  let child = node;
  let { parent } = node;
  while (isJsxFragment(parent) || selects(parent, child)) {
    child = parent;
    ({ parent } = parent);
  }
  return isSuspenseOf(parent, suspense);
}

/** Whether `node` stands in `server`, a component's server part: what the authority runs of it. */
function inServerPart(node: Node, server: ReadonlySet<Node>): boolean {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    if (server.has(at)) {
      return true;
    }
  }
  return false;
}

/**
 * The reactive components `compiled`'s code renders directly inside a `<Suspense>` — through
 * fragments — and nowhere else: what the authority defers of a render (`deferral.ts`). Its code
 * whole: a function it holds — a list's callback — and its browser part, whose slots the authority
 * renders too, render where they stand, which a hole is not.
 */
function suspendedIn(compiled: CompiledComponent, names: PageNames): ReadonlySet<string> {
  const inside = new Set<string>();
  const outside = new Set<string>();
  const suspense = { free: new Set<Node>(freeReads(compiled.component.declaration)), names };
  const server = new Set<Node>(compiled.component.server);
  const within = (children: readonly Node[]): void => {
    for (const child of children) {
      if (isJsxFragment(child)) {
        within(child.children);
      } else if (isJsxExpression(child)) {
        within(selectedBy(child.expression));
      } else if (isJsxElement(child) || isJsxSelfClosingElement(child)) {
        const id = componentOf(child, compiled);
        if (id !== undefined) {
          inside.add(id);
        }
      }
    }
  };
  // A hole of the server part's, which the authority renders — its functions, a list's callback,
  // among it — where a `<Suspense>` holds it.
  const held = (node: Node): void => {
    if (isSuspenseOf(node, suspense)) {
      within(node.children.filter((child) => !isBlank(child)));
    }
    node.forEachChild(held);
  };
  for (const statement of compiled.component.server) {
    held(statement);
  }
  // And no element of the component's anywhere — its browser part's, whose slots the authority
  // renders where they stand, among them — that no `<Suspense>` holds.
  const loose = (node: Node): void => {
    if (isJsxElement(node) || isJsxSelfClosingElement(node)) {
      const id = componentOf(node, compiled);
      // The browser part's slots the authority renders where they stand, a `<Suspense>` around
      // them or none: only the server part's defers what it holds.
      if (id !== undefined && !(inServerPart(node, server) && heldBySuspense(node, suspense))) {
        outside.add(id);
      }
    }
    node.forEachChild(loose);
  };
  const { body } = compiled.component.declaration;
  if (body !== undefined) {
    loose(body);
  }
  // `Set#difference`, which the TypeScript lib here types none of.
  const only = new Set<string>();
  for (const id of inside) {
    if (!outside.has(id)) {
      only.add(id);
    }
  }
  return only;
}

/**
 * The components the element of `child` renders, each once, every hole aside (see above), and the
 * holes: components directly inside a `<Suspense>` that are no shared child.
 */
function outerOf(
  child: string,
  judging: Judging,
  children: ReadonlyMap<string, ChildJudgement>,
): { readonly tree: readonly CompiledComponent[]; readonly holes: ReadonlySet<string> } {
  const tree: CompiledComponent[] = [];
  const suspended = new Set<string>();
  const seen = new Set<string>();
  const queue = [child];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const compiled = judging.components.get(id);
    if (compiled === undefined || seen.has(id)) {
      continue;
    }
    seen.add(id);
    tree.push(compiled);
    const held = suspendedIn(compiled, namesOf(compiled.component.sourceFile));
    const refs = new Set(compiled.sides.refs.components.values());
    for (const ref of refs) {
      if (held.has(ref) && children.get(ref)?.shareable !== true) {
        suspended.add(ref);
      } else {
        queue.push(ref);
      }
    }
  }
  // A component one parent holds in a `<Suspense>` that another renders outside every one is the
  // tree's where the other renders it: read as the rest of the tree is, and no hole. A loop for
  // `Set#difference`, which the TypeScript lib here types none of.
  const holes = new Set<string>();
  for (const id of suspended) {
    if (!seen.has(id)) {
      holes.add(id);
    }
  }
  return { holes, tree };
}

/** Why a component of the shell's own tree keeps the route from being a shell, where one does. */
function treeReason(tree: readonly CompiledComponent[], judging: Judging): string | undefined {
  const parties = tree.map((compiled) => {
    const name = `\`${compiled.component.id}\``;
    const file = realpathSync(compiled.component.sourceFile.fileName);
    return { facts: componentFacts(compiled, judging), file, name };
  });
  const reached = saidOf(parties);
  if (reached !== undefined) {
    return reached;
  }
  for (const compiled of tree) {
    const said = clientReason(compiled);
    if (said !== undefined) {
      return `\`${compiled.component.id}\` ${said}`;
    }
  }
  return undefined;
}

/**
 * Why the shell's own tree keeps the route from being a shell, where it does: one rendering for
 * every visitor, inside its cached component, as a shared child's is (`reachedReason`) — a module's
 * state it reaches, which what runs for one visitor, its root among it, may change for the next.
 */
function outerReason(tree: readonly CompiledComponent[], judging: Judging): string | undefined {
  for (const compiled of tree) {
    const said = reachedReason(compiled, judging) ?? heldReason(compiled, judging);
    if (said !== undefined) {
      return `\`${compiled.component.id}\` ${said}`;
    }
  }
  return undefined;
}

/**
 * Whether the route around `around` may be a shell, and why not where it may not (see above): of
 * the props its root is given by its route's params (`params`, root prop by param), and each
 * component's judgement as a shared child (`children`).
 */
export function judgeShell(
  around: RouteAround,
  judging: Judging,
  context: {
    readonly params: Readonly<Record<string, string>>;
    readonly children: ReadonlyMap<string, ChildJudgement>;
  },
): ShellJudgement {
  const root = judging.components.get(around.root);
  const shaped = root === undefined ? { reason: 'is no reactive component' } : answeredOf(root);
  if ('reason' in shaped) {
    return { reason: `\`${around.root}\` ${shaped.reason}` };
  }
  const { answered } = shaped;
  const props: [string, string][] = [];
  for (const [name, prop] of answered.props) {
    const param = Object.hasOwn(context.params, prop) ? context.params[prop] : undefined;
    if (param === undefined) {
      return {
        reason: `\`${around.root}\` hands \`${answered.child}\` \`${prop}\`, a prop of no param of its route`,
      };
    }
    props.push([name, param]);
  }
  const { holes, tree } = outerOf(answered.child, judging, context.children);
  if (holes.size === 0) {
    return {
      reason: `\`${answered.child}\` renders no part a \`<Suspense>\` holds that is each visitor's own`,
    };
  }
  const reason =
    treeReason(tree, judging) ??
    outerReason(tree, judging) ??
    aroundReason(around, judging) ??
    besideReason(besideRoot(around, judging), judging) ??
    writtenReason(tree, around, judging);
  // Each key in order, as the manifest writes a registration's.
  const sorted = props.toSorted(([a], [b]) => byCodeUnits(a, b));
  return reason === undefined
    ? { shell: { child: answered.child, props: Object.fromEntries(sorted) } }
    : { reason };
}
