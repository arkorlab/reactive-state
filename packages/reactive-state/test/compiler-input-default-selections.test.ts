import {
  type CallExpression,
  isCallExpression,
  isConstructorDeclaration,
  isClassDeclaration,
  isExpressionStatement,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { metadataArguments, omittedArgument } from '../src/compiler/input-bindings.ts';
import { inputMetadata } from '../src/compiler/input-metadata.ts';

const FROZEN_REASON =
  "calls `Object.isFrozen()` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy";

const INNER = 'class Inner { constructor(value: unknown = []) { return value as Inner; } }';

const CASES = [
  {
    body: "class Box{constructor(label,items=[]){return items}}return Object.isFrozen(new Box(...[{label:'results'}.label] as const));",
    expected: undefined,
    id: 'constructor read review known own literal data in constructor spread',
  },
  {
    body: "class Box{constructor(label,items=[]){return items}}return Object.isFrozen(new Box(...[{label:'results'}['label']]));",
    expected: undefined,
    id: 'constructor read review known own computed literal data in constructor spread',
  },
  {
    body: 'class Box{constructor(label,items=[]){return items}}return Object.isFrozen(new Box(...[other.label]));',
    expected: FROZEN_REASON,
    id: 'constructor read review opaque selected getter stays conservative',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const enabled=true;const label=enabled?'on':'off';class Prep{constructor(x=(value=input,true),label){}}new Prep(enabled,label);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor read review constant argument previously used by a conditional',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const box={value:1}; const key=box.value;class Prep{constructor(x=(value=input,true),label){}}new Prep(box,key);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor read review earlier primitive property read stays defined',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return [...[input]]}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor read review an element of a fresh array copy can be opaque',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input;return 1}function prepare(){return [...[change()]]}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor read review a fresh array copy can still call a capturing writer',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return [...external]}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor read review a caller-provided iterator may run a writer',
  },
  {
    body: 'class Inner {constructor(_,second=[]){return second}}class Outer{constructor(value){return new Inner(...[{ get ready(){value=input;return true} }.ready,value])}}return Object.isFrozen(new Outer());',
    expected: FROZEN_REASON,
    id: 'constructor invocation arguments getter in a spread element before a later argument',
  },
  {
    body: 'class Inner {constructor(_,second=[]){return second}}class Outer{constructor(value){return new Inner(...[true,value])}}return Object.isFrozen(new Outer());',
    expected: undefined,
    id: 'constructor invocation arguments quiet spread elements before a later argument',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({ ready }={get ready(){value=input;return true}}){}}new Prep(undefined);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect explicit undefined chooses a getter default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({ ready }={get ready(){value=input;return true}}){}}new Prep();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect omission chooses the same getter default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({ ready }={get ready(){value=input;return true}}){}}new Prep({ready:1});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor binding effect supplied object skips a default getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({ ready }={ready:1,get other(){value=input;return true}}){}}new Prep(undefined);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor binding effect unused getter on a chosen default stays quiet',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const box={ready:1};delete box.ready;class Prep{constructor(...[{ready=(value=input,1)}]:object[]){}}new Prep(box);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect deleted nested rest member selects its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const box={ready:1};const same=box;delete same.ready;class Prep{constructor(...[{ready=(value=input,1)}]:object[]){}}new Prep(box);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect an aliased deletion selects the nested rest default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const box={ready:1};class Prep{constructor(...[{ready=(value=input,1)}]:object[]){}}new Prep(box);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor binding effect an unmodified rest member skips its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function prepare(){return {...{get ready(){value=input;return 1}}}}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect a helper copies a getter while assigning a fresh object',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return {...{ready:1}}}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'constructor binding effect a helper copies a quiet literal',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const items={*[Symbol.iterator](){value=input;yield 1}};function prepare(){return [...items]}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructor binding effect an array spread implicitly iterates an input',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{ ready }]:object[]){}}new Prep({get ready(){value=input;return 1}});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a packed nested object runs its selected getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{ ready }]:object[]){}}new Prep({ready:1,change(){value=input}});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a packed nested object ignores an unselected method',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function prepare(){const { ready }={ready:1,change(){value=input;}}}prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a helper can destructure data beside an uncalled method',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const tail=[undefined];class Prep{constructor(...[x=(value=input)]:unknown[]){}}new Prep(...tail);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a proven spread preserves its selected first rest default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const tail=[1];function seed(){tail[0]=undefined;return 0}class Prep{constructor(_,x=(value=input)){}}new Prep(seed(),...tail);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a preceding writer can alter a constructor spread',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[x=(value=input)]:object[]){}}new Prep();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed empty rest executes the first default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[x=(value=input)]:unknown[]){}}new Prep(1);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed supplied rest slot skips its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[x=(value=input)]:unknown[]){}}new Prep(undefined);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed explicit undefined selects its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(_head:unknown,...[,x=(value=input)]:unknown[]){}}new Prep(0,1,2);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed later rest entry selects the right argument',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(_head:unknown,...[,x=(value=input)]:unknown[]){}}new Prep(0,1);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed later missing rest entry executes its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{x=(value=input)}]:object[]){}}new Prep({x:2});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed nested rest entry reads its own field',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[{x=(value=input)}]:object[]){}}new Prep({});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed nested rest entry can run its default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function seed(){return 0};const tail=[2];class Prep{constructor(x=(value=input),y?:number,...z:number[]){}}new Prep(1,seed(),...tail);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed fixed argument before reordered spread preserves its value',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(...[x=(value=input)]:unknown[]){}}new Prep(...items);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed uncertain rest tail retains its selected default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const { ready }={ready:true,onReady(){value=input}};return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed uncalled sibling method in direct destructuring',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({ ready }){}}new Prep({ready:true,onReady(){value=input}});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed uncalled method in constructor pattern',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){let ready;({ ready }={ready:true,onReady(){value=input}});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed unused method in assignment pattern',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const { ready }={ready:true,get other(){value=input;return 0}};return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed an unselected getter is unused',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const {ready,...fields}={ready:true,get other(){value=input;return 0}};return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed an included rest getter executes',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const { ready }={get ready(){value=input;return 1},quiet(){}};return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed selected getter still executes',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return -1}prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed quiet negative arithmetic helper',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return \`score \${2}\`}prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'packed quiet computed literal in a template',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input}function prepare(){return +item}prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'packed opaque coercion still executes a method',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const item={get ready(){value=input;return 1}};class Prep{constructor({ ready }){}}new Prep(item);return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a nested constructor parameter can read a capturing getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const box={get ready(){value=input;return 1}};function prepare(){const { ready }=box}prepare();return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a called helper can execute a destructuring getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input};class Prep{constructor({x=change()}={}){}}new Prep({x:1});return new Inner(value);}}return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a constructor supplied plain data skips its unused default writer',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function choose(){ value=input;return ()=>{} } class Prep { @choose() ready=true }return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a field decorator factory assigns before construction',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input} class Prep { @change ready=true }return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a bare field decorator assigns before construction',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input} class Prep { @change method(){} }return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a method decorator runs before the nested class is used',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input} function quiet(){} class Prep { @quiet ready=true }return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a read of a known quiet decorator preserves omission',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function choose(){return ()=>{value=input}}class Prep { @choose() ready=true }return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a decorator factory can return an assigning decorator',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input;return "ready"} class Prep{[change()]=0}return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a computed class name still runs during definition',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(x=(value=input)) {}} new Prep();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'an omitted nested constructor default writes the parameter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(x=(value=input)) {}} new Prep(undefined);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'explicit undefined selects the nested constructor default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(x=(value=input)) {}} value=[];new Prep();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'an initialized outer parameter loses its assignment through the default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(x=(value=input)) {}} new Prep(1);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a supplied argument skips the nested constructor default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor(x=(value=input)) {}} new Prep(maybe);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'an unknown argument may select the nested constructor default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input} class Prep{constructor(x=change()) {}} new Prep();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a constructor default can invoke the capturing helper',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({x=(value=input)}={}) {}} new Prep({});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'a nested constructor binding default rebinds the outer parameter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){class Prep{constructor({x=(value=input)}={}) {}} new Prep({x:1});return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'an initialized binding entry skips its constructor default',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const item={get ready(){value=input;return 1}};const { ready }=item;return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'object destructuring can invoke a capturing getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const item={get ready(){value=input;return 1}};let ready;({ ready }=item);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'assignment destructuring can invoke a capturing getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const item={get ready(){value=input;return 1}};const {ready:done}=item;return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'renamed destructuring can invoke a capturing getter',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){const item={*[Symbol.iterator](){value=input;yield 1}};const [ready]=item;return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'array destructuring can execute a captured writer',
  },
  {
    body: `${INNER} class Outer{constructor(value?:object){function change(){value=input};const { title }={title:1};return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'a data-only destructuring preserves the omitted argument',
  },
  {
    body: `${INNER} class Outer {constructor(value?:object){class Preparation {saved=(value=input);constructor(){}}value=[];new Preparation();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'constructs the nested class with a writing field',
  },
  {
    body: `${INNER} class Outer {constructor(value?:object){function change(){value=input}change\`ready\`;return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'reads input from a tagged helper',
  },
  {
    body: `${INNER} class Outer {constructor(value?:object){const item={get ready(){value=input;return 1}};item.ready;return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'reads input from an accessor',
  },
  {
    body: `${INNER} class Outer {constructor(value?:object){class Preparation{constructor(){}} class Other{saved=(value=input)}value=[];new Preparation();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'starts a quiet local class while another field can rebind',
  },
  {
    body: `${INNER} class Outer {constructor(value?:object){class Preparation {saved=(value=input)}value=[];return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'keeps a deferred field initializer unread',
  },
  {
    body: `${INNER} function prepare(){return 1} class Outer {constructor(value?:object){prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'quiet helper before forwarding omission',
  },
  {
    body: `${INNER}  class Outer {constructor(value?:object){function prepare(value){value=input} prepare(0);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'quiet local helper with shadowing',
  },
  {
    body: `${INNER} function prepare(){return 1} class Outer {constructor(value?:object){value=input;prepare();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'unconditional assignment followed by quiet helper',
  },
  {
    body: `${INNER}  class Outer {constructor(value?:object){function change(){value=input}change();return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'capturing local helper writes a forwarded parameter',
  },
  {
    body: `${INNER}  class Outer {constructor(value?:object){const change=()=>{value=input};external(change);return new Inner(value);}} return Object.isFrozen(new Outer());`,
    expected: FROZEN_REASON,
    id: 'unread callback can run a captured rebind',
  },
  {
    body: `${INNER} function prepare(){return 1} class Outer {constructor(value?:object){prepare();return new Inner(value);function change(){value=input}}} return Object.isFrozen(new Outer());`,
    expected: undefined,
    id: 'capturing assignment after using the forwarded value',
  },
  {
    body: `${INNER} function prepare(){return 1} class Outer {constructor(value?:object){prepare();return new Inner(value);}} return Object.isFrozen(new Outer(input));`,
    expected: FROZEN_REASON,
    id: 'supplied reactive argument through quiet helper',
  },
  {
    body: `${INNER} function prepare(){return 1} class Outer {constructor(value?:object){prepare();return new Inner(value);}} return Object.isFrozen(new Outer([]));`,
    expected: undefined,
    id: 'fresh supplied argument through quiet helper',
  },
  {
    body: 'class Box { constructor(x = (input.n = 1)) {} } return Object.isFrozen(new Box(maybe));',
    expected: FROZEN_REASON,
    id: 'unknown-top-level-default',
  },
  {
    body: 'function pick(): number | undefined { return undefined; } class Box { constructor(x = (input.n = 1)) {} } return Object.isFrozen(new Box(pick()));',
    expected: FROZEN_REASON,
    id: 'call-top-level-default',
  },
  {
    body: 'class Box { constructor(x: { n: number } = input) { return x; } } return Object.isFrozen(new Box(kept));',
    expected: FROZEN_REASON,
    id: 'unknown-top-level-return-input',
  },
  {
    body: 'class Box { constructor({ x = (input.n = 1) }: { x?: number }) {} } return Object.isFrozen(new Box({ x: maybe }));',
    expected: FROZEN_REASON,
    id: 'unknown-property-default',
  },
  {
    body: 'class Box { constructor({ x = input }: { x?: { n: number } }) { return x; } } return Object.isFrozen(new Box({ x: kept }));',
    expected: FROZEN_REASON,
    id: 'unknown-property-return-input',
  },
  {
    body: 'class Box { constructor(...[x = (input.n = 1)]: number[]) {} } return Object.isFrozen(new Box());',
    expected: FROZEN_REASON,
    id: 'empty-rest-array-pattern-default',
  },
  {
    body: 'class Box { constructor(...[x = (input.n = 1)]: Array<number | undefined>) {} } return Object.isFrozen(new Box(maybe));',
    expected: FROZEN_REASON,
    id: 'unknown-rest-array-pattern-default',
  },
  {
    body: 'class Box { constructor(...[, second = (input.n = 1)]: number[]) {} } return Object.isFrozen(new Box(0));',
    expected: FROZEN_REASON,
    id: 'nested-rest-tail-pattern-default',
  },
  {
    body: 'function tag([, second = String((input.n = 1))]: readonly string[]) { return second; } class Box { constructor() { tag`only-one`; } } return Object.isFrozen(new Box());',
    expected: FROZEN_REASON,
    id: 'tag-second-string-default',
  },
  {
    body: 'function tag({ raw: [, second = String((input.n = 1))] }: TemplateStringsArray) { return second; } class Box { constructor() { tag`only-one`; } } return Object.isFrozen(new Box());',
    expected: FROZEN_REASON,
    id: 'tag-raw-second-default',
  },
  {
    body: 'function tag(...[, second = (input.n = 1)]: unknown[]) { return second; } class Box { constructor() { tag`only-one`; } } return Object.isFrozen(new Box());',
    expected: FROZEN_REASON,
    id: 'tag-rest-second-default',
  },
  {
    body: 'class Box { constructor(x = (input.n = 1)) {} } return Object.isFrozen(new Box(0));',
    expected: undefined,
    id: 'defined-top-level-argument',
  },
  {
    body: 'class Box { constructor(x: number | null = (input.n = 1)) {} } return Object.isFrozen(new Box(null));',
    expected: undefined,
    id: 'null-top-level-argument',
  },
  {
    body: 'class Box { constructor(...[x = (input.n = 1)]: number[]) {} } return Object.isFrozen(new Box(0));',
    expected: undefined,
    id: 'defined-rest-array-pattern-argument',
  },
  {
    body: 'class Inner { constructor(value: unknown = input) { return value as Inner; } } class Outer { constructor(...values: unknown[]) { const passed = values; return new Inner(passed); } } return Object.isFrozen(new Outer(input));',
    expected: undefined,
    id: 'rest-array-passed-to-default-parameter',
  },
  {
    body: 'function tag([head = String((input.n = 1))]: readonly string[]) { return head; } class Box { constructor() { tag`present`; } } return Object.isFrozen(new Box());',
    expected: undefined,
    id: 'tag-present-first-string-default',
  },
  {
    body: `function tag([, second = String((input.n = 1))]: readonly string[], _sub: number) { return second; } class Box { constructor() { tag\`a\${0}b\`; } } return Object.isFrozen(new Box());`,
    expected: undefined,
    id: 'tag-present-second-string-with-substitution',
  },
  {
    body: 'function tag({ raw = [(input.n = 1)] as never }: TemplateStringsArray) { return raw.length; } class Box { constructor() { tag`present`; } } return Object.isFrozen(new Box());',
    expected: undefined,
    id: 'tag-present-raw-default',
  },
] as const;

describe('metadata parameter and pattern default selections', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** Reads `inputMetadata` on the `Object.isFrozen(...)` call in `body`. */
  function metadataOf(body: string): string | undefined {
    using parsed = api.createSourceFile(
      'input-default-selections.ts',
      `declare const kept: { n: number } | undefined;\nexport function check(input: { n: number }, maybe?: number): boolean { ${body} }\n`,
    );
    let target: CallExpression | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (
        isCallExpression(at) &&
        isPropertyAccessExpression(at.expression) &&
        isIdentifier(at.expression.expression) &&
        at.expression.expression.text === 'Object' &&
        at.expression.name.text === 'isFrozen'
      ) {
        target = at;
      }
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    if (target === undefined) {
      throw new Error(`No Object.isFrozen call found in ${body}.`);
    }
    return inputMetadata(target);
  }

  it.each([
    [
      "async function lookup(){await {get then(){value={label:'chosen'};return undefined}}}lookup()",
      false,
    ],
    [
      "async function lookup(){return {get then(){value={label:'chosen'};return undefined}}}lookup()",
      false,
    ],
    [
      "const lookup=async()=>({get then(){value={label:'chosen'};return undefined}});lookup()",
      false,
    ],
    [
      "const lookup={async find(){const item={get then(){value={label:'chosen'};return undefined}};return item}};lookup.find()",
      false,
    ],
    ["async function lookup(){await {then(){value={label:'chosen'}}}}lookup()", true],
    [
      "function lookup(){return {get then(){value={label:'chosen'};return undefined}}}lookup()",
      true,
    ],
    ["async function lookup(){await {get label(){value={label:'chosen'};return 0}}}lookup()", true],
    ["function unused(){value={label:'chosen'}}async function lookup(){await 1}lookup()", true],
    ["async function lookup(){await {get then(){value={label:'chosen'};return undefined}}}", true],
    [
      "const props={get tone(){value={label:'chosen'};return 'blue'}};const view=<Panel {...props}/>;",
      false,
    ],
    [
      "function unused(){value={label:'chosen'}};const props={tone:'blue'};const view=<Panel {...props}/>;",
      true,
    ],
    [
      "const props={get tone(){value={label:'chosen'};return 'blue'}};const view=<Panel tone='blue'/>;",
      true,
    ],
    [
      "const key={toString(){value={label:'chosen'};return 'x'}};class Read{constructor({[key]:item}){}}new Read({x:1})",
      false,
    ],
    [
      "function unused(){value={label:'chosen'}};const key='x';class Read{constructor({[key]:item}){}}new Read({x:1})",
      true,
    ],
    ["const key={toString(){value={label:'chosen'};return 'x'}};class Read{[key]=0}", false],
    ["function unused(){value={label:'chosen'}};const key='x';class Read{[key]=0}", true],
    [
      `const parts=[''];parts[0]={toString(){value={label:'chosen'};return 'x'}};void \`\${parts}\``,
      false,
    ],
    [
      `const key={valueOf(){value={label:'chosen'};return 1}};function tag(text,item){return 0};tag\`\${key}\``,
      true,
    ],
    [`const key={valueOf(){value={label:'chosen'};return 1}};void \`\${key}\``, false],
    ["function change(){value={label:'chosen'}};void({} instanceof Date)", true],
    ["function unused(){value={label:'chosen'}};void((1+2)*3)", true],
    ["const n=1+2;function unused(){value={label:'chosen'}};void(n*3)", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void((item+2)*3)", false],
    ["function unused(){value={label:'chosen'}};void((1<2)+3)", true],
    ["let count={valueOf(){value={label:'chosen'};return 1}};count++", false],
    ["let count=2;function change(){value={label:'chosen'}};count--", true],
    [
      "const labels={*[Symbol.iterator](){value={label:'chosen'};yield 1}};for(const label of labels){}",
      false,
    ],
    ["function change(){value={label:'chosen'}};for(const label of [1,2]){}", true],
    ["function change(){value={label:'chosen'}};for(const label of 'ab'){}", true],
    ["const labels={*[Symbol.iterator](){value={label:'chosen'};yield 1}};void labels", true],
    ["const type={[Symbol.hasInstance](){value={label:'chosen'};return true}};void type", true],
    ["const key={toString(){value={label:'chosen'};return 'x'}};void(key in {})", false],
    ["function change(){value={label:'chosen'}};void('x' in {})", true],
    [
      "const type={[Symbol.hasInstance](){value={label:'chosen'};return true}};void({} instanceof type)",
      false,
    ],
    ["const key={toString(){value={label:'chosen'};return 'x'}};const box={[key]:1}", false],
    ["function change(){value={label:'chosen'}};const box={['x']:1}", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item+1)", false],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (2-item)", false],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item<2)", false],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item|1)", false],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item==2)", false],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item===2)", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item==null)", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (item||1)", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (1+2)", true],
    ["const item={valueOf(){value={label:'chosen'};return 1}};void (({label:1})+1)", true],
    [
      "function key(){value={label:'chosen'};return 'ready'} class Prep{constructor({[key()]:saved}){}}new Prep({})",
      false,
    ],
    [
      "function key(){return 'ready'} function change(){value={label:'chosen'}} class Prep{constructor({[key()]:saved}){}}new Prep({})",
      true,
    ],
    [
      "function key(){value={label:'chosen'};return 'ready'} class Prep{constructor(...[{[key()]:saved}]){}}new Prep({})",
      false,
    ],
    [
      'function seed(){return 0};const tail=[2];class Prep{constructor(x=(value=input),y?:number,...z:number[]){}}new Prep(1,seed(),...tail)',
      true,
    ],
    ['new Preparation()', true],
    ['external()', true],
    ['function change(){value = input}; change`prepare`', false],
    ['const item={get ready(){value=input;return true}}; item.ready', false],
    ["const item={get ready(){value=input;return true}}; item['ready']", false],
    ['const item={valueOf(){value=input;return 1}}; +item', false],
    ['const item={get ready(){return true}}; item.ready', true],
    ['function prepare(){}; prepare`ready`', true],
    ['function change(){value=input}; function prepare(){}; prepare`ready`', true],
    ['class Worker { a=(value=input); constructor(){} } value=[]; new Worker()', false],
    ['class Worker { a=(value=input); constructor(){} } value=undefined', true],
    ['class Worker { a=(value=input); constructor(){} } value=undefined;new Preparation()', true],
  ] as const)('tracks the omitted binding across %s', (before, expected) => {
    using parsed = api.createSourceFile(
      before.includes('<Panel') ? 'forwarding.tsx' : 'forwarding.ts',
      `class Preparation {} class Outer { constructor(value?: object) { ${before}; consume(value); } }`,
    );
    const outer = parsed.sourceFile.statements.at(-1);
    assert(outer !== undefined && isClassDeclaration(outer));
    const constructor = outer.members[0];
    assert(constructor !== undefined && isConstructorDeclaration(constructor));
    const forwarded = constructor.body?.statements.at(-1);
    assert(
      forwarded !== undefined &&
        isExpressionStatement(forwarded) &&
        isCallExpression(forwarded.expression),
    );
    const bindings = metadataArguments(constructor, [], new Map());

    expect(omittedArgument(forwarded.expression.arguments[0], bindings)).toBe(expected);
  });

  it.each(CASES)('$id', ({ body, expected }) => {
    expect(metadataOf(body)).toBe(expected);
  });
});
