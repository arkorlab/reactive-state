import {
  type FunctionDeclaration,
  type Identifier,
  isCatchClause,
  isFunctionDeclaration,
  isVariableDeclarationList,
  type Node,
  type ParameterDeclaration,
  type VariableDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers, hoistedIn, isBlockScoped } from './scope.ts';

/**
 * A scope's var declarations by the names their initializers assign, read once. A var declaration
 * inside a same-named catch still hoists, but its initializer gives the catch parameter its value.
 */
const INITIALIZERS = new WeakMap<Node, ReadonlyMap<string, readonly VariableDeclaration[]>>();

/** Whether a catch parameter takes the initializer before its name reaches the var scope. */
function caughtBefore(declaration: VariableDeclaration, scope: Node, name: string): boolean {
  for (let at = declaration.parent; at !== scope; at = at.parent) {
    if (
      isCatchClause(at) &&
      at.variableDeclaration !== undefined &&
      bindingIdentifiers(at.variableDeclaration.name).some((binding) => binding.text === name)
    ) {
      return true;
    }
  }
  return false;
}

/** Each name's same-scope var initializers, without a walk on a subsequent name's lookup. */
export function varInitializersIn(
  scope: Node,
): ReadonlyMap<string, readonly VariableDeclaration[]> {
  let indexed = INITIALIZERS.get(scope);
  if (indexed === undefined) {
    const byName = new Map<string, VariableDeclaration[]>();
    for (const declaration of hoistedIn([scope])) {
      for (const binding of bindingIdentifiers(declaration.name)) {
        if (caughtBefore(declaration, scope, binding.text)) {
          continue;
        }
        const declarations = byName.get(binding.text) ?? [];
        declarations.push(declaration);
        byName.set(binding.text, declarations);
      }
    }
    indexed = byName;
    INITIALIZERS.set(scope, indexed);
  }
  return indexed;
}

/** Whether `statement` is a `FunctionDeclaration` hoisting over an earlier same-scope `var`. */
export function hoistsOverVar(
  statement: Node,
  known: { readonly own?: Node; readonly variable?: Node } | undefined,
): statement is FunctionDeclaration {
  if (known?.own !== undefined || !isFunctionDeclaration(statement)) return false;
  const variable = known?.variable;
  if (variable === undefined) return false;
  const list = variable.parent;
  return isVariableDeclarationList(list) && !isBlockScoped(list);
}

/** Same-scope `var` declarations sharing the runtime binding of `declaration` when it is a function. */
export function functionScopeVars(
  declaration: Node,
  scope: Node,
  varScope: Node,
  name: string,
): readonly VariableDeclaration[] {
  if (scope !== varScope || !isFunctionDeclaration(declaration)) return [];
  return varInitializersIn(scope).get(name) ?? [];
}

/**
 * The `var`s of a parameter's function that declare its name again, wherever in the body they are:
 * a `var` hoists to the function, so what the body reads by the name is what each gives it. A `var`
 * in a nested function, and a `let` or `const`, is another binding, and a read in the parameters
 * (a default) sees the parameter alone.
 */
export function varsRedeclaring(
  parameter: ParameterDeclaration,
  read: Identifier,
): readonly VariableDeclaration[] {
  const { body } = parameter.parent as { readonly body?: Node };
  const inBody = body !== undefined && read.pos >= body.pos && read.end <= body.end;
  return inBody ? (varInitializersIn(body).get(read.text) ?? []) : [];
}
