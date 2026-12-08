import {
  type ClassDeclaration,
  type ClassExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isClassDeclaration,
  isConstructorDeclaration,
  isComputedPropertyName,
  isMethodDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameDeclarationOf, type FrameBinding } from './framed-bindings.ts';
import { unreferencedLocalFunction } from './framed-function-references.ts';
import { framedAssignedValues, framedPossibleBranch, repeatedFrameRead } from './framed-writes.ts';
import { readsBinding } from './scope.ts';

type SourceDeclaration = FunctionDeclaration | ClassDeclaration;

/** Original plain declarations have Function.prototype until their binding is exposed. */
export function nativeSourceFunctionPrototype(target: Expression, call: Expression): boolean {
  return unexposedDeclaration(target, call, ordinaryDeclaration);
}

/** A source declaration's own length remains its Number data property until exposure. */
export function nativeSourceFunctionLength(target: Expression, point: Expression): boolean {
  return unexposedDeclaration(target, point, lengthDeclaration);
}

function unexposedDeclaration(
  target: Expression,
  call: Expression,
  accept: (declaration: SourceDeclaration) => boolean,
): boolean {
  let value = unwrapped(target);
  const aliases = new Set<FrameBinding>();
  const selected = new Set<Identifier>();
  while (isIdentifier(value)) {
    if (selected.has(value) || framedAssignedValues(value).length > 0) return false;
    selected.add(value);
    const declaration = frameDeclarationOf(value);
    if (declaration === undefined) return false;
    if (isFunctionDeclaration(declaration) || isClassDeclaration(declaration))
      return (
        accept(declaration) &&
        !argumentArrayExposed(target, aliases, undefined, { through: call.end }) &&
        !declarationExposed(declaration, target, call, selected)
      );
    const initializer = constantInitializer(value, aliases);
    if (initializer === undefined) return false;
    value = unwrapped(initializer);
  }
  return false;
}

/** Do not claim the immediate prototype of an async, generator or derived class. */
function ordinaryDeclaration(declaration: SourceDeclaration): boolean {
  if (
    declaration.modifiers?.some((m) => {
      return (
        m.kind === SyntaxKind.AsyncKeyword ||
        m.kind === SyntaxKind.ExportKeyword ||
        m.kind === SyntaxKind.Decorator
      );
    }) === true
  )
    return false;
  if (isFunctionDeclaration(declaration))
    return declaration.asteriskToken === undefined && declaration.body !== undefined;
  return (
    declaration.heritageClauses === undefined &&
    declaration.members.every((member) => {
      if (!isMethodDeclaration(member) || isComputedPropertyName(member.name)) return false;
      return (
        member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.Decorator) !== true &&
        member.parameters.every((parameter) => {
          return (
            parameter.modifiers?.some((modifier) => modifier.kind === SyntaxKind.Decorator) !== true
          );
        })
      );
    })
  );
}

/** Function parameters do not run on creation; class members can replace the own length. */
function lengthDeclaration(declaration: SourceDeclaration): boolean {
  if (
    declaration.modifiers?.some(
      (m) => m.kind === SyntaxKind.Decorator || m.kind === SyntaxKind.ExportKeyword,
    ) === true
  )
    return false;
  if (isFunctionDeclaration(declaration)) return declaration.body !== undefined;
  return nativeClassLengthQuiet(declaration);
}

/** Class evaluation has no decorators or static members that can replace own length. */
export function nativeClassLengthQuiet(declaration: ClassDeclaration | ClassExpression): boolean {
  if (declaration.modifiers?.some((modifier) => modifier.kind === SyntaxKind.Decorator) === true)
    return false;
  return declaration.members.every((member) => {
    return (
      isConstructorDeclaration(member) &&
      member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.Decorator) !== true &&
      member.parameters.every(
        (parameter) =>
          parameter.modifiers?.some((modifier) => modifier.kind === SyntaxKind.Decorator) !== true,
      )
    );
  });
}

function constantInitializer(
  value: Identifier,
  aliases: Set<FrameBinding>,
): Expression | undefined {
  const binding = frameBindingOf(value);
  if (binding === undefined || binding.keys.length > 0 || aliases.has(binding.binding))
    return undefined;
  const declaration = binding.binding;
  if (
    !isVariableDeclaration(declaration) ||
    !isVariableDeclarationList(declaration.parent) ||
    !/^const\b/u.test(declaration.parent.getText(declaration.getSourceFile()))
  )
    return undefined;
  aliases.add(declaration);
  return declaration.initializer;
}

/** Other possible earlier references may have changed the function's prototype. */
function declarationExposed(
  declaration: SourceDeclaration,
  target: Expression,
  call: Expression,
  selected: ReadonlySet<Identifier>,
): boolean {
  const pending: Node[] = [call.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      !selected.has(node) &&
      readsBinding(node) &&
      frameDeclarationOf(node) === declaration &&
      framedPossibleBranch(node) &&
      mayPrecede(node, target, declaration, call.end)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

function mayPrecede(
  node: Identifier,
  target: Expression,
  declaration: SourceDeclaration,
  through: number,
): boolean {
  const owner = executionOwner(target);
  const other = executionOwner(node);
  return other === owner
    ? node.pos < through || repeatedFrameRead(node, target, declaration, owner)
    : !unreferencedLocalFunction(other, owner);
}
