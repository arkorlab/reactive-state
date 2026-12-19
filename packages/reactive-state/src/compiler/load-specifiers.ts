import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isMetaProperty,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  isStringLiteral,
  isTemplateExpression,
  isTypeAssertion,
  isTypeOfExpression,
  type Node,
  type NoSubstitutionTemplateLiteral,
  type SourceFile,
  type StringLiteral,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { globalPathOf, lastOperandUse } from './code-globals.ts';
import { firstIn } from './first-runs.ts';

/**
 * The module a load at run time — `import('./x')`, `require('./x')` — names, where the specifier is
 * written as a literal: text, or a template with no substitution, past the parentheses, `as`,
 * `satisfies`, `!` and assertions in angle brackets around it, which change nothing of what it names.
 * None where the code computes it, or the call is given none.
 */
export function literalSpecifier(argument: Expression | undefined): string | undefined {
  return literalSpecifierNode(argument)?.text;
}

/** The literal token to rewrite, keeping its surrounding comments, assertions and parentheses. */
export function literalSpecifierNode(
  argument: Expression | undefined,
): StringLiteral | NoSubstitutionTemplateLiteral | undefined {
  let each = argument;
  while (
    each !== undefined &&
    (isParenthesizedExpression(each) ||
      isAsExpression(each) ||
      isSatisfiesExpression(each) ||
      isNonNullExpression(each) ||
      isTypeAssertion(each))
  ) {
    each = each.expression;
  }
  return each !== undefined && (isStringLiteral(each) || isNoSubstitutionTemplateLiteral(each))
    ? each
    : undefined;
}

/** Whether `node` loads a module as it runs by `import('x')`. */
export function isImport(node: Node): node is CallExpression {
  return isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword;
}

/**
 * Whether `node` reads CommonJS's `require`, the global, or the module's own by its name,
 * `module.require`: none of a name the code declares.
 */
function readsRequire(node: Node): boolean {
  const path = globalPathOf(node)?.join('.');
  return path === 'require' || path === 'module.require';
}

/**
 * Whether `node` loads a module as it runs by CommonJS's `require`, the global where it is called:
 * `require('x')`, past what wraps it and a comma's earlier operands, `(0, require)('x')`, and as a
 * member of the global object. What it loads is its first argument's. A call of it by another name,
 * or by a method of it, `require.call(null, 'x')`, is none: `heldRequireIn` finds the read.
 */
export function callsRequire(node: Node): node is CallExpression {
  return isCallExpression(node) && readsRequire(unwrapped(node.expression));
}

/**
 * Whether `member`, a member read of CommonJS's `require`, loads no module where it stands: the path
 * `require.resolve('x')` answers, where it is called, and a test of the program's first module,
 * `require.main === module`. What is done with the path is read as any name the code computes is.
 */
function isQuietMember(member: Node): boolean {
  if (!isPropertyAccessExpression(member)) {
    return false;
  }
  const { at, parent } = lastOperandUse(member);
  return member.name.text === 'resolve'
    ? isCallExpression(parent) && parent.expression === at
    : member.name.text === 'main' && isBinaryExpression(parent);
}

/**
 * Whether `node` reads CommonJS's `require` otherwise than to call it, to test it, `typeof require`, or
 * to read what loads nothing (`isQuietMember`).
 */
function holdsRequire(node: Node): boolean {
  if (!readsRequire(node)) {
    return false;
  }
  const { at, parent } = lastOperandUse(node);
  const isCalled = isCallExpression(parent) && parent.expression === at;
  return !(isCalled || isTypeOfExpression(parent) || isQuietMember(parent));
}

/** The name of CommonJS's `require`, as a walk of a file's names is first spared. */
const NAMES_REQUIRE = /\brequire\b/u;

/**
 * The first read of CommonJS's `require` in `sourceFile`'s code, outside its types and what `skips`,
 * that may load any module (`holdsRequire`), which nothing here names: one that holds it, `const load
 * = require`, hands it on, or reads a member of it, `require.call`, `require.context`, `require.cache`.
 * None of most files.
 */
export function heldRequireIn(
  sourceFile: SourceFile,
  skips: (node: Node) => boolean,
): Node | undefined {
  return NAMES_REQUIRE.test(sourceFile.text)
    ? firstIn([sourceFile], (node) => (holdsRequire(node) ? node : undefined), skips)
    : undefined;
}

/**
 * The members of `import.meta` by which a bundler loads each module a pattern matches: Turbopack's and
 * Vite's `glob`, and webpack's `webpackContext`.
 */
const GLOBS: ReadonlySet<string> = new Set(['glob', 'globEager', 'webpackContext']);

/** webpack's load of the modules of a directory, as `moduleGlob` names it. */
const CONTEXT = 'import.meta.webpackContext';

/**
 * The name `node` reads of `import.meta` to load the modules a pattern matches, which nothing here
 * lists: `import.meta.glob` of `import.meta.glob('./widgets/*.tsx')`; none of another node.
 */
