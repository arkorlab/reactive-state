import { isCallExpression, isExpressionStatement, isNewExpression } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { constructionOf } from '../src/compiler/constructions.ts';
import { isConstructible } from '../src/compiler/instance-fields.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { keptActuals } from '../src/compiler/write-constructor-actuals.ts';

const KEEP = 'function Keeper(value: string) { this.saved = value; }';
const MAKE = 'new Keeper("given");';
const GIVEN = { source: '"given"', whole: false };
const WHOLE = { ...GIVEN, whole: true };

describe('what a source construction keeps', () => {
  it.each([
    {
      what: 'follows the alternate prototype’s inherited getter',
      source: `${KEEP}
        class Base { get read() { return this.saved; } }
        class Alternate extends Base {}
        Reflect.construct(Keeper, ["given"], Alternate);`,
      kept: [GIVEN],
    },
    {
      what: 'keeps all arguments when a patch can name an unread callable',
      source: `${KEEP}
        function make() { return () => 'from a separate function'; }
        function known() { return 'known'; }
        Keeper.prototype.read = choose ? make() : known;
        ${MAKE}`,
      kept: [WHOLE],
    },
    {
      what: 'keeps the unpositioned arguments of an unfollowed binding',
      source: `${KEEP}
        Keeper.bind = (_receiver, saved) => function () { this.saved = saved; };
        const Bound = Keeper.bind(null, "rebound");
        new Bound("given");`,
      kept: [{ source: 'null', whole: true }, { source: '"rebound"', whole: true }, WHOLE],
    },
    {
      what: 'keeps known members of a null-prototype literal',
      source: `${KEEP}
        Keeper.prototype = { __proto__: null, get read() { return this.saved; } };
        ${MAKE}`,
      kept: [GIVEN],
    },
    {
      what: 'treats a prototype member assigned by a defaulted pattern as opaque',
      source: `${KEEP}
        ({ read: Keeper.prototype.read = () => 'fallback' } = supplied);
        ${MAKE}`,
      kept: [WHOLE],
    },
    {
      what: 'treats a whole prototype assigned by a defaulted pattern as opaque',
      source: `${KEEP}
        [Keeper.prototype = { read() { return 'fallback'; } }] = supplied;
        ${MAKE}`,
      kept: [WHOLE],
    },
    {
      what: 'keeps a direct ordinary prototype patch precise (pin)',
      source: `${KEEP}
        Keeper.prototype.read = function () { return this.saved; };
        ${MAKE}`,
      kept: [GIVEN],
    },
  ])('$what', ({ source, kept }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'constructor-actuals.ts', source);
    const { sourceFile } = parsed;
    const declared = sourceFile.statements[0];
    const last = sourceFile.statements.at(-1);
    assert(declared !== undefined && isConstructible(declared), 'Expected a constructor.');
    assert(last !== undefined && isExpressionStatement(last));
    const { expression } = last;
    assert(isCallExpression(expression) || isNewExpression(expression), 'Expected a construction.');
    const construction = constructionOf(expression);
    assert(construction !== undefined, 'Expected a source-known construction.');

    const actuals = keptActuals(declared, construction, { path: ['read'], deep: true });
    const origins = actuals.map(({ value, whole = false }) => {
      const sourceText = value.getText(sourceFile);
      return { source: sourceText, whole };
    });

    expect(origins).toStrictEqual(kept);
  });
});
