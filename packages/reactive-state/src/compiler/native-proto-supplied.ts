import {
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  type Node,
  type ParameterDeclaration,
  type SourceFile,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isSpreadElement,
  isTypeNode,
  isVariableDeclaration,
  isVariableStatement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { type FrameDeclaration, frameDeclarationOf } from './framed-bindings.ts';

/**
 * What a module hands a local function's parameter: the arguments of its direct calls, whether the
 * function is exported, and whether it is referenced other than by a call (as a callback, a list
 * member, a `const` alias, a spread or `.call` receiver), so that its callers are not all shown.
 */

export interface SuppliedArguments {
  readonly values: readonly Expression[];
  /** Exported: further callers sit beyond the module. */
  readonly external: boolean;
  /** Referenced as a value: callers the module's calls do not show. */
  readonly opaque: boolean;
}

const ELEMENT_ACCESSES = new WeakMap<SourceFile, readonly ElementAccessExpression[]>();

/**
 * Supplied argument expressions across direct same-module calls to an unexported local callable,
 * or `[]` where the function is exported, referenced as a value, or not a named local callable.
 */
export function parameterSources(
  parameter: ParameterDeclaration,
  assigned: readonly Expression[],
): readonly Expression[] {
  const supplied = suppliedArguments(parameter);
  if (supplied === undefined || supplied.external || supplied.opaque) return [];
  return [...assigned, ...supplied.values];
}

/** The calls' arguments for `parameter` and what else may call its function, if it is named. */
export function suppliedArguments(parameter: ParameterDeclaration): SuppliedArguments | undefined {
  const fn = parameter.parent;
  if (!isFunctionDeclaration(fn) && !isFunctionExpression(fn) && !isArrowFunction(fn))
    return undefined;
  const index = fn.parameters.indexOf(parameter);
  const declaration = callableDeclarationOf(fn);
  if (index === -1 || declaration === undefined) return undefined;
  const found = referencesTo(fn.getSourceFile(), declaration, index);
  return { ...found, external: found.external || isExportedDeclaration(declaration) };
}

/** Every computed element access `X[k]` of `file`, in source order. */
export function elementAccessesOf(file: SourceFile): readonly ElementAccessExpression[] {
  const cached = ELEMENT_ACCESSES.get(file);
  if (cached !== undefined) return cached;
  const accesses: ElementAccessExpression[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (isElementAccessExpression(node)) accesses.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  ELEMENT_ACCESSES.set(file, accesses);
  return accesses;
}

function callableDeclarationOf(fn: ParameterDeclaration['parent']): FrameDeclaration | undefined {
  if (isFunctionDeclaration(fn)) return fn;
  const { at, parent } = useOf(fn);
  return isVariableDeclaration(parent) && isExpression(at) && parent.initializer === at
    ? parent
    : undefined;
}

function isExportedDeclaration(declaration: FrameDeclaration): boolean {
  const holder = isFunctionDeclaration(declaration) ? declaration : declaration.parent.parent;
  if (!isFunctionDeclaration(holder) && !isVariableStatement(holder)) return true;
  return (holder.modifiers ?? []).some((each) => each.kind === SyntaxKind.ExportKeyword);
}

function referencesTo(
  file: SourceFile,
  declaration: FrameDeclaration,
  index: number,
): {
  readonly values: readonly Expression[];
  readonly external: boolean;
  readonly opaque: boolean;
} {
  const values: Expression[] = [];
  let external = false;
  let opaque = false;
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      frameDeclarationOf(node) === declaration
    ) {
      const given = callArgumentsFor(node, index);
      if (given !== undefined) values.push(...given);
      else if (exportedReference(node)) external = true;
      else opaque = true;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return { values, external, opaque };
}

/** The argument a direct call gives parameter `index`, none when it passes fewer, `undefined` otherwise. */
function callArgumentsFor(calleeId: Identifier, index: number): readonly Expression[] | undefined {
  const { parent } = calleeId;
  if (!isCallExpression(parent) || unwrapped(parent.expression) !== calleeId) return undefined;
  for (let at = 0; at <= index; at += 1) {
    const each = parent.arguments[at];
    if (each === undefined) return [];
    if (isSpreadElement(each)) return undefined;
  }
  const argument = parent.arguments[index];
  return argument === undefined ? [] : [argument];
}

function exportedReference(name: Identifier): boolean {
  return isExportSpecifier(name.parent) || isExportAssignment(useOf(name).parent);
}
