import { describe, expect, it } from 'vitest';

import { compilerApplications, stateFixture } from './support/compiler-applications.ts';

/** The tag result is discarded, so only an escaping synchronous failure prevents the JSON value. */
const fixture = stateFixture('tag-callability', 'TagCallability');

/** A template tag is invoked synchronously, with the same callable requirement as an ordinary call. */
describe('written template tag callability', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    '(()=>first)`x`',
    '(function(){return first;})`x`',
    '({tag(){return first;}}).tag`x`',
    '(()=>{function tag(){return first;}return tag`x`;})()',
    '(()=>{const tag=()=>first;return tag`x`;})()',
    '(async function(){return first;})`x`',
    '(function*(){throw new Error("deferred");})`x`',
    `(()=>first)\`x\${Symbol()}\``,
    '({get tag(){return ()=>first;}}).tag`x`',
    '(()=>{try{return ({} as never)`x`;}catch{return first;}})()',
    '(()=>({} as never)`x`)',
    'false && ({} as never)`x`',
  ])('keeps callable, unknown, caught and deferred tags: %s', async (expression) => {
    const app = await fixture(expression);
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });
});
