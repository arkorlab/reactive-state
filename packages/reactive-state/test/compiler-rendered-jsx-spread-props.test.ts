import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('props applied to components rendered by native-state wrappers', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { props: '{...{read: () => 1}} read={read}', shared: false },
    { props: 'read={read} {...{}}', shared: false },
    { props: 'read={read} {...(open ? {read: () => 1} : {})}', shared: false },
    { props: 'read={() => 1} {...(open ? {read} : {})}', shared: false },
    {
      prepare: 'const props: Options = {read: () => 1}; if (open) delete props.read;',
      props: 'read={read} {...props}',
      shared: false,
    },
    {
      prepare: 'let props: Options = {read: () => 1}; if (open) props = {};',
      props: 'read={read} {...props}',
      shared: false,
    },
    {
      props:
        'read={read} {...{get clear() {Reflect.deleteProperty(this, "read"); return true;}, read: () => 1}}',
      shared: false,
    },
  ])('applies $props in order (%#)', async ({ prepare = '', props, shared }) => {
    const app = await application({
      'hooks/use-panel.tsx': [
        "import {useState} from 'react';",
        'type Options = {read?: () => number};',
        'export function usePanel(View: (props: Options) => React.ReactNode, read: () => number) {',
        'const [open] = useState(true);',
        prepare,
        `return <View ${props}/>; }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        'const panel = usePanel(({read}) => <span>{read?.()}</span>, () => Date.now());',
        'return <main>{projectId}{panel}</main>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]'),
    ).toMatchObject({ shared });
  });
});
