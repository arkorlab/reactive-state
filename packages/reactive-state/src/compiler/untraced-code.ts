import {
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isIdentifier,
  isIfStatement,
  isInterfaceDeclaration,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isSwitchStatement,
  isTypeAliasDeclaration,
  isTypeNode,
  isTypeOfExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { candidatesOf } from './class-candidates.ts';
import {
  globalPathOf,
  KEY_READERS,
  patternKey,
  readsGlobalObject,
  textOf,
  useOf,
} from './code-globals.ts';
import { handlerForwards } from './proxy-handlers.ts';

/**
 * Whether a module holds code a shell's judgement does not follow — which the walk of every module's
 * writes (`cross-writes.ts`) takes to write anything, and so refuses every shell of the application
 * whose tree reads a module's value. Read by the names the code spells, as a name or as text, however
 * it reaches them — a member, a key a pattern or `Reflect.get` takes, `globalThis`'s — not by what a
 * name resolves to (`NAMES`): the language's `Proxy` but to make a proxy of data alone,
 * `new Proxy({ held: {} }, …)`, of a handler that forwards what is put through it
 * (`handlerForwards`), as a call of a proxy, or of a member of one, answers and does what a
 * trap or its target does, wherever the proxy is held; `hasInstance`, and the symbols' lists
 * (`getOwnPropertySymbols`, `ownKeys`) or a key of `Symbol` the code computes, which reach it — a
 * hook `instanceof` hands what it tests, however it is defined; and what makes code of text, `eval`,
 * `Function` but to test a value (`typeof`, the right of `instanceof`), a `constructor` but to
 * compare it, test it, read a member of it but `call`, `apply` and `bind`, hand it to
 * `Error.captureStackTrace`, or define one, `Object.defineProperty(value, 'constructor', …)`. Of the module's code that runs on the server: none in a type, an
 * interface, a type's alias, an ambient or abstract declaration, nor of a browser's part
 * (`browserOnlyIn`).
 */

/** The names of what makes code of text, a proxy, or a hook's key (see above). */
const NAMES: ReadonlySet<string> = new Set([
  'constructor',
  'eval',
  'Function',
  'getOwnPropertySymbols',
  'hasInstance',
  'ownKeys',
  'Proxy',
]);

/** The functions of the language's that define a member a key names, which writes it alone. */
const DEFINING: ReadonlySet<string> = new Set(['Object.defineProperty', 'Reflect.defineProperty']);

/** The members of a function that call it, or make one that does. */
const CALLING: ReadonlySet<string> = new Set(['apply', 'bind', 'call', 'constructor']);

/** The operators that compare what they are given, which hold neither. */
const COMPARING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** Whether each module holds code the walk does not follow (`untracedIn`), read once. */
const UNTRACED = new WeakMap<SourceFile, boolean>();

/** The literals of the language's that hold no function: `true`, `false`, `null`. */
const PLAIN: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.TrueKeyword,
]);

/**
 * Whether `value` is data a literal writes: text, a number, `true`, `false`, `null`, `undefined`, an
 * object's or an array's literal of only such — no function, no name, no spread, no getter.
 */
function isData(value: Expression): boolean {
  const at = unwrapped(value);
  if (isObjectLiteralExpression(at)) {
    return at.properties.every(
      (member) => isPropertyAssignment(member) && isData(member.initializer),
    );
  }
  if (isArrayLiteralExpression(at)) {
    return at.elements.every((element) => isData(element));
  }
  return (
    isStringLiteral(at) ||
    isNoSubstitutionTemplateLiteral(at) ||
    isNumericLiteral(at) ||
    PLAIN.has(at.kind) ||
    (isIdentifier(at) && at.text === 'undefined')
  );
}

/**
 * Whether a call or a construction `use` is handed data first (`isData`), what a proxy is made of,
 * and a handler that does no more than the language of what is put through it (`handlerForwards`).
 */
function madeOfData(use: Node): boolean {
  if (!isNewExpression(use) && !isCallExpression(use)) {
    return false;
  }
  const [target, handler] = use.arguments ?? [];
  return target !== undefined && isData(target) && handlerForwards(handler);
}

/** Whether `node` reads the language's global `name` by its name, as a read of its own. */
function readsGlobal(node: Node, name: string): boolean {
  return isIdentifier(node) && globalPathOf(node)?.join('.') === name;
}

/**
 * Whether `node`, the language's `Proxy` read by its name, tests it or makes a proxy of data alone:
 * `typeof Proxy`, `new Proxy(data, …)`, `Proxy.revocable(data, …)`.
 */
function makesProxyOfData(node: Node): boolean {
  const { at, parent } = useOf(node);
  if (isTypeOfExpression(parent)) {
    return true;
  }
  if (isNewExpression(parent) && parent.expression === at) {
    return madeOfData(parent);
  }
  const call = parent.parent;
  return (
    isPropertyAccessExpression(parent) &&
    parent.expression === at &&
    parent.name.text === 'revocable' &&
    isCallExpression(call) &&
    call.expression === parent &&
    madeOfData(call)
  );
}

/** Whether `node`, the language's `Function` read by its name, tests a value alone. */
function testsValue(node: Node): boolean {
  const { at, parent } = useOf(node);
  return (
    isTypeOfExpression(parent) ||
    (isBinaryExpression(parent) &&
      parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword &&
      parent.right === at)
  );
}

/** Whether a value read at `at` within `parent` is tested alone: a condition, `!`, the left of `&&`. */
function testedAlone(at: Node, parent: Node): boolean {
  if (isIfStatement(parent) || isSwitchStatement(parent)) {
    return parent.expression === at;
  }
  if (isConditionalExpression(parent)) {
    return parent.condition === at;
  }
  if (isPrefixUnaryExpression(parent)) {
    return parent.operator === SyntaxKind.ExclamationToken;
  }
  return (
    isBinaryExpression(parent) &&
    ((parent.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken && parent.left === at) ||
      COMPARING.has(parent.operatorToken.kind))
  );
}

