import {
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isGetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { closedEventSubclass } from './event-subclass-clock.ts';
import {
  eventInstanceHome,
  immediateGetterCreation,
  prototypeShadow,
} from './event-super-receivers.ts';
import { frameMemberName } from './framed-bindings.ts';
import {
  framedConstructedData,
  framedSubclassChain,
  framedSubclassConstructor,
} from './framed-constructors.ts';
import { framedQuietGetter } from './framed-native-evaluation.ts';

/** Lexical instance this may hold a native Event, separately from its own timestamp data proof. */
const EVENTS: ReadonlySet<string> = new Set(['Event']);
type Home = NonNullable<ReturnType<typeof eventInstanceHome>>;

/** Static/object/ordinary-function this does not establish an Event instance; lexical arrows retain home. */
export function eventThisReceiver(node: Expression): boolean {
  if (node.kind !== SyntaxKind.ThisKeyword) return false;
  const home = eventInstanceHome(node);
  if (home === undefined) return false;
  const target = isClassExpression(home.owner) ? home.owner : home.owner.name;
  return (
    target !== undefined && framedSubclassConstructor(target, EVENTS) && !closedThisData(node, home)
  );
}

/** Only a closed immediate getter with a direct this read can retain a literal data override. */
function closedThisData(node: Expression, home: Home): boolean {
  if (
    !isClassDeclaration(home.owner) ||
    home.owner.name === undefined ||
    !isGetAccessorDeclaration(home.member)
  )
    return false;
  const answer = framedQuietGetter(home.member);
  if (
    answer === undefined ||
    unwrapped(answer) !== node.parent ||
    frameMemberName(node.parent) !== 'timeStamp'
  )
    return false;
  const chain = framedSubclassChain(home.owner.name, EVENTS);
  if (chain === undefined) return false;
  const creation = immediateGetterCreation(home.owner, home.member);
  if (creation === undefined || !closedEventSubclass(creation, chain)) return false;
  // The existing data proof checks every instance initializer before accepting a selected field.
  if (framedConstructedData(creation, ['timeStamp'], EVENTS)) return true;
  const getter = prototypeShadow(chain.classes);
  return (
    getter !== undefined &&
    chain.classes.every((declared) => {
      const members = declared.members.every(
        (member) => member === home.member || member === getter,
      );
      return members;
    })
  );
}
