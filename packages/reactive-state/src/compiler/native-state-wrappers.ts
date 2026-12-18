import {
  type ArrowFunction,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isArrowFunction,
  isCallExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { isFunctionLike } from './answers.ts';
import type { BindingPath } from './binding-origin.ts';
import { unwrapExpression } from './bounded.ts';
import { isReactUseState } from './browser-only.ts';
import { importsOf } from './drizzle-values.ts';
import { type DeclaredValue, exportedValue, settledValue } from './exported-bindings.ts';
import { memberPath, readsModuleName } from './exported-values.ts';
import { FRAMEWORK } from './module-names.ts';
import type { Modules } from './modules.ts';
import { isTypeOnly } from './scope.ts';
import { modulesForSource } from './source-modules.ts';
import { useOf } from './uses.ts';

export const HOOK_NAME = /^use[A-Z\d]/u;

type Hook = ArrowFunction | FunctionDeclaration | FunctionExpression;

const RESULTS = new WeakMap<Modules, WeakMap<Node, boolean>>();
const FRAMEWORK_RESULTS = new WeakMap<Modules, WeakMap<Node, boolean>>();

/** The local implementation of a named hook, including an aliased import or namespace reference. */
function hookOf(expression: Expression, modules: Modules): Hook | undefined {
  return hookAt(memberPath(expression), modules);
}

function hookAt({ keys, root }: BindingPath, modules: Modules): Hook | undefined {
  if (!isIdentifier(root) || keys.length > 1 || !readsModuleName(root)) return undefined;
  const [member] = keys;
  const file = root.getSourceFile();
  const from = importsOf(file).get(root.text);
  const target = from === undefined ? undefined : modules.targetOf(from.specifier, file.fileName);
  if (target?.kind === 'operations' || target?.kind === 'server') return undefined;
  let fn;
  if (member === undefined) {
    fn = settledValue(modules, root);
  } else if (from?.exported === '*' && target?.file !== undefined) {
    fn = exportedValue(modules, target.file, member);
  }
  const hook = implementationOf(fn);
  if (!hook) return undefined;
  const called = member ?? root.text;
  return namesHook(hook, called, from?.exported) ? hook : undefined;
}

/** A default import or alias can hide the name a hook was declared with. */
export function declaredHook(path: BindingPath): boolean {
  const { root, keys } = path;
  if (!isIdentifier(root) || !readsModuleName(root)) return false;
  const from = importsOf(root.getSourceFile()).get(root.text);
  if (from !== undefined && keys.length === 0 && HOOK_NAME.test(from.exported)) return true;
  const modules = modulesForSource(root.getSourceFile());
  return modules !== undefined && hookAt(path, modules) !== undefined;
}

function implementationOf(value: DeclaredValue | undefined): Hook | undefined {
  if (value === undefined) return;
  const fn = unwrapExpression(value);
  return isFunctionDeclaration(fn) || isArrowFunction(fn) || isFunctionExpression(fn)
    ? fn
    : undefined;
}

function namesHook(fn: Hook, called: string, exported: string | undefined): boolean {
  if (HOOK_NAME.test(called) || (exported !== undefined && HOOK_NAME.test(exported))) return true;
  if (!isArrowFunction(fn) && fn.name !== undefined && HOOK_NAME.test(fn.name.text)) return true;
  const owner = useOf(fn).parent;
  return (
    isVariableDeclaration(owner) && isIdentifier(owner.name) && HOOK_NAME.test(owner.name.text)
  );
}

/** Follow actual calls in hook bodies. A nested component, event or returned callback runs separately. */
function* callsIn(root: Node): Generator<Expression> {
  const pending: Node[] = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node) || isFunctionLike(node)) continue;
    if (isCallExpression(node)) yield node.expression;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
}

/** The called hook's implementation when it reaches React state, independent of sibling exports. */
function nativeStateWrapper(callee: Expression, modules: Modules): Hook | undefined {
  const first = hookOf(callee, modules);
  return first !== undefined && reachesState(first, modules, RESULTS, isReactUseState)
    ? first
    : undefined;
}

/** Whether this hook uses a state that the compiler must bind, directly or through another hook. */
export function needsHookCopy(first: Hook, modules: Modules): boolean {
  return reachesState(first, modules, FRAMEWORK_RESULTS, (callee) => {
    const { keys, root } = memberPath(callee);
    if (!isIdentifier(root) || !readsModuleName(root)) return false;
    const imported = importsOf(root.getSourceFile()).get(root.text);
    return (
      imported?.specifier === FRAMEWORK &&
      (keys.length === 0
        ? imported.exported === 'useReactiveState'
        : imported.exported === '*' && keys.length === 1 && keys[0] === 'useReactiveState')
    );
  });
}

/** The mixed wrapper a bare React call cannot run from the original module. */
export function needsCompiledCall(callee: Expression): boolean {
  const modules = modulesForSource(callee.getSourceFile());
  if (modules === undefined) return false;
  const first = hookOf(callee, modules);
  return first !== undefined && needsHookCopy(first, modules);
}

function reachesState(
  first: Hook,
  modules: Modules,
  results: WeakMap<Modules, WeakMap<Node, boolean>>,
  matches: (callee: Expression) => boolean,
): boolean {
  let cache = results.get(modules);
  if (cache === undefined) {
    cache = new WeakMap();
    results.set(modules, cache);
  }
  const known = cache.get(first);
  if (known !== undefined) return known;
  const found = callsState(first, modules, matches);
  cache.set(first, found);
  return found;
}

function callsState(
  first: Hook,
  modules: Modules,
  matches: (callee: Expression) => boolean,
): boolean {
  const seen = new Set<Hook>();
  const pending: Hook[] = [first];
  for (let hook = pending.pop(); hook !== undefined; hook = pending.pop()) {
    if (seen.has(hook) || hook.body === undefined) continue;
    seen.add(hook);
    for (const called of callsIn(hook.body)) {
      if (matches(called)) return true;
      const next = hookOf(called, modules);
      if (next !== undefined) pending.push(next);
    }
  }
  return false;
}

/** A native-only custom hook begins client rendering just like a direct useState call. */
export function usesNativeState(
  callee: Expression,
  modules = modulesForSource(callee.getSourceFile()),
): boolean {
  return modules !== undefined && nativeStateWrapper(callee, modules) !== undefined;
}