/**
 * Whether `node`, the key of a member `constructor` read — `value.constructor`,
 * `value['constructor']` — makes nothing of it but what it compares, tests or reads of it (see above);
 * or the key a definition of one writes, `Object.defineProperty(value, 'constructor', …)`.
 */
function readsConstructorAlone(node: Node): boolean {
  const access = node.parent;
  if (
    isCallExpression(access) &&
    (access.arguments as readonly Node[]).indexOf(node) === 1 &&
    DEFINING.has(globalPathOf(unwrapped(access.expression))?.join('.') ?? '')
  ) {
    return true;
  }
  const read =
    (isPropertyAccessExpression(access) && access.name === node) ||
    (isElementAccessExpression(access) && access.argumentExpression === node);
  if (!read) {
    return false;
  }
  const { at, parent } = useOf(access);
  if (testedAlone(at, parent)) {
    return true;
  }
  if (isPropertyAccessExpression(parent)) {
    return parent.expression === at && !CALLING.has(parent.name.text);
  }
  return (
    isCallExpression(parent) &&
    (parent.arguments as readonly Node[]).indexOf(at) === 1 &&
    globalPathOf(unwrapped(parent.expression))?.join('.') === 'Error.captureStackTrace'
  );
}

/** Whether `at` may hold the language's globals: `globalThis`, or a name given it. */
function holdsGlobals(at: Expression): boolean {
  return candidatesOf(at).values.some((each) => readsGlobalObject(each));
}

/**
 * Whether `node` reads the language's `Symbol`: by its name, or as a member of what holds the
 * globals, `globalThis.Symbol`, `holder['Symbol']`. A member of another object is its own.
 */
function readsSymbol(node: Node): boolean {
  if (isPropertyAccessExpression(node)) {
    return node.name.text === 'Symbol' && holdsGlobals(node.expression);
  }
  if (isElementAccessExpression(node)) {
    return literalName(node) === 'Symbol' && holdsGlobals(node.expression);
  }
  return readsGlobal(node, 'Symbol');
}

/**
 * Whether `node` takes `Symbol` by the name the code spells into a name or an answer, which
 * `readsSymbolsWhole` follows no further: a pattern's key, `const { Symbol: named } = globalThis`,
 * of a parameter, a loop, an assignment too (`patternKey`); `Reflect.get(globalThis, 'Symbol')` and
 * what else reads a member by a key (`KEY_READERS`).
 */
function takesSymbol(node: Node): boolean {
  if (patternKey(node) === 'Symbol') {
    return true;
  }
  if (!isCallExpression(node)) {
    return false;
  }
  const path = globalPathOf(unwrapped(node.expression))?.join('.');
  const [, key] = node.arguments;
  return (
    path !== undefined &&
    KEY_READERS.has(path) &&
    key !== undefined &&
    textOf(unwrapped(key)) === 'Symbol'
  );
}

/**
 * Whether `node` reads the language's `Symbol` but by a member it names, `Symbol.iterator`,
 * `Symbol['iterator']`, a call, `Symbol('id')`, or `typeof`: handed on, it reaches any symbol.
 */
function readsSymbolsWhole(node: Node): boolean {
  if (takesSymbol(node)) {
    return true;
  }
  if (!readsSymbol(node)) {
    return false;
  }
  const { at, parent } = useOf(node);
  if (isPropertyAccessExpression(parent)) {
    return parent.expression !== at;
  }
  if (isElementAccessExpression(parent)) {
    return parent.expression !== at || !isStringLiteral(unwrapped(parent.argumentExpression));
  }
  return !(isTypeOfExpression(parent) || (isCallExpression(parent) && parent.expression === at));
}

/** Whether `node` is code the walk does not follow (see above). */
function untracedAt(node: Node): boolean {
  const name =
    isIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)
      ? node.text
      : undefined;
  if (name === undefined || !NAMES.has(name)) {
    return readsSymbolsWhole(node);
  }
  if (name === 'Proxy') {
    return !(readsGlobal(node, name) && makesProxyOfData(node));
  }
  if (name === 'Function') {
    return !(readsGlobal(node, name) && testsValue(node));
  }
  return name !== 'constructor' || !readsConstructorAlone(node);
}

/** Whether a node's code is erased or declares alone: a type, an interface, `declare`, `abstract`. */
function erased(node: Node): boolean {
  // A class's heritage, `extends (…)`, is an expression that runs, though a type node holds it.
  if (isTypeNode(node)) {
    return !isExpressionWithTypeArguments(node);
  }
  const { modifiers } = node as { readonly modifiers?: readonly Node[] };
  // An abstract class's own members run; an abstract member is a declaration alone.
  const member = !isClassDeclaration(node) && !isClassExpression(node);
  return (
    isInterfaceDeclaration(node) ||
    isTypeAliasDeclaration(node) ||
    modifiers?.some((each) => {
      return (
        each.kind === SyntaxKind.DeclareKeyword ||
        (member && each.kind === SyntaxKind.AbstractKeyword)
      );
    }) === true
  );
}

/** Whether `sourceFile` holds code the walk does not follow, of what runs on the server (see above). */
export function untracedIn(sourceFile: SourceFile): boolean {
  const known = UNTRACED.get(sourceFile);
  if (known !== undefined) {
    return known;
  }
  const skips = browserOnlyIn(sourceFile);
  let found = false;
  const visit = (node: Node): void => {
    if (found || erased(node) || skips(node)) {
      return;
    }
    found = untracedAt(node);
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  UNTRACED.set(sourceFile, found);
  return found;
}
