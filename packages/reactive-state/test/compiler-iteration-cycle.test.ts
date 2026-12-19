import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('iteration binding origin cycles', () => {
  const { apps, compile } = compilerApplications();

  it.each(['', 'await'])('terminates on a growing selected path in for %s', async (mode) => {
    const loop =
      mode === ''
        ? 'for (var {self: local} of [local])'
        : 'for await (var {self: local} of [local])';
    const app = await application({
      'viewer-holder.ts': "export const holder={current:''};",
      'viewer-store.ts': `import {holder} from '@/viewer-holder'; export async function rememberViewer(id: string) { if(false){${loop} {local.current=id;}} return holder; }`,
      'app/api/remember/route.ts':
        "import {rememberViewer} from '@/viewer-store';export async function GET(){await rememberViewer('private');return new Response()}",
      'app/boards/layout.tsx':
        "import {holder} from '@/viewer-holder';export default function Layout({children}:{children:React.ReactNode}){return <section data-viewer={holder.current}>{children}</section>}",
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
