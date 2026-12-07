import { isFunctionDeclaration, isIdentifier, type Node } from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { eventParameterInputs } from '../src/compiler/event-parameter-inputs.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

const FULL_FILE_SCANS = 6;

describe('source event parameters and callable bindings', () => {
  it('indexes possible factory writes once for multiple calls and parameter reads', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'event-parameters.ts',
      `
      function format(left: string, right: string) { return left + right; }
      function other(left: string, right: string) { return left + right; }
      format('left', 'right');
      format('one', 'two');
      other('unrelated', 'other');
      other('more', 'labels');
    `,
    );
    const source = parsed.sourceFile;
    const format = source.statements[0];
    assert(format !== undefined && isFunctionDeclaration(format));
    const left = format.parameters[0]?.name;
    const right = format.parameters[1]?.name;
    assert(left !== undefined && isIdentifier(left) && right !== undefined && isIdentifier(right));

    const prototype = Object.getPrototypeOf(format) as {
      forEachChild(callback: (node: Node) => unknown): unknown;
    };
    const walk = vi.spyOn(prototype, 'forEachChild');
    try {
      expect(
        eventParameterInputs(left)
          .map((actual) => actual.getText())
          .toSorted((first, second) => first.localeCompare(second)),
      ).toStrictEqual(["'left'", "'one'"]);

      const initialScans = walk.mock.contexts.filter((context) => context === source).length;

      expect(initialScans).toBeLessThanOrEqual(FULL_FILE_SCANS);
      expect(
        eventParameterInputs(right)
          .map((actual) => actual.getText())
          .toSorted((first, second) => first.localeCompare(second)),
      ).toStrictEqual(["'right'", "'two'"]);
      expect(walk.mock.contexts.filter((context) => context === source)).toHaveLength(initialScans);
    } finally {
      walk.mockRestore();
    }
  });

  it.each([
    { use: 'format = replacement;', keepsOriginal: false },
    { use: '({ format } = replacements);', keepsOriginal: false },
    { use: 'for (format of replacements) {}', keepsOriginal: false },
    { use: 'function local() { let format = replacement; format = other; }', keepsOriginal: true },
    { use: 'const box = { format }; box.format = replacement;', keepsOriginal: true },
  ])('reads the original fixed actual with $use', ({ use, keepsOriginal }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'event-parameters.ts',
      `function format(label: string) { return label; } ${use} format('original');`,
    );
    const format = parsed.sourceFile.statements[0];
    assert(format !== undefined && isFunctionDeclaration(format));
    const label = format.parameters[0]?.name;
    assert(label !== undefined && isIdentifier(label));

    const values = eventParameterInputs(label).map((actual) => actual.getText());

    expect(values).toStrictEqual(keepsOriginal ? ["'original'"] : []);
  });
});
