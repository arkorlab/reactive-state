import {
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
  isSetAccessorDeclaration,
  isSignatureDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  type Statement,
  type VariableDeclaration,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { patternKey } from './code-globals.ts';
import { bindingIdentifiers, isBlockScoped } from './scope.ts';

/** What declares a name in a block or at a module's top level: a variable, a function, a class. */
export type Declared = ClassDeclaration | FunctionDeclaration | VariableDeclaration;

/** What declares each identifier (`declarationOf`), `undefined` where nothing does, by node. */
const DECLARATIONS = new WeakMap<Identifier, Declared | undefined>();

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

/**
 * What declares `name` where it is read: the variable, the function or the class the nearest block
 * around it declares of the name, or the module's top level — none past a function whose parameter
 * it is, which each call is given anew.
 */
export function declarationOf(name: Identifier): Declared | undefined {
  if (DECLARATIONS.has(name)) return DECLARATIONS.get(name);
  const found = declaredAbove(name);
  DECLARATIONS.set(name, found);
  return found;
}

function declaredAbove(name: Identifier): Declared | undefined {
  // Read once: each read of a native node's text decodes the string again, at every scope up.
  const { text } = name;
  for (let at: Node = name.parent; ; at = at.parent) {
    if (bindsParameter(at, text)) {
      return undefined;
    }
    const declaration =
      isBlock(at) || isSourceFile(at) ? declarationIn(at.statements, text) : undefined;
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

/** What of `statements` declares `name`, as they are written: a variable, a function, a class. */
function declarationIn(statements: readonly Statement[], name: string): Declared | undefined {
  for (const statement of statements) {
    if (
      (isFunctionDeclaration(statement) || isClassDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement;
    }
    const declaration = isVariableStatement(statement)
      ? statement.declarationList.declarations.find(
          (each) => isIdentifier(each.name) && each.name.text === name && !repeatsParameter(each),
        )
      : undefined;
    if (declaration !== undefined) {
      return declaration;
    }
  }
  return undefined;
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
