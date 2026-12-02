import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isIdentifier,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isTypeAssertion,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import {
  constantInitializer,
  framedNativeConstructor,
  framedSourceValues,
} from './framed-sources.ts';
import { readsGlobal } from './write-declarations.ts';
import { nativeBoundPrefixArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Whether `node` loads a module as it runs by `import('x')`. */
export function isImport(node: Node): node is CallExpression {
  return isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword;
}

const REQUIRE = new Set(['require']);
const MAX_SELECTED = 2048;
const NAMES_REQUIRE = new WeakMap<SourceFile, boolean>();

/**
 * Whether `node` may call CommonJS's native `require` directly or through a whole constant alias.
 * Direct reads use the original lexical scope (`readsGlobal`); aliases retain their source-known
 * native loader identity. A locally declared replacement of `require` loads nothing. The callee
 * and the targets of `bind`, `call`, `apply` and `Reflect.apply` are read through every value a
 * comma, assignment, conditional or logical expression may select, also within constant alias
 * initializers; a selection too large to read counts as a load in a file that names `require`.
 */
export function callsRequire(node: Node): node is CallExpression {
  if (!isCallExpression(node)) return false;
  const callees = selectedValues(node.expression);
  if (callees === undefined) return namesRequire(node);
  return callees.some((callee) => isRequire(callee) || wrapsRequire(node, callee));
}

/**
 * The effective original specifier, after native forwarding slots and bound prefixes. It is kept
 * only when the callee and every forwarded target select a single value, so a callee that may
 * load by different specifiers, or whose selection is too large to read, keeps none.
 */
export function requireSpecifier(node: CallExpression): Expression | undefined {
  const callees = selectedValues(node.expression);
  const callee = callees?.length === 1 ? callees[0] : undefined;
  if (callee === undefined) return undefined;
  if (isRequire(callee)) return firstFixedArgument(node);
  const bound = selectedBind(callee);
  if (bound === undefined || !nativeRequire(bound.source))
    return nativePrefixArguments(node, onlyRequire, 1)?.[0];
  return onlyRequire(bound.source)
    ? nativeBoundPrefixArguments(node, onlyRequire, 1, bound)?.[0]
    : undefined;
}

/**
 * The values an expression may finally select through wrappers, the results
 * `framedSourceValues` lists and whole constant aliases, or nothing when the selection outgrows
 * its bound.
 */
export function selectedValues(value: Expression): readonly Expression[] | undefined {
  const seen = new Set<Expression>();
  const selected: Expression[] = [];
  const pending = [selectedWhole(value)];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    if (seen.size >= MAX_SELECTED) return undefined;
    seen.add(each);
    const initializer = isIdentifier(each) ? constantInitializer(each) : undefined;
    const next = framedSourceValues(each) ?? (initializer === undefined ? [] : [initializer]);
    if (next.length === 0) selected.push(each);
    pending.push(...next.map((result) => selectedWhole(result)));
  }
  return selected;
}

/** A value with its wrappers and angle-bracket type assertions removed. */
function selectedWhole(value: Expression): Expression {
  let each = unwrapped(value);
  while (isTypeAssertion(each)) each = unwrapped(each.expression);
  return each;
}

/** A selected value that is the unshadowed native `require` or a whole constant alias of it. */
function directRequire(callee: Expression): boolean {
  return (
    isIdentifier(callee) &&
    ((callee.text === 'require' && readsGlobal(callee)) || framedNativeConstructor(callee, REQUIRE))
  );
}

/**
 * A selected callee that invokes the native `require` through `bind`, `call`, `apply` or
 * `Reflect.apply`.
 */
function wrapsRequire(node: CallExpression, callee: Expression): boolean {
  const bound = selectedBind(callee);
  if (bound !== undefined && nativeRequire(bound.source)) return true;
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const name = frameMemberName(callee);
    if ((name === 'call' || name === 'apply') && nativeRequire(callee.expression)) return true;
  }
  if (globalPathOf(callee)?.join('.') !== 'Reflect.apply') return false;
  const target = firstFixedArgument(node);
  return target !== undefined && nativeRequire(target);
}

/** A consumed first slot stays unknown if a spread may change which argument occupies it. */
function firstFixedArgument(node: CallExpression): Expression | undefined {
  const prefix = framedArgumentPrefix(node, node.arguments, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** Whether a value may select the native `require`; an unread selection may where it is named. */
function nativeRequire(value: Expression): boolean {
  const values = selectedValues(value);
  if (values === undefined) return namesRequire(value);
  return values.some((each) => isRequire(each));
}

/** Whether a value can only select the native `require`. */
function onlyRequire(value: Expression): boolean {
  const values = selectedValues(value);
  return values?.length === 1 && isRequire(values[0] ?? value);
}

/** A selected value that is the native `require`, read lexically or through its global path. */
function isRequire(value: Expression): boolean {
  return directRequire(value) || framedNativeConstructor(value, REQUIRE);
}

/** Whether the file of `node` names `require` at all, which any selection of it must read. */
function namesRequire(node: Node): boolean {
  const sourceFile = node.getSourceFile();
  let names = NAMES_REQUIRE.get(sourceFile);
  if (names === undefined) {
    names = false;
    const visit = (each: Node): void => {
      if (names === true) return;
      if (isIdentifier(each) && each.text === 'require') names = true;
      else each.forEachChild(visit);
    };
    sourceFile.forEachChild(visit);
    NAMES_REQUIRE.set(sourceFile, names);
  }
  return names;
}

/** The bind a selected callee invokes, directly or through its constant initializer. */
function selectedBind(expression: Expression): ReturnType<typeof boundCallOf> {
  return isIdentifier(expression) || isCallExpression(expression)
    ? boundCallOf({ expression })
    : undefined;
}

/** An import or require call retains its effective source-written specifier. */
export function effectiveLoadSpecifier(node: CallExpression): Expression | undefined {
  const requireLoad: boolean = callsRequire(node);
  return requireLoad ? requireSpecifier(node) : node.arguments[0];
}

/**
 * Whether `sourceFile` loads a module as it runs — `import('x')`, `require('x')` (`callsRequire`) —
 * whose namespace it may write.
 */
export function loadsModules(sourceFile: SourceFile): boolean {
  let loads = false;
  const visit = (node: Node): void => {
    if (!loads) {
      loads = isImport(node) || callsRequire(node);
      node.forEachChild(visit);
    }
  };
  sourceFile.forEachChild(visit);
  return loads;
}
