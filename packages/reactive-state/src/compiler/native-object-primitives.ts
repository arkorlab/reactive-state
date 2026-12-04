import {
  type Node,
  type SourceFile,
  isExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { initializerOf } from './framed.ts';
import { constantValue } from './numbers.ts';
import { receiverSources } from './receiver-sources.ts';
import { bindingIdentifiers } from './scope.ts';
import { isScript } from './typescript.ts';
import { declaredAt } from './write-declarations.ts';

interface Input {
  readonly local?: true;
  readonly holder: string;
  readonly name: string;
  readonly path: readonly string[];
}

interface Reading {
  readonly parse: (file: string) => SourceFile;
}

/** Object boxes proven primitive input values freshly; unknown source values retain their origins. */
export function primitiveObjectInput(input: Input, reading: Reading): boolean {
  if (!isScript(input.holder)) return false;
  const source = reading.parse(input.holder);
  const value =
    input.local === true
      ? lexicalValue(source, input.name)
      : (declaredName(source, input.name) ?? exportedValue(source, input.name));
  if (value === undefined) return false;
  const candidates = receiverSources(value, input.path);
  return candidates.length > 0 && candidates.every((candidate) => primitive(candidate));
}

/** A return-local origin names its lexical binding, never an unrelated renamed export. */
function lexicalValue(source: SourceFile, name: string): Node | undefined {
  const declared = declaredAt(source, name);
  const own = declared?.own;
  if (own !== undefined && (isClassDeclaration(own) || isFunctionDeclaration(own))) return own.name;
  const variable = declared?.variable;
  return variable === undefined
    ? undefined
    : bindingIdentifiers(variable.name).find((each) => each.text === name);
}

/** Only written primitive constants provide a fresh-box proof; annotations and opaque values do not. */
function primitive(value: Node): boolean {
  if (!isExpression(value)) return false;
  const actual = unwrapped(value);
  if (framedQuietPrimitive(actual) || actual.kind === SyntaxKind.BigIntLiteral) return true;
  return constantValue(actual, initializerOf) !== undefined;
}
