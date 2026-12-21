import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isCallExpression,
  isClassExpression,
  isFunctionExpression,
  isIdentifier,
  isNewExpression,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type NewExpression,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { isMember } from './closed-kept-carried.ts';
import { declarationOf } from './closed-kept-names.ts';
import { insideOf } from './uses.ts';

/**
 * The calls a module makes as it loads, by their syntax alone, as the rule of them reads them
 * (`closed-at-load.ts`): a call, a `new` and a tag alike, what each calls and hands on, and what an
 * expression is reached from; and how a reason says what one runs, hands on or writes.
 */

/** A call, a `new`, or a tagged template, which calls its tag. */
export type Called = CallExpression | NewExpression | TaggedTemplateExpression;

/** Whether `node` is one. */
export function isCalled(node: Node): node is Called {
  return isCallExpression(node) || isNewExpression(node) || isTaggedTemplateExpression(node);
}

/** What `call` calls. */
export function calleeOf(call: Called): Expression {
  return insideOf(isTaggedTemplateExpression(call) ? call.tag : call.expression);
}

/** What `call` hands on: its arguments, past a spread, or what its template substitutes. */
export function handedTo(call: Called): readonly Expression[] {
  if (!isTaggedTemplateExpression(call)) {
    return (call.arguments ?? []).map((each) => (isSpreadElement(each) ? each.expression : each));
  }
  const { template } = call;
  return isTemplateExpression(template)
    ? template.templateSpans.map((each) => each.expression)
    : [];
}

/** What each expression is reached from (`rootOf`), read once: a chain of calls is no square of them. */
const ROOTS = new WeakMap<Node, Expression>();

/** What `node` is reached from, down its members, calls and tags: `z` of `z.string().min(1)`. */
export function rootOf(node: Expression): Expression {
  const passed: Expression[] = [];
  let at = insideOf(node);
  let root = ROOTS.get(at);
  while (root === undefined && (isMember(at) || isCalled(at))) {
    passed.push(at);
    at = isMember(at) ? insideOf(at.expression) : calleeOf(at);
    root = ROOTS.get(at);
  }
  root ??= at;
  for (const each of passed) {
    ROOTS.set(each, root);
  }
  return root;
}

/** Whether `node` is a function or a class written where it is used. */
function isWrittenHere(node: Node): boolean {
  return isArrowFunction(node) || isFunctionExpression(node) || isClassExpression(node);
}

/**
 * Whether `call` loads a module it names, `import('./x')` or `require('./x')` of the language's: a
 * module the rule is asked of by itself.
 */
export function loadsNamed(call: Called): boolean {
  if (!isCallExpression(call)) {
    return false;
  }
  const callee = calleeOf(call);
  const [specifier] = call.arguments;
  return (
    callee.kind === SyntaxKind.ImportKeyword ||
    (isIdentifier(callee) &&
      callee.text === 'require' &&
      declarationOf(callee) === undefined &&
      specifier !== undefined &&
      isStringLiteral(specifier))
  );
}

/** How long a reason quotes the code it names, at most. */
const QUOTED = 60;

/** What a reason says to do of what counts. */
export const REMEDIES = {
  /** Of a call of another module's function within a table's columns. */
  columns: 'declare its columns as a constant of that module and spread it into each table',
  /** Of what another module gives, or of a class of the module's own. */
  module:
    'run it inside the function that reads, or take the value from a module that reaches neither the database nor a builder',
  reads: 'run it inside the function that reads, or make the value of literals alone',
} as const;

/** What counts, as a reason says it, and what to do of it. */
export interface Found {
  readonly said: string;
  readonly remedy: keyof typeof REMEDIES;
}

/** `node`'s text as a reason quotes it: on one line, and cut where it is long. */
export function quoted(node: Node): string {
  const lines = node.getText().split('\n');
  const text = lines.map((line) => line.trim()).join('');
  return text.length > QUOTED ? `${text.slice(0, QUOTED)}…` : text;
}

/**
 * How a reason names `call` as what runs: by the call nearest what it is reached from,
 * `orm.select(…)` of `orm.select({ … }).from(projects).$dynamic()`; `(…)()` of a function written
 * there.
 */
export function runAs(call: Called): string {
  if (isTaggedTemplateExpression(call)) {
    return `the tag \`${quoted(call.tag)}\``;
  }
  let first = call;
  for (let at = calleeOf(call); isMember(at) || isCallExpression(at);) {
    if (isCallExpression(at) && isCallExpression(call)) {
      first = at;
    }
    at = insideOf(at.expression);
  }
  const callee = calleeOf(first);
  if (isWrittenHere(callee)) {
    return '`(…)()`';
  }
  const made = isNewExpression(first) ? 'new ' : '';
  return `\`${made}${quoted(callee)}(${(first.arguments ?? []).length === 0 ? '' : '…'})\``;
}

/** How a reason names `call` as what it hands something to: `` `new Set(…)` ``, `` the tag `sql` ``. */
export function handedAs(call: Called): string {
  if (isTaggedTemplateExpression(call)) {
    return runAs(call);
  }
  return `\`${isNewExpression(call) ? 'new ' : ''}${quoted(calleeOf(call))}(…)\``;
}
