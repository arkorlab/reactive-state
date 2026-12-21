import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('getter receiver cycles', () => {
  const { apps, compile } = compilerApplications();

  it('terminates when a getter selects itself', async () => {
    const app = await application({
      'viewer-holder.ts': "export const holder={current:''};",
      'viewer-store.ts':
        'export function rememberViewer(id: string) { const object={get value(){return this.value}}; object.value.current=id; }',
      'app/api/remember/route.ts':
        "import {rememberViewer} from '@/viewer-store';export function GET(){rememberViewer('private');return new Response()}",
      'app/boards/layout.tsx':
        "import {holder} from '@/viewer-holder';export default function Layout({children}:{children:React.ReactNode}){return <section data-viewer={holder.current}>{children}</section>}",
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
