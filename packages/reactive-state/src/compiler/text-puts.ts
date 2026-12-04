import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isForOfStatement,
  isFunctionDeclaration,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { declaredOf, ownConstant, readsOf } from './declared-names.ts';
import { standing } from './primitive-writes.ts';
import { keyName, memberName } from './write-member-names.ts';

/**
 * Whether what the code puts at a member of a name, whatever holds it, may be text alone
 * (`text-types.ts`): a type the code writes of a member holds of what the module puts there through
 * a name the walk does not follow — an alias the code types otherwise, `const loose: { separator:
 * unknown } = options` — only where each value the module puts at a member of the name may be text,
 * or a primitive, which holds no hook. Puts are an assignment, but of an operator that answers a
 * primitive (`+=`) — a pattern's target, a loop's, among them; a member an object's literal writes,
 * which `Object.assign` may copy, or a class's field or method; a constructor's parameter property,
 * of the type its parameter is written; a write by a key the compile cannot read;
 * `Object.defineProperty`, `Reflect.defineProperty` and `Reflect.set` of the name or a key the
 * compile cannot read; and `Object.assign` and `Object.defineProperties` of what the code does not
 * show as a literal, or any of them borrowed. None of a private name, nor of a symbol's key, which
 * no member read of a name reads; nor a put into what a `const` holds of an object's or an array's
 * literal it makes, which the code reads only as what a member is read or put of, or hands
 * `console`'s methods (`confined`): no other name holds it.
 */

/** Whether a value the code writes may be text alone, as `text-types.ts` reads it. */
type Textual = (value: Expression) => boolean;

/** The assignments that put the value they are handed — not those that answer a primitive, `+=`. */
const PUTTING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** The functions of the language's that put a member of what they are handed by the key after it. */
const KEYED: ReadonlySet<string> = new Set([
  'Object.defineProperty',
  'Reflect.defineProperty',
  'Reflect.set',
]);

/** The functions of the language's that put the members of what they are handed after the first. */
const COPYING: ReadonlySet<string> = new Set(['Object.assign', 'Object.defineProperties']);

/** The modifiers that make a constructor's parameter a property of what it makes. */
const PROPERTY_MODIFIERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.PublicKeyword,
  SyntaxKind.ReadonlyKeyword,
]);

/** Whether each value a module puts at a member of a name may be text alone, by module and name. */
const ALONE = new WeakMap<SourceFile, Map<string, boolean>>();

/** Whether a member's name the code writes (`named`, none of one the compile cannot read) may be `key`. */
function mayBe(named: string | undefined, key: string): boolean {
  return named === undefined || named === key;
}

/**
 * Whether what a `const` (`name`) holds is the object of a literal it makes, which no other name
 * holds: an object's or an array's, of a `const` read only as what a member is read or put of, what
 * a function of the language's puts members into (`KEYED`, `COPYING`), or handed `console`'s methods.
 */
