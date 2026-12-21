import { describe, expect, it } from 'vitest';

import { emitStub } from '../src/compiler/emit-app.ts';
import { checkSyntax, openTypeScript } from '../src/compiler/typescript.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A `'use server'` module lists a name written as text — `export { save as "my-op" }` — or a
 * reserved word — `export { remove as delete }` — as one of its operations (`operationExports`). Its
 * stub exports each under that name, which `function my-op()` and `function delete()` cannot
 * declare: the stub declares the function under a name of its own and exports it by the list, as
 * the registry imports it (`import { "my-op" as … }`).
 */

/** The stub of a module that exports `names`, none with a written callable type. */
function stubOf(names: readonly string[]): string {
  return emitStub(
    {
      id: 'actions/text-names',
      fileName: 'actions/text-names.ts',
      specifierFrom: () => "'./source'",
      exports: names,
    },
    'actions/text-names.ts',
    'b_BUILD',
  );
}

describe('stubs of operations exported under a name no function can be declared by', () => {
  it.each([
    { id: 'a text with a hyphen', name: 'my-op', written: '"my-op"' },
    { id: 'a text of other characters', name: 'line\nop', written: String.raw`"line\nop"` },
    { id: 'a text that begins with a digit', name: '2fast', written: '"2fast"' },
    { id: 'a reserved word', name: 'delete', written: 'delete' },
    { id: '`eval`, which a module cannot declare', name: 'eval', written: 'eval' },
  ])('parses, for $id', ({ name, written }) => {
    using api = openTypeScript();
    const stub = stubOf([name]);

    expect(() => {
      checkSyntax(api, 'text-names.stub.ts', stub, 'generated');
    }).not.toThrow();
    expect(stub).toContain(`export { operation$ as ${written} };`);
    expect(stub).toContain(`operate("actions/text-names", ${JSON.stringify(name)}, args`);
  });

  it('declares each under a name of its own that no export takes', () => {
    using api = openTypeScript();
    const stub = stubOf(['my-op', 'operation$', 'delete', 'plain']);

    expect(() => {
      checkSyntax(api, 'text-names.stub.ts', stub, 'generated');
    }).not.toThrow();
    expect(stub).toContain('async function operation$$2(');
    expect(stub).toContain('async function operation$$3(');
    expect(stub).toContain('export { operation$$2 as "my-op" };');
    expect(stub).toContain('export { operation$$3 as delete };');
    expect(stub).toContain('export async function operation$(');
    expect(stub).toContain('export async function plain(');
  });

  it('writes a name a function can be declared by, and the default, as before', () => {
    const stub = stubOf(['save', 'default']);

    expect(stub).toContain('export async function save(');
    expect(stub).toContain('export default async function operation(');
    expect(stub).not.toContain('export {');
  });
});

describe('a module of operations exported under a text, compiled', () => {
  const { apps, compile } = compilerApplications();

  it('writes a stub that parses, which the registry imports by the same text', async () => {
    const app = await application({
      'members.operations.ts': [
        "'use server';",
        'const save = async (id: string): Promise<string> => id;',
        'export { save as "my-op" };',
        'export { save as delete };',
        'export async function plain(id: string): Promise<string> {',
        '  return id;',
        '}',
        '',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    using api = openTypeScript();
    const stub = output(compiled, app, 'members.operations.ts');
    const elements = output(compiled, app, 'elements.ts');

    expect(() => {
      checkSyntax(api, 'members.operations.ts', stub, 'generated');
    }).not.toThrow();
    expect(stub).toContain('export { operation$ as "my-op" };');
    expect(stub).toContain('export { operation$$2 as delete };');
    expect(stub).toContain('export async function plain(');
    expect(elements).toContain(
      'import { "my-op" as action$members_operations_my_op, delete as action$members_operations_delete, plain as',
    );
  });
});
