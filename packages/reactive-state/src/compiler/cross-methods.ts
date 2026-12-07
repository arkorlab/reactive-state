import {
  type Expression,
  type ClassLikeDeclaration,
  isClassDeclaration,
  isCallExpression,
  isArrowFunction,
  isClassExpression,
  isExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Identifier,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { type BaseCandidates, methodsWithBases } from './cross-inheritance.ts';
import { argumentArrayExposed } from './framed-array-exposure.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedOwnMemberValues } from './framed-held-members.ts';
import { constantOrigin } from './framed-sources.ts';
import {
  type BaseReading,
  calledOf,
  type HeldMethods,
  receiverMethods,
  madeMethods,
  madeOf,
  methodsOf,
} from './held-methods.ts';
import { ownObjectMethods } from './held-object-methods.ts';
import {
  hasUnknownMethods,
  knownMethodNames,
  uncertainMethods,
  unknownMethod,
} from './method-uncertainty.ts';
import { receiverSources } from './receiver-sources.ts';
import { combinedSuperMethods } from './super-methods.ts';
import { useOf } from './uses.ts';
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
  lookup: {
    point: Node;
    direct: readonly HeldMethods[];
    attached: readonly (readonly [string, Node])[];
  },
): readonly HeldMethods[] {
  if (!isIdentifier(receiver)) return [];
  const installed = prototypesGiven(receiver);
  if (installed.length === 0) return [];
  const ownNames = new Set(lookup.direct.flatMap((candidate) => [...candidate.keys()]));
  for (const [key] of lookup.attached) ownNames.add(key);
  const binding = frameBindingOf(receiver)?.binding;
  const hidden =
    binding === undefined || argumentArrayExposed(receiver, new Set([binding]), preservesOwn, true)
      ? new Set<string>()
      : new Set([...ownNames].filter((key) => retainsOwn(receiver, key, lookup.point)));
  return installed.flatMap(({ value, keys }) => {
    return receiverSources(value, keys).flatMap((source) => {
      const choices = methodsWithBases(
        (base) => receiverCandidates(source, reading, base),
        reading.bases,
      );
      return choices.map((candidate) => inheritedMethods(candidate, hidden));
    });
  });
}

/** Own values surviving until the lookup hide an installed prototype method with the same key. */
function inheritedMethods(methods: HeldMethods, hidden: ReadonlySet<string>): HeldMethods {
  if (hidden.size === 0) return methods;
  const inherited = new Map(methods);
  combinedSuperMethods(inherited, [methods]);
  for (const key of hidden) inherited.delete(key);
  if (hasUnknownMethods(methods))
    uncertainMethods(inherited, new Set([...knownMethodNames(methods), ...hidden]));
  return inherited;
}

const OWN_OPERATIONS: ReadonlySet<string | undefined> = new Set([
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.setPrototypeOf',
]);

/** A native definition or prototype installation leaves the final own slot to the per-key proof. */
function preservesOwn(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression === at;
  if (!isCallExpression(parent) || !Object.is(parent.arguments[0], at)) return false;
  const native = globalPathOf(parent.expression)?.join('.');
  return OWN_OPERATIONS.has(native);
}

function retainsOwn(name: Identifier, key: string, point: Node): boolean {
  const { at, parent } = useOf(point);
  const use =
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
      ? parent
      : point;
  const values = framedOwnMemberValues(name, [key], use);
  if (values === undefined) return false;
  const candidates = values.initial === undefined ? values.held : [values.initial, ...values.held];
  return (
    candidates.length > 0 &&
    candidates.every((each) => {
      if (each.keys.length === 0) return true;
      const value = constantOrigin(each.value) ?? unwrapped(each.value);
      return (
        each.keys.length === 1 &&
        each.keys[0] === key &&
        isObjectLiteralExpression(value) &&
        ownObjectMethods(value).has(key)
      );
    })
  );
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
    const direct = methodsWithBases(
      (base) => receiverCandidates(receiver, reading, base),
      reading.bases,
    );
    const attached = attachedMethods(receiver);
    const candidates = [
      ...direct,
      ...installedPrototypeCandidates(receiver, reading, { point: value, direct, attached }),
    ];
    choices.push(...candidates);
    for (const found of candidates) {
      for (const [key, body] of found) {
        const functions = 'kind' in body ? [body] : body;
        methods.set(key, [...(methods.get(key) ?? []), ...functions]);
      }
    }
    for (const [key, fn] of attached) {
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
