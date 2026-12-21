import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('own getters read while initializing native state', () => {
  const { apps, compile } = compilerApplications();
  const clock = '{get value() {return Date.now();}}';

  it.each([
    { seed: '() => structuredClone(options)', options: clock, shared: false },
    { seed: '() => structuredClone({nested: [options]})', options: clock, shared: false },
    {
      seed: '() => structuredClone(options)',
      options: '{get value() {return 42;}}',
      shared: true,
    },
    { seed: '() => Reflect.get(options, "value")', options: clock, shared: false },
    {
      seed: '() => Reflect.get({get stamp() {return this.value;}, value: 42}, "stamp", options)',
      options: clock,
      shared: false,
    },
    {
      seed: '() => Reflect.get({get stamp() {return this.value;}, value: 42}, "stamp", options)',
      options: '{value: 7}',
      shared: true,
    },
    { seed: '() => ({...options})', options: clock, shared: false },
    { seed: '() => ({...options})', options: '{get value() {return 42;}}', shared: true },
    {
      seed: '() => {const {value, ...rest} = options; return rest;}',
      options: '{value: 1, get token() {return Date.now();}}',
      shared: false,
    },
    {
      seed: '() => {const {value, ...rest} = options; return rest;}',
      options: clock,
      shared: false,
    },
    { seed: '() => Object.assign({}, {fixed: true}, options)', options: clock, shared: false },
    { seed: '() => Object.values(options)', options: clock, shared: false },
    { seed: '() => Object.entries(options)', options: clock, shared: false },
    {
      seed: '() => {let rest; ({...rest} = options); return rest;}',
      options: clock,
      shared: false,
    },
    {
      seed: '() => {function copy(...items) { return Object.assign({}, ...items); } return copy(options);}',
      options: clock,
      shared: false,
    },
    {
      seed: '() => ({...options})',
      options: '{value: 42, get [Symbol.iterator]() {return Date.now();}}',
      shared: false,
    },
    {
      seed: '() => JSON.stringify(options)',
      options: '{value: 0, get token() {return String(Date.now());}}',
      shared: false,
    },
    {
      seed: '() => JSON.stringify(options)',
      options: '{value: 0, get token() {return "fixed";}}',
      shared: true,
    },
    { seed: '() => options.value', options: clock, shared: false },
    { seed: 'options["value"]', options: clock, shared: false },
    { seed: '() => {const {value} = options; return value;}', options: clock, shared: false },
    { seed: '() => {const {value} = options; return 42;}', options: clock, shared: false },
    { seed: '() => options.value', options: '{get value() {return 42;}}', shared: true },
    {
      seed: '() => typeof options.value === "function" ? options.value() : 0',
      options: '{get value() {return () => Date.now();}}',
      shared: false,
    },
    {
      seed: '() => options.value',
      options: '{get value() {return this.field;}, field: 42}',
      shared: true,
    },
    {
      seed: '() => options.value',
      options: '{get value() {return this.read();}, read: () => Date.now()}',
      shared: false,
    },
  ])('judges $seed for $options (%#)', async ({ seed, options, shared }) => {
    const app = await application({
      'hooks/use-draft.ts': [
        "import {useState} from 'react';",
        'export function useDraft<T extends {value: number | (() => number)}>(options: T) {',
        `return useState(${seed}); }`,
      ].join('\n'),
      'components/public-board.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        'export default function PublicBoard({projectId}: {projectId: string}) {',
        `const [draft] = useDraft(${options});`,
        'return <p>{typeof draft} {projectId}</p>; }',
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
