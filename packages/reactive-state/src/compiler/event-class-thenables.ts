import {
  type ClassDeclaration,
  type ClassExpression,
  type CallExpression,
  type Expression,
  type Node,
  type SourceFile,
  type MethodDeclaration,
  type PropertyDeclaration,
  isExpression,
  isCallExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isExpressionWithTypeArguments,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import {
  constructorFieldInputs,
  constructorWrittenFieldInputs,
} from './event-constructor-inputs.ts';
import { getterCallableFunctions } from './event-object-then-getter.ts';
import { framedConstructionTargets } from './framed-constructors.ts';
import { answersOf } from './kept-code.ts';
import { heritageReference } from './local-type-class-bases.ts';
import { receiverSources } from './receiver-sources.ts';
import { membersOff } from './write-await-selections.ts';
import { callableAnswers } from './write-call-returns.ts';
import { memberName } from './write-member-names.ts';
import { returnedArguments } from './write-return-arguments.ts';

type LocalClass = ClassDeclaration | ClassExpression;
type Settle = (fn: Node, position: number) => readonly Expression[];

/** Source-known constructed classes may settle through an instance then method or field. */
export function constructedThenableInputs(
  value: Expression,
  position: number,
  settle: Settle,
): readonly Expression[] {
  const classes = constructedClasses(value);
  const answers = classes.flatMap((owner) => {
    return owner.members.flatMap((member) => {
      if (isStatic(member)) return [];
      if (
        !isMethodDeclaration(member) &&
        !isGetAccessorDeclaration(member) &&
        !isPropertyDeclaration(member)
      )
        return [];
      const key = memberName(member.name);
      if (key !== undefined && key !== 'then') return [];
      if (isMethodDeclaration(member)) return settle(member, position);
      if (isGetAccessorDeclaration(member))
        return answersOf(member).flatMap((answer) => {
          return getterCallableFunctions(answer, (input) => {
            return {
              functions: getterThisFunctions(input, classes, value),
              values: [],
            };
          }).flatMap((fn) => settle(fn, position));
        });
      if (!isPropertyDeclaration(member) || member.initializer === undefined) return [];
      return functionSources(member.initializer).functions.flatMap((fn) => settle(fn, position));
    });
  });
  const constructorValues = [
    ...constructorWrittenFieldInputs(classes, ['then']),
    ...constructorFieldInputs(value, classes, 'then'),
  ];
  const written = constructorValues.flatMap((input) =>
    functionSources(input).functions.flatMap((fn) => settle(fn, position)),
  );
  const settlements = [...answers, ...written];
  return [...settlements, ...fieldChain(settlements, classes, value)];
}

/** A then getter may return a method or callable field of its own instance. */
function getterThisFunctions(
  answer: Expression,
  classes: readonly LocalClass[],
  instance: Expression,
): readonly Node[] {
  const selected = membersOff(answer, []);
  if (selected.of.kind !== SyntaxKind.ThisKeyword || selected.keys.length !== 1) return [];
  const name = selected.keys[0];
  const declared = classes.flatMap((owner) => {
    return owner.members.flatMap((member) => {
      if (isStatic(member) || (!isMethodDeclaration(member) && !isPropertyDeclaration(member)))
        return [];
      const key = memberName(member.name);
      if (name !== undefined && key !== undefined && name !== key) return [];
      if (isMethodDeclaration(member)) return [member];
      return member.initializer === undefined ? [] : functionSources(member.initializer).functions;
    });
  });
  const written = [
    ...constructorWrittenFieldInputs(classes, [name]),
    ...constructorFieldInputs(instance, classes, name),
  ];
  return [...declared, ...written.flatMap((value) => functionSources(value).functions)];
}

/** Source-written getter chains retain every possible field without cycling. */
function fieldChain(
  answers: readonly Expression[],
  classes: readonly LocalClass[],
  value: Expression,
): readonly Expression[] {
  const pending = [...answers];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    const values = [...fieldAnswers(next, classes, value), ...methodAnswers(next, classes, value)];
    found.push(...values);
    pending.push(...values);
  }
  return found;
}

/** A called source-written this method keeps possible answers and argument origins. */
function methodAnswers(
  input: Expression,
  classes: readonly LocalClass[],
  instance: Expression,
): readonly Expression[] {
  const value = unwrapped(input);
  if (!isCallExpression(value)) return [];
  const selected = membersOff(value.expression, []);
  if (selected.of.kind !== SyntaxKind.ThisKeyword || selected.keys.length !== 1) return [];
  const name = selected.keys[0];
  const declared = classes.flatMap((owner) => {
    return owner.members.flatMap((member) => {
      if (isStatic(member) || (!isMethodDeclaration(member) && !isPropertyDeclaration(member)))
        return [];
      return methodMemberAnswers(member, name, value);
    });
  });
  const written = [
    ...constructorWrittenFieldInputs(classes, [name]),
    ...constructorFieldInputs(instance, classes, name),
  ];
  const answers = written.flatMap((writtenValue) =>
    functionSources(writtenValue).functions.flatMap((fn) => methodFunctionAnswers(fn, value)),
  );
  return [...declared, ...answers];
}

