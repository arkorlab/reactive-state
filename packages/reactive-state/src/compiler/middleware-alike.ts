import {
  type BindingElement,
  type BindingName,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTemplateExpression,
  isTypeOfExpression,
  isVariableStatement,
  type ObjectLiteralElementLike,
  type PropertyAccessExpression,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { mayMakeCollection } from './collection-values.ts';
import type { Fail } from './errors.ts';
import type { ContextParameter, MiddlewareNames } from './middleware-reads.ts';
import { bindingIdentifiers } from './scope.ts';

/**
 * Whether a route middleware's constant of the params alone is computed alike wherever it is
 * written: one both the guard — which the authority runs — and the envelope — which the host runs
 * around each request — read is written into each, and computed by each, once for each, where the
 * middleware computes it once. It is the same value in both only where it is made of literals, the
 * context's params, and constants made so: no call, no global and no import, each of which a side
 * computes or reads as its own. The params are read past an `await` too — `(await params).id`,
 * `const { id } = await params` — as a page of Next.js reads its own: the params each part is handed are no promise, and an `await` answers them as they
 * are, in each part alike; of anything else an `await` is as it was, none of these. But a rest, at
 * any depth, of a param read so, or of a name given one, is none either: it makes a list, or an
 * object, of each part's own, `const { id: [first, ...tail] } = await params`. The closed rule, asked
 * first, refuses one both parts read, past an `await` or not (`closed-middleware.ts`).
 */

/** The kinds of a literal: a value written as it is. */
const LITERALS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.TrueKeyword,
]);

/** What a constant computed alike may read: names of the params and of constants so, and the context. */
interface Alike {
  /** The names the params are bound to, and each constant computed alike of them so far. */
  readonly names: Set<string>;
  /** The params read past an `await`, and what is read of them so; none where an `await` is none. */
  readonly awaited: Awaited | undefined;
  /** The context, bound whole: read alike by its `params` alone. */
  readonly context: string | undefined;
}

/** What is read past an `await` of the params. */
interface Awaited {
  /** The names the params are bound to whole: `params` of `{ params }`, `p` of `{ params: p }`. */
  readonly params: ReadonlySet<string>;
  /** Each constant computed alike so far of the params awaited, or of such a constant. */
  readonly names: Set<string>;
}

/** What a middleware of `context` starts reading alike: the names its params are bound to. */
function alikeOf(context: ContextParameter | undefined): Alike {
  if (context?.kind !== 'pattern') {
    const awaited = { names: new Set<string>(), params: new Set<string>() };
    return { awaited, context: context?.name.text, names: new Set() };
  }
  const names = [...context.properties].flatMap(([name, property]) =>
    property === 'params' ? [name] : [],
  );
  const params = context.pattern.elements.flatMap((element) => {
    const key = element.propertyName ?? element.name;
    const whole = key !== undefined && isIdentifier(key) && key.text === 'params';
    const { name } = element;
    return whole && name !== undefined && isIdentifier(name) ? [name.text] : [];
  });
  const awaited = { names: new Set<string>(), params: new Set(params) };
  return { awaited, context: undefined, names: new Set(names) };
}

/** Whether `name` is one of the params, or of a constant computed alike. */
function isAlikeName(name: string, { awaited, names }: Alike): boolean {
  return names.has(name) || awaited?.names.has(name) === true;
}

/** Whether `access` is the context's params, read off the context bound whole: `context.params`. */
function isContextParams(access: PropertyAccessExpression, alike: Alike): boolean {
  return (
    alike.context !== undefined &&
    isIdentifier(access.expression) &&
    access.expression.text === alike.context &&
    access.name.text === 'params'
  );
}

/**
 * Whether `node` is the params awaited, `await params` or `await context.params`, which answers them
 * as they are: read alike as they are, a member at a time, or taken apart by a pattern of no rest.
 */
function isAwaitedParams(node: Expression, alike: Alike): boolean {
  const value = unwrapped(node);
  if (alike.awaited === undefined || !isAwaitExpression(value)) {
    return false;
  }
  const params = unwrapped(value.expression);
  return isIdentifier(params)
    ? alike.awaited.params.has(params.text)
    : isPropertyAccessExpression(params) && isContextParams(params, alike);
}

