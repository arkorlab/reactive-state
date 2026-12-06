# Database

The simplest way to hold your data: tables the authority keeps itself. Declare them once in
`src/db.ts`; read and write them through `db` in your server parts, permission helpers and server
operations. To follow tables of your own PostgreSQL or D1 instead, see
[Drizzle, PostgreSQL and D1](drizzle.md).

```prompt title="Declare my data as reactive-state tables"
You are working in my Next.js app that uses reactive-state. Declare the tables my feature needs in
`src/db.ts`, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/database.md

Rules:
- Ask me what records the feature holds and who may read and change them, unless I already said.
- Give every text field a `maxLength` that fits its use, and every integer a `min` and `max`.
- Declare a `unique` group wherever two records must never hold the same values.
- Add a `seed` with a few records for local development.
- Leave `public` out unless the app reads records with `publicView`; ask me first.

Then delete `.data/authority`, run `pnpm exec reactive dev`, and report the tables you declared.
```

## Declare the tables

```ts title="src/db.ts"
import { boolean, database, integer, table, text } from '@arkorlab/reactive-state/server';

export const db = database(
  {
    projects: table({
      ownerId: text({ maxLength: 64 }),
      title: text({ maxLength: 200 }),
      published: boolean(),
      internalNote: text({ maxLength: 2000 }),
    }),
    memberships: table(
      {
        projectId: text({ maxLength: 64 }),
        userId: text({ maxLength: 64 }),
        canEdit: boolean(),
      },
      { unique: [['projectId', 'userId']] },
    ),
    todos: table({
      projectId: text({ maxLength: 64 }),
      title: text({ maxLength: 200 }),
      completed: boolean(),
      estimate: integer({ min: 0, max: 1_000_000 }),
    }),
  },
  {
    seed: {
      projects: {
        p1: { ownerId: 'alice', title: 'Launch', published: true, internalNote: '' },
      },
    },
  },
);
```

The compiler finds the database as the export `db` of `@/db`. Name another with the `database`
option: `'@/server/data#database'` (see [Configuration](../reference/configuration.md)).

## Field types

| Factory             | Holds             | Options                                                                                        | Default value                |
| ------------------- | ----------------- | ---------------------------------------------------------------------------------------------- | ---------------------------- |
| `text(options?)`    | well-formed text  | `maxLength` (UTF-16 units, as `<input maxLength>` counts; up to 2,000, the default), `default` | `''`                         |
| `integer(options?)` | a safe integer    | `min`, `max` (safe integers, `min ≤ max`), `default`                                           | `0`, moved into `[min, max]` |
| `boolean(options?)` | `true` or `false` | `default`                                                                                      | `false`                      |

A write of anything else is refused, whoever sends it: text that is too long or not well formed, a
number that is not an integer or is out of range, a value of another type.

## Tables

`table(fields, options?)`:

- **Field names** start with a letter, then letters, digits or `_`, 64 characters at most, and are
  never `id`.
- **`id`** is every record's own: 1 to 64 letters, digits, `_` or `-`. `insert` gives one; a seed
  names its own.
- **`unique`** lists groups of fields no two records may hold alike: `[['projectId', 'userId']]`. A
  write that would break one is refused with `UNIQUE_VIOLATION`.
- **`public`** lists the fields `publicView(table, id)` answers for anyone, and whose changes the
  authority delivers to your app. It does not limit what a component shows: a component that reads no
  session shows every visitor what it reads (see
  [Authorization](../concepts/authorization.md#public-fields)). Leave it out unless you call
  `publicView`.

Table names follow the same rule as field names, and may not be `session` or `transaction`.

## Seed records

`database(tables, { seed })` names the records the authority starts with, by table and id. A field
left out holds its default. The local authority keeps its data in `.data/authority`; delete that
folder to start again from the seed.

## Reading

Every read is noted as something the render depends on. A change to a record it read, or to a record
a query named or now names, renders it again.

```ts
// One record, or null.
const project = await db.projects.get(projectId);

// Records matching every field given; an `undefined` value asks nothing of that field.
const todos = await db.todos.findMany({
  where: { projectId, completed: false },
  orderBy: [{ title: 'asc' }, { id: 'asc' }],
  limit: 50,
});

// Only the fields selected.
const choices = await db.todos.findMany({
  where: { projectId },
  select: { id: true, title: true },
});

// How many.
const remaining = await db.todos.count({ where: { projectId, completed: false } });
```

- `where` is required: it compares each field it names for equality, `id` included, and all of them
  together. `{ where: {} }` reads every record.
- `orderBy` sorts by each key in turn; the last tie is broken by `id`, ascending.
- `limit`, a whole number of at least 1, answers the first records in that order.
- `select` answers only the fields named (`id` among them where named).

Reads are made by the authority alone, while it renders a component or runs an operation. Calling
`db` anywhere else throws.

## References for states

`db.<table>.ref(id)` answers a reference to each field of one record, for a state to bind:

```ts
const ref = db.todos.ref(id);
const [title, setTitle] = useReactiveState(ref.title);
```

A reference reads nothing by itself: the state's binding does. Check that the record exists and
belongs where you expect before you bind it:

```ts
const todo = await db.todos.get(id);
if (todo === null || todo.projectId !== projectId) forbidden();
```

## Writing

Outside a setter, write in a server operation, inside `db.transaction`:

```ts
await db.transaction(async () => {
  const todo = await db.todos.insert({ projectId, title, completed: false, estimate: 0 });
  await db.todos.update(todo.id, { estimate: 1 });
  await db.todos.delete(otherId);
});
```

| Method                         | Does                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `db.<table>.insert(fields)`    | makes a record; the authority gives its `id`; a field left out holds its default  |
| `db.<table>.update(id, patch)` | changes the fields given; refused with `NOT_FOUND` (404) if no record has that id |
| `db.<table>.delete(id)`        | deletes the record; refused with `NOT_FOUND` (404) if no record has that id       |
| `db.transaction(body)`         | runs `body` as the operation's one transaction                                    |

A write outside `db.transaction` is a fault, not a refusal: the operation's outcome is reported
`unknown`.

## Types

`RecordOf<F>`, `Where<F>`, `Select<F>`, `Selected<F, S>`, `Order<F>`, `Query<F>`, `Writable<F>`,
`Seed<T>`, `Table<F>`, `TableHandle<F>`, `Database<T>`, `Field<T>` and `FieldType<F>` are exported
from `@arkorlab/reactive-state/server` for your own helpers. See the [API reference](../reference/api.md#server).
