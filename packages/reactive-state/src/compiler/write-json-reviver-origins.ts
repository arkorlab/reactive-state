import {
  type CallExpression,
  type Expression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  type Node,
} from 'typescript/ast';

import { frameDeclarationOf } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedLocalCallable } from './framed-values.ts';
import {
  callableAnswers,
  followedWithin,
  heldByCall,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import {
  readsReviverParameters,
  independentReviverAnswers,
} from './write-json-reviver-defaults.ts';
import { heldByPluralDescriptorMap } from './write-plural-descriptor-origins.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** Native JSON root revivers retain possible source-written synchronous return origins. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const PARSES: ReadonlySet<string> = new Set(['JSON.parse']);

/** Known valid written JSON reaches its reviver without an opaque input conversion. */
function validJson(input: Expression): boolean {
  const value = framedQuietSource(input);
  if (value === undefined || (!isStringLiteral(value) && !isNoSubstitutionTemplateLiteral(value)))
    return false;
  try {
    JSON.parse(value.text);
    return true;
  } catch {
    return false;
  }
}

/** Explicit results retain their source without treating native callback inputs as omitted. */
function reviverAnswers(callback: Expression, input: Expression): readonly Expression[] {
  const fn = framedLocalCallable(callback, frameDeclarationOf);
  if (
    fn === undefined ||
    fn.parameters.some(
      (parameter) => !isIdentifier(parameter.name) || parameter.dotDotDotToken !== undefined,
    )
  )
    return [];
  if (
    fn.parameters.some((parameter) => parameter.initializer !== undefined) &&
    readsReviverParameters(fn.body, fn)
  )
    return independentReviverAnswers(fn, input);
  return callableAnswers(fn);
}

/** Reviver results retain the old prior once, stop and actual whole-query broadening. */
export function heldByJsonReviver(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const given = nativePairArguments(call, PARSES);
  const input = given?.[0];
  const callback = given?.[1];
  if (input === undefined || callback === undefined || !validJson(input))
    return heldByPluralDescriptorMap(call, path, scene, held);
  const answers = reviverAnswers(callback, input);
  if (answers.length === 0) return heldByPluralDescriptorMap(call, path, scene, held);
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  // An answer replaces the parsed root or a property of it, at a depth the reviver's key test does
  // not show: the keys read past that depth are read off the answer, and the whole answer is
  // what a read of a key at or above it takes. A parse whose reviver answers an earlier parse is
  // read at each of those depths, and the earlier one the same, so the reads count as follows of
  // the call (`followedWithin`): past the bound the parse answers what the code does not show.
  const retained = followedWithin(call, () => {
    return answers.flatMap((answer) => {
      return Array.from({ length: by.length + 1 }, (_, depth) => depth).flatMap((depth) => {
        return held(answer, by.slice(depth), returnedContext(shiftedContext(scene, depth))).map(
          (each): HeldImport => ({ ...each, fromCall: true }),
        );
      });
    });
  });
  return [...prior, ...retained];
}