/** A method or callable field keeps its source answers at the selected key. */
function methodMemberAnswers(
  member: MethodDeclaration | PropertyDeclaration,
  name: string | undefined,
  call: CallExpression,
): readonly Expression[] {
  const key = memberName(member.name);
  if (name !== undefined && key !== undefined && key !== name) return [];
  let functions: readonly Node[] = [];
  if (isMethodDeclaration(member)) functions = [member];
  else if (member.initializer !== undefined)
    functions = functionSources(member.initializer).functions;
  return functions.flatMap((fn) => methodFunctionAnswers(fn, call));
}

/** A callable field or method retains its answers and original caller arguments. */
function methodFunctionAnswers(fn: Node, call: CallExpression): readonly Expression[] {
  return callableAnswers(fn, true).flatMap((answer) => {
    const args = returnedArguments(fn, answer, { call, borrowed: false });
    return [answer, ...args.flatMap((each) => originValues(each))];
  });
}

/** A selected method formal retains its caller input. */
function originValues(each: {
  readonly value: Expression;
  readonly path: readonly string[];
}): readonly Expression[] {
  return each.path.length === 0
    ? [each.value]
    : receiverSources(each.value, each.path).filter(isExpression);
}

/** A finite source-written class heritage chain retains inherited instance methods. */
function constructedClasses(value: Expression): readonly LocalClass[] {
  const targets = framedConstructionTargets(value) ?? [];
  const pending: LocalClass[] = targets.flatMap((target) => {
    const binding = heritageReference(target).binding;
    return binding === undefined || binding === null ? [] : [binding];
  });
  return heritageClasses(pending);
}

/** A this member in a source-written class then method retains possible class fields. */
export function constructedThisInputs(
  owner: LocalClass,
  answer: Expression,
): readonly Expression[] {
  const own = fieldChain([answer], heritageClasses([owner]), answer);
  const instances = writtenClassInstances(owner);
  return [
    ...own,
    ...instances.flatMap((instance) =>
      fieldChain([answer], constructedClasses(instance), instance),
    ),
  ];
}

/** Source-written constructions are indexed once per source file and resolved once per class. */
const FILE_CONSTRUCTIONS = new WeakMap<SourceFile, readonly Expression[]>();
const CLASS_CONSTRUCTIONS = new WeakMap<LocalClass, readonly Expression[]>();

/** Whole-file candidates are conservative; every retained target includes this class in its heritage. */
function writtenClassInstances(owner: LocalClass): readonly Expression[] {
  const cached = CLASS_CONSTRUCTIONS.get(owner);
  if (cached !== undefined) return cached;
  const file = owner.getSourceFile();
  let constructions = FILE_CONSTRUCTIONS.get(file);
  if (constructions === undefined) {
    constructions = writtenConstructions(file);
    FILE_CONSTRUCTIONS.set(file, constructions);
  }
  const found = constructions.filter((value) => constructedClasses(value).includes(owner));
  CLASS_CONSTRUCTIONS.set(owner, found);
  return found;
}

/** Collect syntactically possible construction sites without evaluating any code. */
function writtenConstructions(file: SourceFile): readonly Expression[] {
  const pending: Node[] = [file];
  const found: Expression[] = [];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      isNewExpression(node) ||
      (isCallExpression(node) &&
        isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'construct' &&
        framedConstructionTargets(node) !== undefined)
    )
      found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** Follow each source-written class and its inherited bases at most once. */
function heritageClasses(initial: readonly LocalClass[]): readonly LocalClass[] {
  const pending = [...initial];
  const seen = new Set<LocalClass>();
  const classes: LocalClass[] = [];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    if (seen.has(current)) continue;
    seen.add(current);
    classes.push(current);
    pending.push(...constructedBases(current));
  }
  return classes;
}

/** A source-written extends clause retains any local class it names. */
function constructedBases(current: LocalClass): readonly LocalClass[] {
  const found: LocalClass[] = [];
  const clauses = current.heritageClauses;
  if (clauses === undefined) return found;
  for (const heritage of clauses) {
    if (heritage.token !== SyntaxKind.ExtendsKeyword) continue;
    for (const base of heritage.types) {
      if (!isExpressionWithTypeArguments(base)) continue;
      const binding = heritageReference(base.expression).binding;
      if (binding !== undefined && binding !== null) found.push(binding);
    }
  }
  return found;
}

/** Source-written instance field selections keep their original initializer values. */
function fieldAnswers(
  answer: Expression,
  classes: readonly LocalClass[],
  value: Expression,
): readonly Expression[] {
  const selected = membersOff(answer, []);
  if (selected.of.kind !== SyntaxKind.ThisKeyword || selected.keys.length === 0) return [];
  const [name, ...rest] = selected.keys;
  const written = classes.flatMap((owner) => {
    return owner.members.flatMap((member) => {
      if (isStatic(member)) return [];
      if (!isPropertyDeclaration(member) && !isGetAccessorDeclaration(member)) return [];
      const key = memberName(member.name);
      if (name !== undefined && key !== undefined && name !== key) return [];
      let values: readonly Expression[] = [];
      if (isGetAccessorDeclaration(member)) values = answersOf(member);
      else if (member.initializer !== undefined) values = [member.initializer];
      return values.flatMap((input) =>
        rest.length === 0 ? [input] : receiverSources(input, rest).filter(isExpression),
      );
    });
  });
  return [...written, ...constructorFieldInputs(value, classes, name, rest)];
}

/** Static methods are members of the class object rather than constructed instances. */
function isStatic(node: Node): boolean {
  const modifiers = (node as { readonly modifiers?: readonly Node[] }).modifiers;
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true;
}
