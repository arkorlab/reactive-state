import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  withResolversInputs,
  withResolversRejections,
} from '../src/compiler/multipart-with-resolvers.ts';
import { receiverSources } from '../src/compiler/receiver-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('source-written promise resolver aliases', () => {
  it('keeps stable aliases and leaves a reassigned resolver target unresolved', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'resolvers.ts',
      `
      const first = Promise.withResolvers<string>();
      const second = Promise.withResolvers<string>();
      let cursor = first;
      cursor = second;
      cursor.resolve('later');
      cursor.reject('unavailable');
      let stable = first;
      stable.resolve('ready');
      stable.reject('retry');
      let rebound = first.resolve.bind(undefined);
      rebound = second.resolve.bind(undefined);
      rebound('changed');
      const fixed = first.resolve.bind(undefined);
      fixed('bound');
      second.resolve('other');
      first.promise;
      second.promise;
      `,
    );
    const [first, second] = parsed.sourceFile.statements.slice(-2);
    assert(first !== undefined && isExpressionStatement(first));
    assert(second !== undefined && isExpressionStatement(second));

    expect(
      withResolversInputs(first.expression)
        .map((value) => value.getText())
        .toSorted((left, right) => left.localeCompare(right)),
    ).toStrictEqual(["'bound'", "'ready'"]);
    expect(withResolversRejections(first.expression).map((value) => value.getText())).toStrictEqual(
      ["'retry'"],
    );
    expect(withResolversInputs(second.expression).map((value) => value.getText())).toStrictEqual([
      "'other'",
    ]);
  });

  it('keeps different member paths through a single destructured receiver', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'receivers.ts',
      `
      const sources = { first: { promise: opened }, second: { promise: closed } };
      const { first: start, second: finish } = sources;
      const current = earlier ? start : finish;
      current;
      `,
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(
      receiverSources(read.expression, ['promise']).map((value) => value.getText()),
    ).toStrictEqual(['opened', 'closed']);
  });

  it('keeps a known member after following a fixed number of links', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'linked-receiver.ts',
      `
      const holder = { promise: opened };
      holder.previous = holder;
      holder;
      `,
    );
    const read = parsed.sourceFile.statements.at(-1);
    assert(read !== undefined && isExpressionStatement(read));

    expect(
      receiverSources(read.expression, ['previous', 'previous', 'promise']).map((value) =>
        value.getText(),
      ),
    ).toStrictEqual(['opened']);
  });
});
