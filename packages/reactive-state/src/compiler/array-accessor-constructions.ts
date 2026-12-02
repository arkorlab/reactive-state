import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type ConstructorDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isNewExpression,
  isPropertyDeclaration,
  isSourceFile,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { candidatesOf } from './class-candidates.ts';
import { functionNodes } from './cross-functions.ts';
import { framedConstructionTargets } from './framed-constructors.ts';
import { framedAppliedPrefix, framedArgumentPrefix } from './framed-keys.ts';
import { metadataArguments } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { nonConstructor } from './input-native-callbacks.ts';

/** Possible source constructor work, separate from descriptor replacement certainty. */

type Construction = CallExpression | NewExpression;
type SourceClass = ClassDeclaration | ClassExpression;
type SourceConstructor = ConstructorDeclaration | FunctionDeclaration | FunctionExpression;
type ConstructionArguments = ReturnType<typeof framedArgumentPrefix>;

/** Constructed local bodies and instance initializers add only pending execution roots. */
export function accessorConstructions(call: Construction): readonly Node[] {
  const targets = constructionTargets(call);
  if (targets === undefined) return [];
  const given = constructionArguments(call);
  const roots = new Set<Node>();
  const pending = targets.flatMap((target) => constructorValues(target));
  const seen = new Set<Node>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    if (seen.has(source) || source.getSourceFile() !== call.getSourceFile()) continue;
    seen.add(source);
    for (const root of constructionRoots(source, given)) roots.add(root);
    if (
      (isClassDeclaration(source) || isClassExpression(source)) &&
      constructorOf(source) === undefined
    )
      pending.push(...baseTargets(source).flatMap((target) => constructorValues(target)));
  }
  return [...roots];
}

/** An explicit super call constructs only its lexical source base; other calls keep prior targets. */
function constructionTargets(call: Construction): readonly Expression[] | undefined {
  if (!isCallExpression(call) || call.expression.kind !== SyntaxKind.SuperKeyword)
    return framedConstructionTargets(call);
  for (let parent: Node = call.parent; !isSourceFile(parent); parent = parent.parent) {
    if (isClassDeclaration(parent) || isClassExpression(parent)) return baseTargets(parent);
  }
  return [];
}

/** Existing lexical candidate selectors retain possible bases without a declaration-history proof. */
function constructorValues(target: Expression): readonly Node[] {
  return [...candidatesOf(target).values, ...functionNodes(target)];
}

/** Only a runtime extends expression supplies constructor work; implements types do not. */
function baseTargets(source: SourceClass): readonly Expression[] {
  return (source.heritageClauses ?? []).flatMap((clause) => {
    if (clause.token !== SyntaxKind.ExtendsKeyword) return [];
    return clause.types.flatMap((type) =>
      isExpressionWithTypeArguments(type) ? [type.expression] : [],
    );
  });
}

/** A class's body-bearing implementation distinguishes explicit super calls from implicit forwarding. */
function constructorOf(source: SourceClass): ConstructorDeclaration | undefined {
  return source.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
}

/** Fixed arguments keep their positions even before an unresolved part of the list. */
function constructionArguments(call: Construction): ConstructionArguments {
  const prefix = framedArgumentPrefix(call, call.arguments ?? [], Infinity);
  if (isNewExpression(call) || call.expression.kind === SyntaxKind.SuperKeyword) return prefix;
  const knownLength = prefix.knownLength ?? prefix.values.length;
  const list = knownLength > 1 ? prefix.values[1] : undefined;
  return list === undefined
    ? { values: [], unknown: true }
    : framedAppliedPrefix(call, list, Infinity);
}

/** A class definition alone executes none of its instance members. */
function constructionRoots(source: Node, given: ConstructionArguments): readonly Node[] {
  if (isClassDeclaration(source) || isClassExpression(source)) {
    const fields = source.members.flatMap((member) => {
      return isPropertyDeclaration(member) &&
        member.initializer !== undefined &&
        member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true
        ? [member.initializer]
        : [];
    });
    const constructor = constructorOf(source);
    return constructor === undefined
      ? fields
      : [...fields, ...constructorRoots(constructor, given)];
  }
  if ((!isFunctionDeclaration(source) && !isFunctionExpression(source)) || nonConstructor(source))
    return [];
  return constructorRoots(source, given);
}

/** Defaults retain existing argument projections; bodies remain possible, never completion proofs. */
function constructorRoots(
  source: SourceConstructor,
  given: ConstructionArguments,
): readonly Node[] {
  const values = given.values.slice(0, given.knownLength ?? given.values.length);
  const unknownFrom = given.unknown ? values.length : undefined;
  const defaults = metadataDefaults(source, metadataArguments(source, values, new Map()), {
    unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
  return source.body === undefined ? defaults : [...defaults, source.body];
}
