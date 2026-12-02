import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isAwaitExpression,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { exportsOf, starredOf } from './cross-exports.ts';
import { calleeOf, isInvocation } from './method-invocations.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isScript } from './typescript.ts';
import {
  declaredAt,
  declaringOf,
  type Imported,
  importsIn,
  memberName,
  readsGlobal,
} from './write-declarations.ts';
import { callsRequire } from './write-module-loads.ts';
import { heldByValue } from './write-origins.ts';

interface Reading {
  readonly parse: (file: string) => SourceFile;
  readonly targetOf: (specifier: string, from: string) => string | undefined;
}

interface Following {
  readonly reading: Reading;
  readonly method: string;
  readonly seen: Set<string>;
  readonly checkBindings: boolean;
  readonly literals: Set<ObjectLiteralExpression>;
}

const LIMIT = { follows: 32 } as const;

/** A transparent expression wrapper, including a TypeScript angle assertion. */
function bare(value: Expression): Expression {
  let at = unwrapped(value);
  while (isTypeAssertion(at)) at = unwrapped(at.expression);
  return at;
}

/** A constant binding that retains the same receiver for every call. */
function constant(node: Node): boolean {
  return (
    isVariableDeclaration(node) &&
    isVariableDeclarationList(node.parent) &&
    /^const\s/u.test(node.parent.getText())
  );
}

/** The lexical receiver binding, retaining an import's identity without following its data. */
function bindingOf(name: Identifier): Node | Imported | undefined {
  const declared = declaringOf(name);
  return declared?.variable ?? declared?.own ?? declared?.imported;
}

/** A receiver is only read as a member, without deleting or replacing the selected method. */
function memberRead(node: Node, method: string): boolean {
  const access = node.parent;
  if (
    (!isPropertyAccessExpression(access) && !isElementAccessExpression(access)) ||
    access.expression !== node
  )
    return false;
  const key = isPropertyAccessExpression(access) ? access.name.text : literalName(access);
  if (key === undefined) return false;
  if (key !== method) return true;
  const { at, parent } = useOf(access);
  return (
    isInvocation(parent) &&
    calleeOf(parent) === at &&
    (!isCallExpression(parent) || parent.questionDotToken === undefined)
  );
}

/** No lexical use can replace the method or expose the receiver to unknown code. */
function stableBinding(name: Identifier, method: string, seen: Set<Node | Imported>): boolean {
  const binding = bindingOf(name);
  if (binding === undefined) return false;
  if (seen.has(binding)) return true;
  if (seen.size >= LIMIT.follows) return false;
  seen.add(binding);
  let stable = true;
  const visit = (node: Node): void => {
    if (!stable || isTypeOnly(node) || isImportDeclaration(node) || isExportDeclaration(node))
      return;
    if (
      node !== name &&
      isIdentifier(node) &&
      node.text === name.text &&
      readsBinding(node) &&
      bindingOf(node) === binding
    ) {
      const parent = node.parent;
      if (isVariableDeclaration(parent) && parent.name === node) return;
      if (isExportAssignment(parent) && parent.expression === node) return;
      if (
        isVariableDeclaration(parent) &&
        parent.initializer === node &&
        isIdentifier(parent.name) &&
        constant(parent)
      ) {
        stable = stableBinding(parent.name, method, seen);
      } else {
        stable = memberRead(node, method);
      }
    }
    node.forEachChild(visit);
  };
  visit(name.getSourceFile());
  return stable;
}

/** A source object's own code does not replace the method through its receiver. */
function stableThis(object: ObjectLiteralExpression, method: string): boolean {
  let stable = true;
  const visit = (node: Node): void => {
    if (!stable || isTypeOnly(node)) return;
    if (node.kind === SyntaxKind.ThisKeyword) stable = memberRead(node, method);
    node.forEachChild(visit);
  };
  object.forEachChild(visit);
  return stable;
}

/** A literal has only ordinary named own properties, with no opaque override. */
function ordinary(object: ObjectLiteralExpression): boolean {
  return object.properties.every((member) => {
    return (
      (isMethodDeclaration(member) ||
        isPropertyAssignment(member) ||
        isShorthandPropertyAssignment(member)) &&
      memberName(member.name) !== undefined
    );
  });
}

