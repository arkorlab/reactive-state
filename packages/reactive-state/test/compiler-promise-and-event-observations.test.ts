import {
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isExpressionStatement,
  type SourceFile,
} from 'typescript/ast';
import { describe, expect, it, vi } from 'vitest';

import { unwrapped } from '../src/compiler/bounded.ts';
import { eventClockRead } from '../src/compiler/event-clock-reads.ts';
import { allRejectionInputs } from '../src/compiler/multipart-all-rejections.ts';
import { possibleAwaitedOptions } from '../src/compiler/multipart-await-options.ts';
import { awaitedFormData, possibleAwaitedFormData } from '../src/compiler/multipart-awaited.ts';
import { tryProjectionOverflow } from '../src/compiler/multipart-promise-candidates.ts';
import { raceFulfillmentInputs } from '../src/compiler/multipart-race-inputs.ts';
import { regexpCompileReceiver } from '../src/compiler/render-regexp-compile-receiver.ts';
import { regexpIteratorSelections } from '../src/compiler/render-regexp-iterator-sources.ts';
import { regexpPromiseReceiver } from '../src/compiler/render-regexp-promise-receiver.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function inspect<T>(code: string, read: (value: Expression, file: SourceFile) => T): T {
  using api = openTypeScript();
  using parsed = parseModule(api, 'review.ts', code);
  const last = parsed.sourceFile.statements.at(-1);
  if (last === undefined || !isExpressionStatement(last))
    throw new Error('missing final expression');
  return read(unwrapped(last.expression), parsed.sourceFile);
}

