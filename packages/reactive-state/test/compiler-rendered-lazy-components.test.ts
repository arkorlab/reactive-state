import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What a row gives the lazy component a hook renders. */
interface LazyRow {
  readonly declaration: string;
  readonly implementation: string;
  /** What the component's module runs before it. */
  readonly prelude?: string;
  /** What the caller hands the hook to read. */
  readonly read?: string;
  /** What the hook renders of the component, in place of the component alone. */
  readonly render?: string;
  /** Whether the hook declares its own `defer`, which shadows React's `lazy`. */
  readonly shadow?: boolean;
  readonly shared: boolean;
}

describe('lazy components rendered by native-state wrappers', () => {
  const { apps, compile } = compilerApplications();
  const local = "defer(() => import('./Panel'))";
  const rendered = '<Panel actions={{read}} />';
  const clock = '({ actions }: Props) => <time>{actions.read()}</time>';
  const stable = '() => <span>Ready</span>';
  const unknown = "defer(() => import('./Panel').then(part => ({default: part.default})))";

  it.each<LazyRow>([
    { declaration: local, implementation: clock, shared: false },
    { declaration: local, implementation: clock, read: '() => 7', shared: true },
    { declaration: 'React.lazy(load)', implementation: `memo(${clock})`, shared: false },
    { declaration: unknown, implementation: stable, shared: false },
    {
      declaration: local,
      implementation: '() => <span>{stamp}</span>',
      prelude: 'const stamp = Date.now();',
      shared: false,
    },
    {
      declaration: local,
      implementation: stable,
      prelude:
        'export let then = (resolve: (entry: {default: () => React.ReactNode}) => void) => resolve({default: () => <span>Ready</span>});',
      shared: false,
    },
    {
      declaration: local,
      implementation: clock,
      render:
        '<React.Suspense fallback={<span>Loading</span>}><Panel actions={{read}} /></React.Suspense>',
      shared: false,
    },
  ])('checks $declaration ($implementation, shared=$shared)', async (variant) => {
    const declaration = `const Panel = ${variant.declaration};`;
    const app = await application({
      'hooks/Panel.tsx': [
        "import {memo} from 'react';",
        'type Props = {actions: {read: () => number}};',
        variant.prelude ?? '',
        `export default ${variant.implementation};`,
      ].join('\n'),
      'hooks/use-panel.tsx': [
        "import React, {lazy as defer, useState} from 'react';",
        "const load = () => import('./Panel');",
        variant.shadow === true ? '' : declaration,
        'export function usePanel(read: () => number) {',
        variant.shadow === true
          ? `const defer = (_load: unknown) => () => <span>Ready</span>; ${declaration}`
          : '',
        '  const [open] = useState(true);',
        `  return open ? ${variant.render ?? rendered} : null;`,
        '}',
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `  const panel = usePanel(${variant.read ?? '() => Date.now()'});`,
        '  return <main>{projectId}{panel}</main>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((entry) => entry.route === '/boards/[projectId]'),
    ).toMatchObject({ shared: variant.shared });
  });
});
