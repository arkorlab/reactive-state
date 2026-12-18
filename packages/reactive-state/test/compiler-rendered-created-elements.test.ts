import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('elements created by native-state wrappers', () => {
  const { apps, compile } = compilerApplications();
  const reads = '({read}) => <span>{read()}</span>';
  const child = '({children}) => <span>{children}</span>';

  it.each([
    {
      body: 'const [panel] = useState(<View read={read} />); return panel;',
      view: reads,
      shared: false,
    },
    {
      body: 'const [panel] = useState(make(View, {read})); return panel;',
      view: reads,
      shared: false,
    },
    {
      body: 'const initial = <View read={read} />; return useState(initial)[0];',
      view: reads,
      shared: false,
    },
    {
      body: 'const initial = make(View, {read}); return useState(initial)[0];',
      view: reads,
      shared: false,
    },
    {
      body: 'const [panel] = useState(() => <View read={read} />); return panel;',
      view: reads,
      shared: false,
    },
    {
      body: 'const seed = open ? <View read={read} /> : () => null; return useState(seed)[0];',
      view: reads,
      shared: false,
    },

    { body: 'return useInitial(<View read={read} />);', view: reads, shared: false },
    {
      body: 'return useInitial(open ? make(View, {read}) : () => null);',
      view: reads,
      shared: false,
    },
    {
      body: 'const init = () => () => <View read={read} />; const [later] = useState(init); return later();',
      view: reads,
      shared: false,
    },
    { body: 'return createElement(View);', view: '() => <span>{Date.now()}</span>', shared: false },
    { body: 'return createElement(View, {read});', view: reads, shared: false },
    { body: 'return make(View, {read});', view: reads, shared: false },
    { body: 'return React.createElement(View, {read});', view: reads, shared: false },
    { body: 'return namespace.createElement(View, {read});', view: reads, shared: false },
    {
      body: "return make('main', {onClick: read}, make(View, {read}));",
      view: reads,
      shared: false,
    },
    {
      body: 'return make(View, {children: make(Clock, {read})});',
      view: child,
      shared: false,
    },
    {
      body: 'return make(View, null, "Ready", make(Clock, {read}));',
      view: '({children}) => children[1]',
      shared: false,
    },
    { body: 'return make(...[View, {read}] as const);', view: reads, shared: false },
  ])('judges a $shared shared render of $body with $view', async ({ body, view, shared }) => {
    const app = await application({
      'hooks/use-panel.tsx': [
        "import React, {createElement, createElement as make, useState} from 'react';",
        "import * as namespace from 'react';",
        'function useInitial<T>(seed: T | (() => T)) {return useState(seed)[0];}',
        'function Clock({read}) { return <span>{read()}</span>; }',
        'export function usePanel(View, read) {const [open] = useState(true);',
        body,
        '}',
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {usePanel} from '@/hooks/use-panel';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `const panel = usePanel(${view}, () => Date.now());`,
        'return <main>{projectId}{panel}</main>;}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(
      result.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
    ).toMatchObject({ shared });
  });
});
