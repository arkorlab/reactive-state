import { isCallExpression, type Node, SyntaxKind } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { isFormData, startAnalysis } from '../src/compiler/multipart-readings.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('explicit super native identity', () => {
  it.each([
    { setup: '', native: true },
    {
      setup: 'class FormData {}',
      native: false,
    },
  ])('distinguishes a native body from a same-named local class: $native', ({ setup, native }) => {
    using api = openTypeScript();
    using lease = parseModule(
      api,
      'sample.ts',
      `${setup} class Reply extends Response { constructor() { super(new FormData()); } }`,
    );
    let result: boolean | undefined;
    function visit(node: Node) {
      if (isCallExpression(node) && node.expression.kind === SyntaxKind.SuperKeyword) {
        const body = node.arguments[0];
        if (body !== undefined) result = isFormData(body, startAnalysis());
      }
      node.forEachChild(visit);
    }
    visit(lease.sourceFile);

    expect(result).toBe(native);
  });
});
