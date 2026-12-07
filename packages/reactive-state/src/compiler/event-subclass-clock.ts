import {
  type ClassLikeDeclaration,
  type Expression,
  isBlock,
  isClassDeclaration,
  isComputedPropertyName,
  isConstructorDeclaration,
  isExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isExpressionWithTypeArguments,
  isGetAccessorDeclaration,
  isIdentifier,
  isNewExpression,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import {
  framedConstructedData,
  framedSubclassChain,
  framedSubclassConstructor,
  type SubclassChain,
} from './framed-constructors.ts';
import {
  framedQuietGetter,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { readsBinding } from './scope.ts';

/** Native Event heritage supplies possible clock receivers, separate from own-member quiet proofs. */

const EVENTS: ReadonlySet<string> = new Set(['CustomEvent', 'Event']);

/** The existing lexical native-base proof, without interpreting ordinary constructor results. */
export function eventSubclassConstructor(target: Expression): boolean {
  return framedSubclassConstructor(target, EVENTS);
}

/** A closed native Event subclass may supply its own constant timestamp. */
export function quietEventSubclassRead(receiver: Expression, point?: Node): boolean {
  if (point === undefined) {
    const member = receiver.parent;
    if (
      (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
      member.expression !== receiver ||
      frameMemberName(member) !== 'timeStamp'
    )
      return false;
  }
  const creation = framedQuietSource(receiver, undefined, (point ?? receiver).end);
  if (creation === undefined || !isNewExpression(creation)) return false;
  const chain = framedSubclassChain(creation.expression, EVENTS);
  if (chain === undefined || !defaultConstructors(chain) || !closedLocalClasses(creation, chain))
    return false;
  if (framedConstructedData(creation, ['timeStamp'], EVENTS)) return true;
  return quietGetterChain(chain);
}

/** Reuse the existing closed default-construction boundary for a source-local primitive getter proof. */
export function closedEventSubclass(creation: Expression, chain: SubclassChain): boolean {
  return defaultConstructors(chain) && closedLocalClasses(creation, chain);
}

/** Default construction has no explicit constructor, static initialization or auto accessor. */
function defaultConstructors(chain: SubclassChain): boolean {
  return chain.classes.every((declared) =>
    declared.members.every((member) => defaultMember(member)),
  );
}

/** Static initialization may alter the runtime superclass without naming the local class. */
function defaultMember(member: Node): boolean {
  if (isConstructorDeclaration(member) || member.kind === SyntaxKind.ClassStaticBlockDeclaration)
    return false;
  const { modifiers } = member as { readonly modifiers?: readonly Node[] };
  return (
    modifiers?.some((modifier) => {
      return (
        modifier.kind === SyntaxKind.StaticKeyword || modifier.kind === SyntaxKind.AccessorKeyword
      );
    }) !== true
  );
}

/** A plain literal getter is the only runtime member on an otherwise empty chain. */
function quietGetterChain(chain: SubclassChain): boolean {
  let found = false;
  for (const declared of chain.classes) {
    for (const member of declared.members) {
      if (!quietTimestampGetter(member)) return false;
      found = true;
    }
  }
  return found;
}

/** A getter with no prefix or application conversion reads no inherited native timestamp. */
function quietTimestampGetter(member: Node): boolean {
  if (!isGetAccessorDeclaration(member) || isComputedPropertyName(member.name)) return false;
  if (member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true)
    return false;
  const name = member.name;
  if (!isIdentifier(name) || name.text !== 'timeStamp') return false;
  const answer = framedQuietGetter(member);
  return answer !== undefined && framedQuietPrimitive(answer);
}

/** Local classes used only by this construction and its heritage cannot expose a prototype. */
function closedLocalClasses(creation: Expression, chain: SubclassChain): boolean {
  const block = enclosingBlock(creation);
  if (!isBlock(block)) return false;
  const classes = new Set<Node>();
  const allowed = new Set<Node>();
  const constructed = isNewExpression(creation) ? unwrapped(creation.expression) : undefined;
  if (constructed !== undefined) allowed.add(constructed);
  for (const declared of chain.classes) {
    const binding = localClassBinding(declared, block, constructed);
    if (binding === undefined) return false;
    classes.add(declared);
    classes.add(binding);
    if (isVariableDeclaration(binding)) allowed.add(binding.name);
    if (declared.name !== undefined) allowed.add(declared.name);
    allowHeritage(declared, allowed);
  }
  return unexposedClassReferences(creation, classes, allowed);
}

/** A block-local class stays closed when only its one construction or heritage reads it. */
function localClassBinding(
  declared: ClassLikeDeclaration,
  block: Node,
  constructed: Expression | undefined,
): Node | undefined {
  if (isClassDeclaration(declared)) return declared.parent === block ? declared : undefined;
  if (declared === constructed) return declared;
  const { at, parent } = useOf(declared);
  if (
    !isVariableDeclaration(parent) ||
    !isExpression(at) ||
    parent.initializer !== at ||
    !isIdentifier(parent.name)
  )
    return undefined;
  const list = parent.parent;
  if (!isVariableDeclarationList(list) || !/^const\b/u.test(list.getText(declared.getSourceFile())))
    return undefined;
  const statement = list.parent;
  return isVariableStatement(statement) && statement.parent === block ? parent : undefined;
}

/** Stop at the source file rather than following its deliberately absent parent. */
function enclosingBlock(node: Node): Node {
  let current = node;
  while (!isBlock(current) && current.kind !== SyntaxKind.SourceFile) current = current.parent;
  return current;
}

/** Only the original heritage references are allowed alongside the one construction. */
function allowHeritage(declared: ClassLikeDeclaration, allowed: Set<Node>): void {
  const clauses = declared.heritageClauses;
  if (clauses === undefined) return;
  for (const clause of clauses)
    for (const base of clause.types)
      if (isExpressionWithTypeArguments(base)) allowed.add(unwrapped(base.expression));
}

/** Other runtime references, including aliases, prototype reads and handoffs, retain opacity. */
function unexposedClassReferences(
  creation: Node,
  classes: ReadonlySet<Node>,
  allowed: ReadonlySet<Node>,
): boolean {
  const pending: Node[] = [creation.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node) && !isExpressionWithTypeArguments(node)) continue;
    if (isIdentifier(node) && readsBinding(node) && !allowed.has(node)) {
      const declared = frameDeclarationOf(node);
      if (declared !== undefined && classes.has(declared)) return false;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}
