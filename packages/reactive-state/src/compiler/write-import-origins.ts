import type { CallExpression, Expression, NewExpression, Node } from 'typescript/ast';

import type { CallFrame } from './write-call-frames.ts';
import type { Imported, Keys } from './write-declarations.ts';
import type { ReturnCall } from './write-return-arguments.ts';

/**
 * A source function a walk follows and every call that runs it there, a recursive one among them:
 * an actual naming the function's formal is what each call hands it in turn.
 */
export interface ReturnFrame {
  readonly fn: Node;
  readonly calls: readonly FrameCall[];
}

/** A call that runs a frame's function, and the frame of the function whose return makes it. */
export interface FrameCall {
  readonly call: ReturnCall;
  readonly within: ReturnFrame | undefined;
}

/**
 * A function a thrown formal passes through and every call or construction that runs it there,
 * each in the frame of the function it stands in: what a catch binding's import edges carry.
 */
export interface ThrownFrame {
  readonly fn: Node;
  readonly calls: readonly {
    readonly call: ReturnCall | { readonly construction: NewExpression };
    readonly within: ThrownFrame | undefined;
  }[];
}

/**
 * An import a value holds, and the keys the code reads off it that the module which declares it is
 * asked for in turn: `viewer` of `box.viewer`.
 */
export interface HeldImport {
  readonly imported: Imported;
  readonly path: readonly string[];
  /** The original input selection of a native Object conversion, before result members are read. */
  readonly objectInput?: readonly string[];
  /** Imported constructor expressions whose native Object identity gates this retained input. */
  readonly objectConstructors?: readonly Expression[];
  /** Imported enumeration targets whose exact native identity gates selected value origins. */
  readonly enumerations?: readonly {
    readonly source: Expression;
    readonly method: 'values' | 'entries';
  }[];
  /** Original imported resolve targets whose program-native identity gates fulfillment origins. */
  readonly promiseCallees?: readonly Expression[];
  /** Original imported batch methods whose program-native identity gates selected fulfillments. */
  readonly promiseBatches?: readonly {
    readonly method: 'all' | 'allSettled' | 'race' | 'any';
    readonly source: Expression;
  }[];
  /** Original instance keys selected through an imported constructor. */
  readonly constructedFields?: readonly string[];
  /**
   * The construction of an imported constructor, whose arguments the instance's fields may keep;
   * also the construction a catch binding's thrown edge runs, whose actuals the constructor's
   * formals are (`ThrownFrame`).
   */
  readonly construction?: NewExpression | CallExpression;
  /** An argument a construction hands, which the instance's fields keep. */
  readonly kept?: true;
  /** A call of the member this selects of an instance: only what its construction hands it keeps. */
  readonly memberCall?: true;
  /** Member selections of invoked helper results, after selecting the imported callable itself. */
  readonly returned?: readonly string[];
  /**
   * Member selections of what running the imported callable may throw, or reject with once
   * awaited, which a catch binding takes, rather than of its result.
   */
  readonly thrown?: readonly string[];
  /**
   * Member selections of what awaiting the imported value may reject with, which a catch binding
   * takes, read in the module that makes it.
   */
  readonly rejected?: readonly string[];
  /**
   * With `rejected`: the import is a class an await constructs, or a `then` function a thenable
   * takes, whose `then` it reads.
   */
  readonly instance?: true;
  /** A key the code does not show selects the member past `path`: any member may be it. */
  readonly anyMember?: true;
  /** The frames the call stands in were dropped past a bound: what the callee throws is unknown. */
  readonly unframed?: true;
  /** The frames the call or construction of a thrown edge stands in, outermost last. */
  readonly thrownFrame?: ThrownFrame;
  /**
   * The imported value is handed to a call, which may run it, rather than run or awaited here: a
   * member its module does not show adds nothing, as it may be no function at all.
   */
  readonly handed?: true;
  /** The actual invocation whose fixed whole formal may be selected by a source return. */
  readonly returnCall?: ReturnCall;
  /** An array spread consumes an imported helper result's elements, rather than its fresh shell. */
  readonly returnedElements?: true;
  /**
   * A dereference selects what the native WeakRefs an imported helper returns target, not them:
   * those its result holds at these keys, which a binding pattern takes the receiver by.
   */
  readonly dereferenced?: Keys;
  /** The frame of the source factory whose return makes `returnCall`, whose formals it hands on. */
  readonly outerFrame?: ReturnFrame;
  /** An actual native call/apply wrapper, retained for the original source's own-caller check. */
  readonly caller?: CallExpression;
  /** The specifier is this lexical binding's actual source file, rather than an import edge. */
  readonly local?: true;
  /** This origin was added by following a helper result, beside its module-owned value. */
  readonly fromCall?: true;
  /** An invoked imported helper supplies its fulfillment rather than its Promise wrapper. */
  readonly awaitedAt?: readonly number[];
  /** The module whose import this is, where another's code than the module read holds it. */
  readonly importer?: string;
  /**
   * What a call answers whose callee the code does not follow whole (`functionSources`'s
   * `opaque`): any holder of a module the module of `imported.specifier` may reach.
   */
  readonly unresolved?: true;
  /**
   * The module whose imports name this origin, where it is not the module the follow reads: what a
   * call in another module hands a formal of the helper read there (`CallFrame`).
   */
  readonly from?: string;
  /** The calls the reader had followed into where it met this imported helper (`CallFrame`). */
  readonly frames?: CallFrame;
  /** The module awaiting an object or class whose `then` an import edge may supply. */
  readonly fulfilledFrom?: string;
  /**
   * With `fulfilledFrom`: the import is a class a construction makes, handed at this place a value
   * the module awaits, which its constructor may give a `then` (`handedThenOrigins`).
   */
  readonly handedAt?: number;
}

/** What `imported` holds of the keys `path` reads off it: a namespace's first names its export. */
export function selected(imported: Imported, path: readonly string[]): HeldImport {
  const [first, ...rest] = path;
  return first !== undefined && imported.name === '*'
    ? { imported: { name: first, specifier: imported.specifier }, path: rest }
    : { imported, path };
}

/**
 * `origins` of what `value` holds, of the module whose code it is: an import resolves where it is
 * written, which a value another module lends, or settles with, is not the module read. An origin
 * that already names the module its imports are read in (`from`) keeps it.
 */
export function rootedIn(value: Node, origins: readonly HeldImport[]): readonly HeldImport[] {
  const importer = value.getSourceFile().fileName;
  return origins.map((each) => {
    const named = each.local === true || each.importer !== undefined || each.from !== undefined;
    return named ? each : { ...each, importer };
  });
}

/** A source-known descriptor getter retains the existing function-result origin marker. */
export function fromCreatedGetter(each: HeldImport): HeldImport {
  return { ...each, fromCall: true };
}
