import {
  isExpressionStatement,
  isIdentifier,
  isNewExpression,
  type NewExpression,
  type Node,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { bodiesOf } from '../src/compiler/multipart-bodies.ts';
import { startAnalysis } from '../src/compiler/multipart-readings.ts';
import { multipartMaking } from '../src/compiler/multipart.ts';

const MULTIPART_REASON =
  'makes a `Request` or `Response` of `FormData`, whose multipart boundary is random';

const CASES = [
  {
    id: 'discarded-native-body-source-getter',
    body: "const target={get body(){return 'fixed'},set body(value){}};return new Request('https://example.com/',Object.assign(target,{get body(){return new FormData()}}));",
    expected: undefined,
  },
  {
    id: 'discarded-native-body-data-property',
    body: "const target={get body(){return 'fixed'},set body(value){}};return new Request('https://example.com/',Object.assign(target,{body:new FormData()}));",
    expected: undefined,
  },
  {
    id: 'discarded-native-body-constant-native-alias',
    body: "const Data=FormData;const target={get body(){return 'fixed'},set body(value){}};return new Request('https://example.com/',Object.assign(target,{get body(){return new Data()}}));",
    expected: undefined,
  },
  {
    id: 'discarded-native-body-constant-source-alias',
    body: "const source={get body(){return new FormData()}};const target={get body(){return 'fixed'},set body(value){}};return new Request('https://example.com/',Object.assign(target,source));",
    expected: undefined,
  },
  {
    id: 'assigned-getter-only-form-data',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: "fixed"}, Object.assign({}, {get body() {const data = new FormData(); return data;}})));',
    expected: MULTIPART_REASON,
  },
  {
    id: 'assigned-getter-opaque-replacement',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: new FormData()}, Object.assign({}, {get body() {return unknownBody();}})));',
    expected: MULTIPART_REASON,
  },
  {
    id: 'assigned-getter-empty-replacement',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: new FormData()}, Object.assign({}, {get body() {}})));',
    expected: undefined,
  },
  {
    id: 'assigned-getter-keeps-form-data',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: new FormData()}, Object.assign({}, {get body() {const data = new FormData(); return data;}})));',
    expected: MULTIPART_REASON,
  },
  {
    id: 'assigned-getter-known-text',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: new FormData()}, Object.assign({}, {get body() {return "fixed";}})));',
    expected: undefined,
  },
  {
    id: 'assigned-getter-conditional-form-data',
    body: 'return new Request("https://example.com/", Object.assign({method: "POST", body: new FormData()}, Object.assign({}, {get body() {return flag ? new FormData() : "fixed";}})));',
    expected: MULTIPART_REASON,
  },
  {
    body: "async function select() { let saved = Promise.resolve(new FormData()); expose(saved); const options = flag ? {body: await saved} : {get body() { return new FormData(); }}; return new Request('https://example.com/', options); } return select();",
    expected: MULTIPART_REASON,
    id: 'definite-getter-body-beside-a-possible-awaited-body',
  },
  {
    body: "async function select() { let saved = Promise.resolve(new FormData()); expose(saved); return new Request('https://example.com/', {body: await saved}); } return select();",
    expected: 'possible multipart boundary',
    id: 'possible-awaited-body-alone',
  },
  {
    body: "function makeBody() { return new FormData(); } return new Request('https://example.com/', Object.assign({}, {body: makeBody()}));",
    expected: MULTIPART_REASON,
    id: 'assigned-function-result-body',
  },
  {
    body: "return new Request('https://example.com/', Object.assign({ set body(value) {} }, {body: new FormData()}));",
    expected: undefined,
    id: 'target-setter-consumes-assigned-body',
  },
  {
    body: "return new Request('https://example.com/', Object.assign({}, {body: multipartParam}));",
    expected: MULTIPART_REASON,
    id: 'assigned-parameter-body',
  },
  {
    body: "return new Request('https://example.com/', {body: new FormData(), ...Object.assign({}, {body: 'fixed'})});",
    expected: undefined,
    id: 'assigned-string-spread-overwrites-an-earlier-body',
  },
  {
    body: "return new Request('https://example.com/', Object.assign({body: multipartParam}, {body: 'fixed'}));",
    expected: undefined,
    id: 'last-assigned-string-overwrites-parameter',
  },
  {
    body: "return new Request('https://example.com/', Object.assign({}, {body: new FormData()}));",
    expected: MULTIPART_REASON,
    id: 'last-assigned-fresh-form-data',
  },
  {
    body: "let body: BodyInit = 'fixed'; body = new FormData(); return new Response(body);",
    expected: MULTIPART_REASON,
    id: 'reassigned-response-to-form-data',
  },
  {
    body: "let body: BodyInit = new FormData(); body = 'fixed'; return new Response(body);",
    expected: undefined,
    id: 'reassigned-response-from-form-data-to-text',
  },
  {
    body: "let body: BodyInit = 'fixed'; if (flag) { body = new FormData(); } return new Response(body);",
    expected: MULTIPART_REASON,
    id: 'conditional-reassigned-response-to-form-data',
  },
  {
    body: "let body: BodyInit = 'fixed'; [body] = [new FormData()]; return new Response(body);",
    expected: MULTIPART_REASON,
    id: 'destructured-reassigned-response-to-form-data',
  },
  {
    body: "let options: RequestInit = { method: 'POST', body: 'fixed' }; options = { method: 'POST', body: new FormData() }; return new Request('https://example.com/', options);",
    expected: MULTIPART_REASON,
    id: 'reassigned-request-options-to-form-data',
  },
  {
    body: "let options: RequestInit = { method: 'POST', body: new FormData() }; options = { method: 'POST', body: 'fixed' }; return new Request('https://example.com/', options);",
    expected: undefined,
    id: 'reassigned-request-options-from-form-data-to-text',
  },
  {
    body: "const options: RequestInit = { method: 'POST' }; options.body = new FormData(); return new Request('https://example.com/', options);",
    expected: MULTIPART_REASON,
    id: 'mutated-request-options-body-to-form-data',
  },
  {
    body: "const options: RequestInit = { method: 'POST', body: new FormData() }; options.body = 'fixed'; return new Request('https://example.com/', options);",
    expected: undefined,
    id: 'mutated-request-options-body-from-form-data-to-text',
  },
  {
    body: "const options: RequestInit = { method: 'POST' }; Object.assign(options, { body: new FormData() }); return new Request('https://example.com/', options);",
    expected: MULTIPART_REASON,
    id: 'object-assign-request-options-form-data',
  },
  {
    body: "let key = 'other'; key = 'body'; return new Request('https://example.com/', { method: 'POST', [key]: new FormData() });",
    expected: MULTIPART_REASON,
    id: 'reassigned-computed-key-to-body',
  },
  {
    body: 'plainParam = new FormData(); return new Response(plainParam);',
    expected: MULTIPART_REASON,
    id: 'reassigned-parameter-to-form-data',
  },
  {
    body: "multipartParam = 'fixed'; return new Response(multipartParam);",
    expected: undefined,
    id: 'reassigned-parameter-from-form-data-to-text',
  },
  {
    body: 'const body = new FormData(); return new Response(body);',
    expected: MULTIPART_REASON,
    id: 'const-response-form-data-alias',
  },
  {
    body: 'return new Response(multipartParam);',
    expected: MULTIPART_REASON,
    id: 'unmodified-multipart-parameter',
  },
  {
    body: "let body: BodyInit = new FormData(); if (flag) { body = 'fixed'; } return new Response(body);",
    expected: MULTIPART_REASON,
    id: 'conditional-overwrite-retains-initial-form-data',
  },
  {
    body: "let body: BodyInit = new FormData(); const options: RequestInit = { method: 'POST', body }; body = 'fixed'; return new Request('https://example.com/', options);",
    expected: MULTIPART_REASON,
    id: 'captured-before-reassignment-retains-form-data',
  },
  {
    body: "const options: Record<string, unknown> = { method: 'POST', body: 'fixed' }; options.other = new FormData(); return new Request('https://example.com/', options as RequestInit);",
    expected: undefined,
    id: 'mutated-other-request-option',
  },
] as const;