/** Whether `value`, an operation, is one of operands computed alike: no assignment among them. */
function isAlikeOperation(value: Expression, alike: Alike): boolean {
  if (isBinaryExpression(value)) {
    const operator = value.operatorToken.kind;
    const assigns = operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
    return !assigns && isAlike(value.left, alike) && isAlike(value.right, alike);
  }
  if (isPrefixUnaryExpression(value)) {
    const counts =
      value.operator === SyntaxKind.PlusPlusToken || value.operator === SyntaxKind.MinusMinusToken;
    return !counts && isAlike(value.operand, alike);
  }
  if (isTypeOfExpression(value)) {
    return isAlike(value.expression, alike);
  }
  return (
    isConditionalExpression(value) &&
    [value.condition, value.whenTrue, value.whenFalse].every((each) => isAlike(each, alike))
  );
}

/** Whether a member of an object literal holds a value computed alike, under a key so. */
function isAlikeMember(member: ObjectLiteralElementLike, alike: Alike): boolean {
  if (isShorthandPropertyAssignment(member)) {
    return (
      member.objectAssignmentInitializer === undefined &&
      isIdentifier(member.name) &&
      isAlikeName(member.name.text, alike)
    );
  }
  if (isSpreadAssignment(member)) {
    return isAlike(member.expression, alike);
  }
  return (
    isPropertyAssignment(member) &&
    (!isComputedPropertyName(member.name) || isAlike(member.name.expression, alike)) &&
    isAlike(member.initializer, alike)
  );
}

/** Whether `value`, an object or an array written out, holds values computed alike alone. */
function isAlikeCollection(value: Expression, alike: Alike): boolean {
  if (isArrayLiteralExpression(value)) {
    return value.elements.every((element) => {
      return (
        isOmittedExpression(element) ||
        isAlike(isSpreadElement(element) ? element.expression : element, alike)
      );
    });
  }
  return (
    isObjectLiteralExpression(value) &&
    value.properties.every((member) => isAlikeMember(member, alike))
  );
}

/** Whether `node` is computed alike wherever it is written. */
function isAlike(node: Expression, alike: Alike): boolean {
  const value = unwrapped(node);
  if (LITERALS.has(value.kind)) {
    return true;
  }
  if (isIdentifier(value)) {
    return value.text === 'undefined' || isAlikeName(value.text, alike);
  }
  if (isPropertyAccessExpression(value)) {
    return (
      isContextParams(value, alike) ||
      isAwaitedParams(value.expression, alike) ||
      isAlike(value.expression, alike)
    );
  }
  if (isElementAccessExpression(value)) {
    const read = isAwaitedParams(value.expression, alike) || isAlike(value.expression, alike);
    return read && isAlike(value.argumentExpression, alike);
  }
  if (isTemplateExpression(value)) {
    return value.templateSpans.every((span) => isAlike(span.expression, alike));
  }
  return isAlikeOperation(value, alike) || isAlikeCollection(value, alike);
}

/**
 * Whether a binding — its defaults and its computed keys among it — reads alike alone, read in the
 * order the language binds it: each name it binds is added to `alike` once it is read so, for what
 * follows it to read (`[first, second = first]`) — of the params awaited, where `alike` reads them.
 */
function bindsAlike(name: BindingName, alike: Alike): boolean {
  if (isIdentifier(name)) {
    (alike.awaited?.names ?? alike.names).add(name.text);
    return true;
  }
  return name.elements.every((element) => {
    if (isOmittedExpression(element)) {
      return true;
    }
    const key = element.propertyName;
    const inner: BindingName | undefined = element.name;
    return (
      (key === undefined || !isComputedPropertyName(key) || isAlike(key.expression, alike)) &&
      (element.initializer === undefined || isAlike(element.initializer, alike)) &&
      (inner === undefined || bindsAlike(inner, alike))
    );
  });
}

/** `alike`, its names copied: what is read of the copy adds none to it. */
function copied({ awaited, context, names }: Alike): Alike {
  return {
    awaited: awaited && { names: new Set(awaited.names), params: awaited.params },
    context,
    names: new Set(names),
  };
}

/** Whether `name` is a pattern that binds a rest, at any depth of it. */
function bindsRest(name: BindingName): boolean {
  return (
    !isIdentifier(name) &&
    name.elements.some((element) => {
      const bound = isOmittedExpression(element) ? undefined : element.name;
      return bound !== undefined && (element.dotDotDotToken !== undefined || bindsRest(bound));
    })
  );
}

