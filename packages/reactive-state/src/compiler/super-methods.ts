import {
  type ClassLikeDeclaration,
  isBlock,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { combinedUncertainty, uncertainMethods } from './method-uncertainty.ts';

type Methods = ReadonlyMap<string, Node | readonly Node[]>;
const BASES = new WeakMap<Methods, ReadonlyMap<ClassLikeDeclaration, readonly Methods[]>>();

/** An unresolved super dispatch retains the receiver rather than proving a quiet source body. */
function unknownMethods(): Methods {
  const methods: Methods = new Map();
  uncertainMethods(methods, new Set());
  return methods;
}

/** Source superclass maps retained separately from the current receiver's effective methods. */
export function combinedSuperMethods(methods: Methods, candidates: readonly Methods[]): void {
  const bases = new Map<ClassLikeDeclaration, Methods[]>();
  for (const candidate of candidates) {
    const inherited = BASES.get(candidate);
    if (inherited === undefined) continue;
    for (const [owner, possible] of inherited) {
      bases.set(owner, [...(bases.get(owner) ?? []), ...possible]);
    }
  }
  BASES.set(methods, bases);
}

/** A class's super lookup sees base prototype entries, before this class's own entries and fields. */
export function rememberSuperMethods(methods: Methods, owner: ClassLikeDeclaration): void {
  const inherited = new Map(methods);
  combinedUncertainty(inherited, [methods]);
  const bases = new Map<ClassLikeDeclaration, readonly Methods[]>([
    ...(BASES.get(methods) ?? []),
    [owner, [inherited]],
  ]);
  BASES.set(methods, bases);
}

/** A super selector uses its lexical class's source base and the current receiver's this binding. */
export function superMethodsOf(methods: Methods, callee: Node): readonly Methods[] | undefined {
  if (
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) ||
    callee.expression.kind !== SyntaxKind.SuperKeyword
  )
    return undefined;
  let child: Node = callee;
  for (let at = callee.parent; !isSourceFile(at); child = at, at = at.parent) {
    if (objectHome(at, child)) return [unknownMethods()];
    if (isClassDeclaration(at) || isClassExpression(at)) {
      return BASES.get(methods)?.get(at) ?? [unknownMethods()];
    }
  }
  return [unknownMethods()];
}

/** A method body and its parameter defaults use the object home; its key evaluates outside it. */
function objectHome(node: Node, child: Node): boolean {
  if (
    !isMethodDeclaration(node) &&
    !isGetAccessorDeclaration(node) &&
    !isSetAccessorDeclaration(node)
  )
    return false;
  return (
    isObjectLiteralExpression(node.parent) && (isBlock(child) || isParameterDeclaration(child))
  );
}