export function moduleGlob(node: Node): string | undefined {
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) {
    return undefined;
  }
  const of = unwrapped(node.expression);
  const name = isPropertyAccessExpression(node) ? node.name.text : literalName(node);
  return name !== undefined &&
    GLOBS.has(name) &&
    isMetaProperty(of) &&
    of.keywordToken === SyntaxKind.ImportKeyword
    ? `import.meta.${name}`
    : undefined;
}

/**
 * What of a file's code loads a module it does not name: `import()` of `import(name)`, whose module the
 * code computes as it runs, or the bundler's load of what a pattern matches (`moduleGlob`). The compile
 * cannot classify what it loads: as it may be the platform's, or anything else's, an input nothing
 * tracks. None of a file that names each.
 */
export function unnamedLoadIn(
  sourceFile: SourceFile,
  skips?: (node: Node) => boolean,
): string | undefined {
  let found: string | undefined;
  const visit = (node: Node): void => {
    if (found !== undefined || skips?.(node) === true) {
      return;
    }
    if (isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      const isNamed =
        specifier !== undefined &&
        (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier));
      found = isNamed ? undefined : 'import()';
    }
    found ??= moduleGlob(node);
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

/**
 * The extensions of what an application loads that holds no code: messages, a text, a style, a picture.
 * A closed list, as any other ending may be a script's whose own extension the code leaves out,
 * `` `./handlers/${kind}.handler` `` of `rename.handler.ts`. An `.mdx` is none of it: it imports modules
 * and runs expressions, which the compile does not read.
 */
const DOCUMENTS: ReadonlySet<string> = new Set([
  '.avif',
  '.css',
  '.csv',
  '.gif',
  '.jpeg',
  '.jpg',
  '.json',
  '.md',
  '.png',
  '.svg',
  '.txt',
  '.webp',
  '.yaml',
  '.yml',
]);

/**
 * Text that ends in a file's extension: `.json` of `./messages/en.json`. None of text with a query or a
 * fragment, which a bundler reads off the name before it looks for the file: `.ts?as=.json` names a
 * script.
 */
const EXTENSION = /^[^?#]*(\.\w+)$/u;

/** The text `specifier`, a name the code computes, ends in: `.json` of `` `./${locale}.json` ``. */
function endingOf(specifier: Expression): string | undefined {
  const value = unwrapped(specifier);
  const literal = literalSpecifier(value);
  if (literal !== undefined) {
    return literal;
  }
  if (isTemplateExpression(value)) {
    return value.templateSpans.at(-1)?.literal.text;
  }
  return isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.PlusToken
    ? endingOf(value.right)
    : undefined;
}

/**
 * Whether each module `specifier`, or a pattern or a list of them, may name is of a file that holds no
 * code, by the extension it ends in (`DOCUMENTS`): `` import(`../messages/${locale}.json`) ``. What the
 * code computes of it names no other file: a bundler looks the whole name up, past its query and its
 * fragment, among the files the pattern matches, and throws where it is none of them.
 */
function namesNoScript(specifier: Expression | undefined): boolean {
  if (specifier === undefined) {
    return false;
  }
  const value = unwrapped(specifier);
  if (isArrayLiteralExpression(value)) {
    return value.elements.every((each) => namesNoScript(each));
  }
  const extension = EXTENSION.exec(endingOf(value) ?? '')?.[1];
  return extension !== undefined && DOCUMENTS.has(extension);
}

/** Whether `node` loads a module it does not name, which may be a script's. */
function loadsAnyScript(node: Node): boolean {
  if (isImport(node) || callsRequire(node)) {
    const [specifier] = node.arguments;
    return literalSpecifier(specifier) === undefined && !namesNoScript(specifier);
  }
  const glob = moduleGlob(node);
  if (glob === undefined) {
    return false;
  }
  // webpack's context is given a directory, whose name tells nothing of the modules in it.
  const { at, parent } = lastOperandUse(node);
  return !(
    glob !== CONTEXT &&
    isCallExpression(parent) &&
    parent.expression === at &&
    namesNoScript(parent.arguments[0])
  );
}

/** Where a file may load a module it does not name, as a walk of its nodes is first spared. */
const MAY_LOAD = /\brequire\b|\bimport\s*[(./]/u;

/**
 * The first code of `sourceFile`'s, outside its types and what `skips`, by which it may load any script
 * there is, which nothing here names: a read of `require` that holds it (`holdsRequire`); `import(name)`
 * and `require(name)`, of a name the code computes; and `import.meta.glob`. None where the name ends as
 * a document's does (`namesNoScript`), nor of most files.
 */
export function anyLoadIn(
  sourceFile: SourceFile,
  skips: (node: Node) => boolean,
): Node | undefined {
  return MAY_LOAD.test(sourceFile.text)
    ? firstIn(
        [sourceFile],
        (node) => (holdsRequire(node) || loadsAnyScript(node) ? node : undefined),
        skips,
      )
    : undefined;
}
