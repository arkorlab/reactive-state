import {
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isDecorator,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isHeritageClause,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { closedEventSubclass } from './event-subclass-clock.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedSubclassChain, framedSubclassConstructor } from './framed-constructors.ts';
import { framedQuietGetter, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { heritageReference } from './local-type-class-bases.ts';
import { memberName } from './write-declarations.ts';

/** Native super lookup starts on the lexical base prototype, separately from receiver own data. */
const EVENTS: ReadonlySet<string> = new Set(['Event']);
type HomeMember =
  | GetAccessorDeclaration
  | SetAccessorDeclaration
  | MethodDeclaration
  | PropertyDeclaration
  | ConstructorDeclaration;
interface SuperHome {
  readonly owner: ClassLikeDeclaration;
  readonly member: HomeMember;
}

/** A lexical instance super read retains possible native Event identity through the existing base proof. */
export function eventSuperReceiver(node: Expression): boolean {
  const home = superHome(node);
  if (home === undefined) return false;
  const base = home.owner.heritageClauses?.flatMap((clause) => {
    return clause.token === SyntaxKind.ExtendsKeyword
      ? clause.types.map((type) => {
          const original = isExpressionWithTypeArguments(type) ? type.expression : undefined;
          return original;
        })
      : [];
  })[0];
  if (base === undefined || !framedSubclassConstructor(base, EVENTS)) return false;
  return !closedPrimitiveShadow(node, home);
}

/** Arrows inherit their home; ordinary nested functions, object homes and static members do not. */
function superHome(node: Expression): SuperHome | undefined {
  if (node.kind !== SyntaxKind.SuperKeyword) return undefined;
  return eventInstanceHome(node);
}

/** Original class instance homes are shared by lexical super and this, with caller kinds gated separately. */
export function eventInstanceHome(node: Expression): SuperHome | undefined {
  let child: Node = node;
  while (child.parent.kind !== SyntaxKind.SourceFile) {
    const parent = child.parent;
    const at = isParameterDeclaration(parent) && isDecorator(child) ? parent.parent : parent;
    if (closesInstanceHome(at, child)) return undefined;
    if (!homeMember(at)) {
      child = at;
      continue;
    }
    const owner = at.parent;
    if (isComputedPropertyName(child) || isDecorator(child)) {
      child = owner;
      continue;
    }
    if (!isClassDeclaration(owner) && !isClassExpression(owner)) return undefined;
    return at.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true
      ? undefined
      : { owner, member: at };
  }
  return undefined;
}

/** A class heritage clause or decorator runs in the enclosing receiver binding. */
function closesInstanceHome(node: Node, child: Node): boolean {
  if (isClassDeclaration(node) || isClassExpression(node))
    return !isHeritageClause(child) && !isDecorator(child);
  return (
    node.kind === SyntaxKind.ClassStaticBlockDeclaration ||
    isFunctionDeclaration(node) ||
    isFunctionExpression(node)
  );
}

/** Only original class entries establish a lexical instance home. */
function homeMember(node: Node): node is HomeMember {
  return (
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isMethodDeclaration(node) ||
    isPropertyDeclaration(node) ||
    isConstructorDeclaration(node)
  );
}

/** A closed immediate getter read may resolve to an intervening primitive prototype getter. */
function closedPrimitiveShadow(node: Expression, home: SuperHome): boolean {
  if (
    !isClassDeclaration(home.owner) ||
    home.owner.name === undefined ||
    !isGetAccessorDeclaration(home.member)
  )
    return false;
  const answer = framedQuietGetter(home.member);
  if (
    answer === undefined ||
    unwrapped(answer) !== node.parent ||
    frameMemberName(node.parent) !== 'timeStamp'
  )
    return false;
  const chain = framedSubclassChain(home.owner.name, EVENTS);
  if (chain === undefined) return false;
  const shadow = prototypeShadow(chain.classes.slice(1));
  if (
    shadow === undefined ||
    chain.classes.some((declared) =>
      declared.members.some((member) => member !== home.member && member !== shadow),
    )
  )
    return false;
  const creation = immediateGetterCreation(home.owner, home.member);
  return creation !== undefined && closedEventSubclass(creation, chain);
}

/** An instance field cannot shadow super's prototype lookup; the first prototype entry can. */
export function prototypeShadow(
  classes: readonly ClassLikeDeclaration[],
): GetAccessorDeclaration | undefined {
  for (const declared of classes) {
    const entries = declared.members.filter((member) => {
      if (!prototypeMember(member)) return false;
      return (
        member.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) !== true &&
        memberName(member.name) === 'timeStamp'
      );
    });
    if (entries.length === 0) continue;
    if (entries.length !== 1) return undefined;
    const only = entries[0];
    if (only === undefined || !isGetAccessorDeclaration(only)) return undefined;
    const value = framedQuietGetter(only);
    return value !== undefined && framedQuietPrimitive(value) ? only : undefined;
  }
  return undefined;
}

/** The original property/constructor/home predicate narrows to entries with a PropertyName. */
function prototypeMember(
  member: Node,
): member is GetAccessorDeclaration | SetAccessorDeclaration | MethodDeclaration {
  return !isPropertyDeclaration(member) && !isConstructorDeclaration(member) && homeMember(member);
}

/** Existing closure proof accepts one direct construction read, never an exposed instance alias. */
export function immediateGetterCreation(
  owner: ClassLikeDeclaration,
  getter: GetAccessorDeclaration,
): Expression | undefined {
  const key = memberName(getter.name);
  if (key === undefined) return undefined;
  const pending: Node[] = [owner.getSourceFile()];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const creation = immediateGetterRead(at, owner, key);
    if (creation !== undefined) return creation;
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return undefined;
}

/** The same original immediate read follows one typed NewExpression and source class binding. */
function immediateGetterRead(
  node: Node,
  owner: ClassLikeDeclaration,
  key: string,
): Expression | undefined {
  if (!isNewExpression(node)) return undefined;
  const target = unwrapped(node.expression);
  if (!givenClass(target, owner)) return undefined;
  const read = node.parent;
  return (isPropertyAccessExpression(read) || isElementAccessExpression(read)) &&
    read.expression === node &&
    frameMemberName(read) === key
    ? node
    : undefined;
}

/** An immediate construction must name the original class, possibly by its local literal binding. */
function givenClass(target: Expression, owner: ClassLikeDeclaration): boolean {
  if (isClassExpression(owner))
    return target === owner || heritageReference(target).binding === owner;
  return isIdentifier(target) && frameDeclarationOf(target) === owner;
}
