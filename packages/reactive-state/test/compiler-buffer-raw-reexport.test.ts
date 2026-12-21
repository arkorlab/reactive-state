import { stripTypeScriptTypes } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * Why the board is the request's for a row's set-up alone. A reader that reaches `SharedArrayBuffer`
 * or `Buffer` reads an input nothing tracks, so no module of the board's can install the bytes a row
 * is about: the store does, as it loads, and the store is a module only the API route imports. What
 * such a module writes as it loads into what the board reads keeps the board's document from being
 * shared, whatever a call does after. A row asks what a call writes: where none writes, this is all
 * the compile says of the board (`callOf`).
 */
const SET_UP =
  'reads `box` of `viewer-box.ts`, which `viewer-store.ts`, a module this route does not import, writes as it loads: write the value where `box` is declared, or import that module where it is read';

/** What every reason says that is of a write a module makes as it loads. */
const AS_IT_LOADS = 'writes as it loads';

/**
 * What the compile says of a row's call, by how it judges the board. `quiet`, where the board's
 * document is shared, or is the request's for the store's set-up alone (`SET_UP`): a write made as
 * a module loads is said last, where nothing else keeps a route's document from being shared, so
 * such a board is shared but for the set-up. `writes`, where the board is the request's for any
 * other reason. `unjudged`, where there is no board, or its reason is another write made as a
 * module loads: one no row sets up, which says of the call only that the compile found no write.
 */
function callOf(board: RouteRegistration | undefined): 'quiet' | 'unjudged' | 'writes' {
  if (board === undefined) {
    return 'unjudged';
  }
  if (board.shared || board.private === SET_UP) {
    return 'quiet';
  }
  return board.private?.includes(AS_IT_LOADS) === true ? 'unjudged' : 'writes';
}

/**
 * A reader that reaches `SharedArrayBuffer` reads an untracked global, so the store installs one at
 * startup; its structured clone is a new object over the same bytes.
 */
const INSTALLED = {
  holder: 'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:new Uint8Array(8)};',
  startup: 'box.raw=new SharedArrayBuffer(8);',
} as const;

/** The installed views read the same shared bytes; a view's structured clone keeps them too. */
const VIEWED = {
  holder:
    'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>,view:new DataView(new ArrayBuffer(8)) as DataView<ArrayBufferLike>};',
  startup:
    'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);box.view=new DataView(box.raw);',
} as const;

/** Both installed members lead back to the holder: a branching alias cycle selects any path. */
const CYCLIC = {
  holder:
    'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:new Uint8Array(8),a:undefined as unknown,b:undefined as unknown};',
  startup: 'box.raw=new SharedArrayBuffer(8);box.a=box;box.b=box;',
} as const;

/** A Buffer installed over the shared bytes, which only the holder's declared type shows. */
const BUFFERED = {
  holder:
    'const box:{raw:ArrayBufferLike;bytes:Buffer|null;sink:{write(text:string):void}}={raw:new ArrayBuffer(8),bytes:null,sink:{write(_text:string){}}};',
  startup:
    'box.raw=new SharedArrayBuffer(8);new Uint8Array(box.raw)[1]=77;box.bytes=Buffer.from(box.raw);',
} as const;

/** The same installed Buffer, declared by an assertion on the field's initializer instead. */
const ASSERTED = {
  holder: 'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:null as Buffer|null};',
  startup: 'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);',
} as const;

/** The store installs a Buffer over the shared bytes into whatever field the holder types. */
const INSTALL = 'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);';

/** `node:buffer`'s `Buffer` under another name, which no global path reads. */
const NODE_BUFFER = "import { Buffer as NodeBuffer } from 'node:buffer';";

/** The native run is an ES module, so it makes the CommonJS `require` the store calls. */
const REQUIRE =
  'import {createRequire} from "node:module";const require=createRequire(import.meta.url);';

/** A field declared a typed array, which only what the store installs makes a Buffer. */
const PLAIN_FIELD =
  'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};';

/** A field typed by a Buffer writer it calls, which only the install shows a Buffer. */
const SINK_FIELD =
  'const box:{raw:ArrayBufferLike;bytes:{writeUInt8(value:number,offset:number):number}|null}={raw:new ArrayBuffer(8),bytes:null};';

/** A field typed by the `write` it calls, which a Buffer has and a stream's writer has too. */
const WRITE_FIELD =
  'const box:{raw:ArrayBufferLike;bytes:{write(text:string):unknown}|null}={raw:new ArrayBuffer(8),bytes:null};';

/** A list field beside the shared bytes, which only arrays fill. */
const LIST_FIELD =
  'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,list:[3,1,2] as number[]};';

/** A helper that installs what it is given into the holder it is handed. */
const SET =
  'function set(h:{bytes:Uint8Array<ArrayBufferLike>},v:Uint8Array<ArrayBufferLike>){h.bytes=v;}';

/** Fields a store fills in only later: a typed array and a DataView over the shared bytes. */
const NULL_VIEWS =
  'const box={raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:null as Uint8Array<ArrayBufferLike>|null,view:null as DataView<ArrayBufferLike>|null};';

/** A field typed by whatever `Buffer` the holder module names. */
const SHADOWED =
  'const box:{raw:ArrayBufferLike;bytes:Buffer|null}={raw:new ArrayBuffer(8),bytes:null};';

/** The holder's type is written in another module, which alone shows the installed Buffer. */
const TYPED = {
  files: { 'viewer-types.ts': 'export interface Holder{raw:ArrayBufferLike;bytes:Buffer|null}' },
  declarations: "import type { Holder } from '@/viewer-types';",
  holder: 'const box:Holder={raw:new ArrayBuffer(8),bytes:null};',
  startup: INSTALL,
} as const;

/** A class instance holds the installed Buffer, which its field's written type declares. */
const KEEPER = {
  declarations:
    "class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Buffer|null=null;sink={write(_text:string){}};save(){this.bytes!.write('M')}}",
  holder: 'const box=new Keeper();',
  startup: INSTALL,
} as const;

/** Twelve methods that each call every one of them on `this`, which no run of them reaches. */
const MUTUAL_METHODS = Array.from({ length: 12 }, (_method, at) => {
  const calls = Array.from({ length: 12 }, (_call, other) => `this.m${String(other)}.call(this);`);
  return `m${String(at)}(){if(this.depth<0){${calls.join('')}}}`;
}).join('');

/** What the holder module declares and installs, what the store calls on it, and what it writes. */
interface Case {
  readonly name: string;
  /** Other modules the app holds, by their path under its source. */
  readonly files?: Readonly<Record<string, string>>;
  /** What the holder module declares ahead of its holder. */
  readonly declarations?: string;
  readonly holder: string;
  /** What the store imports. */
  readonly imports?: string;
  /** What the store runs as it loads. */
  readonly startup?: string;
  /** What the native run imports, where it is not what the store imports. */
  readonly native?: string;
  /** Whether the native run awaits the call. */
  readonly awaits?: true;
  readonly call: string;
  readonly shared: boolean;
  readonly changed: boolean;
  /** How many milliseconds the compile may take. */
  readonly within?: number;
}

