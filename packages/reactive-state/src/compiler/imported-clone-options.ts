import {
  type CallExpression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isExportSpecifier,
  isImportDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSourceFile,
  isVariableDeclaration,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { closedCloneOptionImports } from './clone-option-imports.ts';
import { useOf } from './code-globals.ts';
import { laterPrototypeWork } from './exported-prototypes.ts';
import { moduleValue } from './exported-values.ts';
import { bindingUses } from './framed-local-uses.ts';
import type { Modules } from './modules.ts';
import { freeReads } from './scope.ts';
import { memberName } from './write-declarations.ts';
import { globalCallOf, slotArguments } from './written-arguments.ts';

/** Whether the shared options binding supplies an unchanged, literal empty transfer list. */
export function emptyImportedCloneOptions(
  call: CallExpression,
  name: Identifier,
  modules: Modules,
): boolean {
  if (!cloneOptionsUse(call, name)) return false;
  const initial = moduleValue(modules, name);
  if (initial === undefined) return false;
  const object = unwrapped(initial);
  if (!isObjectLiteralExpression(object) || laterPrototypeWork(object)) return false;
  const { parent } = useOf(object);
  if (!isVariableDeclaration(parent) || bindingUses(object.getSourceFile(), parent).length > 0)
    return false;
  if (
    !object.properties.every((property) => {
      if (!isPropertyAssignment(property)) return false;
      const key = memberName(property.name);
      if (key === undefined || key === '__proto__') return false;
      const value = unwrapped(property.initializer);
      return key !== 'transfer' || (isArrayLiteralExpression(value) && value.elements.length === 0);
    })
  )
    return false;
  return onlyUsedForCloning(name) && closedCloneOptionImports(modules, initial, onlyUsedForCloning);
}

/** A native call that reads this exact binding in its options slot. */
function cloneOptionsUse(call: CallExpression, name: Identifier): boolean {
  const native = globalCallOf(call);
  if (native?.path !== 'structuredClone') return false;
  const slots = slotArguments(native.given, 1);
  const [options] = slots;
  return (
    slots.length === 1 &&
    options !== undefined &&
    !options.spread &&
    unwrapped(options.expression) === name
  );
}

/** Another handoff or mutation in the importing module leaves the current options uncertain. */
function onlyUsedForCloning(name: Identifier): boolean {
  return name.getSourceFile().statements.every((statement) => {
    if (isImportDeclaration(statement)) return true;
    return freeReads(statement).every((read) => {
      if (read.text !== name.text || isExportSpecifier(read.parent)) return true;
      let at: Node = read;
      while (!isSourceFile(at) && !isCallExpression(at)) at = at.parent;
      return isCallExpression(at) && cloneOptionsUse(at, read);
    });
  });
}
