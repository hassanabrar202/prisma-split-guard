# prisma-split-guard

On Prisma 7.4 to 7.10.1, this can delete every row in the table:

```ts
await prisma.post.deleteMany({ where: { NOT: { id: { in: idsToKeep } } } })
```

It happens when `idsToKeep` is too long for one SQL statement. Prisma splits the list and runs one `DELETE` per part. The second one deletes the rows the first one kept. There is no error, and `count` is the size of the table.

[ondraulehla](https://github.com/ondraulehla) found and reported it: [prisma/orm#31407](https://github.com/prisma/orm/issues/31407) and [#31414](https://github.com/prisma/orm/issues/31414). Both were open on 29 December 2026, when 7.10.1 was the newest 7.x release. Prisma 7.3.0 threw P2029 instead.

Prisma 8.0.1 doesn't have this bug. On PostgreSQL 18, with 5,000 rows and a list of 40,000 ids to keep, 7.10.1 deleted all 5,000 rows and 8.0.1 deleted none. With 70,000 ids, 8.0.1 threw an error (`bind message has 4464 parameter formats but 0 parameters`) and deleted nothing.

## When does it matter?

| Database | A list is split at about |
|---|---|
| PostgreSQL, CockroachDB | 32,766 values |
| MySQL, MariaDB | 65,535 |
| SQL Server | 2,098 |
| SQLite | 999 |
| Cloudflare D1 | 98 |

If your lists can never get near that number, you're fine. Sync jobs ("delete everything that wasn't in this import") are the ones to check first.

What goes wrong when a long list is split:

| Query | Result |
|---|---|
| `deleteMany` or `updateMany` with the list inside `NOT` | changes every row |
| `updateMany` with the list inside `OR` | some rows are updated twice |
| `deleteMany` with `limit: 5` | deletes 5 rows per statement |
| relation filters (`none`, `every`, `some`) | wrong or repeated rows |
| plain `where: { id: { in: ids } }` | correct |
| `where: { id: { notIn: ids } }` | throws P2029, nothing is changed |

## The guard

Copy [`guard.ts`](guard.ts) into your project. It has no dependencies.

```ts
import { splitGuard } from './guard'

const prisma = new PrismaClient({ adapter }).$extends(splitGuard('postgresql'))
```

The unsafe queries above now throw `UnsafeSplitError` before they reach the database. Short lists and plain long lists work as before. It also covers nested writes and transactions. Raw SQL isn't checked.

To delete everything except a long list, load the ids to delete first, then delete those:

```ts
const keep = new Set(idsToKeep)
const all = await prisma.post.findMany({ select: { id: true } })
await prisma.post.deleteMany({ where: { id: { in: all.map((p) => p.id).filter((id) => !keep.has(id)) } } })
```

## Find the queries in your code

```sh
node scan.mjs path/to/your/src
```

It reads text, not types, so each line means "look here", not "this is a bug". It can miss a filter that is built in a variable.

## Tests

```sh
npm install && npx prisma generate && npx prisma db push && npm test
```

The first test shows the bug itself, on SQLite. When it fails, your Prisma version has the fix and you can delete the guard. The bug was also reproduced on PostgreSQL 18, but the guard itself was tested on SQLite only; the limits for the other databases were read from the Prisma 7.10.1 client and D1 adapter.

MIT. By [Hassan Abrar](https://hassanabrar.com/en).