/** A function written directly as this object's own method, with no alternate value. */
function ownMethod(object: ObjectLiteralExpression, method: string): boolean {
  const members = object.properties.filter(
    (member) => !isSpreadAssignment(member) && memberName(member.name) === method,
  );
  const member = members.length === 1 ? members[0] : undefined;
  if (member === undefined || !stableThis(object, method)) return false;
  if (isMethodDeclaration(member)) return member.body !== undefined;
  if (!isPropertyAssignment(member)) return false;
  const value = bare(member.initializer);
  return isFunctionExpression(value) || isArrowFunction(value);
}

/** A single unambiguous exported source value; star and alias cycles cannot prove dispatch. */
function exported(
  file: string,
  name: string,
  keys: readonly string[],
  following: Following,
): boolean {
  if (!isScript(file)) return false;
  const asked = `export:${file}:${name}:${JSON.stringify(keys)}`;
  if (following.seen.has(asked) || following.seen.size >= LIMIT.follows) return false;
  following.seen.add(asked);
  const source = following.reading.parse(file);
  const found = source.statements
    .flatMap((statement) => exportsOf(statement))
    .filter((each) => each.name === name);
  const only = found.length === 1 ? found[0] : undefined;
  if (only === undefined) {
    const stars = starredOf(source);
    return (
      name !== 'default' &&
      stars.length === 1 &&
      imported({ specifier: stars[0] ?? '', name }, file, keys, following)
    );
  }
  if (only.imported !== undefined) return imported(only.imported, file, keys, following);
  if (only.value !== undefined) return sourceValue(only.value, keys, following);
  if (only.local === undefined) return false;
  const declared = declaredAt(source, only.local);
  const variable = declared?.variable;
  if (variable !== undefined && isIdentifier(variable.name)) {
    return sourceValue(variable.name, keys, following);
  }
  const brought = importsIn(source).get(only.local);
  return brought !== undefined && imported(brought, file, keys, following);
}

/** The selected export of a module namespace, never every retained data origin of that module. */
function imported(
  value: Imported,
  from: string,
  keys: readonly string[],
  following: Following,
): boolean {
  const file = following.reading.targetOf(value.specifier, from);
  if (file === undefined) return false;
  const [first, ...rest] = keys;
  return value.name === '*'
    ? first !== undefined && exported(file, first, rest, following)
    : exported(file, value.name, keys, following);
}

/** The immutable local initializer or selected module export that a receiver name denotes. */
function namedValue(at: Identifier, keys: readonly string[], following: Following): boolean {
  if (following.checkBindings && !stableBinding(at, following.method, new Set())) return false;
  const declared = declaringOf(at);
  if (declared?.imported !== undefined) {
    return imported(declared.imported, at.getSourceFile().fileName, keys, following);
  }
  const variable = declared?.variable;
  return (
    variable !== undefined &&
    isVariableDeclaration(variable) &&
    constant(variable) &&
    variable.initializer !== undefined &&
    sourceValue(variable.initializer, keys, following)
  );
}

/** A direct literal receiver through immutable names; nested receiver selection stays conservative. */
function sourceValue(value: Expression, keys: readonly string[], following: Following): boolean {
  if (keys.length > 0) return false;
  const at = bare(value);
  const asked = `${at.getSourceFile().fileName}:${String(at.pos)}`;
  if (following.seen.has(asked) || following.seen.size >= LIMIT.follows) return false;
  following.seen.add(asked);
  if (isIdentifier(at)) return namedValue(at, keys, following);
  if (!isObjectLiteralExpression(at) || !ordinary(at) || !ownMethod(at, following.method))
    return false;
  following.literals.add(at);
  return true;
}

/** The complete writer set, retained only for this compiler reading context. */
const SOURCES = new WeakMap<Reading, readonly SourceFile[]>();

/** Registers the materialized writer roots once; absent whole-program context proves no dispatch. */
export function prepareSourceDispatch(files: Iterable<string>, reading: Reading): void {
  const sources: SourceFile[] = [];
  for (const file of files) if (isScript(file)) sources.push(reading.parse(file));
  SOURCES.set(reading, sources);
}

