import type { API } from 'typescript/sync';

import { writeOutputs } from '../../src/compiler/index.ts';
import { application, compiledApp, removed, typeCheck } from '../fixtures/application.ts';

/**
 * What the application's type check says of a copy of the application, its files changed by
 * `files`, compiled with nothing refused and written, the copy removed after: of the cases of
 * `compiler-features.test.ts` and `compiler-features-02.test.ts` that type-check what they compile.
 */
export async function typeChecked(
  api: API,
  files: Readonly<Record<string, string>>,
): Promise<ReturnType<typeof typeCheck>> {
  const app = await application(files);
  try {
    const compiled = compiledApp(app, api);
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((refusal) => refusal.message).join('\n'));
    }
    writeOutputs(compiled.outputs, app.out);
    return typeCheck(app);
  } finally {
    await removed(app);
  }
}
