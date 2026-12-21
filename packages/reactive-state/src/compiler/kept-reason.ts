import {
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isBlock,
  isCallExpression,
  isCaseClause,
  isClassDeclaration,
  isClassExpression,
  isDefaultClause,
  isExportAssignment,
  isFunctionDeclaration,
  isFunctionExpression,
  isModuleBlock,
  isNewExpression,
  isObjectLiteralExpression,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { firstLine } from './bounded.ts';
import { callsRequire, isImport, moduleGlob } from './load-specifiers.ts';
import type { KeptFact } from './reach-facts.ts';
import type { KeptAt, Written } from './readings.ts';
import { isScript } from './typescript.ts';

/**
 * How a reason words what a module keeps between calls (`Facts.kept`), and what another module
 * hands on of what a route reads (`Written.handedAt`), or may write (`Written.possible`): what is
 * there, the first line of the code that keeps it, and what to change of it, a sentence of one line,
 * by how it is kept (`KeptKind`).
 */

/** What to change of what is kept, by how; and of a document handed on, which no script declares. */
const CHANGE = {
  document: 'read it in place, or load it by `import()`',
  given: 'make it in the function that reads it',
  handed: 'declare it `as const`, or make it in the function that reads it',
  made: 'make it in the function that reads it',
  written: 'keep what changes in the database or in a state',
} as const;

/** What a hand-out leaves another to do with what it hands on. */
const MAY_WRITE = 'so that other code may write it between calls';

/** The statement `node` stands in: the node a list of statements holds. */
function statementOf(node: Node): Node {
  let at = node;
  while (!isSourceFile(at.parent) && !holdsStatements(at.parent)) {
    at = at.parent;
  }
  return at;
}

/** Whether `node` holds a list of statements: a block, a namespace's, a `switch`'s case. */
function holdsStatements(node: Node): boolean {
  return isBlock(node) || isModuleBlock(node) || isCaseClause(node) || isDefaultClause(node);
}

/** The first line of the statement `node` stands in, as a reason quotes it; none of no text. */
function quoted(node: Node): string | undefined {
  if (isSourceFile(node) || node.pos < 0) {
    return undefined;
  }
  const line = firstLine(statementOf(node));
  return line.endsWith(';') ? line.slice(0, -1) : line;
}

/** What `value`, the value a declaration gives, is, as a reason says it. */
function valueMade(value: Expression | undefined): string {
  const made = value !== undefined && isAwaitExpression(value) ? value.expression : value;
  if (made === undefined) {
    return 'a value';
  }
  if (isNewExpression(made)) {
    return 'an instance';
  }
  if (isCallExpression(made)) {
    return 'what a call answers';
  }
  if (isClassExpression(made)) {
    return 'a class';
  }
  if (isArrowFunction(made) || isFunctionExpression(made)) {
    return 'a function';
  }
  if (isObjectLiteralExpression(made)) {
    return 'an object';
  }
  return isArrayLiteralExpression(made) ? 'a list' : 'a value';
}

/** What the declaration at `at` shows the value is: a `let`, an instance, what a call answers. */
function madeOf(at: Node): string {
  let node = at;
  while (!isSourceFile(node) && !isVariableDeclaration(node) && !isExportAssignment(node)) {
    if (isClassDeclaration(node)) {
      return 'a class';
    }
    if (isFunctionDeclaration(node)) {
      return 'a function';
    }
    node = node.parent;
  }
  if (isExportAssignment(node)) {
    return valueMade(node.expression);
  }
  if (!isVariableDeclaration(node)) {
    return 'a value';
  }
  const list = node.parent;
  const keyword = isVariableDeclarationList(list) ? /^(?:let|var)\b/u.exec(list.getText()) : null;
  return keyword === null ? valueMade(node.initializer) : `a \`${keyword[0]}\``;
}

/** What a reason says of what `kept` names (`SharingSession.keptAt`). */
export function keptFactOf(kept: KeptAt, nameOf: (file: string) => string): KeptFact {
  const { at, kind, name } = kept;
  const file = at.getSourceFile().fileName;
  return {
    code: quoted(at),
    file,
    kind,
    module: nameOf(file),
    name: name.text,
    ...(kind === 'made' && { made: madeOf(at) }),
  };
}

/** ` (`code`)`, of code there is; none of none. */
function where(code: string | undefined): string {
  return code === undefined ? '' : ` (\`${code}\`)`;
}

/** What a module keeps between calls, of what it is there, as a reason that goes on says it. */
function keptWhat(kept: KeptFact): string {
  const { code, kind, made = 'a value', name } = kept;
  if (kind === 'handed') {
    return `hands \`${name}\` on${where(code)}, ${MAY_WRITE}`;
  }
  if (kind === 'made') {
    return `keeps \`${name}\`, ${made}${where(code)}, which code may change between calls`;
  }
  if (kind === 'given') {
    return `keeps a member of \`${name}\` that code may change${where(code)}`;
  }
  return `keeps what a function of its writes between calls, \`${name}\`${where(code)}`;
}

/**
 * Why a party is the request's that keeps `kept` between calls, and what to change of it: of the
 * party's own code, where `own` names its file or none is named, in its own words; of a module it
 * reaches, as `keptReached` says it, naming the module the code quoted is of.
 */
export function keptSaying(kept: KeptFact, own?: string): string {
  if (own !== undefined && kept.file !== own) {
    return keptReached(kept, kept.module);
  }
  return `${keptWhat(kept)}: ${CHANGE[kept.kind]}`;
}

/**
 * What a party reaches of `kept`, which `module` keeps between calls, as a reason that goes on says
 * it: what is there, and the first line of the code that keeps it.
 */
function reachedWhat(kept: KeptFact, module: string): string {
  const { code, kind, made = 'a value', name } = kept;
  const reaches = `reaches \`${name}\` of \`${module}\``;
  if (kind === 'handed') {
    return `${reaches}, which it hands on${where(code)}, ${MAY_WRITE}`;
  }
  if (kind === 'made') {
    return `${reaches}, ${made}${where(code)}, which code may change between calls`;
  }
  if (kind === 'given') {
    return `${reaches}, a member of which code may change${where(code)}`;
  }
  return `${reaches}, which a function of its writes between calls${where(code)}`;
}

/**
 * Why a shared child, or a route's part, is none that reaches `kept`, which `module` keeps between
 * calls, and what to change of it.
 */
export function keptReached(kept: KeptFact, module: string): string {
  return `${reachedWhat(kept, module)}: ${CHANGE[kept.kind]}`;
}

/**
 * What the module of a server operation, `module` as a reason names it, keeps of `kept` or reaches
 * of it, as a reason that goes on says it, the call saying what to change: of code of another
 * module, naming that module.
 */
export function keptPast(kept: KeptFact, module: string): string {
  return kept.module === module ? keptWhat(kept) : reachedWhat(kept, kept.module);
}

/**
 * Why what `reads` — a route's reading, `reads`, or a child's, `reaches` — of `written`, which
 * another module hands on (`Written.handedAt`), keeps a document from being shared, and what to
 * change of it; none of a write in place.
 */
export function handedSaying(
  reads: string,
  written: Written,
  nameOf: (file: string) => string,
): string | undefined {
  const { handedAt, holder, name, writer } = written;
  if (handedAt === undefined) {
    return undefined;
  }
  const change = isScript(holder) ? CHANGE.handed : CHANGE.document;
  return `${reads} \`${name}\` of \`${nameOf(holder)}\`, which \`${nameOf(writer)}\` hands on${where(quoted(handedAt))}, ${MAY_WRITE}: ${change}`;
}

/**
 * Why a module that may load any other, and write what it holds (`Written.possible`), keeps each
 * document of the application from being shared, and what to change of it; none of a write the code
 * shows.
 */
export function possibleSaying(
  written: Written,
  nameOf: (file: string) => string,
): string | undefined {
  const { possible, writer } = written;
  if (possible === undefined) {
    return undefined;
  }
  const isLoad = isImport(possible) || callsRequire(possible) || moduleGlob(possible) !== undefined;
  const [reads, change] = isLoad
    ? [
        'loads a module it does not name',
        "import each, or load each by a literal, `{ a: () => import('./a') }`",
      ]
    : [
        'reads `require` otherwise than to call it',
        "load the module by `require('./x')` or an `import`",
      ];
  return `runs beside \`${nameOf(writer)}\`, which ${reads}${where(quoted(possible))}, so it may load any module and write what any of them holds between calls: ${change}`;
}
