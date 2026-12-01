import { isNewExpression, type Node } from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { multipartMaking } from '../src/compiler/multipart.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('explicit super native identity', () => {
  it('does not classify a replaced FormData as native', () => {
    using api = openTypeScript();
    using lease = parseModule(
      api,
      'sample.ts',
      `class Fixed { toString(){return 'fixed';} } Object.defineProperty(globalThis,'FormData',{value:Fixed,configurable:true}); class Reply extends Response { constructor(){super(new FormData());} } new Reply();`,
    );
    let result: string | undefined;
    function visit(node: Node) {
      if (isNewExpression(node) && node.expression.getText() === 'Reply')
        result = multipartMaking(node, undefined);
      node.forEachChild(visit);
    }
    visit(lease.sourceFile);

    expect(result).toBeUndefined();
  });
});
