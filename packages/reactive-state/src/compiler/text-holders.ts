import {
  type CallExpression,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExportDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isExpressionStatement,
  isIfStatement,
  isNamedExports,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTemplateSpan,
  isTypeNode,
  isTypeOfExpression,
  isVariableDeclaration,
  isVoidExpression,
  isWhileStatement,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import { type Answering, parametersOf as placedParameters } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOf, declaredOf, ownConstant, parameterOf, readsOf } from './declared-names.ts';
import { standing, writesInto } from './primitive-writes.ts';
import { keyName, memberName } from './write-member-names.ts';

/**
 * Whether the objects that hold a member a type writes as text, read along a chain of members of a
 * name (`text-types.ts`, `memberText`), are the module's own: no code the walk does not read takes
 * them, which the language's types let give the member another value through a type that writes it
 * otherwise, `{ separator: unknown }` — a function of another module's, or one assigned to such a
 * type, which a method's type takes whatever its parameters say. They are of a `const` the module
 * does not export, given an object's literal or a name so kept, or of a parameter of a function the
 * code calls by its name alone (`callsByName`), handed such a literal or name at each call; and each
 * read of the name, and of each holder along the chain, is a member read, a test, or a holder
 * handed to a function so called — or to `console`'s methods — in turn: not handed on otherwise,
 * aliased, answered, nor given another holder.
 */

/** The keys a chain of members reads off a name, in turn: none of one the compile cannot read. */
type Keys = readonly (string | undefined)[];

/** The operators that answer one of what they are handed, `holder ?? {}`: no test of their own. */
const ANSWERING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.CommaToken,
  SyntaxKind.QuestionQuestionToken,
]);

/**
 * The operators that drop what stands to their left, whatever they answer: a comma; `&&`, of a holder,
 * an object, which is never what it answers.
 */
const DROPPING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.CommaToken,
]);

/** The operators that write what they are handed to their left: no test. */
const ASSIGNING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** Whether `statement` is one another module may read the name of: exported. */
function exported(statement: Node): boolean {
  const { modifiers = [] } = statement as { readonly modifiers?: readonly Node[] };
  return modifiers.some((each) => each.kind === SyntaxKind.ExportKeyword);
}

/** Whether the module of `name` exports it by a list of its names, `export { words }`. */
function listedForExport(name: Identifier): boolean {
  return name.getSourceFile().statements.some((statement) => {
    if (!isExportDeclaration(statement) || statement.moduleSpecifier !== undefined) {
      return false;
    }
    const clause = statement.exportClause;
    return (
      clause !== undefined &&
      isNamedExports(clause) &&
      clause.elements.some((each) => (each.propertyName ?? each.name).text === name.text)
    );
  });
}

/**
 * The declaration that names `fn`, a function: its own of a function's declaration; a `const`'s given
 * it written there; none of a method, an accessor, a callback, or another.
 */
function namingOf(fn: Node): FunctionDeclaration | VariableDeclaration | undefined {
  if (isFunctionDeclaration(fn)) {
    return fn.name === undefined ? undefined : fn;
  }
  if (!isArrowFunction(fn) && !isFunctionExpression(fn)) {
    return undefined;
  }
  const holder = standing(fn).parent;
  if (!isVariableDeclaration(holder)) {
    return undefined;
  }
  const given = holder.initializer;
  return given !== undefined &&
    unwrapped(given) === fn &&
    isIdentifier(holder.name) &&
    constantOf(holder)
    ? holder
    : undefined;
}

/**
 * The calls of `fn`, a function the code calls by its name alone — whose arguments the language's
 * types check against its parameters as they are written: named by a declaration no other module
 * reads, and each read of the name what a call calls; none of a function so passed, a method, or
 * another, which a type that writes its parameters otherwise may take.
 */
export function callsByName(fn: Node): readonly CallExpression[] | undefined {
  const declaration = namingOf(fn);
  const statement =
    declaration !== undefined && isVariableDeclaration(declaration)
      ? declaration.parent.parent
      : declaration;
  const { name } = declaration ?? {};
  if (
    declaration === undefined ||
    statement === undefined ||
    name === undefined ||
    !isIdentifier(name) ||
    exported(statement) ||
    listedForExport(name)
  ) {
    return undefined;
  }
  const calls: CallExpression[] = [];
  for (const read of readsOf(declaration)) {
    const at = standing(read);
    const call = at.parent;
    if (!isCallExpression(call) || call.expression !== at) {
      return undefined;
    }
    calls.push(call);
  }
  return calls;
}

/**
 * What `value`, an object's literal, gives its member `key`: the last of the key it writes; none
 * where a spread or a key the compile cannot read may give another, nor of anything else.
 */
