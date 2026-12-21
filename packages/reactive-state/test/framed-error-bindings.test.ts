import {
  isClassDeclaration,
  isIdentifier,
  isInferTypeNode,
  isTypeAliasDeclaration,
  isTypeParameterDeclaration,
  isTypeReferenceNode,
  type Node,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { localTypeBinding } from '../src/compiler/local-type-aliases.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('the type parameters a conditional infers', () => {
  it.each([
    {
      source: 'type Wrapped<T> = T extends infer Inferred ? Inferred : never;',
      bindings: ['infer:0'],
    },
    {
      source:
        'type Inferred = string; type Wrapped<T> = T extends infer Inferred ? Inferred : Inferred;',
      bindings: ['infer:0', 'alias'],
    },
    {
      source:
        'type Inferred = string; type Wrapped<T> = Inferred extends infer Inferred ? Inferred : Inferred;',
      bindings: ['alias', 'infer:0', 'alias'],
    },
    {
      source:
        'type Inferred = string; type Wrapped<T> = T extends { value: infer Inferred } ? Inferred : Inferred;',
      bindings: ['infer:0', 'alias'],
    },
    {
      source:
        'type Wrapped<T> = T extends infer Inferred ? (T extends infer Inferred ? Inferred : Inferred) : never;',
      bindings: ['infer:1', 'infer:0'],
    },
    {
      source:
        'type Inferred = string; type Wrapped<T> = T extends (T extends infer Inferred ? Inferred : never) ? Inferred : never;',
      bindings: ['infer:0', 'alias'],
    },
    {
      source:
        'type Wrapped<T> = T extends infer Inferred ? <Inferred>(value: Inferred) => Inferred : never;',
      bindings: ['parameter', 'parameter'],
    },
    {
      source:
        'type Wrapped<T> = T extends infer Inferred ? (Inferred extends unknown ? Inferred : never) : never;',
      bindings: ['infer:0', 'infer:0'],
    },
    {
      source: 'type Wrapped<T> = T extends infer Inferred ? string : Inferred;',
      bindings: ['unbound'],
    },
    {
      source:
        'type Wrapped<T> = T extends infer Inferred ? Inferred : never; type Outside = Inferred;',
      bindings: ['infer:0', 'unbound'],
    },
  ])('resolves inference in its conditional true branch: $source', ({ source, bindings }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'inferred-type-bindings.ts', source);
    const nodes = nodesOf(parsed.sourceFile);
    const inferred = nodes.filter((node) => isInferTypeNode(node));
    const actual = nodes.flatMap((node) => {
      if (
        !isTypeReferenceNode(node) ||
        !isIdentifier(node.typeName) ||
        node.typeName.text !== 'Inferred'
      ) {
        return [];
      }
      const binding = localTypeBinding(node.typeName);
      if (binding === undefined) return ['unbound'];
      if (binding === null) return ['opaque'];
      if (isTypeAliasDeclaration(binding)) return ['alias'];
      if (isClassDeclaration(binding)) return ['class'];
      if (isTypeParameterDeclaration(binding) && isInferTypeNode(binding.parent)) {
        return [`infer:${inferred.indexOf(binding.parent)}`];
      }
      return ['parameter'];
    });

    expect(actual).toStrictEqual(bindings);
  });
});

/** The source's nodes in the order they were written. */
function nodesOf(root: Node): Node[] {
  const nodes: Node[] = [];
  const pending = [root];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    nodes.push(at);
    const children: Node[] = [];
    at.forEachChild((child) => {
      children.push(child);
    });
    pending.push(...children.toReversed());
  }
  return nodes;
}
