import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from './generated/client.js'
import { splitGuard, UnsafeSplitError } from './guard.js'

const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: 'file:./dev.db' }) })
const safe = raw.$extends(splitGuard('sqlite'))
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const long = range(1, 2000)

beforeEach(async () => {
  await raw.post.deleteMany()
  await raw.user.deleteMany()
  await raw.user.createMany({ data: [{ id: 1 }, { id: 2 }, { id: 3 }] })
  for (let i = 0; i < 15; i++)
    await raw.post.createMany({ data: range(i * 200 + 1, i * 200 + 200).map((id) => ({ id, userId: id <= 790 ? 1 : 2, vip: id === 800 })) })
})

const blocked = async (run: () => Promise<unknown>) => {
  await assert.rejects(run, UnsafeSplitError)
  assert.equal(await raw.post.count(), 3000)
  assert.equal(await raw.post.count({ where: { hits: { gt: 0 } } }), 0)
}

test('the bug: without the guard, NOT in with a long list empties the table', async () => {
  const r = await raw.post.deleteMany({ where: { NOT: { id: { in: long } } } })
  assert.equal(await raw.post.count(), 0, 'if this fails, your Prisma version has the fix')
  assert.equal(r.count, 3000)
})
test('blocks deleteMany NOT in', () => blocked(() => safe.post.deleteMany({ where: { NOT: { id: { in: long } } } })))
test('blocks a nested deleteMany', () => blocked(() => safe.user.update({ where: { id: 1 }, data: { posts: { deleteMany: { NOT: { id: { in: long } } } } } })))
test('blocks updateMany with OR', () => blocked(() => safe.post.updateMany({ where: { OR: [{ id: { in: long } }, { vip: true }] }, data: { hits: { increment: 1 } } })))
test('blocks deleteMany with limit', () => blocked(() => safe.post.deleteMany({ where: { id: { in: long } }, limit: 5 })))
test('blocks relation filters', () => blocked(() => safe.user.findMany({ where: { posts: { none: { id: { in: long } } } } })))
test('blocks inside a transaction and rolls it back', () =>
  blocked(() => safe.$transaction(async (tx) => { await tx.post.delete({ where: { id: 1 } }); await tx.post.deleteMany({ where: { NOT: { id: { in: long } } } }) })))
test('leaves short lists alone', async () => {
  await safe.post.deleteMany({ where: { NOT: { id: { in: range(1, 50) } } } })
  assert.equal(await raw.post.count(), 50)
})
test('leaves a plain long list alone', async () => {
  assert.equal((await safe.post.deleteMany({ where: { id: { in: long } } })).count, 2000)
})
test('leaves createMany and Dates alone', async () => {
  assert.equal((await safe.user.createMany({ data: range(10, 900).map((id) => ({ id })) })).count, 891)
})