/** One bounded receiver lookup, optionally only identifying its canonical literal for a blocker. */
function followingOf(reading: Reading, method: string, checkBindings: boolean): Following {
  return { reading, method, checkBindings, literals: new Set(), seen: new Set() };
}

/** A module can reexport this owner's values; unknown depth blocks unresolved alias proofs. */
function reachesOwner(file: string, owner: string, reading: Reading, seen: Set<string>): boolean {
  if (file === owner || seen.size >= LIMIT.follows) return true;
  if (seen.has(file) || !isScript(file)) return false;
  seen.add(file);
  const source = reading.parse(file);
  const brought = importsIn(source);
  const dependencies = [
    ...source.statements
      .flatMap((statement) => exportsOf(statement))
      .flatMap((each) => {
        const value =
          each.imported ?? (each.local === undefined ? undefined : brought.get(each.local));
        return value === undefined ? [] : [value.specifier];
      }),
    ...starredOf(source),
  ];
  return dependencies.some((specifier) => {
    const target = reading.targetOf(specifier, file);
    return target !== undefined && reachesOwner(target, owner, reading, seen);
  });
}

/** Whether an imported identifier's lexical uses preserve its selected method. */
function stableImport(
  source: SourceFile,
  name: string,
  binding: Imported,
  method: string,
): boolean {
  let found: Identifier | undefined;
  const visit = (node: Node): void => {
    if (found !== undefined) return;
    if (isIdentifier(node) && node.text === name && bindingOf(node) === binding) found = node;
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  return found !== undefined && stableBinding(found, method, new Set());
}

/** A direct unshadowed eval can replace source properties even during module initialization. */
function directEvalIn(source: SourceFile): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || isTypeOnly(node)) return;
    if (isIdentifier(node) && node.text === 'eval' && readsGlobal(node)) {
      const { at, parent } = useOf(node);
      found =
        isCallExpression(parent) &&
        parent.expression === at &&
        parent.questionDotToken === undefined;
    }
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  return found;
}

/** An unsafe import of this exact literal, or an unresolved owner alias, invalidates dispatch. */
function importsStable(
  source: SourceFile,
  literal: ObjectLiteralExpression,
  method: string,
  reading: Reading,
): boolean {
  const owner = literal.getSourceFile().fileName;
  const evaluates = directEvalIn(source);
  for (const [name, value] of importsIn(source)) {
    const target = reading.targetOf(value.specifier, source.fileName);
    if (target === undefined) continue;
    const lookup = followingOf(reading, method, false);
    const resolved = imported(value, source.fileName, [], lookup);
    const touches = reachesOwner(target, owner, reading, new Set());
    if (evaluates && (touches || lookup.literals.has(literal))) return false;
    if (touches && value.name === '*') return false;
    if (!lookup.literals.has(literal) && (!touches || resolved)) continue;
    if (!stableImport(source, name, value, method)) return false;
  }
  return true;
}

/** Namespace-like module loads of the receiver's owner cannot prove stable selected dispatch. */
function loadsOwner(source: SourceFile, owner: string, reading: Reading): boolean {
  let loaded = false;
  const visit = (node: Node): void => {
    if (loaded) return;
    if (callsRequire(node) || isAwaitExpression(node)) {
      loaded = heldByValue(node, []).some(({ imported: value, local }) => {
        if (local === true) return false;
        const target = reading.targetOf(value.specifier, source.fileName);
        return target !== undefined && reachesOwner(target, owner, reading, new Set());
      });
    }
    node.forEachChild(visit);
  };
  source.forEachChild(visit);
  return loaded;
}

/** Whether this exact receiver always dispatches the named method to a source-owned function. */
export function hasSourceDispatch(receiver: Expression, method: string, reading: Reading): boolean {
  const sources = SOURCES.get(reading);
  if (sources === undefined) return false;
  const lookup = followingOf(reading, method, true);
  if (!sourceValue(receiver, [], lookup) || lookup.literals.size !== 1) return false;
  const [literal] = lookup.literals;
  if (literal === undefined) return false;
  const owner = literal.getSourceFile().fileName;
  return sources.every((source) => {
    if (source.fileName === owner && directEvalIn(source)) return false;
    return importsStable(source, literal, method, reading) && !loadsOwner(source, owner, reading);
  });
}