function confined(name: Identifier): boolean {
  const declared = declaredOf(name);
  if (declared === undefined || isFunctionDeclaration(declared) || !ownConstant(declared)) {
    return false;
  }
  const initial = declared.initializer === undefined ? undefined : unwrapped(declared.initializer);
  if (
    initial === undefined ||
    !(isObjectLiteralExpression(initial) || isArrayLiteralExpression(initial))
  ) {
    return false;
  }
  return readsOf(declared).every((read) => {
    const at = standing(read);
    const { parent } = at;
    if (
      (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
      parent.expression === at
    ) {
      return true;
    }
    if (!isCallExpression(parent)) {
      return false;
    }
    const global = globalPathOf(unwrapped(parent.expression))?.join('.') ?? '';
    return (
      global.startsWith('console.') ||
      ((KEYED.has(global) || COPYING.has(global)) &&
        parent.arguments.indexOf(at as Expression) === 0)
    );
  });
}

/** Whether `receiver`, what a member is put into, is a name that holds a confined object (above). */
function confinedAt(receiver: Expression | undefined): boolean {
  const at = receiver === undefined ? undefined : unwrapped(receiver);
  return at !== undefined && isIdentifier(at) && confined(at);
}

/**
 * Whether `target`, what an assignment writes, is a member that may be `key` — of what no confined
 * object (`confined`) holds.
 */
function memberAt(target: Expression, key: string): boolean {
  const at = unwrapped(target);
  if (isPropertyAccessExpression(at)) {
    return at.name.text === key && !confinedAt(at.expression);
  }
  return (
    isElementAccessExpression(at) &&
    mayBe(keyName(at.argumentExpression), key) &&
    !confinedAt(at.expression)
  );
}

/**
 * Whether `pattern`, what an assignment or a loop writes, writes a member that may be `key`: itself,
 * or a target of an array's or an object's pattern, at any depth, a default's too.
 */
function patternAt(pattern: Expression, key: string): boolean {
  let at = unwrapped(pattern);
  // A default a target is given writes the target.
  while (isBinaryExpression(at) && at.operatorToken.kind === SyntaxKind.EqualsToken) {
    at = unwrapped(at.left);
  }
  if (isArrayLiteralExpression(at)) {
    return at.elements.some((each) =>
      patternAt(isSpreadElement(each) ? each.expression : each, key),
    );
  }
  if (isObjectLiteralExpression(at)) {
    return at.properties.some((member) => {
      if (isPropertyAssignment(member)) {
        return patternAt(member.initializer, key);
      }
      return isSpreadAssignment(member) && patternAt(member.expression, key);
    });
  }
  return memberAt(at, key);
}

/** Whether `name`, a member's name, is one no member read of a name reads: private, a symbol's. */
function unread(name: Node): boolean {
  return (
    isPrivateIdentifier(name) ||
    (isComputedPropertyName(name) && globalPathOf(unwrapped(name.expression))?.[0] === 'Symbol')
  );
}

/** Whether `parameter` is a constructor's parameter property, which puts what it is handed. */
function parameterProperty(parameter: ParameterDeclaration): boolean {
  const { modifiers = [] } = parameter as { readonly modifiers?: readonly Node[] };
  return (
    isConstructorDeclaration(parameter.parent) &&
    modifiers.some((each) => PROPERTY_MODIFIERS.has(each.kind))
  );
}

/** Whether `member`, of an object's literal or a class, puts at `key` what may not be text alone. */
function memberPuts(member: Node, key: string, textual: Textual): boolean {
  const { name } = member as { readonly name?: Node };
  if (name !== undefined && unread(name)) {
    return false;
  }
  if (isPropertyAssignment(member) || isPropertyDeclaration(member)) {
    const value = member.initializer;
    return mayBe(memberName(member.name), key) && value !== undefined && !textual(value);
  }
  if (isShorthandPropertyAssignment(member)) {
    return isIdentifier(member.name) && member.name.text === key && !textual(member.name);
  }
  return (
    (isMethodDeclaration(member) ||
      isGetAccessorDeclaration(member) ||
      isSetAccessorDeclaration(member)) &&
    mayBe(memberName(member.name), key)
  );
}

/** Whether `call`, of a function of the language's that puts members (above), may put at `key`. */
function callPuts(call: CallExpression, key: string, textual: Textual): boolean {
  const global = globalPathOf(unwrapped(call.expression))?.join('.');
  if (global === undefined || !(KEYED.has(global) || COPYING.has(global))) {
    return false;
  }
  const given = call.arguments;
  if (given.some((each) => isSpreadElement(each))) {
    return true;
  }
  if (confinedAt(given[0])) {
    return false;
  }
  if (COPYING.has(global)) {
    return given.slice(1).some((each) => !isObjectLiteralExpression(unwrapped(each)));
  }
  const [, named, value] = given;
  if (named === undefined || !mayBe(keyName(named), key)) {
    return false;
  }
  return global !== 'Reflect.set' || value === undefined || !textual(value);
}

/** Whether `at`, a function of the language's that puts members (above), is borrowed: not called. */
function borrowedPut(at: Node): boolean {
  const global = isPropertyAccessExpression(at) ? globalPathOf(at)?.join('.') : undefined;
  const { parent } = at;
  return (
    global !== undefined &&
    (KEYED.has(global) || COPYING.has(global)) &&
    !(isCallExpression(parent) && unwrapped(parent.expression) === at)
  );
}

/**
 * Whether a literal (`holder`) is what a confined `const` (`confined`) is given, whose members no
 * other name holds.
 */
function confinedLiteral(holder: ObjectLiteralExpression): boolean {
  const { parent } = standing(holder);
  if (!isVariableDeclaration(parent)) {
    return false;
  }
  const given = parent.initializer;
  return (
    given !== undefined &&
    unwrapped(given) === holder &&
    isIdentifier(parent.name) &&
    confined(parent.name)
  );
}

/** Whether `at` puts at a member that may be `key` what may not be text alone (see above). */
function putsAt(at: Node, key: string, textual: Textual): boolean {
  if (isBinaryExpression(at)) {
    const { left, operatorToken, right } = at;
    if (isArrayLiteralExpression(left) || isObjectLiteralExpression(left)) {
      return operatorToken.kind === SyntaxKind.EqualsToken && patternAt(left, key);
    }
    return PUTTING.has(operatorToken.kind) && memberAt(left, key) && !textual(right);
  }
  if (isForOfStatement(at)) {
    const { initializer } = at;
    return !isVariableDeclarationList(initializer) && patternAt(initializer as Expression, key);
  }
  if (isCallExpression(at)) {
    return callPuts(at, key, textual);
  }
  if (isParameterDeclaration(at)) {
    return (
      parameterProperty(at) && isIdentifier(at.name) && at.name.text === key && !textual(at.name)
    );
  }
  const holder = at.parent;
  if (isObjectLiteralExpression(holder)) {
    return !confinedLiteral(holder) && memberPuts(at, key, textual);
  }
  if (isClassDeclaration(holder) || isClassExpression(holder)) {
    return memberPuts(at, key, textual);
  }
  return borrowedPut(at);
}

/**
 * Whether each value the module of `node` puts at a member named `key` may be text alone, as
 * `textual` reads a value (see above).
 */
export function putsTextAlone(node: Node, key: string, textual: Textual): boolean {
  const file = node.getSourceFile();
  const byKey = ALONE.get(file) ?? new Map<string, boolean>();
  ALONE.set(file, byKey);
  const known = byKey.get(key);
  if (known !== undefined) {
    return known;
  }
  // A put read while the module is read for the key, of a value of a member of the name: not alone.
  byKey.set(key, false);
  let alone = true;
  const visit = (at: Node): void => {
    if (!alone) {
      return;
    }
    if (putsAt(at, key, textual)) {
      alone = false;
      return;
    }
    at.forEachChild(visit);
  };
  file.forEachChild(visit);
  byKey.set(key, alone);
  return alone;
}