export function memberGiven(value: Expression, key: string | undefined): Expression | undefined {
  const literal = unwrapped(value);
  if (key === undefined || !isObjectLiteralExpression(literal)) {
    return undefined;
  }
  let given: Expression | undefined;
  for (const member of literal.properties) {
    if (isSpreadAssignment(member)) {
      return undefined;
    }
    const named = memberName(member.name);
    if (named === undefined) {
      return undefined;
    }
    if (named === key) {
      given = isPropertyAssignment(member) ? member.initializer : undefined;
    }
  }
  return given;
}

/**
 * Whether `at`, a name a parameter's function reads, is a read of its value: no member's name a
 * member read or a literal writes — of `{ options }`, the value the literal is given.
 */
function valueRead(at: Identifier): boolean {
  const { parent } = at;
  return !(
    (isPropertyAccessExpression(parent) || isPropertyAssignment(parent)) &&
    parent.name === at
  );
}

/** The reads of `parameter`'s name (`name`) within its function — none of another's of the name. */
function parameterReads(parameter: ParameterDeclaration, name: Identifier): readonly Identifier[] {
  const reads: Identifier[] = [];
  const visit = (at: Node): void => {
    if (isTypeNode(at) && !isExpressionWithTypeArguments(at)) {
      return;
    }
    if (
      at !== name &&
      isIdentifier(at) &&
      at.text === name.text &&
      valueRead(at) &&
      parameterOf(at) === parameter
    ) {
      reads.push(at);
    }
    at.forEachChild(visit);
  };
  parameter.parent.forEachChild(visit);
  return reads;
}

/**
 * The parameters of `fn`, a function, by the place a call hands each: none of another node, and
 * TypeScript's `this` takes none.
 */
function parametersOf(fn: Node): readonly ParameterDeclaration[] {
  return 'parameters' in fn ? placedParameters(fn as Answering) : [];
}

/**
 * What `node`, a holder read whole, stands as: past the operators that answer what they are handed
 * (`ANSWERING`) and the parentheses and assertions around them (`standing`); none where one drops
 * it, left of a comma or of `&&` (`DROPPING`), whatever it answers.
 */
function answeredAs(node: Node): Node | undefined {
  let at = standing(node);
  while (isBinaryExpression(at.parent) && ANSWERING.has(at.parent.operatorToken.kind)) {
    if (at.parent.left === at && DROPPING.has(at.parent.operatorToken.kind)) {
      return undefined;
    }
    at = standing(at.parent);
  }
  return at;
}

/**
 * Whether `at`, what a holder stands as (`answeredAs`), is only tested there: of a condition, an
 * operator; or dropped, by a statement of its own, `holder && log()`.
 */
function testedAlone(at: Node): boolean {
  const { parent } = at;
  if (isBinaryExpression(parent)) {
    return !ASSIGNING.has(parent.operatorToken.kind);
  }
  return (
    isPrefixUnaryExpression(parent) ||
    isTypeOfExpression(parent) ||
    isVoidExpression(parent) ||
    isExpressionStatement(parent) ||
    (isTemplateSpan(parent) && !isTaggedTemplateExpression(parent.parent.parent)) ||
    ((isIfStatement(parent) || isWhileStatement(parent)) && parent.expression === at) ||
    (isConditionalExpression(parent) && parent.condition === at)
  );
}

/** The function a name `callee` calls, where the module declares it: a function's, a `const`'s. */
function functionNamed(callee: Identifier): Node | undefined {
  const declared = declaredOf(callee);
  if (declared === undefined || isFunctionDeclaration(declared)) {
    return declared;
  }
  const initial = declared.initializer === undefined ? undefined : unwrapped(declared.initializer);
  return initial !== undefined && (isArrowFunction(initial) || isFunctionExpression(initial))
    ? initial
    : undefined;
}

/**
 * Whether a holder read whole (`at`), which holds the members `rest` along, stays kept (see above):
 * tested, handed to `console`'s methods, or to a function the code calls by its name alone, as a
 * parameter of its own name kept in turn.
 */
function wholeKept(node: Node, rest: Keys, seen: Set<Node>): boolean {
  const at = answeredAs(node);
  if (at === undefined) {
    return true;
  }
  const { parent } = at;
  if (!isCallExpression(parent)) {
    return testedAlone(at);
  }
  const place = parent.arguments.indexOf(at as Expression);
  if (place === -1) {
    return false;
  }
  const callee = unwrapped(parent.expression);
  if (globalPathOf(callee)?.[0] === 'console') {
    return true;
  }
  const fn = isIdentifier(callee) ? functionNamed(callee) : undefined;
  const parameter = fn === undefined ? undefined : parametersOf(fn)[place];
  return (
    parameter !== undefined &&
    parameter.dotDotDotToken === undefined &&
    isIdentifier(parameter.name) &&
    parent.arguments.slice(0, place).every((each) => !isSpreadElement(each)) &&
    holderKept(parameter.name, rest, seen)
  );
}

