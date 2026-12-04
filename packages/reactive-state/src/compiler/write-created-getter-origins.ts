import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { receiverPath } from './this-aliases.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  containedContext,
  elementContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import { createdMembers } from './write-created-members.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import { fromCreatedGetter, type HeldImport } from './write-import-origins.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const FOLLOWING = new WeakSet<Expression>();
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);
const CREATES: ReadonlySet<string> = new Set(['Object.create']);

/** An installed getter keeps the original created receiver and each source-written result. */
export function heldByCreatedGetter(
  input: {
    readonly answer: Expression;
    readonly receiver: Expression;
    readonly rest: readonly string[];
    readonly scene: Scene;
  },
  held: Hold,
): readonly HeldImport[] {
  const { answer, receiver, rest, scene } = input;
  if (FOLLOWING.has(answer)) return [];
  FOLLOWING.add(answer);
  try {
    const branches = getterReturnBranches(answer);
    if (branches === undefined)
      return [...held(receiver, [], scene), ...held(answer, rest, scene)].map((each) =>
        fromCreatedGetter(each),
      );
    return branches.flatMap((branch) => {
      const selected = receiverPath(branch);
      const promised = selected === undefined ? promisedPath(branch, scene) : undefined;
      const path = selected ?? promised;
      return (
        path === undefined
          ? held(branch, rest, scene)
          : held(receiver, knownKeys([...path, ...rest]), shiftedContext(scene, 0, path.length))
      ).map((each) => fromCreatedGetter(each));
    });
  } finally {
    FOLLOWING.delete(answer);
  }
}

/** An explicit await unwraps the original native resolve input, not contained promise fields. */
function promisedPath(answer: Expression, scene: Scene): ReturnType<typeof receiverPath> {
  const value = unwrapped(answer);
  if (!isCallExpression(value) || scene.awaitedAt?.includes(0) !== true) return undefined;
  const input = nativePrefixArguments(value, RESOLVES, 1)?.[0];
  return input === undefined ? undefined : receiverPath(input);
}

/** Descriptor-installed values keep their result context and actual created receiver. */
function heldByCreatedMembers(
  input: {
    readonly receiver: Expression;
    readonly descriptors: Expression;
    readonly path: readonly string[];
    readonly scene: Scene;
  },
  held: Hold,
): readonly HeldImport[] {
  return createdMembers(input.descriptors, input.path, input.receiver).flatMap((member) => {
    const { value, path: rest, returned, receiver } = member;
    if (receiver === true)
      return heldByCreatedGetter(
        { answer: value, receiver: input.receiver, rest, scene: returnedContext(input.scene) },
        held,
      );
    const context = returned === true ? returnedContext(input.scene) : input.scene;
    const origins = held(value, rest, context);
    return returned === true ? origins.map((each) => fromCreatedGetter(each)) : origins;
  });
}

/** Native Object.create keeps its supplied prototype and selected installed descriptors. */
export function heldByCreatedObject(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const given = nativePairArguments(call, CREATES);
  if (given === undefined) {
    if (globalPathOf(unwrapped(call.expression))?.join('.') !== 'Object.create') return undefined;
    const spreads = new Set(call.arguments.filter(isSpreadElement).map((each) => each.expression));
    const contained = containedContext(scene);
    const elements = elementContext(contained, true);
    const prototypes = nativeArgumentAt(call, call.arguments, 0).flatMap((value) =>
      held(value, path, spreads.has(value) ? elements : contained),
    );
    const context = shiftedContext(contained, 1);
    const own = nativeArgumentAt(call, call.arguments, 1).flatMap((value) => {
      return spreads.has(value)
        ? held(value, [], elements)
        : heldByCreatedMembers({ receiver: call, descriptors: value, path, scene: context }, held);
    });
    return [...prototypes, ...own];
  }
  const [prototype, descriptors] = given;
  const inherited = prototype === undefined ? [] : held(prototype, path, containedContext(scene));
  if (descriptors === undefined) return inherited;
  const context = shiftedContext(containedContext(scene), 1);
  const own = heldByCreatedMembers({ receiver: call, descriptors, path, scene: context }, held);
  return [...inherited, ...own];
}