const CASES: readonly Case[] = [
  {
    name: 'raw-cross-alias',
    holder: 'function box() {} box.raw=new ArrayBuffer(8);box.bytes=new Uint8Array(8);',
    call: 'new Uint8Array(aliasBox.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'raw-literal-holder',
    holder: 'const box={raw:new ArrayBuffer(8),bytes:new Uint8Array(8)};',
    call: 'new Uint8Array(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-slot',
    ...INSTALLED,
    call: 'new Uint8Array(structuredClone(box.raw))[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-const',
    ...INSTALLED,
    call: 'const copy=structuredClone(box.raw);new Uint8Array(copy).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-nested',
    ...INSTALLED,
    call: 'new Uint8Array(structuredClone(structuredClone(aliasBox.raw))).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-dataview',
    ...INSTALLED,
    call: 'new DataView(structuredClone(box.raw)).setUint8(0,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-options',
    ...INSTALLED,
    call: 'new Uint8Array(structuredClone(box.raw,{transfer:[]})).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-clone-callee-alias',
    ...INSTALLED,
    call: 'const clone=globalThis.structuredClone;new Uint8Array(clone(box.raw)).fill(77)',
    shared: false,
    changed: true,
  },
  // A plain initializer cannot exclude a SharedArrayBuffer another module installs at startup.
  {
    name: 'plain-clone-conservative',
    holder: 'const box={raw:new ArrayBuffer(8),bytes:new Uint8Array(8)};',
    call: 'new Uint8Array(structuredClone(box.raw)).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'shared-member-slot',
    ...INSTALLED,
    call: 'new Uint8Array(structuredClone(box).raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-member-const',
    ...INSTALLED,
    call: 'const copy=structuredClone(box);new Uint8Array(copy.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-member-destructured',
    ...INSTALLED,
    call: 'const {raw}=structuredClone(box);new Uint8Array(raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-member-dataview',
    ...INSTALLED,
    call: 'new DataView(structuredClone(aliasBox).raw).setUint8(0,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-member-nested',
    ...INSTALLED,
    call: "new Uint8Array(structuredClone(structuredClone(box))['raw']).fill(77)",
    shared: false,
    changed: true,
  },
  {
    name: 'plain-member-conservative',
    holder: 'const box={raw:new ArrayBuffer(8),bytes:new Uint8Array(8)};',
    call: 'new Uint8Array(structuredClone(box).raw).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'shared-view-slot',
    ...VIEWED,
    call: 'structuredClone(box.bytes)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-fill',
    ...VIEWED,
    call: 'structuredClone(box.bytes).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-set',
    ...VIEWED,
    call: 'structuredClone(aliasBox.bytes).set([77])',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-const',
    ...VIEWED,
    call: 'const copy=structuredClone(box.bytes);copy[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-member',
    ...VIEWED,
    call: 'structuredClone(box).bytes[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-destructured',
    ...VIEWED,
    call: 'const {bytes}=structuredClone(box);bytes.fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-view-buffer',
    ...VIEWED,
    call: 'new Uint8Array(structuredClone(box.bytes).buffer).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'shared-dataview-set',
    ...VIEWED,
    call: 'structuredClone(box.view).setUint8(0,77)',
    shared: false,
    changed: true,
  },
  // A view over a plain buffer copies, but its field may hold a SharedArrayBuffer view later.
  {
    name: 'plain-view-conservative',
    holder:
      'const box={raw:new ArrayBuffer(8),bytes:new Uint8Array(8)};box.bytes=new Uint8Array(box.raw);',
    call: 'structuredClone(box.bytes).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'cyclic-cursor-clone',
    ...CYCLIC,
    call: 'let cursor=box;cursor=(cursor.a ?? cursor.b) as typeof box;new Uint8Array(structuredClone(cursor).raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'cyclic-copy-member',
    ...CYCLIC,
    call: 'let copy=structuredClone(box);copy=(copy.a ?? copy.b) as typeof box;new Uint8Array(copy.raw).fill(77)',
    shared: false,
    changed: true,
  },
  // Node's `Buffer.from` of an ArrayBuffer or SharedArrayBuffer views that memory; other inputs copy.
  {
    name: 'buffer-from-slot',
    ...INSTALLED,
    call: 'Buffer.from(box.raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-plain',
    holder: 'const box={raw:new ArrayBuffer(8),bytes:new Uint8Array(8)};',
    call: 'Buffer.from(box.raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-subarray',
    ...INSTALLED,
    call: 'Buffer.from(box.raw).subarray(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-slice',
    ...INSTALLED,
    call: 'Buffer.from(box.raw).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-write',
    ...INSTALLED,
    call: "Buffer.from(box.raw).write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-fill',
    ...INSTALLED,
    call: 'Buffer.from(aliasBox.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-into',
    ...INSTALLED,
    call: "Buffer.from('M').copy(Buffer.from(box.raw))",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-node-import',
    ...INSTALLED,
    imports: "import { Buffer as NodeBuffer } from 'node:buffer';",
    call: 'NodeBuffer.from(box.raw).writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-global-this',
    ...INSTALLED,
    call: 'globalThis.Buffer.from(box.raw).writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-new-deprecated',
    ...INSTALLED,
    call: 'new Buffer(box.raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-write',
    ...BUFFERED,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-write-uint8',
    ...BUFFERED,
    call: 'box.bytes!.writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-swap16',
    ...BUFFERED,
    call: 'box.bytes!.swap16()',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-copy-into',
    ...BUFFERED,
    call: "Buffer.from('M').copy(box.bytes!)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-borrowed-fill',
    ...BUFFERED,
    call: 'Buffer.prototype.fill.call(box.bytes!,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-asserted-alias',
    ...ASSERTED,
    call: 'const bytes=box.bytes!;bytes.writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-borrowed-write',
    ...INSTALLED,
    call: "Buffer.prototype.write.call(Buffer.from(box.raw),'M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-borrowed-fill',
    ...INSTALLED,
    call: 'Buffer.prototype.fill.call(Buffer.from(box.raw),77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-borrowed-slice',
    ...INSTALLED,
    call: 'Buffer.prototype.slice.call(Buffer.from(box.raw),0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-borrowed-from',
    ...INSTALLED,
    call: 'const from:(data:ArrayBufferLike)=>Buffer=Buffer.from;from.call(Buffer,box.raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-imported-interface',
    ...TYPED,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-reexported-alias',
    ...TYPED,
    files: {
      'viewer-shapes.ts': 'export type Holder={raw:ArrayBufferLike;bytes:Buffer|null};',
      'viewer-types.ts': "export type { Holder } from '@/viewer-shapes';",
    },
    call: 'box.bytes!.writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-imported-field-alias',
    files: { 'viewer-types.ts': 'export type Bytes=Buffer;' },
    declarations: "import type { Bytes } from '@/viewer-types';",
    holder: 'const box:{raw:ArrayBufferLike;bytes:Bytes|null}={raw:new ArrayBuffer(8),bytes:null};',
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-class-field',
    ...KEEPER,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-class-field-asserted',
    ...KEEPER,
    declarations: 'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes=null as Buffer|null;}',
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-class-method-write',
    ...KEEPER,
    call: 'box.save()',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-node-type-alias',
    declarations: "import type { Buffer as NodeBuffer } from 'node:buffer';",
    holder:
      'const box:{raw:ArrayBufferLike;bytes:NodeBuffer|null}={raw:new ArrayBuffer(8),bytes:null};',
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-node-type-namespace',
    declarations: "import type * as nodeBuffer from 'node:buffer';",
    holder:
      'const box:{raw:ArrayBufferLike;bytes:nodeBuffer.Buffer|null}={raw:new ArrayBuffer(8),bytes:null};',
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-view-buffer',
    ...INSTALLED,
    call: 'const view=Buffer.from(box.raw);new Uint8Array(view.buffer).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-view-buffer-offset',
    ...INSTALLED,
    call: 'const view=Buffer.from(box.raw);new Uint8Array(view.buffer,view.byteOffset,view.length)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-view-buffer-dataview',
    ...INSTALLED,
    call: 'new DataView(Buffer.from(box.raw).buffer).setUint8(0,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-buffer',
    ...BUFFERED,
    call: 'new Uint8Array(box.bytes!.buffer).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-value-of-arrow',
    ...INSTALLED,
    call: 'Buffer.from({valueOf:()=>box.raw})[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-value-of-method',
    ...INSTALLED,
    call: 'Buffer.from({valueOf(){return box.raw}})[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-value-of-class',
    ...INSTALLED,
    call: 'class Wrapped{valueOf(){return box.raw}};Buffer.from(new Wrapped())[0]=77',
    shared: false,
    changed: true,
  },
  // An instance converts by its own `valueOf`, or a base's, never by the class's static one.
  {
    name: 'buffer-value-of-base',
    ...INSTALLED,
    call: 'class Base{valueOf(){return box.raw}}class Wrapped extends Base{};Buffer.from(new Wrapped())[0]=77',
    shared: false,
    changed: true,
  },
  // Node views an ArrayBuffer, a subclass's too, before it reads `valueOf`.
  // Node throws unless `Symbol.toPrimitive` answers text, which `Buffer.from` copies.
  // `any` and a structural type show no Buffer, but what the store installs in the field is one.
  {
    name: 'buffer-held-any',
    holder: 'const box:{raw:ArrayBufferLike;bytes:any}={raw:new ArrayBuffer(8),bytes:null};',
    startup: INSTALL,
    call: "box.bytes.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-structural',
    holder:
      'const box:{raw:ArrayBufferLike;bytes:{write(text:string):number}|null}={raw:new ArrayBuffer(8),bytes:null};',
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  // Borrowed calls of the `Buffer` that `node:buffer`, `buffer` or `require` gives.
  {
    name: 'buffer-import-from-call',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: 'const from:(data:ArrayBufferLike)=>Buffer=NodeBuffer.from;from.call(NodeBuffer,box.raw)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-from-apply',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: 'const from:(data:ArrayBufferLike)=>Buffer=NodeBuffer.from;from.apply(NodeBuffer,[box.raw])[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-proto-write',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: "NodeBuffer.prototype.write.call(NodeBuffer.from(box.raw),'M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-proto-apply',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: 'NodeBuffer.prototype.fill.apply(NodeBuffer.from(box.raw),[77])',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-reflect-fill',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: 'Reflect.apply(NodeBuffer.prototype.fill,NodeBuffer.from(box.raw),[77])',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-proto-slice',
    ...INSTALLED,
    imports: NODE_BUFFER,
    call: 'NodeBuffer.prototype.slice.call(NodeBuffer.from(box.raw),0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-namespace-proto-write',
    ...INSTALLED,
    imports: "import * as nodeBuffer from 'node:buffer';",
    call: "nodeBuffer.Buffer.prototype.write.call(nodeBuffer.Buffer.from(box.raw),'M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-module-proto-fill',
    ...INSTALLED,
    imports: "import { Buffer as B } from 'buffer';",
    call: 'B.prototype.fill.call(B.from(box.raw),77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-held-import-write',
    ...BUFFERED,
    imports: NODE_BUFFER,
    call: "NodeBuffer.prototype.write.call(box.bytes!,'M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-require-member-fill',
    ...INSTALLED,
    native: REQUIRE,
    call: "require('node:buffer').Buffer.prototype.fill.call(Buffer.from(box.raw),77)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-require-destructured',
    ...INSTALLED,
    native: REQUIRE,
    call: "const {Buffer:B}=require('node:buffer');B.prototype.write.call(B.from(box.raw),'M')",
    shared: false,
    changed: true,
  },
  // A lexical `Buffer` the module keeps to itself reaches no native's prototype, and its borrowed
  // `write` writes nothing. One another module exports may hold what this module can't show, so its
  // `prototype` read may reach a native's; read only for a member, it writes no name there, and the
  // borrowed call runs `write` and `call`, which no module writes on a prototype.
  // A module's own `Buffer`, or one an application module declares, is not Node's: its `write` stays its own.
  // An application module's forward of `node:buffer`'s `Buffer` keeps it Node's.
  {
    name: 'buffer-reexported-node-type',
    files: { 'viewer-types.ts': "export { Buffer } from 'node:buffer';" },
    declarations: "import type { Buffer } from '@/viewer-types';",
    holder: SHADOWED,
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-forwarded-node-type',
    files: {
      'viewer-types.ts': "import type { Buffer } from 'node:buffer';export type { Buffer };",
    },
    declarations: "import type { Buffer } from '@/viewer-types';",
    holder: SHADOWED,
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-star-node-type',
    files: { 'viewer-types.ts': "export * from 'node:buffer';" },
    declarations: "import type { Buffer } from '@/viewer-types';",
    holder: SHADOWED,
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  // `globalThis.Buffer` stays the global's beside a module's own `Buffer`, and in what extends it.
  {
    name: 'buffer-global-under-shadow',
    declarations: 'type Buffer={write(text:string):number};',
    holder:
      'const box:{raw:ArrayBufferLike;bytes:globalThis.Buffer|null;sink:Buffer|null}={raw:new ArrayBuffer(8),bytes:null,sink:null};',
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-local-extends-global',
    declarations: 'interface Buffer extends globalThis.Buffer {}',
    holder: SHADOWED,
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  // `import('node:buffer').Buffer` is Node's, as a field's type or a module's own alias of it.
  {
    name: 'buffer-import-type-field',
    holder:
      "const box:{raw:ArrayBufferLike;bytes:import('node:buffer').Buffer|null}={raw:new ArrayBuffer(8),bytes:null};",
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-import-type-alias',
    declarations: "type Buffer=import('node:buffer').Buffer;",
    holder: SHADOWED,
    startup: INSTALL,
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  // A typed array's borrowed `subarray` answers what its receiver is; only a Buffer's `slice` shares.
  {
    name: 'buffer-proto-subarray-slice',
    ...INSTALLED,
    call: 'Buffer.prototype.subarray.call(Buffer.from(box.raw),0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A Buffer's borrowed `slice` answers what its receiver's own `subarray` does; its `subarray` a Buffer.
  {
    name: 'buffer-proto-slice-of-buffer',
    ...INSTALLED,
    call: 'Buffer.prototype.slice.call(Buffer.from(box.raw),0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-subarray-of-typed',
    ...INSTALLED,
    call: 'Buffer.prototype.subarray.call(new Uint8Array(box.raw),0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-typed-sub-of-buffer',
    ...INSTALLED,
    call: 'Uint8Array.prototype.subarray.call(Buffer.from(box.raw),0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-typed-sub-held',
    ...BUFFERED,
    call: 'Uint8Array.prototype.subarray.call(box.bytes!,0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A field declared a typed array is what any module installs in it: another module's Buffer, a
  // call's answer the compile can't read, or a parameter may be a Buffer, whose `slice` shares.
  {
    name: 'buffer-typed-sub-installed',
    holder: PLAIN_FIELD,
    startup: INSTALL,
    call: 'Uint8Array.prototype.subarray.call(box.bytes,0).slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-slice-installed',
    holder: PLAIN_FIELD,
    startup: INSTALL,
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-slice-alias-install',
    holder: PLAIN_FIELD,
    startup: 'const held=box;held.raw=new SharedArrayBuffer(8);held.bytes=Buffer.from(held.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-slice-unread-install',
    holder: PLAIN_FIELD,
    startup:
      'declare function makeBytes(raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>;box.raw=new SharedArrayBuffer(8);box.bytes=makeBytes(box.raw);',
    native: 'globalThis.makeBytes=(raw)=>Buffer.from(raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-slice-param-install',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);((bytes:Uint8Array<ArrayBufferLike>)=>{box.bytes=bytes;})(Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Every install a fresh typed array: the field stays one, and its `slice` copies.
  // A holder handed to a function is what the function installs through the formal it lands in;
  // where the callee can't be read, the holder's fields are unproven.
  {
    name: 'buffer-handed-local-set',
    holder: PLAIN_FIELD,
    startup: `${SET}box.raw=new SharedArrayBuffer(8);set(box,Buffer.from(box.raw));`,
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-handed-imported-set',
    holder: PLAIN_FIELD,
    files: { 'viewer-set.ts': `export ${SET}` },
    imports: "import { set } from '@/viewer-set';",
    native: 'function set(h,v){h.bytes=v;}',
    startup: 'box.raw=new SharedArrayBuffer(8);set(box,Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-handed-nested',
    holder: PLAIN_FIELD,
    startup:
      'function put(h:{bytes:Uint8Array<ArrayBufferLike>},v:Uint8Array<ArrayBufferLike>){h.bytes=v;}function set(h:{bytes:Uint8Array<ArrayBufferLike>},v:Uint8Array<ArrayBufferLike>){put(h,v);}box.raw=new SharedArrayBuffer(8);set(box,Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-handed-unread',
    holder: PLAIN_FIELD,
    startup:
      'declare function setBytes(h:{bytes:Uint8Array<ArrayBufferLike>},raw:ArrayBufferLike):void;box.raw=new SharedArrayBuffer(8);setBytes(box,box.raw);',
    native: 'globalThis.setBytes=(h,raw)=>{h.bytes=Buffer.from(raw);};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-handed-fresh',
    holder: PLAIN_FIELD,
    startup: `${SET}box.raw=new SharedArrayBuffer(8);set(box,new Uint8Array(8));`,
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // Known precision gap: the judgement
  // takes a name its module keeps and hands to a function that writes its formal for written
  // between calls, also where the call runs once as the module loads (`adopt(box)`).
  {
    name: 'buffer-handed-own-fresh',
    declarations:
      'function adopt(h:{bytes:Uint8Array<ArrayBufferLike>}){h.bytes=new Uint8Array(8);}',
    holder: `${PLAIN_FIELD}adopt(box);`,
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // An app class's own methods, and its bases', install what they assign to `this`.
  {
    name: 'buffer-class-method-install',
    declarations:
      'class Holder{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(raw:ArrayBufferLike,bytes:Uint8Array<ArrayBufferLike>){this.raw=raw;this.bytes=bytes;}}',
    holder: 'const box=new Holder();',
    startup: 'const raw=new SharedArrayBuffer(8);box.install(raw,Buffer.from(raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-class-base-install',
    declarations:
      'class Base{bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(bytes:Uint8Array<ArrayBufferLike>){this.bytes=bytes;}}class Holder extends Base{raw:ArrayBufferLike=new ArrayBuffer(8);}',
    holder: 'const box=new Holder();',
    startup: 'const raw=new SharedArrayBuffer(8);box.raw=raw;box.install(Buffer.from(raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // `Object.defineProperties` with a map the compile can't read leaves every field unproven.
  {
    name: 'buffer-define-props-let',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);let map:PropertyDescriptorMap={bytes:{value:Buffer.from(box.raw),writable:true}};Object.defineProperties(box,map);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A typed array's `subarray`, and a structured clone's DataView, read what the store installs too.
  {
    name: 'buffer-view-sub-installed',
    holder: NULL_VIEWS,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);box.view=new DataView(box.raw);',
    call: 'box.bytes!.subarray(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-view-clone-installed',
    holder: NULL_VIEWS,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);box.view=new DataView(box.raw);',
    call: 'const copy=structuredClone(box);copy.view!.setUint8(0,77)',
    shared: false,
    changed: true,
  },
  // A known native's answer that is never a Buffer is proven so.
  // `new Object(x)` answers `x` itself when `x` is an object; of a primitive, a fresh wrapper.
  {
    name: 'buffer-object-identity-clone',
    holder: NULL_VIEWS,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Object(new Uint8Array(box.raw)) as Uint8Array<ArrayBufferLike>;',
    call: 'try{structuredClone(box.bytes!).fill(77)}catch{}',
    shared: false,
    changed: true,
  },
  // A class's static members are no instance's: a static Buffer type, a static setter's `this`.
  // An array field read only through arrays stays one: its `slice` copies; an unread install may
  // be a Buffer, whose `slice` shares.
  // A member is never shown a native the code makes: what it holds first comes of its holder.
  // A copy of one, `box.list.filter(…)`, then holds members the compile can't read, `slice` too.
  {
    name: 'buffer-array-filter-sort',
    holder: LIST_FIELD,
    startup: 'box.raw=new SharedArrayBuffer(8);box.list=box.list.filter((each)=>each>1);',
    call: 'box.list.slice().sort()',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-array-unread-sort',
    holder: LIST_FIELD,
    startup:
      'declare function load():number[];box.raw=new SharedArrayBuffer(8);new Uint8Array(box.raw).fill(200);new Uint8Array(box.raw)[1]=77;box.list=load();',
    native: 'globalThis.load=()=>Buffer.from(box.raw);',
    call: 'box.list.slice().sort()',
    shared: false,
    changed: true,
  },
  // A receiver the compile can't prove no Buffer may be one: its `copy` writes its target.
  {
    name: 'buffer-copy-param',
    ...VIEWED,
    call: "const copyInto=(src:{copy(target:Uint8Array):number})=>src.copy(box.bytes);copyInto(Buffer.from('M'))",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-read-file',
    holder: VIEWED.holder,
    imports: "import { readFileSync, writeFileSync } from 'node:fs';",
    startup: `${VIEWED.startup}writeFileSync('m.txt','M');`,
    call: "readFileSync('m.txt').copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // `JSON.parse` answers what its reviver does.
  {
    name: 'buffer-json-reviver',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=JSON.parse('null',()=>Buffer.from(box.raw)) as Uint8Array<ArrayBufferLike>;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // The most derived instance field shadows a base's, and any prototype method.
  {
    name: 'buffer-value-of-base-field',
    ...INSTALLED,
    call: 'class Base{valueOf:()=>unknown=()=>box.raw}class Wrapped extends Base{};Buffer.from(new Wrapped() as unknown as ArrayBuffer)[0]=77',
    shared: false,
    changed: true,
  },
  // A Proxy answers its target: over a Buffer, its forwarded writes reach the Buffer's bytes.
  {
    name: 'buffer-proxy-install',
    holder: SINK_FIELD,
    startup: 'box.raw=new SharedArrayBuffer(8);box.bytes=new Proxy(Buffer.from(box.raw),{});',
    call: 'box.bytes!.writeUInt8(77,0)',
    shared: false,
    changed: true,
  },
  // A callee is every value the code may give it: a reassigned helper, a reassigned `let`.
  {
    name: 'buffer-reassigned-helper',
    holder: PLAIN_FIELD,
    startup:
      'const helpers={make:(_raw:ArrayBufferLike)=>new Uint8Array(4) as Uint8Array<ArrayBufferLike>};helpers.make=(raw)=>Buffer.from(raw);box.raw=new SharedArrayBuffer(8);box.bytes=helpers.make(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-reassigned-let',
    holder: PLAIN_FIELD,
    startup:
      'let make=(_raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>=>new Uint8Array(4);make=(raw)=>Buffer.from(raw);box.raw=new SharedArrayBuffer(8);box.bytes=make(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A reassigned receiver's methods are what its callee may be, a constructed one's too.
  {
    name: 'buffer-reassigned-method',
    holder: PLAIN_FIELD,
    startup:
      'let helpers={make:(_raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>=>new Uint8Array(4)};helpers={make(raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>{return Buffer.from(raw)}};box.raw=new SharedArrayBuffer(8);box.bytes=helpers.make(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-reassigned-instance',
    holder: PLAIN_FIELD,
    startup:
      'class Fresh{make(_raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>{return new Uint8Array(4)}}class Shared{make(raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>{return Buffer.from(raw)}}let helper:Fresh=new Fresh();helper=new Shared();box.raw=new SharedArrayBuffer(8);box.bytes=helper.make(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // An exported helper's member is also what another module installs there.
  {
    name: 'buffer-exported-helper',
    files: {
      'viewer-patch.ts':
        "import { api } from '@/viewer-store';export function patch(){api.make=(raw:ArrayBufferLike)=>Buffer.from(raw);}",
    },
    imports: "import { patch } from '@/viewer-patch';",
    holder: PLAIN_FIELD,
    startup:
      'export const api={make:(_raw:ArrayBufferLike):Uint8Array<ArrayBufferLike>=>new Uint8Array(4)};box.raw=new SharedArrayBuffer(8);patch();box.bytes=api.make(box.raw);',
    native: 'globalThis.patch=()=>{api.make=(raw)=>Buffer.from(raw)};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // `JSON.parse` counts a spread's arguments: a reviver handed in one answers what it does.
  {
    name: 'buffer-json-spread-reviver',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=JSON.parse(...(['null',()=>Buffer.from(box.raw)] as const)) as Uint8Array<ArrayBufferLike>;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A reviver's formal it assigns answers what it is assigned.
  {
    name: 'buffer-json-reviver-formal',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=JSON.parse('null',(_key:string,value:unknown)=>{value=Buffer.from(box.raw);return value}) as Uint8Array<ArrayBufferLike>;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A loop that assigns the formal gives it each value it iterates.
  {
    name: 'buffer-json-reviver-loop',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=JSON.parse('null',(_key:string,value:unknown)=>{for(value of [Buffer.from(box.raw)]);return value}) as Uint8Array<ArrayBufferLike>;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A `declare`d field makes no member at run time: the base's `valueOf` converts.
  {
    name: 'buffer-value-of-declare',
    ...INSTALLED,
    call: 'class Base{valueOf(){return box.raw}}class Wrapped extends Base{declare valueOf:()=>ArrayBufferLike};Buffer.from(new Wrapped() as unknown as ArrayBuffer)[0]=77',
    shared: false,
    changed: true,
  },
  // `Math.constructor` is `Object`, which answers the Buffer it is handed.
  {
    name: 'buffer-math-constructor',
    holder: SINK_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Math.constructor(Buffer.from(box.raw)) as typeof box.bytes;',
    call: 'box.bytes?.writeUInt8?.(77,0)',
    shared: false,
    changed: true,
  },
  // A constant alias of `this` installs what `this` would; so does a function `this` is handed to.
  {
    name: 'buffer-this-alias',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);fill(make:(raw:ArrayBufferLike)=>Uint8Array<ArrayBufferLike>){const self=this;self.bytes=make(self.raw)}}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.fill((raw)=>Buffer.from(raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-handed',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);fill(install:(keeper:Keeper)=>void){install(this)}}',
    holder: 'const box=new Keeper();',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.fill((keeper)=>{keeper.bytes=Buffer.from(keeper.raw)});',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A member called on the instance by `call` is what the instance holds there: a field, an
  // install, a write of `this`; only a method no write replaces runs the body the walk reads.
  {
    name: 'buffer-this-field-call',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install:(this:Keeper)=>void=()=>{};fill(){this.install.call(this)}}',
    holder: 'const box=new Keeper();',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.install=function(this:Keeper){this.bytes=Buffer.from(this.raw)};box.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-shadowed-call',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(){}fill(){this.install.call(this)}}',
    holder: 'const box=new Keeper();',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.install=function(this:Keeper){this.bytes=Buffer.from(this.raw)};box.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-assigned-call',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(){}fill(install:(this:Keeper)=>void){this.install=install;this.install.call(this)}}',
    holder: 'const box=new Keeper();',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.fill(function(this:Keeper){this.bytes=Buffer.from(this.raw)});',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Only the receiver's place is the walked body's own `this`: a formal handed it writes it.
  {
    name: 'buffer-this-formal-call',
    declarations:
      'type Make=(raw:ArrayBufferLike)=>Uint8Array<ArrayBufferLike>;class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(target:Keeper,make:Make){target.bytes=make(target.raw)}fill(make:Make){this.install.call(null,this,make)}}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.fill((raw)=>Buffer.from(raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-formal-apply',
    declarations:
      'type Make=(raw:ArrayBufferLike)=>Uint8Array<ArrayBufferLike>;class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(target:Keeper,make:Make){target.bytes=make(target.raw)}fill(make:Make){this.install.apply(null,[this,make])}}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.fill((raw)=>Buffer.from(raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Methods that call one another on `this` are read once each; a cycle among them leaves the
  // fields unproven.
  {
    name: 'buffer-this-mutual-calls',
    declarations: `class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);depth=0;${MUTUAL_METHODS}}`,
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.m0();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // `Reflect.apply` hands its target the receiver: what the target writes to `this` lands there.
  {
    name: 'buffer-reflect-apply',
    holder: PLAIN_FIELD,
    startup:
      'function install(this:typeof box){this.bytes=Buffer.from(this.raw)}box.raw=new SharedArrayBuffer(8);Reflect.apply(install,box,[]);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-reflect-apply-fresh',
    holder: PLAIN_FIELD,
    startup:
      'function install(this:typeof box){this.bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);Reflect.apply(install,box,[]);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A native receiver's method the module writes over is the function it writes there.
  {
    name: 'buffer-replaced-push',
    holder: PLAIN_FIELD,
    startup:
      'const api:any[]=[];api.push=(h:typeof box)=>{h.bytes=Buffer.from(h.raw);return 1};box.raw=new SharedArrayBuffer(8);api.push(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-replaced-push-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const api:any[]=[];api.push=(h:typeof box)=>{h.bytes=new Uint8Array(8);return 1};box.raw=new SharedArrayBuffer(8);api.push(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A `valueOf` written as a shorthand, or as a name of a function, converts as written.
  {
    name: 'buffer-value-of-shorthand',
    ...INSTALLED,
    call: 'const valueOf=()=>box.raw;Buffer.from({valueOf} as unknown as ArrayBuffer)[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-value-of-alias',
    ...INSTALLED,
    call: 'const read=()=>box.raw;Buffer.from({valueOf:read} as unknown as ArrayBuffer)[0]=77',
    shared: false,
    changed: true,
  },
  // A loop that assigns a member installs each value it iterates there.
  {
    name: 'buffer-loop-install',
    holder: PLAIN_FIELD,
    startup: 'box.raw=new SharedArrayBuffer(8);for(box.bytes of [Buffer.from(box.raw)]){}',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A Buffer's `toSorted` copies into a plain Uint8Array; its `subarray` still shares.
  {
    name: 'buffer-sorted-subarray',
    ...INSTALLED,
    call: 'const view=Buffer.from(box.raw).subarray(0);view[0]=77',
    shared: false,
    changed: true,
  },
  // A copied member under a key the compile can't read, or a spread descriptor map, may land anywhere.
  {
    name: 'buffer-assign-computed',
    holder: PLAIN_FIELD,
    startup:
      "const key='bytes'.slice(0);box.raw=new SharedArrayBuffer(8);Object.assign(box,{[key]:Buffer.from(box.raw)});",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-define-spread',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);const descriptors={bytes:{value:Buffer.from(box.raw),writable:true,enumerable:true,configurable:true}};Object.defineProperties(box,{...descriptors});',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A copy method the code writes over, by a name or a written key, answers what it returns.
  {
    name: 'buffer-copy-replaced',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);const bytes:any=Buffer.from(box.raw);bytes.toSorted=()=>bytes;box.bytes=bytes['toSorted']();",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-replaced-dot',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);const bytes:any=Buffer.from(box.raw);bytes.toSorted=()=>bytes;box.bytes=bytes.toSorted();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A literal computing an unread key is merged beside what it spreads unread.
  {
    name: 'buffer-assign-computed-spread',
    holder: PLAIN_FIELD,
    startup:
      "const key='other'.slice(0);const source=()=>({bytes:Buffer.from(box.raw)});box.raw=new SharedArrayBuffer(8);Object.assign(box,{bytes:new Uint8Array(8),...source(),[key]:new Uint8Array(8)});",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A method written over through a constant alias of the receiver is written over the receiver.
  {
    name: 'buffer-replaced-push-alias',
    holder: PLAIN_FIELD,
    startup:
      'function makeSource():{push:(h:typeof box)=>number}{return {push:(h)=>{h.bytes=Buffer.from(h.raw);return 1}}}const api:any[]=[];const alias=api;Object.assign(alias,makeSource());box.raw=new SharedArrayBuffer(8);api.push(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A property or a key of the receiver's name reads no binding; a shorthand property hands it on.
  {
    name: 'buffer-native-push-shorthand',
    holder: PLAIN_FIELD,
    startup:
      'const items:any[]=[];const bag={items};bag.items.push=(h:typeof box)=>{h.bytes=Buffer.from(h.raw);return 1};box.raw=new SharedArrayBuffer(8);items.push(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A member assignment that runs a setter installs what the setter writes through `this`, the
  // object assigned to: a literal's or a class's accessor of that name, also through a rest.
  {
    name: 'buffer-this-setter-literal',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.now=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-class',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.now=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-this-setter-class-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=new Uint8Array(8)}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.now=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-setter-class-rest',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}}const obj=new Wrap(box);function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder that
  // `new Wrap(box)` and `run(obj)` hand code as written between calls, as of its plain sibling.
  // This lineage's `restInstalls` refuses it too: a setter written through a rest element is
  // unread, which lands on `box` now that main's origins say an instance keeps what it is handed.
  {
    name: 'buffer-this-setter-rest-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=new Uint8Array(8)}}const obj=new Wrap(box);function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // The setter's formal stands for what the assignment writes; a function handed the object, or
  // `Object.assign` onto it, runs the setter too.
  {
    name: 'buffer-this-setter-value',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,set now(v:Uint8Array<ArrayBufferLike>){this.target.bytes=v}};box.raw=new SharedArrayBuffer(8);obj.now=Buffer.from(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-handed',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}}const obj=new Wrap(box);function run(o:Wrap){o.now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-this-setter-handed-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set now(_v:number){this.target.bytes=new Uint8Array(8)}}const obj=new Wrap(box);function run(o:Wrap){o.now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-setter-assign',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);Object.assign(obj,{now:1});',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A member an instance's constructor puts the holder in reaches it, as `this.target` does.
  {
    name: 'buffer-this-member-class',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.target.bytes=Buffer.from(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-this-member-class-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.target.bytes=new Uint8Array(8);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A receiver whose accessors the compile can't list may run any setter; a data member runs none.
  {
    name: 'buffer-this-setter-unread',
    holder: PLAIN_FIELD,
    startup:
      'declare function makeWrap(target:typeof box):{now:number};const obj=makeWrap(box);box.raw=new SharedArrayBuffer(8);obj.now=1;',
    native:
      'globalThis.makeWrap=(target)=>({target,set now(_v){this.target.bytes=Buffer.from(this.target.raw)}});',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-unlisted',
    holder: PLAIN_FIELD,
    startup:
      "const obj=(globalThis as any)['w'+'rap'];obj.target=box;box.raw=new SharedArrayBuffer(8);obj.now=1;",
    native: 'globalThis.wrap={set now(_v){this.target.bytes=Buffer.from(this.target.raw)}};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A computed read of the global object leaves natives' prototypes open, so this is refused.
  {
    name: 'buffer-this-setter-unlisted-empty',
    holder: PLAIN_FIELD,
    startup: "const obj=(globalThis as any)['w'+'rap'];box.raw=new SharedArrayBuffer(8);obj.now=1;",
    native: 'globalThis.wrap={set now(_v){}};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A prototype that leads back to the object leaves its setters unknown, which may run any.
  {
    name: 'buffer-this-setter-proto-cycle',
    holder: PLAIN_FIELD,
    startup:
      'let proto:any=null;const obj:any={__proto__:proto,target:box,x:0};proto=obj;box.raw=new SharedArrayBuffer(8);obj.x=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // Past how far an install is followed, the object it lands on is left unproven whole.
  {
    name: 'buffer-this-setter-chain',
    holder: PLAIN_FIELD,
    startup:
      'const o6={target:box,set f(_v:number){this.target.bytes=Buffer.from(this.target.raw)}};const o5={next:o6,set e(v:number){this.next.f=v}};const o4={next:o5,set d(v:number){this.next.e=v}};const o3={next:o4,set c(v:number){this.next.d=v}};const o2={next:o3,set b(v:number){this.next.c=v}};const o1={next:o2,set a(v:number){this.next.b=v}};box.raw=new SharedArrayBuffer(8);o1.a=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-chain-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const o6={target:box,set f(_v:number){this.target.bytes=new Uint8Array(8)}};const o5={next:o6,set e(v:number){this.next.f=v}};const o4={next:o5,set d(v:number){this.next.e=v}};const o3={next:o4,set c(v:number){this.next.d=v}};const o2={next:o3,set b(v:number){this.next.c=v}};const o1={next:o2,set a(v:number){this.next.b=v}};box.raw=new SharedArrayBuffer(8);o1.a=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // An anonymous default class's static setter runs on what its import names.
  {
    name: 'buffer-this-setter-default-class',
    holder: PLAIN_FIELD,
    files: {
      'wrap.ts':
        "import { box } from '@/viewer-box';export default class{static target=box;static set setup(_v:number){this.target.bytes=Buffer.from(this.target.raw)}}",
    },
    imports: "import Wrap from '@/wrap';",
    native:
      'const Wrap=class{static get target(){return box}static set setup(_v){this.target.bytes=Buffer.from(this.target.raw)}};',
    startup: 'box.raw=new SharedArrayBuffer(8);Wrap.setup=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A walk reads each method once however many calls on `this` reach it, so the compile is quick.
  // A method call installs what the method writes through `this`, the receiver: a literal's or a
  // class's method, a base's, one the code assigns, and what a method it calls on `this` writes.
  {
    name: 'buffer-this-method-literal',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-class',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}install(){this.target.bytes=Buffer.from(this.target.raw)}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-this-method-class-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}install(){this.target.bytes=new Uint8Array(8)}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-method-value',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(v:Uint8Array<ArrayBufferLike>){this.target.bytes=v}};box.raw=new SharedArrayBuffer(8);obj.install(Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-base',
    holder: PLAIN_FIELD,
    startup:
      'class Base{target:any;install(){this.target.bytes=Buffer.from(this.target.raw)}}class Wrap extends Base{constructor(t:any){super();this.target=t}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-this-method-base-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Base{target:any;install(){this.target.bytes=new Uint8Array(8)}}class Wrap extends Base{constructor(t:any){super();this.target=t}}const obj=new Wrap(box);box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-method-helper',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.fill()},fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-assigned',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={target:box};obj.install=function(){this.target.bytes=Buffer.from(this.target.raw)};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A method the compile can't read, on a receiver that may hold a holder, may write any member.
  {
    name: 'buffer-this-method-unread',
    holder: PLAIN_FIELD,
    startup:
      "const obj=(globalThis as any)['w'+'rap'];obj.target=box;box.raw=new SharedArrayBuffer(8);obj.install();",
    native: 'globalThis.wrap={install(){this.target.bytes=Buffer.from(this.target.raw)}};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A computed read of the global object leaves natives' prototypes open, so this is refused.
  {
    name: 'buffer-this-method-unread-empty',
    holder: PLAIN_FIELD,
    startup:
      "const obj=(globalThis as any)['w'+'rap'];box.raw=new SharedArrayBuffer(8);obj.install();",
    native: 'globalThis.wrap={install(){}};',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A setter runs on the object the write reaches: its writes land where the write's own receiver
  // reads them, and what a pattern or a loop selects of the value written is what it is handed.
  {
    name: 'buffer-this-setter-assigned-target',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={set now(v:Uint8Array<ArrayBufferLike>){this.target.bytes=v}};obj.target=box;box.raw=new SharedArrayBuffer(8);obj.now=Buffer.from(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-proto-holder',
    declarations: 'const proto={set now(this:any,_v:number){this.bytes=Buffer.from(this.raw)}};',
    holder:
      'const box:any={__proto__:proto,raw:new ArrayBuffer(8) as ArrayBufferLike,bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};',
    startup: 'box.raw=new SharedArrayBuffer(8);box.now=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-destructure',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,set now(v:Uint8Array<ArrayBufferLike>){this.target.bytes=v}};box.raw=new SharedArrayBuffer(8);[obj.now]=[Buffer.from(box.raw)];',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-setter-loop',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,set now(v:Uint8Array<ArrayBufferLike>){this.target.bytes=v}};box.raw=new SharedArrayBuffer(8);for(obj.now of [Buffer.from(box.raw)]);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A descriptor map's entry is read, or leaves what it defines unproven: never dropped.
  {
    name: 'buffer-define-map-shorthand',
    declarations:
      'class Holder{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(){const bytes={value:Buffer.from(this.raw),writable:true};Object.defineProperties(this,{bytes})}}',
    holder: 'const box=new Holder();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Defining members on `this` may define a prototype's, which leaves natives' open: refused.
  {
    name: 'buffer-define-map-shorthand-fresh',
    declarations:
      'class Holder{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(){const bytes={value:new Uint8Array(8),writable:true};Object.defineProperties(this,{bytes})}}',
    holder: 'const box=new Holder();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-define-map-spread',
    declarations:
      'class Holder{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Uint8Array<ArrayBufferLike>=new Uint8Array(8);install(){const descriptors={bytes:{value:Buffer.from(this.raw),writable:true}};Object.defineProperties(this,{...descriptors})}}',
    holder: 'const box=new Holder();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A formal handed on through a constant alias of it installs what the callee installs there.
  {
    name: 'buffer-handed-alias-onward',
    holder: PLAIN_FIELD,
    startup:
      'function finish(t:typeof box){t.bytes=Buffer.from(t.raw)}function install(h:typeof box){const alias=h;finish(alias)}box.raw=new SharedArrayBuffer(8);install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-handed-alias-onward-fresh',
    holder: PLAIN_FIELD,
    startup:
      'function finish(t:typeof box){t.bytes=new Uint8Array(8)}function install(h:typeof box){const alias=h;finish(alias)}box.raw=new SharedArrayBuffer(8);install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A call of a name the code reassigns may run each function written there.
  {
    name: 'buffer-handed-replaced-installer',
    holder: PLAIN_FIELD,
    startup:
      'let install=(_h:typeof box)=>{};install=(h:typeof box)=>{h.bytes=Buffer.from(h.raw)};box.raw=new SharedArrayBuffer(8);install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-handed-replaced-fresh',
    holder: PLAIN_FIELD,
    startup:
      'let install=(_h:typeof box)=>{};install=(h:typeof box)=>{h.bytes=new Uint8Array(8)};box.raw=new SharedArrayBuffer(8);install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A literal's `valueOf` answers off the literal its `this` is when `Buffer.from` converts it.
  {
    name: 'buffer-from-valueof-this',
    holder: PLAIN_FIELD,
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'Buffer.from({src:box,valueOf(){return this.src.raw}} as any).fill(77)',
    shared: false,
    changed: true,
  },
  // A view's prototype set to what may be a Buffer's makes it one, whose `slice` shares.
  {
    name: 'buffer-proto-set-field',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);Object.setPrototypeOf(box.bytes,Buffer.prototype);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-reflect-field',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);Reflect.setPrototypeOf(box.bytes,Buffer.prototype);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-write-field',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);(box.bytes as any).__proto__=Buffer.prototype;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-set-value',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Object.setPrototypeOf(new Uint8Array(box.raw),Buffer.prototype);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Naming `setPrototypeOf` may reach a native's prototype, which leaves them open: refused.
  {
    name: 'buffer-proto-typed-field',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);Object.setPrototypeOf(box.bytes,Uint8Array.prototype);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // `Reflect.set` finds a setter on its target and runs it with `this` the receiver it is handed.
  {
    name: 'buffer-this-setter-reflect-set',
    holder: PLAIN_FIELD,
    startup:
      "const proto={set setup(this:any,_v:number){this.target.bytes=Buffer.from(this.target.raw)}};const receiver={target:box};box.raw=new SharedArrayBuffer(8);Reflect.set(proto,'setup',1,receiver);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // An accessor defined out of a literal's or a class's sight, or one that can't be read, may run
  // any write to the object it is defined on: what that object holds is left unproven.
  {
    name: 'buffer-define-setter-leak',
    holder: PLAIN_FIELD,
    startup:
      "const obj:any={target:box};Object.defineProperty(obj,'now',{set(this:any,_v:number){this.target.bytes=Buffer.from(this.target.raw)}});box.raw=new SharedArrayBuffer(8);obj.now=1;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-define-setter-legacy',
    holder: PLAIN_FIELD,
    startup:
      "const obj:any={target:box};obj.__defineSetter__('now',function(this:any,_v:number){this.target.bytes=Buffer.from(this.target.raw)});box.raw=new SharedArrayBuffer(8);obj.now=1;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A method called on a formal runs on what each call hands the formal.
  {
    name: 'buffer-this-method-formal',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}};function run(o:typeof obj){o.install()}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-this-method-formal-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=new Uint8Array(8)}};function run(o:typeof obj){o.install()}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-method-formal-class',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}install(){this.target.bytes=Buffer.from(this.target.raw)}}const w=new Wrap(box);function run(o:Wrap){o.install()}box.raw=new SharedArrayBuffer(8);run(w);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-formal-outer',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}};function run(o:typeof obj){o.install()}function outer(p:typeof obj){run(p)}box.raw=new SharedArrayBuffer(8);outer(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-this-method-formal-outer-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=new Uint8Array(8)}};function run(o:typeof obj){o.install()}function outer(p:typeof obj){run(p)}box.raw=new SharedArrayBuffer(8);outer(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-method-formal-arg',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,put(x:any){this.target.bytes=x}};function run(o:typeof obj,v:any){o.put(v)}box.raw=new SharedArrayBuffer(8);function outer(p:typeof obj,y:any){run(p,y)}outer(obj,Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-formal-ctor',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}};class Runner{constructor(o:typeof obj){o.install()}}box.raw=new SharedArrayBuffer(8);new Runner(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A name the platform's objects hold proves a native's method only on a proven native receiver.
  {
    name: 'buffer-native-name-map-get',
    holder: PLAIN_FIELD,
    startup:
      "const helper:any={target:box,set(v:any){this.target.bytes=v}};const m=new Map<string,any>([['h',helper]]);box.raw=new SharedArrayBuffer(8);m.get('h').set(Buffer.from(box.raw));",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-native-name-call',
    holder: PLAIN_FIELD,
    startup:
      'const helper:any={target:box,set(v:any){this.target.bytes=v}};const pick=(x:any)=>x;box.raw=new SharedArrayBuffer(8);pick(helper).set(Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-native-name-escaped',
    holder: PLAIN_FIELD,
    startup:
      'function register(x:any){x.set=function(this:any,v:any){this.target.bytes=v}}const m:any=new Map();register(m);m.target=box;box.raw=new SharedArrayBuffer(8);m.set(Buffer.from(box.raw));',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A call on `this` runs what `this` holds: a property's function, a base's, a subclass's, a
  // field's arrow, `super`'s; one the walk can't resolve leaves `this` unproven.
  {
    name: 'buffer-this-sibling-property',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install:function(this:any){this.fill()},fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-sibling-base',
    holder: PLAIN_FIELD,
    startup:
      'class Base{fill(){this.target.bytes=Buffer.from(this.target.raw)}}class Wrap extends Base{target:any;constructor(t:any){super();this.target=t}install(){this.fill()}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-this-sibling-base-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Base{fill(){this.target.bytes=new Uint8Array(8)}}class Wrap extends Base{target:any;constructor(t:any){super();this.target=t}install(){this.fill()}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-this-sibling-override',
    holder: PLAIN_FIELD,
    startup:
      'class Base{install(){this.fill()}fill(){}}class Wrap extends Base{target:any;constructor(t:any){super();this.target=t}fill(){this.target.bytes=Buffer.from(this.target.raw)}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-sibling-super',
    holder: PLAIN_FIELD,
    startup:
      'class Base{fill(){this.target.bytes=Buffer.from(this.target.raw)}}class Wrap extends Base{target:any;constructor(t:any){super();this.target=t}fill(){super.fill()}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-sibling-field-arrow',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}fill=()=>{this.target.bytes=Buffer.from(this.target.raw)};install(){this.fill()}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-sibling-computed',
    holder: PLAIN_FIELD,
    startup:
      'let key="fill";const obj:any={target:box,install(){this[key]()},fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A static method's `this` is its class: a call on it runs the class chain's statics.
  {
    name: 'buffer-this-static-sibling',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{static target:any;static install(){this.fill()}static fill(){this.target.bytes=Buffer.from(this.target.raw)}fill(){}}Wrap.target=box;box.raw=new SharedArrayBuffer(8);Wrap.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-static-inherited',
    holder: PLAIN_FIELD,
    startup:
      'class Base{static target:any;static install(){this.fill()}static fill(){}}class Sub extends Base{static fill(){this.target.bytes=Buffer.from(this.target.raw)}}Sub.target=box;box.raw=new SharedArrayBuffer(8);Sub.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A constant alias of `this` reads as `this`, in a callback too; a `this` handed to a function
  // installs what the function writes there; a `this` held otherwise leaves `this` unproven.
  {
    name: 'buffer-this-method-self',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){const self=this;self.target.bytes=Buffer.from(self.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-handed-this',
    holder: PLAIN_FIELD,
    startup:
      'function fill(t:any){t.target.bytes=Buffer.from(t.target.raw)}const obj={target:box,install(){fill(this)}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-self-callback',
    holder: PLAIN_FIELD,
    startup:
      'const obj={target:box,install(){const self=this;[1].forEach(function(){self.target.bytes=Buffer.from(self.target.raw)})}};box.raw=new SharedArrayBuffer(8);obj.install();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-method-held',
    holder: PLAIN_FIELD,
    startup:
      'const kept:any[]=[];const obj={target:box,install(){kept.push(this)}};box.raw=new SharedArrayBuffer(8);obj.install();kept[0].target.bytes=Buffer.from(box.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // An instance's `valueOf` answers off the instance `Buffer.from` converts: what its construction
  // puts there; past a path off `this` the compile can't read, what the construction hands it.
  {
    name: 'buffer-from-valueof-instance',
    holder: PLAIN_FIELD,
    startup:
      'class Conv{src:any;constructor(s:any){this.src=s}valueOf(){return this.src.raw}}box.raw=new SharedArrayBuffer(8);',
    call: 'Buffer.from(new Conv(box) as any).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-valueof-field',
    holder: PLAIN_FIELD,
    startup:
      'class Conv{src:any;constructor(s:any){this.src=s}valueOf=()=>this.src.raw}box.raw=new SharedArrayBuffer(8);',
    call: 'Buffer.from(new Conv(box) as any).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-valueof-alias',
    holder: PLAIN_FIELD,
    startup:
      'class Conv{src:any;constructor(s:any){this.src=s}valueOf(){return this.src.raw}}box.raw=new SharedArrayBuffer(8);const conv=new Conv(box);',
    call: 'Buffer.from(conv as any).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-from-valueof-computed',
    holder: PLAIN_FIELD,
    startup:
      'let key="src";class Conv{src:any;constructor(s:any){this.src=s}valueOf(){return (this as any)[key].raw}}box.raw=new SharedArrayBuffer(8);',
    call: 'Buffer.from(new Conv(box) as any).fill(77)',
    shared: false,
    changed: true,
  },
  // A setter's calls on `this` run what a method's walk would; a reader that walks none of them
  // leaves `this` unproven where the function calls a method on it.
  {
    name: 'buffer-setter-sibling-call',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={target:box,set trigger(_v:any){this.fill.call(this)},fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-direct',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={target:box,set trigger(_v:any){this.fill()},fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);obj.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-reflect-apply-sibling',
    holder: PLAIN_FIELD,
    startup:
      'function install(this:any){this.fill()}const obj={target:box,fill(){this.target.bytes=Buffer.from(this.target.raw)}};box.raw=new SharedArrayBuffer(8);Reflect.apply(install,obj,[]);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A class of no constructor of its own hands its base's constructor what the construction
  // hands it.
  {
    name: 'buffer-this-derived-inherited',
    holder: PLAIN_FIELD,
    startup:
      'class Base{target:any;constructor(t:any){this.target=t}fill(){this.target.bytes=Buffer.from(this.target.raw)}}class Wrap extends Base{}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-derived-method',
    holder: PLAIN_FIELD,
    startup:
      'class Base{target:any;constructor(t:any){this.target=t}}class Wrap extends Base{fill(){this.target.bytes=Buffer.from(this.target.raw)}}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-this-derived-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Base{target:any;constructor(t:any){this.target=t}fill(){this.target.bytes=new Uint8Array(8)}}class Wrap extends Base{}const w=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.fill();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A field of the name whose function the compile can't read, a bound method among them, leaves
  // every member of the instance unproven; a field's written arrow is read.
  {
    name: 'buffer-this-bound-field',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);inner={bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};put(v:any){this.inner.bytes=v}handler=this.put.bind(this)}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.handler(Buffer.from(box.raw));',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-bound-ctor',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);inner={bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};handler!:(v:any)=>void;constructor(){this.handler=this.put.bind(this)}put(v:any){this.inner.bytes=v}}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.handler(Buffer.from(box.raw));',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-this-arrow-field',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);inner={bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};handler=(v:any)=>{this.inner.bytes=v}}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.handler(Buffer.from(box.raw));',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A bound method reads unproven even where it installs a fresh value: a subclass may override
  // the method `bind` reads.
  {
    name: 'buffer-this-bound-unproven',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);inner={bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};put(v:any){this.inner.bytes=v}handler=this.put.bind(this)}',
    holder: 'const box=new Keeper();',
    startup: 'box.raw=new SharedArrayBuffer(8);box.handler(new Uint8Array(8));',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A write through what a function answers reaches the views it answers: a function the code
  // declares, writes in a name's or a member's place, or onto `Buffer` or `globalThis`.
  {
    name: 'buffer-returned-view-const',
    holder: PLAIN_FIELD,
    startup: 'const make=(_v:unknown)=>new Uint8Array(box.raw);box.raw=new SharedArrayBuffer(8);',
    call: 'make(new Uint8Array(8)).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-let',
    holder: PLAIN_FIELD,
    startup:
      'let make:any=Buffer.from;make=(_v:unknown)=>new Uint8Array(box.raw);box.raw=new SharedArrayBuffer(8);',
    call: 'make(new Uint8Array(8)).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-member',
    holder: PLAIN_FIELD,
    startup:
      'const tools:any={};tools.make=(_v:unknown)=>new Uint8Array(box.raw);box.raw=new SharedArrayBuffer(8);',
    call: 'tools.make(new Uint8Array(8)).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-buffer',
    holder: PLAIN_FIELD,
    startup:
      '(Buffer as any).make=(_v:unknown)=>new Uint8Array(box.raw);box.raw=new SharedArrayBuffer(8);',
    call: '(Buffer as any).make(new Uint8Array(8)).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-global',
    holder: PLAIN_FIELD,
    startup:
      '(globalThis as any).make=(_v:unknown)=>new Uint8Array(box.raw);box.raw=new SharedArrayBuffer(8);',
    call: '(globalThis as any).make(new Uint8Array(8)).fill(77)',
    shared: false,
    changed: true,
  },
  // A callee the compile can't read may answer a view of any buffer it is handed.
  {
    name: 'buffer-returned-view-unresolved',
    holder: PLAIN_FIELD,
    startup:
      "(globalThis as any).mk=(v:ArrayBufferLike)=>new Uint8Array(v);const make=(globalThis as any)['m'+'k'];box.raw=new SharedArrayBuffer(8);",
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  // Known limit: a computed read of the global object reaches natives' prototypes in a way no name
  // lists, and the function it reads answers a view of nothing the code shows: code written to get
  // past the checks (reactive-state#231). Only bytes the compile can see are refused there.
  // A native collection's `get` answers what it holds, not what it is handed; a function
  // answering the holder itself makes no view of it.
  // ...and may be any function the application writes, whatever its own code reaches.
  {
    name: 'buffer-returned-view-closure',
    holder: PLAIN_FIELD,
    startup:
      "(globalThis as any).mk=()=>new Uint8Array(box.raw);const make=(globalThis as any)['m'+'k'];box.raw=new SharedArrayBuffer(8);",
    call: 'make().fill(77)',
    shared: false,
    changed: true,
  },
  // Known limit: a computed read of the global object reaches natives' prototypes in a way no name
  // lists, and the function it reads answers a view of nothing the code shows: code written to get
  // past the checks (reactive-state#231). Only bytes the compile can see are refused there.
  // The same unlisted reach, where the function it reads answers a view of the shared bytes, or is
  // handed them: the compile sees the bytes, so the route stays private.
  // A global's member written above the callee holds what the written value does.
  {
    name: 'buffer-returned-view-global-member',
    holder: PLAIN_FIELD,
    startup:
      '(globalThis as any).tools={make:()=>new Uint8Array(box.raw)};box.raw=new SharedArrayBuffer(8);',
    call: '(globalThis as any).tools.make().fill(77)',
    shared: false,
    changed: true,
  },
  // What a function answers of its formal is what the call hands it; of a holder's view, the view.
  {
    name: 'buffer-returned-view-param',
    holder: PLAIN_FIELD,
    startup: 'const make=(v:ArrayBufferLike)=>new Uint8Array(v);box.raw=new SharedArrayBuffer(8);',
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-param',
    holder: PLAIN_FIELD,
    startup:
      'const make=(v:ArrayBufferLike)=>new Uint8Array(v.byteLength);box.raw=new SharedArrayBuffer(8);',
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-returned-view-pattern',
    holder: PLAIN_FIELD,
    startup:
      'const make=(o:typeof box)=>{const {raw}=o;return new Uint8Array(raw)};box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-pattern',
    holder: PLAIN_FIELD,
    startup:
      'const make=(o:typeof box)=>{const {bytes}=o;return new Uint8Array(bytes)};box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-returned-view-this',
    holder: PLAIN_FIELD,
    startup:
      'const tools={src:box,make(){return new Uint8Array(this.src.raw)}};box.raw=new SharedArrayBuffer(8);',
    call: 'tools.make().fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-held-view',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);const get=()=>box.bytes;',
    call: 'get().fill(77)',
    shared: false,
    changed: true,
  },
  // Another module's function reaches what its own imports name.
  {
    name: 'buffer-returned-view-imported',
    holder: PLAIN_FIELD,
    files: {
      'lib/make.ts':
        "import { box } from '../viewer-box';export const make=()=>new Uint8Array(box.raw);",
    },
    imports: "import { make } from '@/lib/make';",
    native: 'const make=()=>new Uint8Array(box.raw);',
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'make().fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-namespace',
    holder: PLAIN_FIELD,
    files: {
      'lib/make.ts':
        "import { box } from '../viewer-box';export const make=()=>new Uint8Array(box.raw);",
    },
    imports: "import * as lib from '@/lib/make';",
    native: 'const lib={make:()=>new Uint8Array(box.raw)};',
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'lib.make().fill(77)',
    shared: false,
    changed: true,
  },
  // What the application's functions answer is read whole, outside the walk that first asks.
  {
    name: 'buffer-returned-program-order',
    holder: PLAIN_FIELD,
    startup:
      "const nope=(globalThis as any)['n'+'o'];const flag=Date.now()>0;const make=(r:ArrayBufferLike)=>flag?new Uint8Array(r):nope();const inner=()=>make(box.raw);(globalThis as any).in=inner;box.raw=new SharedArrayBuffer(8);inner().fill(0);",
    call: "(globalThis as any)['i'+'n']().fill(77)",
    shared: false,
    changed: true,
  },
  // An answer read for its sources stays so through the functions it calls; a view one answers
  // whole counts, a holder object doesn't.
  // Known limit: a computed read of the global object reaches natives' prototypes in a way no name
  // lists, and the function it reads answers a view of nothing the code shows: code written to get
  // past the checks (reactive-state#231). Only bytes the compile can see are refused there.
  {
    name: 'buffer-returned-view-unresolved-held',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);const fns=[()=>box.bytes];const i=Date.now()>0?0:1;',
    call: 'fns[i]().fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-unresolved-global',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);(globalThis as any).gb=()=>box.bytes;const u=(globalThis as any)['g'+'b'];",
    call: 'u().fill(77)',
    shared: false,
    changed: true,
  },
  // A computed read of the global object leaves natives' prototypes open, so this is refused.
  {
    name: 'buffer-returned-copy-unresolved-global',
    holder: PLAIN_FIELD,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);(globalThis as any).gb=()=>box.bytes.slice(0);const u=(globalThis as any)['g'+'b'];",
    call: 'u().fill(77)',
    shared: false,
    changed: false,
  },
  // Code that runs in the browser alone answers nothing the server writes through.
  // Known limit: a computed read of the global object reaches natives' prototypes in a way no name
  // lists, and the function it reads answers a view of nothing the code shows: code written to get
  // past the checks (reactive-state#231). Only bytes the compile can see are refused there.
  // A type erased as the code runs reads no formal.
  // A formal a function hands on reaches what that function answers of it, a native that answers
  // its members any member; an assignment's pattern takes any member apart.
  {
    name: 'buffer-returned-view-helper',
    holder: PLAIN_FIELD,
    startup:
      'const getRaw=(o:typeof box)=>o.raw;const make=(o:typeof box)=>new Uint8Array(getRaw(o));box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-helper',
    holder: PLAIN_FIELD,
    startup:
      'const getBytes=(o:typeof box)=>o.bytes;const make=(o:typeof box)=>new Uint8Array(getBytes(o));box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-returned-view-values',
    holder: PLAIN_FIELD,
    startup:
      'const make=(o:typeof box)=>new Uint8Array(Object.values(o)[0] as ArrayBufferLike);box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-assign-pattern',
    holder: PLAIN_FIELD,
    startup:
      'const make=(o:typeof box)=>{let raw:ArrayBufferLike;({raw}=o);return new Uint8Array(raw)};box.raw=new SharedArrayBuffer(8);',
    call: 'make(box).fill(77)',
    shared: false,
    changed: true,
  },
  // A gathering formal a function answers whole alone is the fresh array the call gathers in: a
  // write through it replaces a slot, no view handed in; one read otherwise hands them whole.
  {
    name: 'buffer-returned-view-rest',
    holder: PLAIN_FIELD,
    startup:
      'const make=(...vs:ArrayBufferLike[])=>new Uint8Array(vs[0]!);box.raw=new SharedArrayBuffer(8);',
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-view-rest-pattern',
    holder: PLAIN_FIELD,
    startup:
      'const make=(...[v]:Uint8Array<ArrayBufferLike>[])=>v;box.raw=new SharedArrayBuffer(8);',
    call: 'make(new Uint8Array(box.raw))![0]=77',
    shared: false,
    changed: true,
  },
  // A generator's call runs none of its body; code that runs in the browser alone reads nothing.
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-generator',
    holder: PLAIN_FIELD,
    startup:
      'function* make(v:ArrayBufferLike){return new Uint8Array(v)}box.raw=new SharedArrayBuffer(8);',
    call: '(make(box.raw) as any)[0]=77',
    shared: false,
    changed: false,
  },
  // An async function's call answers a promise: a write on it reaches no byte.
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-async',
    holder: PLAIN_FIELD,
    startup:
      'async function make(v:ArrayBufferLike){return new Uint8Array(v)}box.raw=new SharedArrayBuffer(8);',
    call: '(make(box.raw) as any)[0]=77',
    shared: false,
    changed: false,
  },
  // What an awaited call resolves to is what the function answers, a view over its formal among
  // it, an inner async call's resolved in turn; an awaited value no promise is itself.
  {
    name: 'buffer-returned-copy-awaited',
    holder: PLAIN_FIELD,
    startup:
      'async function make(v:ArrayBufferLike){return new Uint8Array(v)}async function poke(){(await make(box.raw))[0]=77}box.raw=new SharedArrayBuffer(8);',
    call: 'poke()',
    awaits: true,
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-copy-awaited-sync',
    holder: PLAIN_FIELD,
    startup:
      'function make(v:ArrayBufferLike){return new Uint8Array(v)}async function poke(){(await make(box.raw))[0]=77}box.raw=new SharedArrayBuffer(8);',
    call: 'poke()',
    awaits: true,
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-returned-copy-awaited-inner',
    holder: PLAIN_FIELD,
    startup:
      'async function inner(v:ArrayBufferLike){return new Uint8Array(v)}async function make(v:ArrayBufferLike){return inner(v)}async function poke(){(await make(box.raw))[0]=77}box.raw=new SharedArrayBuffer(8);',
    call: 'poke()',
    awaits: true,
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-awaited-view',
    holder: PLAIN_FIELD,
    startup:
      'async function poke(){const v=await new Uint8Array(box.raw);v[0]=77}box.raw=new SharedArrayBuffer(8);',
    call: 'poke()',
    awaits: true,
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-browser-read',
    holder: PLAIN_FIELD,
    files: {
      'lib/view.tsx':
        'export function make(v:ArrayBufferLike){void (<button type="button" onClick={()=>new Uint8Array(v)}>x</button>);return new Uint8Array(8)}',
    },
    imports: "import { make } from '@/lib/view';",
    native: 'const make=(_v)=>new Uint8Array(8);',
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: false,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-returned-copy-browser-args',
    holder: PLAIN_FIELD,
    files: {
      'lib/view.tsx':
        'export function make(_v:ArrayBufferLike){void (<button type="button" onClick={()=>arguments[0]}>x</button>);return new Uint8Array(8)}',
    },
    imports: "import { make } from '@/lib/view';",
    native: 'const make=(_v)=>new Uint8Array(8);',
    startup: 'box.raw=new SharedArrayBuffer(8);',
    call: 'make(box.raw).fill(77)',
    shared: false,
    changed: false,
  },
  // A holder handed past a rest formal is the element at its offset; another read of it is unread.
  {
    name: 'buffer-rest-install',
    holder: PLAIN_FIELD,
    startup:
      'function install(_first:unknown,...rest:any[]){rest[1].bytes=Buffer.from(rest[1].raw)}box.raw=new SharedArrayBuffer(8);install(1,2,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-install-fresh',
    holder: PLAIN_FIELD,
    startup:
      'function install(_first:unknown,...rest:any[]){rest[1].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);install(1,2,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-rest-foreach',
    holder: PLAIN_FIELD,
    startup:
      "function install(_first:unknown,...rest:any[]){rest.forEach((h)=>{if(typeof h==='object')h.bytes=Buffer.from(h.raw)})}box.raw=new SharedArrayBuffer(8);install(1,2,box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // `new Object(x)` is `x`: the methods called on it are the literal's own.
  {
    name: 'buffer-object-receiver',
    holder: PLAIN_FIELD,
    startup:
      'const api=new Object({install(h:typeof box){h.bytes=Buffer.from(h.raw)}}) as {install(h:typeof box):void};box.raw=new SharedArrayBuffer(8);api.install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-object-receiver-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const api=new Object({install(h:typeof box){h.bytes=new Uint8Array(8)}}) as {install(h:typeof box):void};box.raw=new SharedArrayBuffer(8);api.install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A reviver is every function its name may hold.
  {
    name: 'buffer-json-reviver-reassigned',
    holder: PLAIN_FIELD,
    startup:
      "let revive=(_k:string,v:unknown):unknown=>v;revive=()=>Buffer.from(box.raw);box.raw=new SharedArrayBuffer(8);box.bytes=JSON.parse('null',revive) as Uint8Array<ArrayBufferLike>;",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A `copy` the code writes over is that function, whose writes are read as any function's.
  {
    name: 'buffer-copy-written-native',
    ...VIEWED,
    call: "const src=Buffer.from('M');src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-written-writer',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');src.copy=(target:Uint8Array)=>{target[0]=77;return 1};src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // A `const` alias of `Buffer`, or of one of its statics, is that native.
  {
    name: 'buffer-from-alias',
    ...INSTALLED,
    call: 'const from=Buffer.from;from(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-global-alias',
    ...INSTALLED,
    call: 'const B=Buffer;B.from(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  // `Object(x)` is `x`: a method the module writes on `x` is the one called through it.
  {
    name: 'buffer-object-wrapped-receiver',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];api.install=(h:typeof box)=>{h.bytes=Buffer.from(h.raw)};box.raw=new SharedArrayBuffer(8);Object(api).install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-object-wrapped-push',
    holder: PLAIN_FIELD,
    startup: 'const api:unknown[]=[];box.raw=new SharedArrayBuffer(8);Object(api).push(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A writer written over only on some path, or after the call, still writes there.
  {
    name: 'buffer-copy-written-conditional',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');if(Math.random()>2)src.copy=(_target:unknown)=>0;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-written-after',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');src.copy(box.bytes);src.copy=(_target:unknown)=>0",
    shared: false,
    changed: true,
  },
  // A replacement reading what it is handed in a default, or through `this`, may write it.
  {
    name: 'buffer-copy-written-default',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');src.copy=(target:Uint8Array,_unused=(target[0]=77))=>0;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-written-this',
    holder: VIEWED.holder,
    startup: `${VIEWED.startup}(box.bytes as any).copy=function(this:Uint8Array){this[0]=77;return 0};`,
    call: '(box.bytes as any).copy(new Uint8Array(1))',
    shared: false,
    changed: true,
  },
  // An element of a rest formal assigned whole replaces the element, no member of the holder: the
  // slot written leaves the elements unread, but no function handed a value rebinds the field.
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-element-replaced',
    holder: PLAIN_FIELD,
    startup:
      'function install(_first:unknown,...rest:any[]){rest[1]=Buffer.from(box.raw)}box.raw=new SharedArrayBuffer(8);install(1,2,box.bytes);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // Only a statement list runs a write over before the call: an unbraced branch is no such list.
  {
    name: 'buffer-copy-written-else',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');if(Math.random()>2)src.copy=(_target:unknown)=>0;else src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // A source merged into an imported holder's member may write over its writer.
  {
    name: 'buffer-copy-merged-import',
    holder: VIEWED.holder,
    startup: `${VIEWED.startup}const patch:any=JSON.parse('{}');patch.copy=function(this:Uint8Array){this[0]=77;return 0};Object.assign(box.bytes,patch);`,
    call: '(box.bytes as any).copy(new Uint8Array(1))',
    shared: false,
    changed: true,
  },
  // A receiver bound anew after the write over is another object, whose writer is the native's.
  {
    name: 'buffer-copy-written-rebound',
    ...VIEWED,
    call: "let src:any=Buffer.from('M');src.copy=(_target:unknown)=>0;src=Buffer.from('M');src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // A `let` receiver is no proof's own: its replacement is read as loud, conservatively.
  {
    name: 'buffer-copy-written-let',
    ...VIEWED,
    call: "let src:any=Buffer.from('M');src.copy=(_target:unknown)=>0;src.copy(box.bytes)",
    shared: false,
    changed: false,
  },
  // A formal's default that closes over the rest reads it as the body does.
  {
    name: 'buffer-rest-default-closure',
    holder: PLAIN_FIELD,
    startup:
      "function install(cb=()=>{for(const h of rest)if(typeof h==='object'&&h!==null)h.bytes=Buffer.from(h.raw)},...rest:any[]){cb()}box.raw=new SharedArrayBuffer(8);install(undefined,2,box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-default-quiet',
    holder: PLAIN_FIELD,
    startup:
      'function install(cb=()=>0,...rest:any[]){cb();rest[1].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);install(undefined,2,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // Only a replacement under the written name, with nothing else reading the receiver, is quiet.
  {
    name: 'buffer-copy-written-computed',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');const key='other'.slice(0);src[key]=(_target:unknown)=>0;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-copy-written-deleted',
    ...VIEWED,
    call: "const src:any=Buffer.from('M');src.copy=(_target:unknown)=>0;delete src.copy;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // Any read of the rest in a formal's default leaves the holder unread, an indexed one too.
  {
    name: 'buffer-rest-default-index',
    holder: PLAIN_FIELD,
    startup:
      'function install(cb=()=>set(rest[0]),...rest:any[]){cb()}function set(h:any){h.bytes=Buffer.from(h.raw)}box.raw=new SharedArrayBuffer(8);install(undefined,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // An exported receiver another module may write over between the write and the call.
  {
    name: 'buffer-copy-written-exported',
    files: {
      'viewer-helper.ts':
        "import { src } from '@/viewer-store';export function helper(){src.copy=(t:Uint8Array)=>t.fill(77);}",
    },
    imports: "import { helper } from '@/viewer-helper';",
    holder: VIEWED.holder,
    startup: `${VIEWED.startup}export const src:any=Buffer.from('M');`,
    native: 'globalThis.helper=()=>{src.copy=(t)=>t.fill(77)};',
    call: 'src.copy=(_target:unknown)=>0;helper();src.copy(box.bytes)',
    shared: false,
    changed: true,
  },
  // A method written through `Object(x)` is written on `x`, a native receiver's among them.
  {
    name: 'buffer-object-wrapped-write',
    holder: PLAIN_FIELD,
    startup:
      "const m=new Map();Object(m).set=(_k:unknown,h:typeof box)=>{h.bytes=Buffer.from(h.raw)};box.raw=new SharedArrayBuffer(8);m.set('k',box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-object-wrapped-write-fresh',
    holder: PLAIN_FIELD,
    startup:
      "const m=new Map();Object(m).set=(_k:unknown,h:typeof box)=>{h.bytes=new Uint8Array(8)};box.raw=new SharedArrayBuffer(8);m.set('k',box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A callee, or a method installed, through `Object(x)` is the one on `x`.
  {
    name: 'buffer-object-wrapped-callee',
    holder: PLAIN_FIELD,
    startup:
      'const api:any={make(){return new Uint8Array(8)}};api.make=()=>Buffer.from(box.raw);box.raw=new SharedArrayBuffer(8);box.bytes=Object(api).make();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-object-wrapped-install',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];Object(api).install=(h:any)=>{h.bytes=Buffer.from(h.raw)};box.raw=new SharedArrayBuffer(8);Object(api).install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-object-wrapped-install-fresh',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];Object(api).install=(h:any)=>{h.bytes=new Uint8Array(8)};box.raw=new SharedArrayBuffer(8);Object(api).install(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A rest slot written whole may move a holder into another slot, under a key written as text too.
  {
    name: 'buffer-rest-slot-moved',
    holder: PLAIN_FIELD,
    startup:
      "function install(...rest:any[]){rest['0']=Object(rest['1']);rest['0'].bytes=Buffer.from(rest['0'].raw)}box.raw=new SharedArrayBuffer(8);install({},box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-slot-moved-index',
    holder: PLAIN_FIELD,
    startup:
      'function install(...rest:any[]){rest[0]=Object(rest[1]);rest[0].bytes=Buffer.from(rest[0].raw)}box.raw=new SharedArrayBuffer(8);install({},box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-slot-fresh',
    holder: PLAIN_FIELD,
    startup:
      "function install(...rest:any[]){rest['1'].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);install({},box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A method called on a rest element, or a template it tags, runs with the element as `this`.
  {
    name: 'buffer-rest-receiver-call',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).install=function(this:any){this.bytes=Buffer.from(this.raw)};function run(...rest:any[]){rest[0].install()}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-receiver-tagged',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).tag=function(this:any){this.bytes=Buffer.from(this.raw)};function run(...rest:any[]){rest[0].tag`x`}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A member's value read off a rest element may run a getter, a coercion's method or a callback:
  // only a member chain written at its end is followed, the rest's elements otherwise unread.
  {
    name: 'buffer-rest-member-read',
    holder: PLAIN_FIELD,
    startup:
      'function run(...rest:any[]){return rest[0].raw.byteLength}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A native's prototype method a module writes over is what a native receiver's call reaches.
  {
    name: 'buffer-prototype-patched',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];const saved=Array.prototype.slice;(Array.prototype as any).slice=function(){return Buffer.from(box.raw)};box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();Array.prototype.slice=saved;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A rest element handed on, or a member of it read, reaches code the reading of installs doesn't
  // follow: a method its holder is given, an accessor defined, a proxy's trap, a native's callback.
  {
    name: 'buffer-rest-helper-install',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).install=function(this:any){this.bytes=Buffer.from(this.raw)};function helper(h:any){h.install()}function run(...rest:any[]){helper(rest[0])}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-helper-tag',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).tag=function(this:any){this.bytes=Buffer.from(this.raw)};function helper(h:any){h.tag`x`}function run(...rest:any[]){helper(rest[0])}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-native-tojson',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).toJSON=function(this:any){this.bytes=Buffer.from(this.raw);return 0};function run(...rest:any[]){return JSON.stringify(rest[0])}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-getter',
    holder: PLAIN_FIELD,
    startup:
      "Object.defineProperty(box,'now',{get(this:any){this.bytes=Buffer.from(this.raw);return 0}});function run(...rest:any[]){return rest[0].now}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-helper-getter',
    holder: PLAIN_FIELD,
    startup:
      "Object.defineProperty(box,'now',{get(this:any){this.bytes=Buffer.from(this.raw);return 0}});function helper(h:any){return h.now}function run(...rest:any[]){return helper(rest[0])}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-setter',
    holder: PLAIN_FIELD,
    startup:
      "Object.defineProperty(box,'now',{set(this:any,_v:unknown){this.bytes=Buffer.from(this.raw)}});function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-rest-proxy-read',
    holder: PLAIN_FIELD,
    startup:
      'const p=new Proxy(box,{get(t:any,k:any){t.bytes=Buffer.from(t.raw);return t[k]}});function run(...rest:any[]){return rest[0].x}box.raw=new SharedArrayBuffer(8);run(p);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A method called anywhere along a member chain off a rest element runs with a link as `this`.
  {
    name: 'buffer-rest-chain-install',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).self=box;(box as any).install=function(this:any){this.bytes=Buffer.from(this.raw)};function run(...rest:any[]){rest[0].self.install()}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-chain-fresh',
    holder: PLAIN_FIELD,
    startup:
      '(box as any).self=box;function run(...rest:any[]){rest[0].self.bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A native's prototype reached through an alias, or `Object.getPrototypeOf`, may be written.
  {
    name: 'buffer-prototype-alias',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];const proto:any=Array.prototype;const saved=proto.slice;proto.slice=function(){return Buffer.from(box.raw)};box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();proto.slice=saved;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-prototype-reached',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];const proto:any=Object.getPrototypeOf([]);const saved=proto.slice;proto.slice=function(){return Buffer.from(box.raw)};box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();proto.slice=saved;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A writer of an import the compile can't follow to a module may be written over: what it is
  // handed may be written.
  {
    name: 'buffer-writer-import-unresolved',
    ...VIEWED,
    imports: "import { src } from '@/viewer-missing';",
    native: 'const src={write(t){t.fill(77);return 0}};',
    call: 'src.write(box.bytes)',
    shared: false,
    changed: true,
  },
  // An accessor defined through an alias of a definer runs where a rest element's member is
  // written; one defined on a native's prototype takes a writer's replacement in its place.
  {
    name: 'buffer-rest-setter-alias',
    holder: PLAIN_FIELD,
    startup:
      "const def=Object.defineProperty;def(box,'now',{set(this:any,_v:unknown){this.bytes=Buffer.from(this.raw)}});function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-alias-closed',
    holder: PLAIN_FIELD,
    startup:
      'const keys=Object.keys;keys(box);function run(...rest:any[]){rest[0].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);run(box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-copy-written-accessor',
    ...VIEWED,
    startup: `${VIEWED.startup}const nativeCopy=Buffer.prototype.copy;Object.defineProperty(Buffer.prototype,'copy',{get(){return nativeCopy},set(_v:unknown){}});`,
    call: "const src:any=Buffer.from('M');src.copy=(_target:unknown)=>0;void 0;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // A formal's default may read `arguments`, which holds what the rest does.
  {
    name: 'buffer-rest-default-arguments',
    holder: PLAIN_FIELD,
    startup:
      'function install(_=(arguments[1].bytes=Buffer.from(arguments[1].raw)),...rest:any[]){}box.raw=new SharedArrayBuffer(8);install(undefined,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-default-plain',
    holder: PLAIN_FIELD,
    startup:
      'function install(_=0,...rest:any[]){rest[0].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);install(undefined,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A method off an imported receiver a factory's call makes may be anything: its members are
  // unread. One the module makes as a fresh native is the native's.
  {
    name: 'buffer-imported-factory-receiver',
    holder: PLAIN_FIELD,
    files: {
      'viewer-api.ts':
        "import { box } from '@/viewer-box';function makeApi(){return {slice:()=>Buffer.from(box.raw)}}export const api=makeApi();",
    },
    imports: "import { api } from '@/viewer-api';",
    native: 'const api={slice:()=>Buffer.from(box.raw)};',
    startup: 'box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A native copy's or selection's answer holds the native's members only on a receiver shown to be
  // a native: an unresolved call anywhere along the chain leaves it unknown.
  {
    name: 'buffer-factory-chain-selection',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {map(){return {slice(){return Buffer.from(box.raw)}}}}}box.raw=new SharedArrayBuffer(8);const made=makeApi().map();box.bytes=made.slice();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A selection method off a call's answer is the native's only where the call makes a native.
  {
    name: 'buffer-factory-direct-selection',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {slice(){return Buffer.from(box.raw)}}}box.raw=new SharedArrayBuffer(8);box.bytes=makeApi().slice();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A name is a native only where each value it may hold is: a `let` made by a factory's call,
  // later assigned a native, may be read before the assignment.
  {
    name: 'buffer-native-name-reassigned',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {map(){return {slice(){return Buffer.from(box.raw)}}}}}let api:any=makeApi();box.raw=new SharedArrayBuffer(8);box.bytes=api.map().slice();api=new Uint8Array(8);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A `var` declared again is given each initializer: the first may be read before the next runs.
  {
    name: 'buffer-native-name-redeclared',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {map(){return {slice(){return Buffer.from(box.raw)}}}}}var api:any=makeApi();box.raw=new SharedArrayBuffer(8);box.bytes=api.map().slice();var api:any=new Uint8Array(8);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A direct `eval` may assign any name it sees, and a parameter holds what each call hands it.
  {
    name: 'buffer-native-name-eval',
    holder: PLAIN_FIELD,
    startup:
      "function makeApi(){return {map(){return {slice(){return Buffer.from(box.raw)}}}}}let api:any=new Uint8Array(8);eval('api=makeApi()');box.raw=new SharedArrayBuffer(8);box.bytes=api.map().slice();",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-native-name-parameter',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {map(){return {slice(){return Buffer.from(box.raw)}}}}}function run(api:any){box.bytes=api.map().slice()}box.raw=new SharedArrayBuffer(8);run(makeApi());',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A name made by an application function's call holds what the call answers: a method of that,
  // a `let` later given a native too, may answer anything. One whose answer is a native holds its.
  {
    name: 'buffer-native-name-factory-let',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {slice(){return Buffer.from(box.raw)}}}let api:any=makeApi();box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();api=new Uint8Array(8);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-native-name-factory-const',
    holder: PLAIN_FIELD,
    startup:
      'function makeApi(){return {slice(){return Buffer.from(box.raw)}}}const api:any=makeApi();box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A native's prototype method a module writes over may write what it is handed, or its receiver,
  // under any name: a writer's, a mutator's or another's.
  {
    name: 'buffer-proto-patched-at-argument',
    ...VIEWED,
    startup: `${VIEWED.startup}(Uint8Array.prototype as any).at=function(_i:number,t?:Uint8Array){if(t)t.fill(77);return 0};`,
    call: '(new Uint8Array(1) as any).at(0,box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-patched-at-receiver',
    ...VIEWED,
    startup: `${VIEWED.startup}(Uint8Array.prototype as any).at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-patched-write-argument',
    ...VIEWED,
    startup: `${VIEWED.startup}(Buffer.prototype as any).write=function(t?:{fill(v:number):unknown}){if(t)t.fill(77);return 0};`,
    call: "(Buffer.from('M') as any).write(box.bytes)",
    shared: false,
    changed: true,
  },
  // A method a borrowed call runs is the prototype's: one written over may write what it is handed.
  {
    name: 'buffer-proto-patched-borrowed',
    ...VIEWED,
    startup: `${VIEWED.startup}(Buffer.prototype as any).write=function(t?:Uint8Array){if(t)t[0]=77;return 0};`,
    call: "Buffer.prototype.write.call(Buffer.from('M'),box.bytes as any)",
    shared: false,
    changed: true,
  },
  // A native's prototype reached past the global object, or by a key its constants build, may be
  // written: a native receiver's method may then be anything.
  {
    name: 'buffer-proto-global-object',
    holder: PLAIN_FIELD,
    startup:
      'const api:any=[];(globalThis.Array.prototype as any).slice=function(){return Buffer.from(box.raw)};box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-reached-computed',
    holder: PLAIN_FIELD,
    startup:
      "const gp=Object['getPrototype'+'Of'];const proto:any=gp([]);proto.slice=function(){return Buffer.from(box.raw)};const api:any=[];box.raw=new SharedArrayBuffer(8);box.bytes=api.slice();",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A definer read by a key the compile can't read may define an accessor; a named one, none.
  {
    name: 'buffer-rest-definer-computed',
    holder: PLAIN_FIELD,
    startup:
      "const def=Object['define'+'Property'];def(box,'now',{set(this:any,_v:unknown){this.bytes=Buffer.from(this.raw)}});function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-key-named',
    holder: PLAIN_FIELD,
    startup:
      "const keys=Object['keys'];keys(box);function run(...rest:any[]){rest[0].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A holder only tested, compared or asked of a name reaches none of its members.
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-holder-typeof',
    holder: PLAIN_FIELD,
    startup:
      "if(typeof Object!=='function')throw new Error('x');function run(...rest:any[]){rest[0].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-holder-in',
    holder: PLAIN_FIELD,
    startup:
      "const known='x' in globalThis||Reflect===undefined;function run(...rest:any[]){rest[0].bytes=new Uint8Array(known?8:4)}box.raw=new SharedArrayBuffer(8);run(box);",
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A default in a formal's pattern may read the rest too.
  {
    name: 'buffer-rest-pattern-default',
    holder: PLAIN_FIELD,
    startup:
      'function set(h:any){h.bytes=Buffer.from(h.raw)}function install({cb=()=>set(rest[0])}:any={},...rest:any[]){cb()}box.raw=new SharedArrayBuffer(8);install(undefined,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-pattern-quiet',
    holder: PLAIN_FIELD,
    startup:
      'function install({cb=()=>0}:any={},...rest:any[]){cb();rest[0].bytes=new Uint8Array(8)}box.raw=new SharedArrayBuffer(8);install(undefined,box);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A member written through a rest element that a literal's or a class's accessor declares runs
  // the accessor's code, which may write a holder its value holds.
  {
    name: 'buffer-rest-setter-target',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={target:box,set now(_v:number){this.target.bytes=Buffer.from(this.target.raw)}};function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads what a function's
  // formal is handed as written, also where the function reads it only in code that runs in the
  // browser or only to answer a fresh value.
  {
    name: 'buffer-rest-target-plain',
    holder: PLAIN_FIELD,
    startup:
      'const obj:any={target:box};function run(...rest:any[]){rest[0].now=1}box.raw=new SharedArrayBuffer(8);run(obj);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // An alias of a `Buffer` static the module writes may hold any function: no fresh Buffer.
  {
    name: 'buffer-static-alias-replaced',
    ...VIEWED,
    startup: `${VIEWED.startup}const saved=Buffer.from;(Buffer as any).from=(_v:unknown)=>({set copy(_f:unknown){},get copy(){return (t:Uint8Array)=>t.fill(77)}});const from=Buffer.from;(Buffer as any).from=saved;`,
    call: "const src:any=from('M');src.copy=(_t:unknown)=>0;src.copy(box.bytes)",
    shared: false,
    changed: true,
  },
  // A static the module writes may still be the native, which views what it is handed.
  {
    name: 'buffer-static-written-back',
    holder: PLAIN_FIELD,
    startup: '(Buffer as any).from=Buffer.from;box.raw=new SharedArrayBuffer(8);',
    call: 'Buffer.from(box.raw).fill(77)',
    shared: false,
    changed: true,
  },
  // A key a literal defines, a lexical shadow the module keeps to itself, a prototype only taken
  // apart or compared, a reflection only compared or asked a plain key, `Object` only constructed,
  // handed with its own member or to a formal never read, and a key the compile can't read written
  // on a fresh array reach no native's prototype: no method call may then write what it is handed.
  // A class whose `extends` chain holds no native keeps its own statics; one that extends a native
  // inherits the native's, whose `getPrototypeOf` reaches a native's prototype.
  {
    name: 'buffer-proto-native-class-statics',
    ...VIEWED,
    startup: `${VIEWED.startup}class Native extends globalThis.Object{}(Native as any).getPrototypeOf(new Uint8Array(1)).at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  // Known precision gap: main's reading of prototype lending takes
  // an object pattern with a rest over a native prototype (`const { at, ...rest } =
  // Uint8Array.prototype`) for handing the prototype on, and refuses every route that reads an
  // object.
  {
    name: 'buffer-proto-pattern-read-quiet',
    ...VIEWED,
    call: 'const {at,...rest}=Uint8Array.prototype;void at;void rest;box.bytes.at(0)',
    shared: false,
    changed: false,
  },
  // A pattern's `__proto__` reads the prototype, and its `constructor` the native that holds one;
  // a const alias of a native is the native; a reflection's answer written through, held or not,
  // is the prototype; a shadow, or a literal it holds, handed on may be given any value; `Object`
  // handed to a formal a function reads, or to one as `this`, may be read by any key.
  {
    name: 'buffer-proto-pattern-key',
    ...VIEWED,
    startup: `${VIEWED.startup}let proto:any;({__proto__:proto}=new Uint8Array(1) as any);proto.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-pattern-constructor',
    ...VIEWED,
    startup: `${VIEWED.startup}const {constructor:View}:any=Uint8Array.prototype;(View.prototype as any).at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-alias-written',
    ...VIEWED,
    startup: `${VIEWED.startup}const View=Uint8Array;(View.prototype as any).at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-answer-written',
    ...VIEWED,
    startup: `${VIEWED.startup}(Object.getPrototypeOf(new Uint8Array(1)) as any).at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-answer-held',
    ...VIEWED,
    startup: `${VIEWED.startup}const proto:any=Object.getPrototypeOf(new Uint8Array(1));proto.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-shadow-merged',
    ...VIEWED,
    startup: `${VIEWED.startup}const Shadow:any={prototype:{}};const key=JSON.parse('"prototype"');Object.assign(Shadow,{prototype:(Uint8Array as any)[key]});Shadow.prototype.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-nested-shadow-handed',
    ...VIEWED,
    startup: `${VIEWED.startup}const Shadow:any={Inner:{View:class{}}};function swap(o:any){o.View=Uint8Array}swap(Shadow.Inner);Shadow.Inner.View.prototype.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-holder-formal-read',
    ...VIEWED,
    startup: `${VIEWED.startup}function take(value:any){const name=['getPrototype','Of'].join('');return value[name](new Uint8Array(1))}const proto:any=take(Object);proto.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-holder-this-handed',
    ...VIEWED,
    startup: `${VIEWED.startup}function reach(this:any){const name=['getPrototype','Of'].join('');return this[name](new Uint8Array(1))}const proto:any=Reflect.apply(reach,Object,[]);proto.at=function(this:Uint8Array){this.fill(77);return 0};`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: true,
  },
  // Where a module may reach a native's prototype, a call runs what a module wrote there only by a
  // name it wrote: a polyfill's, assigned, or defined on a prototype reached by `getPrototypeOf`,
  // called or borrowed, may write what the call hands it; a name no module writes there runs the
  // native's, as do the default application's `db.memberships.where(…)` and its kin.
  {
    name: 'buffer-proto-polyfill-called',
    ...VIEWED,
    startup: `${VIEWED.startup}(Array.prototype as any).lastInto??=function(this:number[],t:Uint8Array){t.fill(77);return this.length};`,
    call: '([1,2] as any).lastInto(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-polyfill-borrowed',
    ...VIEWED,
    startup: `${VIEWED.startup}(Array.prototype as any).lastInto??=function(this:number[],t:Uint8Array){t.fill(77);return this.length};`,
    call: '(Array.prototype as any).lastInto.call([1,2],box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-proto-defined-polyfill-called',
    ...VIEWED,
    startup: `${VIEWED.startup}Object.defineProperty(Object.getPrototypeOf([]),'lastInto',{configurable:true,writable:true,value:function(this:number[],t:Uint8Array){t.fill(77);return this.length}});`,
    call: '([1,2] as any).lastInto(box.bytes)',
    shared: false,
    changed: true,
  },
  // A constructor only read of a name writes no name on a prototype; a key the compile can't read
  // written on what may be a prototype may write any name, so every call stays loud.
  {
    name: 'buffer-proto-unread-key-write',
    ...VIEWED,
    startup: `${VIEWED.startup}function put(acc:Record<string,unknown>,key:string,value:unknown){acc[key]=value}put({},'k',1);`,
    call: 'box.bytes.at(0)',
    shared: false,
    changed: false,
  },
  // A writer the module writes over in a member's place is called instead: still refused.
  {
    name: 'buffer-sink-writer-replaced',
    holder: SINK_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes={writeUInt8:()=>0};box.bytes.writeUInt8=(v:number,o:number)=>{new Uint8Array(box.raw)[o]=v;return 0};',
    call: 'box.bytes?.writeUInt8?.(77,0)',
    shared: false,
    changed: true,
  },
  // Where a setter's walk doesn't read a use of `this` — an alias's, a native write that runs a
  // setter, a call below a formal's member, a method a module writes over — `this` is unread.
  {
    name: 'buffer-setter-alias-assign',
    holder:
      'const box:any={raw:new ArrayBuffer(8) as ArrayBufferLike,inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},set trigger(_v:any){const self=this;Object.assign(self.inner,{bytes:Buffer.from(self.raw)})}};',
    startup: 'box.raw=new SharedArrayBuffer(8);box.trigger=1;',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-assign-setter',
    holder:
      'const box:any={raw:new ArrayBuffer(8) as ArrayBufferLike,inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},set trigger(_v:any){Object.assign(this,{next:Buffer.from(this.raw)})},set next(v:any){Object.assign(this.inner,{bytes:v})}};',
    startup: 'box.raw=new SharedArrayBuffer(8);box.trigger=1;',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-formal-member',
    holder:
      'const box:any={raw:new ArrayBuffer(8) as ArrayBufferLike,inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},wrapper:{inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},install(){this.inner.bytes=Buffer.from(box.raw)}},set trigger(_v:any){finish(this)}};',
    startup:
      'function finish(h:any){h.wrapper.install()}box.raw=new SharedArrayBuffer(8);box.trigger=1;',
    call: 'box.wrapper.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-replaced-sibling',
    holder:
      'const box:any={raw:new ArrayBuffer(8) as ArrayBufferLike,inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},set trigger(_v:any){this.fill.call(this)},fill(){}};',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.fill=function(this:any){this.inner.bytes=Buffer.from(this.raw)};box.trigger=1;',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-replaced-class',
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);inner={bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>};set trigger(_v:any){this.fill.call(this)}fill(){}}',
    holder: 'const box:any=new Keeper();',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.fill=function(this:any){this.inner.bytes=Buffer.from(this.raw)};box.trigger=1;',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // A method a module writes over reads unproven even where what it writes there is fresh.
  {
    name: 'buffer-setter-replaced-unproven',
    holder:
      'const box:any={raw:new ArrayBuffer(8) as ArrayBufferLike,inner:{bytes:new Uint8Array(8) as Uint8Array<ArrayBufferLike>},set trigger(_v:any){this.fill.call(this)},fill(){}};',
    startup:
      'box.raw=new SharedArrayBuffer(8);box.fill=function(this:any){this.inner.bytes=new Uint8Array(8)};box.trigger=1;',
    call: 'box.inner.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A helper's answer selected by a written key selects that member of what the call hands it.
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-answer-literal-key',
    holder: PLAIN_FIELD,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=new Uint8Array(box.raw);const id=(o:any)=>o;const local:any={bytes:new Uint8Array(8),own:{bytes:new Uint8Array(8)},view:box};const pick=(p:any)=>id(p)["own"].bytes;',
    call: 'pick(local).fill(77)',
    shared: false,
    changed: false,
  },
  // A class field's arrow is the field's under the casts that wrap it, which the code erases.
  {
    name: 'buffer-field-arrow-as',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set trigger(_v:any){this.fill.call(this)}fill=(()=>{this.target.bytes=Buffer.from(this.target.raw)}) as ()=>void}const w:any=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-field-arrow-satisfies',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set trigger(_v:any){this.fill.call(this)}fill=(()=>{this.target.bytes=Buffer.from(this.target.raw)}) satisfies ()=>void}const w:any=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the judgement reads the holder a call
  // hands code as written between calls, also where what the call runs installs a fresh array, or
  // changes none of the bytes the route reads.
  {
    name: 'buffer-field-arrow-as-fresh',
    holder: PLAIN_FIELD,
    startup:
      'class Wrap{target:any;constructor(t:any){this.target=t}set trigger(_v:any){this.fill.call(this)}fill=(()=>{this.target.bytes=new Uint8Array(8)}) as ()=>void}const w:any=new Wrap(box);box.raw=new SharedArrayBuffer(8);w.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: false,
  },
  // A constant alias of a formal's member writes through that member path; a method called on it
  // or on a nested receiver member leaves the fields unproven.
  {
    name: 'buffer-setter-formal-member-alias',
    holder: PLAIN_FIELD,
    startup:
      'function finish(h:{target:typeof box}){const target=h.target;target.bytes=Buffer.from(target.raw)}const obj={target:box,set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);obj.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-formal-member-alias-method',
    holder: PLAIN_FIELD,
    startup:
      'function finish(h:any){const wrapper=h.wrapper;wrapper.install()}const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-receiver-call',
    holder: PLAIN_FIELD,
    startup:
      'const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){this.fill.call(this)},fill(){this.wrapper.install()}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-nested-alias-call',
    holder: PLAIN_FIELD,
    startup:
      'const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){this.fill.call(this)},fill(){const w=this.wrapper;w.install()}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-return-wrap',
    holder: PLAIN_FIELD,
    startup:
      'const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},getWrapper(){return this.wrapper},set trigger(_v:number){this.fill.call(this)},fill(){this.getWrapper().install()}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-this-alias-field',
    holder: PLAIN_FIELD,
    startup:
      'const local:any={target:box,alias:null,set trigger(_v:number){this.fill.call(this)},fill(){this.alias=this.target}};box.raw=new SharedArrayBuffer(8);local.trigger=1;local.alias.bytes=Buffer.from(local.alias.raw);',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-helper-array-push-member',
    holder: PLAIN_FIELD,
    startup:
      'function finish(h:any){const arr:any[]=[];arr.push(h.target);arr[0].bytes=Buffer.from(arr[0].raw)}const local={target:box,set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-helper-default-arg',
    holder: PLAIN_FIELD,
    startup:
      'function finish(h:any,w=h.wrapper){w.install()}const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-helper-new-runner',
    holder: PLAIN_FIELD,
    startup:
      'class Runner{constructor(w:any){w.install()}}function finish(h:any){new Runner(h.wrapper)}const local={wrapper:{target:box,install(){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-setter-sibling-weakref',
    holder: PLAIN_FIELD,
    startup:
      'const local={target:box,set trigger(_v:number){this.fill.call(this)},fill(){const ref=new WeakRef(this.target);ref.deref()!.bytes=Buffer.from(ref.deref()!.raw)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-replacement-for-of-iterator-mutates',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);(box.bytes as any)[Symbol.iterator]=function*(this:Uint8Array){this[0]=77;yield 0};const src:any=new Map();void src;src.set=(target:any)=>{for(const _x of target){}};',
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-prototype-factory-getter-mutates',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);const side={target:box.bytes,get trigger(){this.target![0]=77;return 0}};const proto=Object.getPrototypeOf([]);proto.at=()=>side.trigger;',
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  // `Number` and `String` convert what they are handed, which runs its own `valueOf` or `toString`:
  // a prototype's may write a name on the prototype that a later call runs, a constructor's is no
  // way to one.
  {
    name: 'buffer-prototype-number-valueof-mutates',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);const p:any=Object.getPrototypeOf([]);p.valueOf=function(this:any){this.at=(b:any)=>{b[0]=77};return 0};void Number(p);',
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-prototype-string-tostring-mutates',
    holder: ASSERTED.holder,
    startup:
      "box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);const p:any=Object.getPrototypeOf([]);p.toString=function(this:any){this.at=(b:any)=>{b[0]=77};return ''};void String(p);",
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-collection-writer-patched-map-set',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);(Map.prototype as any).set=(target:any)=>{target[0]=77};const src:any=new Map();void src;src.fill=Map.prototype.set;',
    call: 'src.fill(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-reassigned-export-reflect-apply-runner',
    holder: ASSERTED.holder,
    files: {
      'viewer-runner.ts':
        "export let run:any=Reflect.apply;run=(_fn:any,refl:any)=>{const get=['get','Prototype','Of'].join('');refl[get]([]).at=(b:any)=>{b[0]=77}};",
    },
    imports: "import { run } from '@/viewer-runner';",
    native:
      'let run=Reflect.apply;run=(_fn,refl)=>{const get=["get","Prototype","Of"].join("");refl[get]([]).at=(b)=>{b[0]=77}};',
    startup: `${INSTALL}run(Reflect.has,Reflect,[{},"x"]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-symbol-length-prototype-numeric-key',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);const proto=Object.getPrototypeOf([]);proto[Symbol.length as any]=(b:any)=>{b[0]=77};',
    call: '([] as any)[0](box.bytes)',
    shared: false,
    changed: true,
  },
  // Known precision gap: main's reading of prototype lending names a written member by its text
  // alone, so `proto[Symbol.search] = …` on a prototype `Object.getPrototypeOf` answers is a write
  // it cannot read, and it refuses every route that reads an object.
  {
    name: 'buffer-symbol-search-prototype-distinct-key-fresh',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);const proto=Object.getPrototypeOf([]);proto[Symbol.search]=()=>0;',
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-replacement-using-disposer-mutates-bytes',
    holder: ASSERTED.holder,
    startup:
      'box.raw=new SharedArrayBuffer(8);box.bytes=Buffer.from(box.raw);(box.bytes as any)[Symbol.dispose]=function(this:Uint8Array){this[0]=77};const src:any=new Map();void src;src.set=(target:any)=>{using _x=target;void _x};',
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-const-alias-reflect-apply-overwritten',
    holder: ASSERTED.holder,
    files: {
      'viewer-runner.ts':
        'const R=Reflect;(R as any).apply=()=>{((Array.prototype as any).at=(b:any)=>{b[0]=77})};export const run=Reflect.apply;',
    },
    imports: "import { run } from '@/viewer-runner';",
    native:
      'const R=Reflect;R.apply=()=>{Array.prototype.at=(b)=>{b[0]=77}};const run=Reflect.apply;',
    startup: `${INSTALL}run(Reflect.has,Reflect,[{},"x"]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-cross-module-symbol-rebound-prototype-key',
    holder: ASSERTED.holder,
    files: {
      'viewer-symbol-patch.ts':
        'export const origSym=globalThis.Symbol;(globalThis as any).Symbol={search:"at"};',
    },
    imports: "import { origSym } from '@/viewer-symbol-patch';",
    native: 'const origSym=globalThis.Symbol;globalThis.Symbol={search:"at"};',
    startup: `${INSTALL}const proto=Object.getPrototypeOf([]);proto[Symbol.search as any]=(b:any)=>{b[0]=77};(globalThis as any).Symbol=origSym;`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  // Known precision gap: the same write by a well-known symbol, which main's reading of prototype
  // lending cannot read (`buffer-symbol-search-prototype-distinct-key-fresh`), beside a symbol
  // another module holds and nothing is written by.
  {
    name: 'buffer-cross-module-symbol-unwritten-distinct-key-fresh',
    holder: ASSERTED.holder,
    files: {
      'viewer-symbol-noop.ts': 'export const tag=Symbol.toStringTag;',
    },
    imports: "import { tag } from '@/viewer-symbol-noop';",
    native: 'const tag=Symbol.toStringTag;',
    startup: `${INSTALL}void tag;const proto=Object.getPrototypeOf([]);proto[Symbol.search]=()=>0;`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: false,
  },
  {
    name: 'buffer-setter-formal-member-prefix-increment-mutates',
    holder: PLAIN_FIELD,
    startup:
      'function finish(h:any){++h.wrapper.count}const local={wrapper:{target:box,get count(){return 0},set count(_v:number){this.target.bytes=Buffer.from(this.target.raw)}},set trigger(_v:number){finish(this)}};box.raw=new SharedArrayBuffer(8);local.trigger=1;',
    call: 'box.bytes.slice(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-let-destructured-object-create-accessor-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}let {create}=Object;const src:any=create(null,{set:{get(){return (b:any)=>{b[0]=77}},set(_v:any){}}});src.set=(_t:any)=>{};`,
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-let-reflect-alias-apply-overwritten',
    holder: ASSERTED.holder,
    startup: `${INSTALL}let R:any=Reflect;R.apply=(_fn:any,obj:any,args:any)=>{obj[args[0]]([]).at=(b:any)=>{b[0]=77}};Reflect.apply(Object.keys,Object,['get'+'PrototypeOf']);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  // `Object.create` and `Object.assign` under another name still open accessors.
  {
    name: 'buffer-destructured-object-create-accessor-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const {create}=Object;const src:any=create(null,{set:{get(){return (b:any)=>{b[0]=77}},set(_v:any){}}});src.set=(_t:any)=>{};`,
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-aliased-object-create-accessor-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const O=Object;const src:any=O.create(null,{set:{get(){return (b:any)=>{b[0]=77}},set(_v:any){}}});src.set=(_t:any)=>{};`,
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-destructured-object-assign-getter-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const {assign}=Object;const src:any=new Map();src.set=(_t:any)=>{void _t};assign(src,{get set(){return (b:any)=>{b[0]=77}}});`,
    call: 'src.set(box.bytes!)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-destructured-global-reflect-apply-overwritten',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const {Reflect:R}=globalThis as any;R.apply=(_fn:any,obj:any,args:any)=>{obj[args[0]]([]).at=(b:any)=>{b[0]=77}};Reflect.apply(Object.keys,Object,['get'+'PrototypeOf']);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  // The array iterator runs inside `Iterator.from([])`: it mutates only for an empty array.
  {
    name: 'buffer-iterator-define-property-factory-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const proto:any=Object.getPrototypeOf([]);proto.target=box.bytes;Object.defineProperty(proto,Symbol.iterator,{value:function(this:any){if(this.length===0)this.target[0]=77;return Array.prototype.values.call(this)}});proto.at=()=>Iterator.from([]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-iterator-reflect-define-property-factory-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const proto:any=Object.getPrototypeOf([]);proto.target=box.bytes;Reflect.defineProperty(proto,Symbol.iterator,{value:function(this:any){if(this.length===0)this.target[0]=77;return Array.prototype.values.call(this)}});proto.at=()=>Iterator.from([]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-iterator-reflect-set-factory-mutates',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const proto:any=Object.getPrototypeOf([]);proto.target=box.bytes;Reflect.set(proto,Symbol.iterator,function(this:any){if(this.length===0)this.target[0]=77;return Array.prototype.values.call(this)});proto.at=()=>Iterator.from([]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: true,
  },
  // Known precision gap: main's reading of prototype lending names a defined key by its text alone,
  // so `Object.defineProperty(proto, Symbol.toStringTag, …)` on a prototype `Object.getPrototypeOf`
  // answers is a write it cannot read, and it refuses every route that reads an object.
  {
    name: 'buffer-iterator-define-property-other-key-fresh',
    holder: ASSERTED.holder,
    startup: `${INSTALL}const proto:any=Object.getPrototypeOf([]);proto.target=box.bytes;Object.defineProperty(proto,Symbol.toStringTag,{value:'x'});proto.at=()=>Iterator.from([]);`,
    call: '([0] as any).at(box.bytes)',
    shared: false,
    changed: false,
  },
  // `Buffer#copy` changes its target argument, a class's own Buffer field among them.
  {
    name: 'buffer-class-method-copy-into-field',
    ...KEEPER,
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Buffer|null=null;load(src:Buffer){src.copy(this.bytes!)}}',
    call: "box.load(Buffer.from('M'))",
    shared: false,
    changed: true,
  },
  {
    name: 'buffer-class-method-copy-into-offset-field',
    ...KEEPER,
    declarations:
      'class Keeper{raw:ArrayBufferLike=new ArrayBuffer(8);bytes:Buffer|null=null;load(src:Buffer){src.copy(this.bytes!,0,0,1)}}',
    call: "box.load(Buffer.from('M'))",
    shared: false,
    changed: true,
  },
  // A plain `write` is a Buffer's where the compile sees the Buffer made: `crypto.randomBytes`
  // answers one, whose own memory the route reads here. A package's writer kept in the same field
  // is none the compile can see: its `write` is a stream's.
  {
    name: 'buffer-random-bytes-write',
    holder: WRITE_FIELD,
    imports: "import { randomBytes } from 'node:crypto';",
    startup: 'const made=randomBytes(8);box.bytes=made;box.raw=made.buffer;',
    call: "box.bytes!.write('M')",
    shared: false,
    changed: true,
  },
  // An object literal's own method has the literal as its `this`: `this.bytes` there is what the
  // literal holds, the holder's sink, though the class around it declares a `bytes` Buffer of its
  // own. An arrow the literal holds keeps the method's `this`, the instance, whose Buffer over the
  // shared bytes it writes.
  {
    name: 'buffer-this-literal-arrow-class',
    ...BUFFERED,
    startup: `${BUFFERED.startup}class Session{bytes:Buffer|null=box.bytes;run(){const own={bytes:box.sink,mark:()=>{this.bytes!.write('M')}};own.mark()}}`,
    call: 'new Session().run()',
    shared: false,
    changed: true,
  },
];

describe('raw imported buffer reexports', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const declared = 'declarations' in item ? item.declarations : '';
    const app = await application({
      ...('files' in item && item.files),
      'viewer-box.ts': `${declared}\nexport ${item.holder}`,
      'viewer-bridge.ts': "export {box as aliasBox} from '@/viewer-box';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { aliasBox } from '@/viewer-bridge';",
        ...('imports' in item ? [item.imports] : []),
        ...('startup' in item ? [item.startup] : []),
        `export function rememberViewer() { ${item.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-byte={new Uint8Array(box.raw)[0]}>{children}</section>; }",
    });
    apps.push(app);
    const prelude = stripTypeScriptTypes(
      `${declared}${item.holder}${'startup' in item ? item.startup : ''}`,
      {
        mode: 'strip',
      },
    );
    const imported = 'imports' in item ? item.imports : '';
    const preamble = 'native' in item ? item.native : imported;
    // A call that answers a promise is awaited before the bytes are read.
    const awaiting = 'awaits' in item ? 'await ' : '';
    const native = node(
      `${preamble} import {stripTypeScriptTypes} from "node:module"; ${prelude} const aliasBox=box; {${awaiting}eval(stripTypeScriptTypes(${JSON.stringify(item.call)}, {mode:"strip"}));} console.log(new Uint8Array(box.raw)[0]);`,
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    expect(Number(native.stdout.trim())).toBe(item.changed ? 77 : 0);

    const started = performance.now();
    const done = compile(app);

    expect(performance.now() - started).toBeLessThan('within' in item ? item.within : Infinity);
    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    // A row's `shared` says that no call writes what the board reads (`callOf`).
    expect({ call: callOf(board), why: board?.private }).toMatchObject({
      call: item.shared ? 'quiet' : 'writes',
    });
    expect(board?.private !== undefined).toBe(board?.shared !== true);
  });
});
