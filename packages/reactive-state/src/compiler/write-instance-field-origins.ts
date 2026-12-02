import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isExpression,
  isIdentifier,
  isParameterDeclaration,
  type Node,
} from 'typescript/ast';

import { candidatesOf } from './class-candidates.ts';
import type { Construction } from './constructions.ts';
import { functionSources } from './cross-functions.ts';
import { factoryAnswerSources, factorySelections } from './factory-answer-sources.ts';
import {
  basesOf,
  type Constructible,
  constructiblesOf,
  instanceFields,
  isConstructible,
} from './instance-fields.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  callableAnswers,
  containedContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { keptActuals } from './write-constructor-actuals.ts';
import { declaringOf } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';

/**
 * Source-local class instances retain possible original own field values beside explicit returns:
 * the fields their class's code fills — or a function's a `new` runs — and its source bases'
 * (`instance-fields.ts`), each in its original source scope; of a construction the code shows, the
 * arguments it hands that the fields keep (`write-constructor-actuals.ts`), each in the scope of the
 * code that hands it; and of a class a factory answers, what the factory's call hands the formals
 * its code reads, whole. What a construction hands is marked as such (`kept`), as a call of a
 * closure an instance keeps may answer it (`write-member-call-origins.ts`).
 */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A construction a query of an instance reads through, the keys read off the instance. */
interface Constructed {
  readonly construction: Construction;
  readonly path: readonly string[];
  readonly scene: Scene;
}

/** What an argument a construction hands holds, read in the file whose code hands it. */
interface HeldActual {
  readonly file: string;
  readonly origins: readonly HeldImport[];
}

/** A class or a function constructed, with the factory that answers it and the call of that. */
interface Made {
  readonly declared: Constructible;
  readonly fn?: Node;
  readonly call?: CallExpression;
}

/** Each origin, marked as what a construction hands. */
function kept(origins: readonly HeldImport[]): readonly HeldImport[] {
  return origins.map((each): HeldImport => ({ ...each, kept: true }));
}

/** The classes and functions `value`, a factory's answer, may be, with the factory and its call. */
function madeAt(value: Node, fn: Node, call: CallExpression): readonly Made[] {
  return constructiblesOf(value).map((declared) => ({ declared, fn, call }));
}

/** Local synchronous factory answers retain source-known classes at their selected keys. */
function factoryClasses(candidate: Node): readonly Made[] {
  if (!isExpression(candidate)) return [];
  return factorySelections(candidate).flatMap((selection) => {
    if (!isCallExpression(selection.of)) return [];
    const call = selection.of;
    return functionSources(call.expression).functions.flatMap((fn) => {
      return callableAnswers(fn, selection.awaitedAt.includes(0)).flatMap((answer) => {
        return factoryAnswerSources(
          {
            fn,
            answer,
            call,
            keys: selection.keys,
            awaited: selection.awaitedAt.includes(0),
            awaitedAt: selection.awaitedAt,
          },
          callableAnswers,
        ).flatMap((value) => madeAt(value, fn, call));
      });
    });
  });
}