describe('multipart body and options tracking across assignments and mutations', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** Reads `multipartMaking` on the `new Request(...)` or `new Response(...)` construction in `body`. */
  function multipartOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'multipart-written-bodies.ts',
      `export function build(flag: boolean, plainParam: BodyInit, multipartParam: FormData | string): Request | Response { ${body} }
`,
    );
    let target: { readonly kind: 'Request' | 'Response'; readonly node: NewExpression } | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (
        isNewExpression(at) &&
        isIdentifier(at.expression) &&
        (at.expression.text === 'Request' || at.expression.text === 'Response')
      ) {
        target = { kind: at.expression.text, node: at };
      }
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    if (target === undefined) {
      throw new Error(`No Request or Response construction found in ${body}.`);
    }
    return multipartMaking(target.node, target.kind);
  }

  it.each([
    [
      'conditionally shadowed deletion before a data write',
      "const defaults=flag?{drop:false}:{};Object.assign({body:'old',set drop(v){delete this.body},...defaults},{drop:true,body:'text'})",
      ["'text'"],
    ],
    [
      'conditionally shadowed deletion after a data write',
      "const defaults=flag?{drop:false}:{};Object.assign({body:'old',set drop(v){delete this.body},...defaults},{body:'text',drop:true})",
      ["'text'"],
    ],
    [
      'conditionally shadowed deletion leaves an outer fallback',
      "const defaults=flag?{drop:false}:{};({body:'fallback',...Object.assign({body:'old',set drop(v){delete this.body},...defaults},{body:'text',drop:true})})",
      ["'fallback'", "'text'"],
    ],
    [
      'conditionally shadowed deletion allows a later replacement over an outer fallback',
      "const defaults=flag?{drop:false}:{};({body:'fallback',...Object.assign({body:'old',set drop(v){delete this.body},...defaults},{drop:true},{body:'text'} )})",
      ["'text'"],
    ],
    [
      'conditionally shadowed deletion may leave an existing getter',
      "const defaults=flag?{drop:false}:{};Object.assign({get body(){return 'old'},set body(v){},set drop(v){delete this.body},...defaults},{drop:true,body:'text'})",
      ["'old'", "'text'"],
    ],
    [
      'conditionally shadowed deletion of a body with no later replacement',
      "const defaults=flag?{drop:false}:{};({body:'fallback',...Object.assign({body:'old',set drop(v){delete this.body},...defaults},{drop:true})})",
      ["'fallback'", "'old'"],
    ],
    [
      'conditionally shadowed deletion disjoint from the data assignment',
      "const defaults=flag?{drop:false}:{};Object.assign({body:'old',set drop(v){delete this.body},...defaults},{label:true,body:'text'})",
      ["'text'"],
    ],
    [
      'an unrelated target setter and quiet input getter',
      'Object.assign({set mode(x){this.tag=x}},{get headers(){return {}},body:"incoming"})',
      ['"incoming"'],
    ],
    [
      'a target setter and plain incoming field',
      'Object.assign({set mode(x){this.tag=x}},{body:"incoming"})',
      ['"incoming"'],
    ],
    [
      'later own data replaces the deleting setter',
      'Object.assign({set drop(x){delete this.body},drop:false},{body:"label",drop:true})',
      ['"label"'],
    ],
    [
      'a copied static default replaces a deleting setter',
      'Object.assign({set drop(x){delete this.body},...{drop:false}},{body:"label",drop:true})',
      ['"label"'],
    ],
    [
      'unread defaults may replace a deleting setter',
      'Object.assign({set drop(x){delete this.body},...defaults},{body:"label",drop:true})',
      ['"label"'],
    ],
    [
      'a later setter reinstalls definite deletion',
      'Object.assign({drop:false,set drop(x){delete this.body}},{body:"label",drop:true})',
      [],
    ],
    [
      'a later getter preserves the matching setter',
      'Object.assign({set drop(x){delete this.body},get drop(){return false}},{body:"label",drop:true})',
      [],
    ],
    [
      'a later empty setter displaces a deletion',
      'Object.assign({set drop(x){delete this.body},set drop(x){}},{body:"label",drop:true})',
      ['"label"'],
    ],
    [
      'a known disjoint default keeps the deleting setter',
      'Object.assign({set drop(x){delete this.body},...{mode:"short"}},{body:"label",drop:true})',
      [],
    ],
    [
      'quiet unselected source getter next to a named body',
      "Object.assign({get body(){return 'fixed'},set body(value){},set mode(value){log(value)}},{get headers(){return {kind:'label'}},body:'incoming'})",
      ["'fixed'"],
    ],
    [
      'quiet source getter beside a selected setter',
      "Object.assign({body:'old',set mode(value){delete this.body}},{get headers(){return {}},mode:true,body:'incoming'})",
      ["'incoming'"],
    ],
    [
      'final sibling setter drops data after an earlier assignment',
      "Object.assign({body:'old',set omit(value){delete this.body}},{body:'text'},{omit:true})",
      [],
    ],
    [
      'a definitely deleted body leaves the earlier spread value',
      "({body:'fallback',...Object.assign({body:'old',set omit(value){delete this.body}},{body:'text'},{omit:true})})",
      ["'fallback'"],
    ],
    [
      'a final deletion on a named receiver',
      "const options={body:'old',set omit(value){delete this.body}};Object.assign(options,{body:'text',omit:true})",
      [],
    ],
    [
      'a later data property recreates the deleted body',
      "Object.assign({body:'old',set omit(value){delete this.body}},{omit:true},{body:'new'})",
      ["'new'"],
    ],
    [
      'a copied sibling setter can leave the previous getter',
      "Object.assign({get body(){return 'fixed'},set body(value){},set mode(value){if(value)log(value)}},{mode:'on',body:'incoming'})",
      ["'fixed'", "'incoming'"],
    ],
    [
      'a target alias can retain its getter alongside a copied input',
      "const options={get body(){return 'fixed'},set body(value){},set mode(value){if(value)log(value)}};Object.assign(options,{mode:'on'},{body:'incoming'})",
      ["'fixed'", "'incoming'"],
    ],
    [
      'a sibling setter can delete the inline data field and leave the outer value',
      "({body:'fallback',...Object.assign({body:'local',set omit(value){if(value)delete this.body}},{omit:true})})",
      ["'fallback'", "'local'"],
    ],
    [
      'a copied setter can delete a field on an aliased target',
      "const options={body:'local',set omit(value){if(value)delete this.body}};({body:'fallback',...Object.assign(options,{omit:true})})",
      ["'fallback'", "'local'"],
    ],
    [
      'a distinct unwritten setter leaves the data field installed',
      "({body:'fallback',...Object.assign({body:'local',set omit(value){if(value)delete this.body}},{name:'x'})})",
      ["'local'"],
    ],
    [
      'a preceding field setter releases the target body',
      "const target={get body(){return 'fixed'},set body(value){},set method(value){delete this.body}};Object.assign(target,{method:'submit',body:'incoming'})",
      ["'incoming'"],
    ],
    [
      'a preceding setter on an inline target',
      "Object.assign({get body(){return 'fixed'},set body(value){},set method(value){delete this.body}},{method:'submit',body:'incoming'})",
      ["'incoming'"],
    ],
    [
      'a preceding setter copied from a separate source',
      "const target={get body(){return 'fixed'},set body(value){},set method(value){delete this.body}};Object.assign(target,{method:'submit'},{body:'incoming'})",
      ["'incoming'"],
    ],
    [
      'an unselected setter on the target',
      "const target={get body(){return 'fixed'},set body(value){},set method(value){delete this.body}};Object.assign(target,{body:'discarded'})",
      ["'fixed'"],
    ],
    [
      'an empty sibling setter',
      "const target={get body(){return 'fixed'},set body(value){},set method(value){}};Object.assign(target,{method:'submit',body:'discarded'})",
      ["'fixed'"],
    ],
    [
      'a source getter allocating verified native data',
      "const target={get body(){return 'fixed'},set body(value){}};Object.assign(target,{get body(){return new FormData()}})",
      ["'fixed'"],
    ],
    [
      'a source getter constructing a local same-named class',
      "const target={get body(){return 'fixed'},set body(value){}};class FormData{constructor(){delete target.body}}Object.assign(target,{get body(){return new FormData()}})",
      ["'fixed'", 'new FormData()'],
    ],
    [
      'a native constructor with an evaluated argument',
      "const target={get body(){return 'fixed'},set body(value){}};Object.assign(target,{get body(){return new FormData((delete target.body,form))}})",
      ["'fixed'", 'new FormData((delete target.body,form))'],
    ],
    [
      'an assignment after removing an aliased setter',
      "const target={set body(value){}};Object.assign(target,(Reflect.deleteProperty(target,'body'),{body:'incoming'}))",
      ["'incoming'"],
    ],
    [
      'an assignment after deleting the aliased target property',
      "const target={get body(){return 'fixed'},set body(value){}};const alias=target;Object.assign(target,(delete alias.body,{body:'incoming'}))",
      ["'incoming'"],
    ],
    [
      'a source getter that removes the setter before the copy',
      "const target={set body(value){}};Object.assign(target,{get body(){Reflect.deleteProperty(target,'body');return 'incoming'}})",
      ["'incoming'"],
    ],
    [
      'a conditional source replacement followed by a setter',
      "Object.assign({body:'old'},{get body(){return 'fixed'},...(flag?{body:'discarded'}:{}),set body(value){}})",
      ["'fixed'"],
    ],
    [
      'a definite source replacement followed by a setter',
      "Object.assign({body:'old'},{get body(){return 'fixed'},...{body:'discarded'},set body(value){}})",
      [],
    ],
    [
      'a conditional spread before the last getter',
      "Object.assign({body:'old'},{...(flag?{body:'discarded'}:{}),set body(value){},get body(){return 'fixed'}})",
      ["'fixed'"],
    ],
    [
      'an unmodified aliased setter whose getter supplies text',
      "const target={get body(){return 'fixed'},set body(value){}};Object.assign(target,{body:'discarded'})",
      ["'fixed'"],
    ],
    [
      'a conditional source without a getter or setter',
      "Object.assign({body:'old'},{...(flag?{body:'incoming'}:{})})",
      ["'old'", "'incoming'"],
    ],
    [
      'a getter before its setter',
      "({get body(){return 'source'},set body(value){}})",
      ["'source'"],
    ],
    [
      'a setter before its getter',
      "({set body(value){},get body(){return 'source'}})",
      ["'source'"],
    ],
    [
      'two setters beside an existing getter',
      "({get body(){return 'source'},set body(value){},set body(next){}})",
      ["'source'"],
    ],
    [
      'an own data replacement breaks the accessor pair',
      "({get body(){return 'first'},body:'data',set body(value){}})",
      [],
    ],
    [
      'an unrelated data key preserves the accessor pair',
      "({get body(){return 'source'},other:1,set body(value){}})",
      ["'source'"],
    ],
    [
      'a spread replacement breaks the accessor pair',
      "({get body(){return 'first'},...{body:'data'},set body(value){}})",
      [],
    ],
    [
      'a nested source copied into an empty setter',
      "Object.assign({get body(){return 'fixed'},set body(value){}},Object.assign({},{body:'incoming'}))",
      ["'fixed'"],
    ],
    [
      'an empty setter declared before the target getter',
      "Object.assign({set body(value){},get body(){return 'fixed'}},Object.assign({},{body:'incoming'}))",
      ["'fixed'"],
    ],
    [
      'a setter-only target receiving a nested source',
      "Object.assign({set body(value){}},Object.assign({},{body:'incoming'}))",
      [],
    ],
    [
      'a normal target accepts the nested source',
      "Object.assign({body:'fixed'},Object.assign({},{body:'incoming'}))",
      ["'incoming'"],
    ],
    [
      'an assignment inside a source getter displaces the old target',
      "Object.assign({body:'old'},{get body(){let value=read();value='fixed';return value}})",
      ['value'],
    ],
    [
      'unreachable literal getter branch',
      "Object.assign({body:'old'},{get body(){if(false)return 'dead';return 'live'}})",
      ["'live'"],
    ],
    [
      'unreachable getter branch with a constant flag',
      "Object.assign({body:'old'},{get body(){const enabled=false;if(enabled)return 'dead';return 'live'}})",
      ["'live'"],
    ],
    [
      'a conditional getter preserves its live alternatives',
      "Object.assign({body:'old'},{get body(){if(flag)return 'one';return 'two'}})",
      ["'one'", "'two'"],
    ],
  ] as const)('reads %s', (_name, source, expected) => {
    using parsed = api.createSourceFile('accessors.ts', `${source};`);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));
    const reading = bodiesOf(statement.expression, statement, startAnalysis());

    expect(reading.bodies.map((body) => body.getText(parsed.sourceFile))).toStrictEqual(expected);
  });

  it.each(CASES)('$id', ({ body, expected }) => {
    expect(multipartOf(body)).toBe(expected);
  });
});
