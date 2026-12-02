import { assert, describe, expect, it } from 'vitest';

import { requestInitializedFiles } from '../src/compiler/request-load-initialization.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('source modules first initialized during a request', () => {
  it('follows wrapped literal runtime loads through their startup dependencies', () => {
    using api = openTypeScript();
    using leases = new DisposableStack();
    const sources = {
      'render.ts': 'export function render() { return import(("./request")); }',
      'request.ts': 'require(("./labels"));',
      'labels.ts': 'export const label = "ready";',
      'unused.ts': 'export const label = "unused";',
    };
    const files = new Map(
      Object.entries(sources).map(([name, text]) => {
        const parsed = leases.use(parseModule(api, name, text));
        return [name, parsed.sourceFile];
      }),
    );
    const initialized = requestInitializedFiles([...files.keys()], {
      parse: (name) => {
        const file = files.get(name);
        assert(file !== undefined, 'Expected a source in the fixture.');
        return file;
      },
      targetOf: (specifier) =>
        specifier.startsWith('./') ? `${specifier.slice('./'.length)}.ts` : undefined,
      commits: () => false,
    });

    expect([...initialized]).toStrictEqual(['request.ts', 'labels.ts']);
  });
});
