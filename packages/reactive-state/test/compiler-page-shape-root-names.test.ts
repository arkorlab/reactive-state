import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pageShapeOf } from '../src/compiler/page-shape.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The root a page renders of its route's params (`pageShapeOf`) is the file's imported default,
 * read by the tag: only where the tag reads that import. A tag that a declaration of the page's
 * function gives again — a param destructured under the name, the page's own `params` parameter
 * bound by it — reads that declaration, and a tag that begins with a lower-case letter is an
 * intrinsic browser element, whatever a default import of the file is named. Neither is a root of
 * the route's params, as `pageRenderOf` reads them (`compiler-page-render-shadowed-tags.test.ts`).
 */

const ROOT = './root.reactive';

interface ShapeSummary {
  readonly blocking: boolean;
  readonly destructured: readonly string[];
  readonly props: Readonly<Record<string, string>>;
  readonly specifier: string;
}

interface Case {
  readonly expected: ShapeSummary | undefined;
  readonly id: string;
  readonly lines: readonly string[];
}

const SLUG: ShapeSummary = {
  blocking: true,
  destructured: ['slug'],
  props: { slug: 'slug' },
  specifier: ROOT,
};

const PARAMS = '{ params }: { params: Promise<{ slug: string }> }';

const CASES: readonly Case[] = [
  {
    expected: undefined,
    id: 'awaited-param-named-as-the-root',
    lines: [
      `import Root from '${ROOT}';`,
      'export default async function Page({ params }: { params: Promise<{ Root: () => unknown }> }) {',
      '  const { Root } = await params;',
      '  return <Root />;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'awaited-param-renamed-as-the-root',
    lines: [
      `import Root from '${ROOT}';`,
      'export default async function Page({ params }: { params: Promise<{ slug: () => unknown }> }) {',
      '  const { slug: Root } = await params;',
      '  return <Root />;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'params-parameter-named-as-the-root',
    lines: [
      `import Root from '${ROOT}';`,
      'export default async function Page({ params: Root }: { params: Promise<{ slug: string }> }) {',
      '  const { slug } = await Root;',
      '  return <Root slug={slug} />;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'inner-awaited-param-named-as-the-root',
    lines: [
      "import { Suspense } from 'react';",
      `import Root from '${ROOT}';`,
      'async function Inner({ params }: { params: Promise<{ Root: () => unknown }> }) {',
      '  const { Root } = await params;',
      '  return <Root />;',
      '}',
      `export default function Page(${PARAMS}) {`,
      '  return <Suspense fallback={null}><Inner params={params} /></Suspense>;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'inner-params-parameter-named-as-the-root',
    lines: [
      "import { Suspense } from 'react';",
      `import Root from '${ROOT}';`,
      'async function Inner({ params: Root }: { params: Promise<{ slug: string }> }) {',
      '  const { slug } = await Root;',
      '  return <Root slug={slug} />;',
      '}',
      `export default function Page(${PARAMS}) {`,
      '  return <Suspense fallback={null}><Inner params={params} /></Suspense>;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'lower-case-default-import',
    lines: [
      `import section from '${ROOT}';`,
      `export default async function Page(${PARAMS}) {`,
      '  const { slug } = await params;',
      '  return <section id={slug} />;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'lower-case-default-import-with-children',
    lines: [
      `import root from '${ROOT}';`,
      `export default async function Page(${PARAMS}) {`,
      '  const { slug } = await params;',
      '  return <root slug={slug}> </root>;',
      '}',
    ],
  },
  {
    expected: undefined,
    id: 'inner-lower-case-default-import',
    lines: [
      "import { Suspense } from 'react';",
      `import root from '${ROOT}';`,
      'async function Inner({ params }: { params: Promise<{ slug: string }> }) {',
      '  const { slug } = await params;',
      '  return <root slug={slug} />;',
      '}',
      `export default function Page(${PARAMS}) {`,
      '  return <Suspense fallback={null}><Inner params={params} /></Suspense>;',
      '}',
    ],
  },
  {
    expected: SLUG,
    id: 'root-read-by-its-own-name-pin',
    lines: [
      `import Root from '${ROOT}';`,
      `export default async function Page(${PARAMS}) {`,
      '  const { slug } = await params;',
      '  return <Root slug={slug} />;',
      '}',
    ],
  },
  {
    expected: SLUG,
    id: 'param-renamed-to-another-name-pin',
    lines: [
      `import Root from '${ROOT}';`,
      `export default async function Page(${PARAMS}) {`,
      '  const { slug: id } = await params;',
      '  return <Root slug={id} />;',
      '}',
    ],
  },
  {
    expected: { ...SLUG, blocking: false },
    id: 'suspended-root-pin',
    lines: [
      "import { Suspense } from 'react';",
      `import Root from '${ROOT}';`,
      'async function Inner({ params }: { params: Promise<{ slug: string }> }) {',
      '  const { slug } = await params;',
      '  return <Root slug={slug} />;',
      '}',
      `export default function Page(${PARAMS}) {`,
      '  return <Suspense fallback={null}><Inner params={params} /></Suspense>;',
      '}',
    ],
  },
  {
    expected: SLUG,
    id: 'root-of-a-name-that-begins-with-an-underscore-pin',
    lines: [
      `import _Root from '${ROOT}';`,
      `export default async function Page(${PARAMS}) {`,
      '  const { slug } = await params;',
      '  return <_Root slug={slug} />;',
      '}',
    ],
  },
];

describe('pageShapeOf where the root tag is shadowed or intrinsic', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  function summaryOf(lines: readonly string[]): ShapeSummary | undefined {
    using parsed = parseModule(api, 'page.tsx', `${lines.join('\n')}\n`);
    const found = pageShapeOf(parsed.sourceFile);
    if (found === undefined) {
      return undefined;
    }
    const { blocking, destructured, props, specifier } = found;
    return { blocking, destructured, props, specifier };
  }

  it.each(CASES)('$id', ({ expected, lines }) => {
    expect(summaryOf(lines)).toStrictEqual(expected);
  });
});