/** The key a member access reads by, as the code spells it; none of one it computes. */
function accessKey(access: Node): string | undefined {
  if (isPropertyAccessExpression(access)) {
    return access.name.text;
  }
  return isElementAccessExpression(access) ? keyName(access.argumentExpression) : undefined;
}

/**
 * Whether a read of a holder's name (`read`) keeps what it holds along `keys` (see above): each
 * member along them read and given nothing, but the last, text it writes (`putsText`), which a type
 * says nothing of past an assertion; past another member, nothing of them.
 */
function readKept(read: Identifier, keys: Keys, seen: Set<Node>): boolean {
  let at: Node = standing(read);
  for (const [index, key] of keys.entries()) {
    const { parent } = at;
    if (
      !(isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) ||
      parent.expression !== at
    ) {
      return wholeKept(at, keys.slice(index), seen);
    }
    const named = accessKey(parent);
    if (named !== undefined && named !== key) {
      return true;
    }
    at = standing(parent);
    const last = index === keys.length - 1;
    if (writesInto(at)) {
      return last && putsText(at);
    }
    if (last) {
      return true;
    }
  }
  return true;
}

/** Whether `value` is text the code writes. */
function writtenText(value: Expression): boolean {
  const given = unwrapped(value);
  return (
    isStringLiteral(given) || isNoSubstitutionTemplateLiteral(given) || isTemplateExpression(given)
  );
}

/** Whether `at`, a member the code writes into, is given text it writes: `holder.text = 'x'`. */
function putsText(at: Node): boolean {
  const { parent } = at;
  return (
    isBinaryExpression(parent) &&
    parent.left === at &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken &&
    writtenText(parent.right)
  );
}

/**
 * Whether `literal` gives its member `key` text it writes, wherever it writes the key — a key it
 * cannot read among them — since a type says nothing past an assertion: `{ text: value as string }`.
 * What a spread gives is read of the spread (`givenKept`); a prototype may give it anything.
 */
function givesText(literal: ObjectLiteralExpression, key: string | undefined): boolean {
  return literal.properties.every((member) => {
    if (isSpreadAssignment(member)) {
      return true;
    }
    const named = memberName(member.name);
    if (key !== undefined && named !== undefined && named !== key && named !== '__proto__') {
      return true;
    }
    if (named === '__proto__' || !isPropertyAssignment(member)) {
      return false;
    }
    return writtenText(member.initializer);
  });
}

/**
 * Whether `value`, what a holder is given, is kept along `keys` (see above): an object's literal —
 * each spread of it, and the holder along its members, kept in turn, the last member text it writes
 * (`givesText`) — or a name so kept.
 */
function givenKept(value: Expression, keys: Keys, seen: Set<Node>): boolean {
  const at = unwrapped(value);
  if (isIdentifier(at)) {
    return holderKept(at, keys, seen);
  }
  if (!isObjectLiteralExpression(at)) {
    return false;
  }
  const spreadsKept = at.properties.every(
    (member) => !isSpreadAssignment(member) || givenKept(member.expression, keys, seen),
  );
  const [key] = keys;
  if (!spreadsKept || keys.length <= 1) {
    return spreadsKept && givesText(at, key);
  }
  const member = memberGiven(at, key);
  return member !== undefined && givenKept(member, keys.slice(1), seen);
}

/**
 * Whether what `root`, a name of a typed holder, holds along `keys` — the member a type writes as
 * text, and the holders before it — is the module's own (see above).
 */
export function holderKept(root: Identifier, keys: Keys, seen = new Set<Node>()): boolean {
  const declared = declaredOf(root);
  if (declared !== undefined) {
    if (isFunctionDeclaration(declared) || !ownConstant(declared)) {
      return false;
    }
    if (seen.has(declared)) {
      return true;
    }
    seen.add(declared);
    const initial = declared.initializer;
    return (
      initial !== undefined &&
      givenKept(initial, keys, seen) &&
      readsOf(declared).every((read) => readKept(read, keys, seen))
    );
  }
  const parameter = parameterOf(root);
  if (parameter === undefined || !isIdentifier(parameter.name)) {
    return false;
  }
  if (seen.has(parameter)) {
    return true;
  }
  seen.add(parameter);
  const fn = parameter.parent;
  const place = parametersOf(fn).indexOf(parameter);
  const calls = callsByName(fn);
  const handed = calls?.every((call) => {
    const given: Expression | undefined = call.arguments[place];
    return (
      given !== undefined &&
      call.arguments.slice(0, place + 1).every((each) => !isSpreadElement(each)) &&
      givenKept(given, keys, seen)
    );
  });
  const initial = parameter.initializer;
  return (
    handed === true &&
    (initial === undefined || givenKept(initial, keys, seen)) &&
    parameterReads(parameter, parameter.name).every((read) => readKept(read, keys, seen))
  );
}
