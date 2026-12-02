import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp proxy source traversal', () => {
  it('stops when a proxy target selection loops through a getter', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'proxy-cycle.tsx',
      'function Widget(){const ref:any={get ctor(){return ref.ctor}};return <p>{new Proxy(ref.ctor,{}).$1}</p>}',
    );

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeUndefined();
  });
});
