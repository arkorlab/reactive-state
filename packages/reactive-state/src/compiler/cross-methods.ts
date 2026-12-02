import {
  type Expression,
  type ClassLikeDeclaration,
  isClassDeclaration,
  isArrowFunction,
  isClassExpression,
  isExpression,
  isIdentifier,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionNodes } from './cross-functions.ts';
import { type BaseCandidates, methodsWithBases } from './cross-inheritance.ts';
import {
  type BaseReading,
  calledOf,
  type HeldMethods,
  receiverMethods,
  madeMethods,
  madeOf,
  methodsOf,
} from './held-methods.ts';
import { hasUnknownMethods, uncertainMethods, unknownMethod } from './method-uncertainty.ts';
import { receiverSources } from './receiver-sources.ts';
import { combinedSuperMethods } from './super-methods.ts';
import { declaringOf, type Keys } from './write-declarations.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/** How a cross-module method lookup follows classes the receiver's module imports. */
export interface MethodReading {
  readonly bases: BaseCandidates;
  readonly classes: (made: Expression) => readonly ClassLikeDeclaration[];
  readonly constructed?: ((made: Expression) => void) | undefined;
  /** Each callee a selected receiver is the answer of: `Response.json` of `Response.json(data)`. */
  readonly called?: ((callee: Expression) => void) | undefined;
  /** Each original expression selected as the receiver, before construction or factory classification. */
  readonly selected?: ((receiver: Expression) => void) | undefined;
}

/** Methods assigned after a receiver's declaration, including exported functions' own properties. */
function attachedMethods(value: Node): readonly (readonly [string, Node])[] {
  const name = isIdentifier(value) ? value : undefined;
  return name === undefined
    ? []
    : membersGiven(name).flatMap(({ path, value: assigned, keys }) => {
        const fn = unwrapped(assigned);
        const [key] = path;
        return key !== undefined && path.length === 1
          ? functionNodes(fn, keys).flatMap((method) =>
              isArrowFunction(method) ? [] : [[key, method] as const],
            )
          : [];
      });
}

/** One inheritance chain's methods, before alternatives are combined. */
function receiverCandidates(
  receiver: Node,
  reading: MethodReading,
  base: BaseReading,
): readonly HeldMethods[] {
  if (isClassDeclaration(receiver) || isClassExpression(receiver)) {
    return [receiverMethods(receiver, true, base)];
  }
  if (isIdentifier(receiver)) {
    const declared = declaringOf(receiver)?.variable;
    // The binding contributes its attached methods; its selected initializer is a separate receiver.
    if (declared !== undefined && !isIdentifier(declared.name)) return [];
  }
  if (!isExpression(receiver)) {
    return [];
  }
  reading.selected?.(receiver);
  const made = madeOf(receiver);
  if (made !== undefined) reading.constructed?.(made);
  const callee = made === undefined ? calledOf(receiver) : undefined;
  if (callee !== undefined) reading.called?.(callee);
  return made === undefined
    ? [methodsOf(receiver, base)]
    : reading.classes(made).map((each) => madeMethods(each, base));
}

/** Source-installed prototypes contribute methods on the original receiver. */
function installedPrototypeCandidates(
  receiver: Node,
  reading: MethodReading,
): readonly HeldMethods[] {
  if (!isIdentifier(receiver)) return [];
  return prototypesGiven(receiver).flatMap(({ value, keys }) => {
    return receiverSources(value, keys).flatMap((source) =>
      methodsWithBases((base) => receiverCandidates(source, reading, base), reading.bases),
    );
  });
}

/** A receiver's source-written methods after its held member path has been consumed. */
export function methodsAt(
  value: Node,
  path: Keys,
  reading: MethodReading,
): ReadonlyMap<string, readonly Node[]> {
  const methods = new Map<string, Node[]>();
  const choices: HeldMethods[] = [];
  const receivers = receiverSources(value, path);
  for (const receiver of receivers) {
    const candidates = [
      ...methodsWithBases((base) => receiverCandidates(receiver, reading, base), reading.bases),
      ...installedPrototypeCandidates(receiver, reading),
    ];
    choices.push(...candidates);
    for (const found of candidates) {
      for (const [key, body] of found) {
        const functions = 'kind' in body ? [body] : body;
        methods.set(key, [...(methods.get(key) ?? []), ...functions]);
      }
    }
    for (const [key, fn] of attachedMethods(receiver)) {
      methods.set(key, [...(methods.get(key) ?? []), fn]);
    }
  }
  if (choices.some((choice) => hasUnknownMethods(choice))) {
    const known = new Set(
      [...methods.keys()].filter((key) => choices.every((choice) => !unknownMethod(choice, key))),
    );
    uncertainMethods(methods, known);
  }
  combinedSuperMethods(methods, choices);
  return methods;
}
