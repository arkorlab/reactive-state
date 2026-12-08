import {
  type Block,
  type ClassDeclaration,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isBlock,
  isClassDeclaration,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isObjectBindingPattern,
  isSourceFile,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type SourceFile,
  type Statement,
  type VariableDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { patternKey } from './code-globals.ts';
import { bindingIdentifiers, isBlockScoped } from './scope.ts';

/**
 * What a name is declared of where it is read (`framed.ts`, which gives these on): the variable,
 * the function or the class the nearest block around it declares, and what a pattern takes it apart
 * of — none past a function whose parameter it is.
 */

/** What declares a name in a block or at a module's top level: a variable, a function, a class. */
export type Declared = ClassDeclaration | FunctionDeclaration | VariableDeclaration;

/**
 * What `name` is declared of where it is read: the initializer of the variable the nearest block
 * around it declares of the name, or the module's top level (`declarationOf`) — none of a function
 * or a class declared there, nor past a function whose parameter it is.
 */
export function initializerOf(name: Identifier): Expression | undefined {
  const declared = declarationOf(name);
  return declared !== undefined && isVariableDeclaration(declared)
    ? declared.initializer
    : undefined;
}

/** What declares each name read, read once: the walks ask again and again, and a tree stands still. */
const DECLARATIONS = new WeakMap<Identifier, { readonly declared: Declared | undefined }>();

/**
 * What declares `name` where it is read: the variable, the function or the class the nearest block
 * around it declares of the name, or the module's top level — none past a function whose parameter
 * it is, which each call is given anew.
 */
export function declarationOf(name: Identifier): Declared | undefined {
  let known = DECLARATIONS.get(name);
  if (known === undefined) {
    known = { declared: nearestDeclaration(name) };
    DECLARATIONS.set(name, known);
  }
  return known.declared;
}

/** What declares `name`, up the scopes around it (`declarationOf`). */
function nearestDeclaration(name: Identifier): Declared | undefined {
  // Read once: a node decodes its text anew each time it is asked.
  const { text } = name;
  for (let at: Node = name.parent; ; at = at.parent) {
    if (bindsParameter(at, text)) {
      return undefined;
    }
    const declaration = isBlock(at) || isSourceFile(at) ? declaredIn(at).get(text) : undefined;
    if (declaration !== undefined || isSourceFile(at)) {
      return declaration;
    }
  }
}

/**
 * What `name` is taken apart of where it is read, by the key a pattern of a variable the nearest
 * block around it declares takes it by — `writable` of `new TransformStream()` of `const { writable }
 * = new TransformStream()` — at the pattern's top; none of a name declared otherwise, nor past a
 * function whose parameter it is.
 */
export function takenApartOf(
  name: Identifier,
): { readonly key: string; readonly of: Expression } | undefined {
  for (let at: Node = name.parent; ; at = at.parent) {
    if (bindsParameter(at, name.text)) {
      return undefined;
    }
    const statements = isBlock(at) || isSourceFile(at) ? at.statements : [];
    for (const statement of statements) {
      const taken = isVariableStatement(statement)
        ? takenIn(statement.declarationList.declarations, name.text)
        : undefined;
      if (taken !== undefined) {
        return taken;
      }
    }
    if (isSourceFile(at)) {
      return undefined;
    }
  }
}

/** The key and the value `declarations` take the name `name` apart by and of, at a pattern's top. */
function takenIn(
  declarations: readonly VariableDeclaration[],
  name: string,
): { readonly key: string; readonly of: Expression } | undefined {
  for (const declaration of declarations) {
    const pattern = declaration.name;
    const element =
      declaration.initializer !== undefined && isObjectBindingPattern(pattern)
        ? pattern.elements.find(
            (each) => each.name !== undefined && isIdentifier(each.name) && each.name.text === name,
          )
        : undefined;
    const key = element === undefined ? undefined : patternKey(element);
    if (key !== undefined && declaration.initializer !== undefined) {
      return { key, of: declaration.initializer };
    }
  }
  return undefined;
}

/**
 * What each block or module declares, by name: gathered once, for every name looked up in it. A
 * module of many declarations is asked of each read of each name, and a search of its statements
 * for each would cost the square of them.
 */
const DECLARED_IN = new WeakMap<Node, ReadonlyMap<string, Declared>>();

/** What `statement` declares, each by its name: a function, a class, the variables of a statement. */
function declaredBy(statement: Statement): readonly (readonly [string, Declared])[] {
  if (isFunctionDeclaration(statement) || isClassDeclaration(statement)) {
    return statement.name === undefined ? [] : [[statement.name.text, statement]];
  }
  if (!isVariableStatement(statement)) {
    return [];
  }
  return statement.declarationList.declarations.flatMap((each): [string, Declared][] =>
    isIdentifier(each.name) && !repeatsParameter(each) ? [[each.name.text, each]] : [],
  );
}

/**
 * What the statements of `scope` declare, as they are written — a variable, a function, a class —
 * by name, the first of each.
 */
function declaredIn(scope: Block | SourceFile): ReadonlyMap<string, Declared> {
  const known = DECLARED_IN.get(scope);
  if (known !== undefined) {
    return known;
  }
  const declared = new Map<string, Declared>();
  for (const statement of scope.statements) {
    for (const [name, declaration] of declaredBy(statement)) {
      if (!declared.has(name)) {
        declared.set(name, declaration);
      }
    }
  }
  DECLARED_IN.set(scope, declared);
  return declared;
}

/** An empty `var` in a parameter's own function leaves that parameter's value intact. */
function repeatsParameter(declaration: VariableDeclaration): boolean {
  if (
    declaration.initializer !== undefined ||
    !isIdentifier(declaration.name) ||
    !isVariableDeclarationList(declaration.parent) ||
    isBlockScoped(declaration.parent)
  ) {
    return false;
  }
  for (let at: Node = declaration.parent; !isSourceFile(at); at = at.parent) {
    if (isClassStaticBlockDeclaration(at)) {
      return false;
    }
    if (isAnswering(at) || isConstructorDeclaration(at) || isSetAccessorDeclaration(at)) {
      return bindsParameter(at, declaration.name.text);
    }
  }
  return false;
}

/** Whether `node`, where it is a function, binds `name` as one of its parameters. */
function bindsParameter(node: Node, name: string): boolean {
  // A node of no function holds no parameters, though it may hold a field of the name.
  const parameters = isSignatureDeclaration(node) ? node.parameters : [];
  return parameters.some((parameter) =>
    bindingIdentifiers(parameter.name).some((each) => each.text === name),
  );
}
