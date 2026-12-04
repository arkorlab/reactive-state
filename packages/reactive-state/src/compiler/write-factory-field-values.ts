import { isIdentifier, type ParameterDeclaration } from 'typescript/ast';

import { framedParameterInputs } from './framed-factory-arguments.ts';
import type { CallFrame } from './write-call-frames.ts';
import type { FactoryResult } from './write-instance-receivers.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

/** Returning invocations from the outermost result back to the factory that evaluated a field. */
export interface FactoryFieldPath {
  readonly factory: FactoryResult;
  readonly inner: FactoryFieldPath | undefined;
}

const FRAMES = new WeakMap<FactoryFieldPath, CallFrame>();
const FACTORIES = new WeakMap<CallFrame, FactoryResult>();

export function alreadyProjected(
  path: FactoryFieldPath | undefined,
  factory: FactoryResult,
): boolean {
  for (let each = path; each !== undefined; each = each.inner)
    if (each.factory.call === factory.call) return true;
  return false;
}

/** A compound value is evaluated in the original factory, with forwarded inputs in its callers. */
export function factoryFieldFrame(path: FactoryFieldPath | undefined): CallFrame | undefined {
  if (path === undefined) return undefined;
  const known = FRAMES.get(path);
  if (known !== undefined) return known;
  let frame: CallFrame | undefined;
  for (let each: FactoryFieldPath | undefined = path; each !== undefined; each = each.inner) {
    const { fn, call, given } = each.factory;
    if (given === null) continue;
    frame = {
      fn,
      call: { call, borrowed: false, given },
      held: () => [],
      ...(frame !== undefined && { outer: frame }),
    };
    FACTORIES.set(frame, each.factory);
  }
  if (frame !== undefined) FRAMES.set(path, frame);
  return frame;
}

/** Supplied values belong to the caller. A default runs inside the returning factory. */
export function factoryFieldInputs(
  frame: CallFrame,
  formal: ParameterDeclaration,
): readonly UntracedValue[] | undefined {
  const factory = FACTORIES.get(frame);
  if (factory === undefined || !isIdentifier(formal.name)) return undefined;
  const values = framedParameterInputs(factory.call, factory.fn, formal, factory.given);
  return values?.map((value) => {
    const frames = value === formal.initializer ? frame : frame.outer;
    return { value, frames };
  });
}
