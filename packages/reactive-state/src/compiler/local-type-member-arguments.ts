import {
  isIntersectionTypeNode,
  isLiteralTypeNode,
  SyntaxKind,
  type TypeNode,
} from 'typescript/ast';

import { constrainedOperands } from './local-type-constrained-operands.ts';
import { initialTypeReading, type TypeReading } from './local-type-environment.ts';
import type { NativeArgumentSelection } from './local-type-native-arguments.ts';
import { namesReadings, operandReadings } from './local-type-reading.ts';
import { memberReadings } from './local-type-selections.ts';

/**
 * A resolved native reference's selected actual argument where the reference stands at a written
 * member path of the type (`options.list` of `{ list: Set<Error> }`): the member is selected through
 * aliases, optional members and a type parameter's constraint as `namesLocalMemberType` selects it,
 * and the argument as `namesLocalTypeArgument` does.
 */
export function namesLocalMemberTypeArgument(
  type: TypeNode | undefined,
  keys: readonly string[],
  selection: NativeArgumentSelection,
  names: ReadonlySet<string>,
): boolean {
  if (type === undefined) return false;
  const operands = constrainedOperands((at) => operandReadings(at, names));
  return namesReadings(memberReadings(initialTypeReading(type), keys, operands), names, selection);
}

/** Only non-nullish constituents can receive a member call, and each must name a requested native. */
export function onlyNamedReceiverTypes(
  type: TypeNode,
  keys: readonly string[],
  names: ReadonlySet<string>,
): boolean {
  const operands = constrainedOperands((at) => operandReadings(at, names));
  const selected = memberReadings(initialTypeReading(type), keys, operands);
  const alternatives = constrainedOperands((at) => operandReadings(at, names, false));
  function named(readings: readonly TypeReading[]): boolean {
    const receivers = readings
      .flatMap((at) => alternatives(at))
      .filter(({ type: member }) => {
        return (
          member.kind !== SyntaxKind.UndefinedKeyword &&
          (!isLiteralTypeNode(member) || member.literal.kind !== SyntaxKind.NullKeyword)
        );
      });
    return receivers.length > 0 && receivers.every((at) => matches(at));
  }

  /** One intersection member guarantees the native receiver; every union alternative must do so. */
  function matches(at: TypeReading): boolean {
    return isIntersectionTypeNode(at.type)
      ? at.type.types.some((member) => named([{ ...at, type: member }]))
      : namesReadings([at], names);
  }

  return named(selected);
}