/**
 * What is read alike after `declaration`, where it is computed alike wherever it is written; none
 * where it is not. One that reads nothing past an `await` is read so first, and gives names as the
 * params'. One that does — the params awaited, a member of them or a pattern that takes them apart,
 * or a constant that gives one — binds no rest, and gives names read so in turn.
 */
function afterDeclaration(
  { initializer, name }: VariableDeclaration,
  alike: Alike,
): Alike | undefined {
  if (initializer === undefined) {
    return undefined;
  }
  const plain = { ...copied(alike), awaited: undefined };
  if (isAlike(initializer, plain) && bindsAlike(name, plain)) {
    return { ...plain, awaited: alike.awaited };
  }
  const after = copied(alike);
  const takesApart = isObjectBindingPattern(name) && isAwaitedParams(initializer, alike);
  const read = !bindsRest(name) && (takesApart || isAlike(initializer, after));
  return read && bindsAlike(name, after) ? after : undefined;
}

/**
 * What is read alike after `statement`, a `const` of the params alone, where it is computed alike
 * wherever it is written: its declarations in their order, each read with the names those before it
 * bind (`const key = params.id, tag = key + '-board'`); none where one of them is not.
 */
function afterStatement(statement: Statement, alike: Alike): Alike | undefined {
  if (!isVariableStatement(statement)) {
    return undefined;
  }
  let after: Alike | undefined = alike;
  for (const declaration of statement.declarationList.declarations) {
    after &&= afterDeclaration(declaration, after);
  }
  return after;
}

/** A constant of the params alone, as the split reads one: its statement, and what it declares. */
export interface ParamsConstant {
  readonly statement: Statement;
  readonly declares: readonly string[];
}

/** What the checks here read of the middleware's names. */
type Checking = Pick<MiddlewareNames, 'context' | 'fail' | 'readings'>;

/** Why a constant both parts read, computed so by each, is refused. */
function computedTwice(names: readonly string[]): string {
  const named = names.map((name) => `\`${name}\``).join(', ');
  return `${named}, read by the guard — which the authority runs — and by what the host runs around each request, before \`next\` or after it, would be computed by each of them, a value of each's own, where the middleware computes it once: only a constant of literals and the params alone is written into both. Read it on one side alone — what the guard reads in the guard, what is of the request where the host runs it — or compute it of literals and the params alone.`;
}

/**
 * Refuses each of `constants` — the middleware's constants of the params alone, in order — that
 * both the guard and the envelope read (`readByBoth`) where it is not computed alike: written into
 * each, it would be computed by each, once for each. Before any, one of a collection the code may
 * write, which each would hold its own of (`Readings.middleware.writtenConstant`), in the words of
 * what answers that.
 */
export function checkComputedOnce<T extends ParamsConstant>(
  constants: readonly T[],
  readByBoth: (constant: T) => boolean,
  { context, fail, readings }: Checking,
): void {
  const written = readings.writtenConstant(constants, readByBoth);
  if (written !== undefined) {
    fail(written.why, written.constant.statement);
  }
  let alike = alikeOf(context);
  for (const constant of constants) {
    const after = afterStatement(constant.statement, alike);
    if (after === undefined && readByBoth(constant)) {
      fail(computedTwice(constant.declares), constant.statement);
    }
    alike = after ?? alike;
  }
}

/** Why a default of the context's pattern both parts bind is refused. */
function boundTwice(names: readonly string[]): string {
  const named = names.map((name) => `\`${name}\``).join(', ');
  return `${named}, read by the guard — which the authority runs — and by what the host runs around each request, before \`next\` or after it, would be bound by each of them, the default each holds computed by each, a value of each's own, where the middleware computes it once: only a default of literals and the params alone is written into both. Read it on one side alone, or give it a default of literals and the params alone.`;
}

/** Which part of a middleware reads a name of its context: the guard, and what the host runs. */
interface ContextReaders {
  readonly guard: (name: string) => boolean;
  readonly host: (name: string) => boolean;
}

/** What a check of the context's pattern is handed: what it reads alike so far, and of what. */
interface Binding {
  readonly alike: Alike;
  /** Whether the element is of the context's `params`, whose names it reads alike once bound. */
  readonly params: boolean;
  /** Whether a pattern the element is within has a default of an object or an array written there. */
  readonly collected: boolean;
  /** Whether the element binds an object the context hands, its own prop: `params`, `request`. */
  readonly handed: boolean;
  /** Whether an array's pattern the element is within is written whole into each part that reads a name of it, as both do. */
  readonly whole: boolean;
  readonly readBy: ContextReaders;
  readonly fail: Fail;
  readonly readings: Checking['readings'];
}

