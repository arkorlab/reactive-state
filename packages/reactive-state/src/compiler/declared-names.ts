import {
  type ClassDeclaration,
  type EnumDeclaration,
  type FunctionDeclaration,
  type Identifier,
  isBlock,
  isArrowFunction,
  isCaseBlock,
  isCaseClause,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isDefaultClause,
  isEnumDeclaration,
  isExpressionWithTypeArguments,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isMethodDeclaration,
  isModuleBlock,
  isSetAccessorDeclaration,
  isSourceFile,
  isTypeAliasDeclaration,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  NodeFlags,
  type ParameterDeclaration,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers, readsBinding } from './scope.ts';

/**
 * What declares a name where the code reads it — a variable or a function a scope around the read
 * declares, the nearest first (`declaredOf`) — and where the code reads a variable's name in the
 * scope that declares it, of that binding alone (`readsOf`): what tells an object's literal a
 * `const` holds, which the code shows whole, from one the code may change or hand on
 * (`proxy-handlers.ts`, `hooked-answers.ts`).
 */

/** Whether `node` is a function, whose `var`s and parameters are its own. */
function isFunctionLike(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node)
  );
}

/** Whether `node` is a class, whose members' functions are their own. */
function isClassLike(node: Node): boolean {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** What reads each variable's name in the scope that declares it (`readsOf`), once read. */
const READS = new WeakMap<FunctionDeclaration | VariableDeclaration, readonly Identifier[]>();

/** Whether `node`, a function's, binds `name` of its own as a parameter. */
function bindsParameter(node: Node, name: string): boolean {
  const parameters =
    'parameters' in node
      ? (node.parameters as readonly ParameterDeclaration[] | undefined)
      : undefined;
  return (parameters ?? []).some((parameter) =>
    bindingIdentifiers(parameter.name).some((each) => each.text === name),
  );
}

/**
 * Whether `node` binds `name` for what it holds alone: a loop's variable, a `catch`'s, a function's
 * or a class's own name written as a value.
 */
function bindsWithin(node: Node, name: string): boolean {
  // A function or a class written as a value binds its own name within it.
  if ((isFunctionExpression(node) || isClassExpression(node)) && node.name?.text === name) {
    return true;
  }
  if (isCatchClause(node)) {
    const variable = node.variableDeclaration?.name;
    return (
      variable !== undefined && bindingIdentifiers(variable).some((each) => each.text === name)
    );
  }
  const list =
    isForStatement(node) || isForOfStatement(node) || isForInStatement(node)
      ? node.initializer
      : undefined;
  // A `var` of a loop's head is its function's, not the loop's (`hoistedIn`).
  return (
    list !== undefined &&
    isVariableDeclarationList(list) &&
    list.declarations.some(
      (each) => !isVar(each) && bindingIdentifiers(each.name).some((bound) => bound.text === name),
    )
  );
}

/** Whether `declaration` binds `name`: by its name, or within the pattern it takes a value apart by. */
function bindsName(declaration: VariableDeclaration, name: string): boolean {
  return bindingIdentifiers(declaration.name).some((each) => each.text === name);
}

/** What declares a name in a scope: a variable — by a pattern too — a function, a class, an enum. */
type Declaration = ClassDeclaration | EnumDeclaration | FunctionDeclaration | VariableDeclaration;

/** What `statements` declare of `name` (`Declaration`). */
function declarationIn(statements: readonly Statement[], name: string): Declaration | undefined {
  for (const statement of statements) {
    if (isFunctionDeclaration(statement) && statement.name?.text === name) {
      // Of an overloaded function, the declaration that runs: the one with a body.
      return implementationOf(statements, statement);
    }
    if (
      (isClassDeclaration(statement) || isEnumDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement;
    }
    const declared = isVariableStatement(statement)
      ? statement.declarationList.declarations.find((each) => bindsName(each, name))
      : undefined;
    if (declared !== undefined) {
      return declared;
    }
  }
  return undefined;
}

/**
 * The statements a scope holds of its own: a block's, a module's, a namespace's — and a `switch`'s
 * case block's, of all its clauses, which one scope holds.
 */
function statementsOf(node: Node): readonly Statement[] | undefined {
  if (isCaseBlock(node)) {
    return node.clauses.flatMap((clause) => clause.statements);
  }
  return isBlock(node) || isSourceFile(node) || isModuleBlock(node) ? node.statements : undefined;
}

/**
 * The declaration of the binding `name` reads where it is read: a variable — by a pattern too — or
 * a function a scope around it declares, the nearest first, of a name several `var`s declare the
 * first; none past a function, a loop or a `catch` that binds the name of its own, nor of a name no
 * scope declares.
 */
function bindingOf(name: Identifier): Declaration | undefined {
  for (let at: Node = name.parent; ; at = at.parent) {
    if (bindsParameter(at, name.text) || bindsWithin(at, name.text)) {
      return undefined;
    }
    const statements = statementsOf(at);
    const declared =
      (statements === undefined ? undefined : declarationIn(statements, name.text)) ??
      (holdsVars(at) ? hoistedIn(at, name.text) : undefined);
    if (declared !== undefined || isSourceFile(at)) {
      return declared;
    }
  }
}

/**
 * What declares `name` where it is read (`bindingOf`), a variable or a function: none of a
 * pattern's name, whose value is what the pattern takes apart, nor of a class's or an enum's.
 */
export function declaredOf(
  name: Identifier,
): FunctionDeclaration | VariableDeclaration | undefined {
  const declared = bindingOf(name);
  if (declared === undefined || isFunctionDeclaration(declared)) {
    return declared;
  }
  return isVariableDeclaration(declared) && isIdentifier(declared.name) ? declared : undefined;
}

/** The function of `statements` that runs of `declared`'s name: of overloads, the one with a body. */
function implementationOf(
  statements: readonly Statement[],
  declared: FunctionDeclaration,
): FunctionDeclaration {
  for (const each of statements) {
    if (
      isFunctionDeclaration(each) &&
      each.body !== undefined &&
      each.name?.text === declared.name?.text
    ) {
      return each;
    }
  }
  return declared;
}

/**
 * The parameter `name` reads where it is read: of the function around it that binds it, nearest
 * first — of a pattern's too; none past a loop, a `catch` or a scope that declares the name of its
 * own, of a function whose `var` gives the parameter another value, nor of a name no function binds.
 */
export function parameterOf(name: Identifier): ParameterDeclaration | undefined {
  for (let at: Node = name.parent; !isSourceFile(at); at = at.parent) {
    const parameters =
      'parameters' in at
        ? (at.parameters as readonly ParameterDeclaration[] | undefined)
        : undefined;
    const bound = (parameters ?? []).find((parameter) =>
      bindingIdentifiers(parameter.name).some((each) => each.text === name.text),
    );
    if (bound !== undefined) {
      return hoistedIn(at, name.text) === undefined ? bound : undefined;
    }
    const statements = statementsOf(at);
    if (
      bindsWithin(at, name.text) ||
      (statements !== undefined && declarationIn(statements, name.text) !== undefined)
    ) {
      return undefined;
    }
  }
  return undefined;
}

/** Whether `declaration` declares its name with `var`, which its function's whole scope holds. */
function isVar(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  // eslint-disable-next-line no-bitwise -- TypeScript says `let` and `const` in these flags alone.
  return isVariableDeclarationList(list) && (list.flags & (NodeFlags.Let | NodeFlags.Const)) === 0;
}

/** Whether `node` is a scope a `var` within it belongs to: a function's body, a module's. */
function holdsVars(node: Node): boolean {
  return (
    isSourceFile(node) ||
    isModuleBlock(node) ||
    (isBlock(node) && (isFunctionLike(node.parent) || isClassStaticBlockDeclaration(node.parent)))
  );
}

/**
 * A `var` of `name` within `scope` — by a pattern too — of no function or class within it: the first
 * the code writes.
 */
function hoistedIn(scope: Node, name: string): VariableDeclaration | undefined {
  let found: VariableDeclaration | undefined;
  const visit = (node: Node): void => {
    if (found !== undefined || isFunctionLike(node) || isClassLike(node)) {
      return;
    }
    if (isVariableDeclaration(node) && isVar(node) && bindsName(node, name)) {
      found = node;
      return;
    }
    node.forEachChild(visit);
  };
  scope.forEachChild(visit);
  return found;
}

/**
 * Whether `found`, what declares a name where it is read (`bindingOf`), declares the binding
 * `declaration` does: itself, or another `var` of the name its function or its module holds.
 */
function sameBinding(
  found: Declaration | undefined,
  declaration: FunctionDeclaration | VariableDeclaration,
): boolean {
  return (
    found === declaration ||
    (found !== undefined &&
      isVariableDeclaration(found) &&
      isVariableDeclaration(declaration) &&
      isVar(found) &&
      isVar(declaration) &&
      scopeOf(found) === scopeOf(declaration))
  );
}

/** Whether `declaration` declares its name with `const`. */
export function constantOf(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  // eslint-disable-next-line no-bitwise -- TypeScript says `const` in these flags alone.
  return isVariableDeclarationList(list) && (list.flags & NodeFlags.Const) !== 0;
}

/** Whether `declaration` declares its name with `const`, of a statement no other module reads. */
export function ownConstant(declaration: VariableDeclaration): boolean {
  const statement = declaration.parent.parent;
  return (
    constantOf(declaration) &&
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) !== true
  );
}

/**
 * The scope `declaration`'s name is read in: its statement's, of a clause the case block's whole —
 * of a `var`, its function's or its module's (`holdsVars`).
 */
function scopeOf(declaration: VariableDeclaration): Node {
  if (isVar(declaration)) {
    let at: Node = declaration;
    while (!holdsVars(at)) {
      at = at.parent;
    }
    return at;
  }
  const holder = declaration.parent.parent.parent;
  return isCaseClause(holder) || isDefaultClause(holder) ? holder.parent : holder;
}

/**
 * Whether `node` is of the types the code writes, which read no value as it runs — but a class's
 * base, `extends Base<T>`, which does.
 */
function typed(node: Node): boolean {
  return (
    (isTypeNode(node) && !isExpressionWithTypeArguments(node)) ||
    isInterfaceDeclaration(node) ||
    isTypeAliasDeclaration(node)
  );
}

/**
 * Where the code reads `declaration`'s name in the scope that declares it (`scopeOf`), of that
 * binding alone — a read a nearer declaration or a parameter takes is another's (`bindingOf`), and
 * each `var` of the name its scope holds declares one binding (`sameBinding`) — and none in a type.
 */
export function readsOf(
  declaration: FunctionDeclaration | VariableDeclaration,
): readonly Identifier[] {
  const known = READS.get(declaration);
  if (known !== undefined) {
    return known;
  }
  const name: Node | undefined = declaration.name;
  const reads: Identifier[] = [];
  const visit = (node: Node): void => {
    if (typed(node)) {
      return;
    }
    if (
      name !== undefined &&
      node !== name &&
      isIdentifier(name) &&
      isIdentifier(node) &&
      node.text === name.text &&
      readsBinding(node) &&
      sameBinding(bindingOf(node), declaration)
    ) {
      reads.push(node);
    }
    node.forEachChild(visit);
  };
  if (name !== undefined && isIdentifier(name)) {
    // A function's declaration is its block's, or its module's; of a `switch`, of all its clauses.
    const { parent } = declaration;
    const around = isCaseClause(parent) || isDefaultClause(parent) ? parent.parent : parent;
    (isVariableDeclaration(declaration) ? scopeOf(declaration) : around).forEachChild(visit);
  }
  READS.set(declaration, reads);
  return reads;
}
