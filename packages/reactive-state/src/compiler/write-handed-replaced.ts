import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { bindingIdentifiers } from './scope.ts';
import { declaringOf } from './write-declarations.ts';
import { importedValue } from './write-handed-alternatives.ts';
import { outermost } from './write-handed-bound.ts';
import { isCallable, sameNode } from './write-handed-formals.ts';
import { outsideOf, type Sight } from './write-handed-importers.ts';
import { referencesOf } from './write-handed-references.ts';
import {
  importedMembersGiven,
  type MemberGiven,
  membersGiven,
  prototypesGiven,
} from './write-members.ts';
import { writtenBy } from './written.ts';

/**
 * Whether code may have replaced the language's `call`, `apply` or `bind` of a function a call
 * borrows them off (`write-handed-callees.ts`, for `write-handed-formals.ts`).
 */

/**
 * Whether code may have given what `fn` holds — the function a native `call`, `apply` or `bind` is
 * read off — a member `name` of its own, or a prototype: a name its module's code gives a member of
 * that name, one by a key the compile cannot read, or a prototype, or hands on whole — to a call,
 * a name, an object — or that other modules do so with through their imports (`outsideOf`). Not a
 * function the code writes there, nor a global's, a formal's or a member's, which resolve as they
 * are read.
 */
export function memberReplaced(fn: Expression, name: string, sight: Sight): boolean {
  const at = unwrapped(fn);
  if (!isIdentifier(at) || globalOf(at) !== undefined) return false;
  const given = [...membersGiven(at), ...importedMembersGiven(at), ...prototypesGiven(at)];
  if (given.some(({ path }) => replaces(path[0], name) || path.length === 0)) return true;
  const outside = outsideOf(at, sight);
  if (outside.open) return true;
  if (outside.given.some(({ path }) => replaces(path[0], name))) return true;
  return replacedHere(at, name);
}

/** Whether a member written by `key` may replace one by `name`: by that name, by a key the compile cannot read, or the prototype. */
function replaces(key: string | undefined, name: string): boolean {
  return key === undefined || key === name || key === '__proto__';
}

/**
 * Whether the code of `at`'s own scope may replace its member `name`: writes it, one by a key the
 * compile cannot read, or its prototype, or reads it whole but to call it or export it.
 */
function replacedHere(at: Identifier, name: string): boolean {
  const declaration = frameDeclarationOf(at);
  if (declaration === undefined) return false;
  const named = isVariableDeclaration(declaration) || isFunctionDeclaration(declaration);
  if (!named && !isClassDeclaration(declaration)) return false;
  const { name: binding } = declaration;
  const bound =
    binding === undefined || isIdentifier(binding)
      ? binding
      : bindingIdentifiers(binding).find((each) => each.text === at.text);
  if (bound === undefined) return true;
  const scope = at.getSourceFile();
  return referencesOf({ name: bound, declaration, scope }).some((use) => {
    const member = memberOff(use);
    if (member === undefined)
      return !calledAt(use) && !exportedAt(use) && !declares(use) && !rebound(use);
    const outer = outermost(member);
    return replaces(frameMemberName(member), name) && sameNode(writtenBy(outer.parent), outer);
  });
}

/** The member read off `use`, a read of a name; none of another use. */
function memberOff(use: Node): Node | undefined {
  const at = outermost(use);
  const { parent } = at;
  const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
  return member && sameNode(parent.expression, at) ? parent : undefined;
}

/** Whether `use` is what a call calls. */
function calledAt(use: Node): boolean {
  const at = outermost(use);
  return isCallExpression(at.parent) && sameNode(at.parent.expression, at);
}

/** Whether `use` is the name a declaration gives again — an overload's, a namespace merged with a function — which reads nothing. */
function declares(use: Node): boolean {
  const { parent } = use;
  const declaration =
    isFunctionDeclaration(parent) || isModuleDeclaration(parent) || isClassDeclaration(parent);
  return declaration && sameNode(parent.name, use);
}

/** Whether `use` is what a plain assignment gives another value, which changes none of what it held. */
function rebound(use: Node): boolean {
  const at = outermost(use);
  const { parent } = at;
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    sameNode(parent.left, at)
  );
}

/** Whether `use` names what its module exports: an export list's name, an `export default`. */
function exportedAt(use: Node): boolean {
  const { parent } = outermost(use);
  return isExportSpecifier(parent) || isExportAssignment(parent);
}

/**
 * Whether what its module gives `fn` by `name` stands in for the language's member at `at`, a call
 * in a function, which runs once the module has loaded: every member by that name the module gives
 * it is a function written there, given by a statement of the module's top level that always runs
 * — `save.call = () => {};` — with nothing but declarations ahead of it, and no other module gives
 * it one.
 */
export function nativeShadowed(fn: Expression, name: string, at: Node, sight: Sight): boolean {
  const target = unwrapped(fn);
  if (!isIdentifier(target) || !withinFunction(at)) return false;
  // What an import names is given its members by the code of the module that declares it.
  const declared =
    declaringOf(target)?.imported === undefined ? target : importedName(target, sight);
  if (declared === undefined) return false;
  const given = membersGiven(declared).filter(({ path }) => replaces(path[0], name));
  if (given.length === 0 || outsideOf(target, sight).given.length > 0) return false;
  return given.every((each) => givenAtLoad(each));
}

/** The name the module `target`, an import, names declares it by, as that module binds it. */
function importedName(target: Identifier, sight: Sight): Identifier | undefined {
  const declared = importedValue(target, sight.reading);
  if (declared === undefined) return undefined;
  if (isIdentifier(declared)) return declared;
  const named = (declared as { readonly name?: Node }).name;
  const declaration = isFunctionDeclaration(declared) || isClassDeclaration(declared);
  return declaration && named !== undefined && isIdentifier(named) ? named : undefined;
}

/** Whether `at` runs within a function, as one of its calls runs. */
function withinFunction(at: Node): boolean {
  for (let each = at.parent; !isSourceFile(each); each = each.parent)
    if (isCallable(each)) return true;
  return false;
}

/** Whether `given` is a function written there, assigned by a top-level statement of its own that always runs, with declarations alone ahead. */
function givenAtLoad(given: MemberGiven): boolean {
  const [key] = given.path;
  const plain = given.path.length === 1 && key !== undefined && given.defined !== true;
  const value = unwrapped(given.value);
  if (!plain || given.copiedAt !== undefined) return false;
  if (!isFunctionExpression(value) && !isArrowFunction(value)) return false;
  const assignment = outermost(given.value).parent;
  if (!isBinaryExpression(assignment) || assignment.operatorToken.kind !== SyntaxKind.EqualsToken)
    return false;
  const statement = outermost(assignment).parent;
  if (!isExpressionStatement(statement) || !isSourceFile(statement.parent)) return false;
  const ahead = statement.parent.statements.slice(
    0,
    statement.parent.statements.indexOf(statement),
  );
  return ahead.every((each) => declaresAlone(each));
}

/** Whether `statement`, at a module's top level, declares alone, running no code of the application's. */
function declaresAlone(statement: Node): boolean {
  return (
    isImportDeclaration(statement) ||
    isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isInterfaceDeclaration(statement) ||
    isTypeAliasDeclaration(statement)
  );
}
