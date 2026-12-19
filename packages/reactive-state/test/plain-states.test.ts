import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, type Application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { plainStates } from './support/plain-states.ts';

// eslint-disable-next-line vitest/require-hook -- This call registers the imported test suites.
plainStates();

/**
 * What the authority's engine answers of the root `component` the compile wrote into `app`, rendered
 * with `props` in a Node of its own (`registerPaths`) — the tree it rendered, or the error it threw —
 * and what that Node wrote to its standard error.
 */
function renderedIn(
  app: Application,
  component: string,
  props: Readonly<Record<string, unknown>>,
): { readonly answer: unknown; readonly stderr: string } {
  const authority = fileURLToPath(new URL('../src/authority/index.ts', import.meta.url));
  const program = path.join(app.out, `${component}.authority.mts`);
  const ran = node(
    [
      `const { Engine, registerPaths } = await import(${JSON.stringify(authority)});`,
      `registerPaths(${JSON.stringify(app.tsconfig)});`,
      `const program = await import(${JSON.stringify(program)});`,
      'const engine = new Engine({ buildId: program.buildId, programs: [program] });',
      "const { sessionId } = await engine.login('alice');",
      `const root = { build: program.buildId, component: program.component, props: ${JSON.stringify(props)} };`,
      'let answer;',
      'try {',
      '  answer = { rendered: (await engine.render(sessionId, root)).tree };',
      '} catch (error) {',
      `  answer = { refused: \`\${error.name}: \${error.message}\` };`,
      '}',
      'await engine.close();',
      'process.stdout.write(JSON.stringify(answer));',
    ].join('\n'),
    app.root,
  );

  return { answer: JSON.parse(ran.stdout) as unknown, stderr: ran.stderr };
}

/** A `shared` module's constant Proxy of a record, whose `get` answers a name the record lacks. */
const LABELS_MODULE = [
  'export type Labels = { readonly title: string; readonly other: string };',
  "export const DEFAULT_LABELS: Labels = new Proxy({ title: 'milk' } as Labels, {",
  `  get: (target, name) => (typeof name === 'string' && !Object.hasOwn(target, name) ? \`no \${name}\` : Reflect.get(target, name)),`,
  '});',
  '',
].join('\n');

/**
 * A constant `Proxy` that today's compile takes as what a page is sent: a `server` module's, which a
 * loader of its answers and the server part awaits, as a state's start — the compile reads nothing of
 * what is awaited — and a `shared` module's, which the server part leaves in a prop's place. Its first
 * render, by the authority's engine, refuses each rather than send the page a plain copy of what its
 * traps answer of the keys it owns.
 */
describe('a constant Proxy, compiled and rendered', () => {
  const { apps, compile } = compilerApplications();

  it('is refused as a state’s start at the first render, with the words that say what to do', async () => {
    const app = await application({
      'components/proxy-start.reactive.tsx': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { loadLabels } from '@/lib/labels';",
        'export default async function ProxyStart({ projectId }: { projectId: string }) {',
        '  const loaded = await loadLabels(projectId);',
        '  const [labels, setLabels] = useReactiveState(loaded);',
        '  return <button type="button" onClick={() => setLabels(labels)}>{labels.other}</button>;',
        '}',
        '',
      ].join('\n'),
      'lib/labels.ts': [
        "import 'server-only';",
        'type Labels = { readonly done: boolean; readonly title: string; readonly other: string };',
        "const LABELS: Labels = new Proxy({ done: true, title: 'milk' }, {",
        `  get: (target, name) => (typeof name === 'string' && !Object.hasOwn(target, name) ? \`no \${name}\` : Reflect.get(target, name)),`,
        '});',
        'export async function loadLabels(_projectId: string): Promise<Labels> {',
        '  return LABELS;',
        '}',
        '',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);

    expect(renderedIn(app, 'components/proxy-start', { projectId: 'p1' })).toStrictEqual({
      answer: {
        refused:
          'TypeError: The state `labels` of components/proxy-start starts from a `Proxy`, or a value that holds one, which a page would be sent a plain copy of, not what its traps answer: start it from the plain value.',
      },
      stderr: '',
    });
  });

  // The review's form: what the browser reads of a prop is the client part's props,
  // which the server part may leave another value in.
  it('refuses at the first render a Proxy the server part leaves in a prop’s place', async () => {
    const app = await application({
      'components/reassigned.reactive.tsx': [
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { DEFAULT_LABELS, type Labels } from '@/lib/default-labels';",
        'export default function Reassigned({ labels }: { labels: Labels | null }) {',
        '  if (labels === null) labels = DEFAULT_LABELS;',
        "  const [title, setTitle] = useReactiveState('');",
        '  return <button type="button" onClick={() => setTitle(labels.other)}>{title}</button>;',
        '}',
        '',
      ].join('\n'),
      'lib/default-labels.ts': LABELS_MODULE,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);

    expect(renderedIn(app, 'components/reassigned', { labels: null })).toStrictEqual({
      answer: {
        refused:
          'TypeError: The prop `labels` of components/reassigned, as its server part leaves it, is a `Proxy`, or holds one, which the component would be handed a plain copy of, not what its traps answer: hand it the plain value.',
      },
      stderr: '',
    });
  });
});