describe('native promise batch inputs', () => {
  it.each([
    ['Promise.all(...args)', true],
    ['Promise.all.call(Promise,...args)', true],
    ['Reflect.apply(Promise.all,Promise,args)', true],
    ['Promise.all.bind(Promise)(...args)', true],
    ['local.all(...args)', false],
    ['Promise.all()', false],
    ['Promise.all([Promise.reject(1)])', false],
  ] as const)('keeps unresolved rejection inputs for %s', (code, unknown) => {
    expect(
      inspect(code, (call) => isCallExpression(call) && allRejectionInputs(call) === undefined),
    ).toBe(unknown);
  });

  it.each([
    ['Promise.race(...args)', true],
    ['Promise.any.apply(Promise,args)', true],
    ['Reflect.apply(Promise.race,Promise,args)', true],
    ['Promise.race.bind(Promise)(...args)', true],
    ['local.race(...args)', false],
    ['Promise.race()', false],
    ['Promise.race([1,2])', false],
  ] as const)('keeps unresolved fulfillment inputs for %s', (code, unknown) => {
    expect(inspect(code, (call) => raceFulfillmentInputs(call) === undefined)).toBe(unknown);
  });

  it.each([
    [
      'await Promise.race(Array.from([0],function(){const pending=Promise.withResolvers();pending.reject(this);return pending.promise.catch(value=>value)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(Promise.resolve(this)).catch(value=>value)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(Promise.resolve(this)).catch(value=>value.body)},{body:new FormData()}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(this).catch(value=>value)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(this).then(undefined,value=>value.body)},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise((_,reject)=>reject(this)).catch(value=>value)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(this).catch(value=>value.other)},{body:new FormData(),other:0}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve(0).then(()=>0,value=>value)},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(this).catch(value=>[value])},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(this).catch(()=>0)},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).then(value=>value.body)},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).then(value=>value.other)},{body:new FormData(),other:0}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).then()},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).then(value=>value)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).then(()=>0)},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(0).then(undefined,()=>this)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this.body)},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.reject(0).catch(()=>this)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(function(){return this})},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve(0).finally(()=>this)},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>[this])},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>this).body},{body:new FormData()}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return (await Promise.resolve().then(()=>this)).body},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return Promise.resolve().then(()=>Promise.resolve().then(()=>this))},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>{const settled=Promise.resolve(this);resolve(settled);})},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>{const {body}=this;resolve(body);})},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve(this))},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve(this.body))},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){const receiver=this;return new Promise(resolve=>resolve(receiver.body))},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return (await new Promise(resolve=>resolve(this))).body},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve(Promise.resolve(this)))},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(function(resolve){resolve(this)})},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve([this]))},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise((_,reject)=>reject(this))},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve(this.other))},{other:1,body:new FormData()}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],function(){return new Promise(resolve=>resolve(this)).body},{body:new FormData()}))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await this},new FormData()))',
      true,
    ],
    [
      'await Promise.any(Array.from([0],async function(){return await this.body},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.any(Array.from([0],async function(){const v=await this.body;return ok ? v : null},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await (ok ? this : null)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await Promise.resolve(this)},new FormData()))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await this},Promise.resolve(new FormData())))',
      true,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await [this]},new FormData()))',
      false,
    ],
    [
      'await Promise.race(Array.from([0],async function(){return await this.other},{other:1,body:new FormData()}))',
      false,
    ],
    ['await Promise.race(Array.from([0],async ()=>await this,new FormData()))', false],
    [
      'await Promise.race(Array.from([0],async function(){return (await this).body},Promise.resolve({body:new FormData()})))',
      true,
    ],
    ['await Promise.race(Array.from([0],function(){return (0,this)},new FormData()))', true],
    [
      'await Promise.race(Array.from([0],function(){return this.body || null},{body:new FormData()}))',
      true,
    ],
    ['await Promise.race(Array.from([0],function(){return [this]},new FormData()))', false],
    ['await Promise.any(Array.from([0],function(){return {body:this}},new FormData()))', false],
    ['await Promise.race(Array.from([0],function(){return this ?? null},new FormData()))', true],
    [
      'await Promise.any(Array.from([0],function(){return choose ? this.body : null},{body:new FormData()}))',
      true,
    ],
    [
      'await Promise.any(Array.from([0],function(){const answer=choose ? this.body : null; return answer},{body:new FormData()}))',
      true,
    ],
    ['await Promise.race(Array.from([0],function(){return (this,0)},new FormData()))', false],
    ['await Promise.race(Array.from([0],function(){return this ? 1 : 2},new FormData()))', false],
    ['await Promise.race(Array.from([0],()=>this ?? null,new FormData()))', false],
    ['await Promise.race(Array.from([0],()=>new FormData(),...contexts))', true],
    ['await Promise.any(Array.from.call(Array,[0],()=>new FormData(),...contexts))', true],
    ['await Promise.race(Array.from([new FormData()],...argumentsForMapper))', true],
    ['await Promise.race(Array.from([0],function(){return this},...contexts))', true],
    ['await Promise.race(Array.from([0],()=>0,...contexts))', false],
    ['await Promise.race(Array.from([0],()=>this,...contexts))', false],
    ['await Promise.race(Array.from([0],function(){return this},0,...contexts))', false],
    ['await Promise.race(Array.from([0], function(){return this},new FormData()))', true],
    [
      'await Promise.any(Array.from.call(Array,[0],function(){return this.body},{body:new FormData()}))',
      true,
    ],
    ['await Promise.race(Array.from([0],()=>0,new FormData()))', false],
    ['await Promise.race(Array.from([0],()=>this,new FormData()))', false],
    [
      'await Promise.race(Array.from([0],function(){return this.other},{body:new FormData(),other:0}))',
      false,
    ],
    ['await Promise.race(Array.from([0],function(){return this},{},new FormData()))', false],
    ["await Promise.race([Promise.resolve('fixed',new FormData())])", false],
    ["await Promise.any([Promise.resolve.call(Promise,'fixed',new FormData())])", false],
    ["await Promise.race([Promise.resolve(new FormData(),'fixed')])", true],
    ["await Promise.race([Promise.resolve('fixed')])", false],
  ] as const)('consumes the actual settlement argument in %s', (code, possible) => {
    expect(inspect(code, (value) => possibleAwaitedFormData(value))).toBe(possible);
  });

  it.each([
    ['const saved=Promise.resolve(new FormData()); ({body:await saved})', true],
    [
      'const saved=Promise.resolve(new FormData()); const opts={body:await saved}; ({...opts})',
      true,
    ],
    ['const saved=Promise.resolve(new FormData()); ({other:await saved})', false],
    ["const saved=Promise.resolve(new FormData()); ({body:await saved, ...{body:'fixed'}})", false],
  ] as const)('visits the selected options body in %s', (code, possible) => {
    expect(
      inspect(code, (value) =>
        possibleAwaitedOptions(value, (answer) => answer.getText() === 'new FormData()'),
      ),
    ).toBe(possible);
  });

  it('reuses the global-holder scan across native awaits in the same file', () => {
    inspect('void globalThis; await new FormData()', (value, file) => {
      using scan = vi.spyOn(file, 'forEachChild');

      expect(awaitedFormData(value)).toBe(false);
      expect(scan.mock.calls.length).toBeGreaterThan(0);

      const count = scan.mock.calls.length;

      expect(awaitedFormData(value)).toBe(false);
      expect(scan).toHaveBeenCalledTimes(count);
    });
  });

  it.each([
    [2045, false],
    [2046, false],
    [2047, true],
  ] as const)(
    'counts %s arguments after the callback when bounding projections',
    (count, tooMany) => {
      const values = Array.from({ length: count }, () => '0').join(',');

      expect(
        inspect(
          `Promise.try((x)=>x,${values})`,
          (call) => isCallExpression(call) && tryProjectionOverflow(call),
        ),
      ).toBe(tooMany);
    },
  );
});

