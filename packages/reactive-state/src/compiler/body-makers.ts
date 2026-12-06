import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { isTypeOnly } from './scope.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Native body-maker presence has a context-free local cache and a separate program-local imported cache. */

/** What makes a body of what it is given: a construction, or the platform's factory. */
const BODY_MAKERS: ReadonlySet<string> = new Set(['Request', 'Response', 'Response.json']);
/** Reflection constructs native bodies through their original fixed target position. */
const BODY_CONSTRUCTORS: ReadonlySet<string> = new Set(['Request', 'Response']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const BODY_FACTORIES: ReadonlySet<string> = new Set(['Response.json']);
const FACTORY_CALLERS: ReadonlySet<string> = new Set(['Response.json.apply', 'Response.json.call']);
const APPLIES: ReadonlySet<string> = new Set(['Reflect.apply']);
/** Whether a module makes a local native body, independent of imported module resolution. */
const MAKES = new WeakMap<SourceFile, boolean>();

/** One program reading keeps imported answers separate from the context-free local source cache. */
export function bodyMakerReading(
  nativePathOf: (source: Expression) => string | undefined,
): (source: SourceFile) => boolean {
  const imported = new WeakMap<SourceFile, boolean>();
  return (source) => {
    if (makesLocalBody(source)) return true;
    const known = imported.get(source);
    if (known !== undefined) return known;
    const makes = hasBodyMaker(source, nativePathOf);
    imported.set(source, makes);
    return makes;
  };
}

/** Whether a module contains an ordinary local native body construction or factory call. */
function makesLocalBody(source: SourceFile): boolean {
  const known = MAKES.get(source);
  if (known !== undefined) return known;
  const makes = hasBodyMaker(source, (value) => nativeCallableSource(value).path?.join('.'));
  MAKES.set(source, makes);
  return makes;
}

/** Original maker nodes are read in their own source without evaluating application code. */
function hasBodyMaker(
  source: SourceFile,
  nativePathOf: (source: Expression) => string | undefined,
): boolean {
  let makes = false;
  const visit = (node: Node): void => {
    if (makes || isTypeOnly(node)) return;
    makes = bodyMakerAt(node, nativePathOf);
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  return makes;
}

/** Direct makers and native reflected constructor targets retain their original source nodes. */
function bodyMakerAt(
  node: Node,
  nativePathOf: (source: Expression) => string | undefined,
): boolean {
  if (!isNewExpression(node) && !isCallExpression(node)) return false;
  if (BODY_MAKERS.has(nativePathOf(node.expression) ?? '')) return true;
  if (isNewExpression(node)) return bodyCallable(node.expression, nativePathOf, BODY_CONSTRUCTORS);
  const target = makerWrapperTarget(node, nativePathOf, CONSTRUCTS, 2);
  if (target !== undefined && bodyCallable(target, nativePathOf, BODY_CONSTRUCTORS)) return true;
  return bodyFactory(node, nativePathOf);
}

/** Native factory caller paths and reflected targets add only possible producer presence. */
export function bodyFactory(
  call: CallExpression,
  nativePathOf: (source: Expression) => string | undefined,
): boolean {
  if (
    bodyCallable(call.expression, nativePathOf, BODY_FACTORIES) ||
    FACTORY_CALLERS.has(nativePathOf(call.expression) ?? '')
  )
    return true;
  const target = makerWrapperTarget(call, nativePathOf, APPLIES, 1);
  if (target !== undefined && bodyCallable(target, nativePathOf, BODY_FACTORIES)) return true;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const method = frameMemberName(member);
  return (
    (method === 'call' || method === 'apply') &&
    bodyCallable(member.expression, nativePathOf, BODY_FACTORIES)
  );
}

/** Local and imported reflection wrappers both retain their original target position. */
function makerWrapperTarget(
  call: CallExpression,
  nativePathOf: (source: Expression) => string | undefined,
  names: ReadonlySet<string>,
  count: number,
): Expression | undefined {
  return nativePrefixArguments(
    call,
    (source) => names.has(nativePathOf(source) ?? '') || framedNativeConstructor(source, names),
    count,
  )?.[0];
}

/** Whole bound aliases retain possible native makers without proving their bind history quiet. */
function bodyCallable(
  expression: Expression,
  nativePathOf: (source: Expression) => string | undefined,
  names: ReadonlySet<string>,
): boolean {
  const seen = new Set<Expression>();
  let target = expression;
  while (!seen.has(target)) {
    seen.add(target);
    if (names.has(nativePathOf(target) ?? '')) return true;
    const source = nativeCallableSource(target).source;
    const bound = boundCallOf({ expression: source });
    if (bound === undefined) return false;
    target = bound.source;
  }
  return false;
}