/** Whether `node`, a default, may make an object or an array there, whose identity each part makes anew. */
function collection(node: Expression | undefined): boolean {
  return node !== undefined && mayMakeCollection(node);
}

/**
 * Refuses the default of `element`, and the key it computes, where either is not computed alike and
 * both parts bind it — each reads a name it binds, the same or another; then each element within
 * it, in the order the language binds them — a name of the params read alike by what follows once
 * it is bound so.
 */
function checkBound(element: BindingElement, binding: Binding): void {
  const { name, propertyName: key } = element;
  if (name === undefined) {
    return;
  }
  const bound = bindingIdentifiers(name).map((identifier) => identifier.text);
  const shared =
    binding.whole ||
    (bound.some((each) => binding.readBy.guard(each)) &&
      bound.some((each) => binding.readBy.host(each)));
  const computed = key !== undefined && isComputedPropertyName(key) ? key.expression : undefined;
  for (const value of [computed, element.initializer]) {
    if (value !== undefined && shared && !isAlike(value, binding.alike)) {
      binding.fail(boundTwice(bound), value);
    }
  }
  if (isIdentifier(name)) {
    // Where both parts bind it, each holds an object of its own: a write by one is lost.
    bindName(name, shared ? writtenReason(name, element, binding) : undefined, binding);
    return;
  }
  const within = {
    ...binding,
    collected: binding.collected || collection(element.initializer),
    handed: false,
    whole: binding.whole || (shared && isArrayBindingPattern(name)),
  };
  for (const inner of name.elements) {
    if (!isOmittedExpression(inner)) {
      checkBound(inner, within);
    }
  }
}

/**
 * Why `name`, which both parts bind, is refused, in the words of what answers
 * (`Readings.middleware.writtenOf`): where it holds an object the context hands, or a collection a
 * default or a rest gives, that the code may write.
 */
function writtenReason(
  name: Identifier,
  element: BindingElement,
  binding: Binding,
): string | undefined {
  // A rest makes a list or an object in each part, as a default of one does, `[first, ...tail]`:
  // bound by both where the pattern is written whole, it is one part's own where one alone reads it.
  const { guard, host } = binding.readBy;
  const rest = element.dotDotDotToken !== undefined && guard(name.text) && host(name.text);
  const held = binding.handed || binding.collected || collection(element.initializer) || rest;
  return held ? binding.readings.writtenOf(name) : undefined;
}

/**
 * Binds `name`, refused for `reason` where one is given; a name of the params is read alike by
 * what follows once it is bound.
 */
function bindName(name: Identifier, reason: string | undefined, binding: Binding): void {
  if (reason !== undefined) {
    binding.fail(reason, name);
  }
  if (binding.params) {
    binding.alike.names.add(name.text);
  }
}

/**
 * Refuses each default of the context's pattern — `({ params: { tenant = crypto.randomUUID() } },
 * next)`, `{ absent: { guardNonce, headerNonce } = makeNoncePair() }` — and each key it computes,
 * that is not computed alike where both the guard and the envelope bind it: where each reads a name
 * it binds (`readBy`), the same or another. The pattern is written into each part that reads its
 * names, and each would compute the default, once for each, where the middleware computes it once.
 */
export function checkContextDefaults(
  readBy: ContextReaders,
  { context, fail, readings }: Checking,
): void {
  if (context?.kind === 'whole') {
    // The context bound whole, as each part is handed one of its own: a write by one is lost.
    const { name } = context;
    const bound = readBy.guard(name.text) && readBy.host(name.text);
    const why = bound ? readings.writtenOf(name) : undefined;
    if (why !== undefined) {
      fail(why, name);
    }
    return;
  }
  if (context?.kind !== 'pattern') {
    return;
  }
  // A default of the context's pattern awaits nothing: an `await` is no expression of a parameter's.
  const alike: Alike = { awaited: undefined, context: undefined, names: new Set() };
  for (const element of context.pattern.elements) {
    const key = element.propertyName ?? element.name;
    const params = key !== undefined && isIdentifier(key) && key.text === 'params';
    checkBound(element, {
      alike,
      collected: false,
      fail,
      handed: true,
      params,
      readBy,
      readings,
      whole: false,
    });
  }
}