describe('native event and regular expression reads', () => {
  it.each([
    ["new Event('x').timeStamp=1", false],
    ["(new Event('x')['timeStamp'])=2", false],
    ["new Event('x').timeStamp+=1", true],
    ["new CustomEvent('x').timeStamp", true],
    ["const E=CustomEvent; new E('x')['timeStamp']", true],
    ["const E=CustomEvent.bind(null); new E('x').timeStamp", true],
    ["const E=Event.bind(null); new E('x').timeStamp", true],
    ['class CustomEvent{}; new CustomEvent().timeStamp', false],
    ["new CustomEvent('x').type", false],
  ] as const)('identifies clock reads in %s', (code, clock) => {
    expect(
      inspect(code, (value) =>
        eventClockRead(isBinaryExpression(value) ? unwrapped(value.left) : value),
      ),
    ).toBe(clock);
  });

  it.each([
    ['async function f(){}; f.call(null)', true],
    ['async function f(){}; f.call()', true],
    ['async function f(){}; f.apply(null,[])', true],
    ['async function f(){}; Reflect.apply(f,null,[])', true],
    ['async function f(){}; const g=f.bind(null); g()', true],
    ['async function* f(){}; f.call(null)', false],
    ['function f(){}; f.apply(null,[])', false],
    ['async function f(){}; f.call=()=>1; f.call(null)', false],
  ] as const)('recognizes a promised receiver from %s', (code, promise) => {
    expect(inspect(code, (call) => regexpPromiseReceiver(call))).toBe(promise);
  });

  it.each([
    ["const pattern=choose ? /a/ : /b/; pattern.compile('c')", 'pattern'],
    ["let pattern=/a/; pattern.compile('c')", 'pattern'],
    ["let pattern=/a/; pattern.compile=local; pattern.compile('c')", null],
    ["let pattern=/a/; if(flag) pattern.compile=local; pattern.compile('c')", null],
    ["let pattern=/a/; pattern.name='test'; pattern.compile('c')", 'pattern'],
    ["let pattern=local; pattern=/b/; pattern.compile('c')", 'pattern'],
    ["let pattern=/a/; pattern={compile(){return 1}}; pattern.compile('c')", undefined],
    ["const pattern=choose ? /a/ : {compile(){return 1}}; pattern.compile('c')", null],
    ["let pattern=/a/; if(flag) pattern=local; pattern.compile('c')", null],
    ["const pattern=choose ? {compile(){}} : {compile(){}}; pattern.compile('c')", undefined],
    ["unknown.compile('c')", null],
    ["function get(){return /a/}; const pattern=get(); pattern.compile('c')", null],
    ['const obj={compile(){return 1}}; obj.compile()', undefined],
    ["const pattern=/fixed/; pattern.compile('other')", 'pattern'],
    ['function inputs(xs){return [...xs,/target/,[]]} Reflect.apply(...inputs(args))', null],
    ['function inputs(xs){return [localMethod,...xs]} Reflect.apply(...inputs(args))', undefined],
    [
      'function inputs(){return [RegExp.prototype.compile,/target/,[]]} Reflect.apply(...inputs())',
      '/target/',
    ],
  ] as const)('selects the actual native compile receiver from %s', (code, receiver) => {
    expect(
      inspect(code, (call) => {
        if (!isCallExpression(call)) throw new Error('missing call');
        const value = regexpCompileReceiver(call);
        return value === null ? null : value?.getText();
      }),
    ).toBe(receiver);
  });

  it.each([
    ['const iter=new Set([item]).values(); iter.next=()=>({value:0}); iter.next().value', false],
    ['const set=new Set([item]); set.values=()=>local; set.values().next().value', false],
    [
      'const it=new Map([[0,item]]).values(); const copy=it; copy.next=()=>({value:0}); it.next().value',
      false,
    ],
    ['Set.prototype.values=()=>local; new Set([item]).values().next().value', false],
    ['Array.prototype.values=()=>local; [item].values().next().value', false],
    [
      'globalThis.Array.prototype[Symbol.iterator]=()=>local; [item][Symbol.iterator]().next().value',
      false,
    ],
    [
      "const proto=Array.prototype; Object.defineProperty(proto,'entries',{value:()=>local}); [item].entries().next().value[1]",
      false,
    ],
    ['Array.prototype.keys=()=>local; [item].values().next().value', true],
    ['Set.prototype.values=()=>local; [item].values().next().value', true],
    ['const Array=class {}; Array.prototype.values=()=>local; [item].values().next().value', true],
    ['[item][Symbol.iterator]().next().value', true],
    ['const it=new Set([item]).values(); it.next().value', true],
    ['let it=empty; it=new Set([item]).values(); it.next().value', true],
    ['let collection=empty; collection=new Set([item]); collection.values().next().value', true],
    [
      'const collection=new Set([item]); collection[Symbol.iterator]=()=>local; collection[Symbol.iterator]().next().value',
      false,
    ],
    ['const it=new Map([[0,item]]).values(); it.next().value', true],
    ['const it=new Set([item]).values(); const other={}; other.next=()=>0; it.next().value', true],
  ] as const)('uses the original iterator payload in %s', (code, contains) => {
    expect(
      inspect(code, (value) => {
        const selections = regexpIteratorSelections(value, []);
        return selections?.some((entry) => entry.value.getText() === 'item') === true;
      }),
    ).toBe(contains);
  });
});