/** The reads within `declared` of the formals of `fn`, a function around it. */
function capturedReads(declared: Node, fn: Node): readonly Identifier[] {
  const found: Identifier[] = [];
  const pending: Node[] = [declared];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (isIdentifier(node)) {
      const variable = readsBinding(node) ? declaringOf(node)?.variable : undefined;
      if (variable !== undefined && isParameterDeclaration(variable) && variable.parent === fn)
        found.push(node);
      continue;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/**
 * What the call of a factory hands the formals a class or a function it answers reads — a field's
 * initializer, a constructor's code — whole: the instance may keep any of them.
 */
function heldCapturedActuals(made: Made, scene: Scene, held: Hold): readonly HeldImport[] {
  const { fn, call } = made;
  if (fn === undefined || call === undefined) return [];
  const context = returnedContext(containedContext(shiftedContext(scene, Infinity)));
  return capturedReads(made.declared, fn).flatMap((read) => {
    return returnedArguments(fn, read, { call, borrowed: false }).flatMap(({ value, path }) =>
      kept(held(value, knownKeys(path), context)),
    );
  });
}

/** What a class or a function made at `constructed` holds of its fields and its arguments. */
function heldMadeFields(made: Made, constructed: Constructed, held: Hold): readonly HeldImport[] {
  const { path, scene } = constructed;
  return [
    ...heldInstanceClassFields(made.declared, path, scene, held),
    ...heldKeptActuals(made.declared, constructed, held).flatMap((each) => each.origins),
    ...heldCapturedActuals(made, scene, held),
  ];
}

/** An instance's whole query retains every possible field rather than proving its shell unaliased. */
export function heldInstanceFields(
  construction: Construction,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const constructed: Constructed = { construction, path, scene };
  return candidatesOf(construction.target).values.flatMap((candidate): readonly HeldImport[] => {
    const made: readonly Made[] = isConstructible(candidate)
      ? [{ declared: candidate }]
      : factoryClasses(candidate);
    return made.flatMap((each) => heldMadeFields(each, constructed, held));
  });
}

/** `candidate` and the source classes its `extends` may be, in turn; none whose constructor answers a fresh object. */
function chainOf(candidate: Constructible): readonly Constructible[] {
  const chain: Constructible[] = [];
  const pending = [candidate];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (chain.includes(each) || instanceFields(each) === undefined) continue;
    chain.push(each);
    pending.push(...(basesOf(each)?.classes ?? []));
  }
  return chain;
}

/**
 * What the arguments a construction of `candidate` hands hold where the instance's fields keep them
 * (`keptActuals`), each with the file whose code hands it: whole where the reader could not follow
 * it; past a key the code computes, the member before it whole. Each is marked `kept`.
 */
export function heldKeptActuals(
  candidate: Constructible,
  constructed: Constructed,
  held: Hold,
): readonly HeldActual[] {
  const { construction, path, scene } = constructed;
  const deep = scene.elements === true || (scene.awaitedAt?.length ?? 0) > 0;
  return keptActuals(candidate, construction, { path, deep }).map((actual): HeldActual => {
    const file = actual.value.getSourceFile().fileName;
    const keys = knownKeys(actual.keys);
    const answers = heldAnswers(actual.value, scene, held);
    if (actual.whole === true || keys.length < actual.keys.length) {
      const context = containedContext(shiftedContext(scene, path.length));
      const origins = held(actual.value, keys, returnedContext(context));
      return { file, origins: kept([...origins, ...answers]) };
    }
    const context = shiftedContext(containedContext(scene), actual.consumed, keys.length);
    const selected = [...keys, ...path.slice(actual.consumed)];
    const origins = held(actual.value, selected, returnedContext(context));
    return { file, origins: kept([...origins, ...answers]) };
  });
}

/**
 * What a function the code shows answers, where an argument is one: a call of the field that keeps
 * it answers that, whole.
 */
function heldAnswers(value: Expression, scene: Scene, held: Hold): readonly HeldImport[] {
  const context = returnedContext(containedContext(shiftedContext(scene, Infinity)));
  return functionSources(value).functions.flatMap((fn) =>
    callableAnswers(fn).flatMap((answer) => held(answer, [], context)),
  );
}

/** A selected class retains its and its source bases' written instance fields in their original source scope. */
export function heldInstanceClassFields(
  candidate: Constructible,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const fields = chainOf(candidate).flatMap((declared) => instanceFields(declared) ?? []);
  return fields.flatMap((field) => {
    const count = Math.min(path.length, field.keys.length);
    if (field.keys.slice(0, count).some((key, index) => key !== undefined && key !== path[index]))
      return [];
    const context = shiftedContext(containedContext(scene), field.keys.length);
    return held(field.value, path.slice(count), returnedContext(context));
  });
}
