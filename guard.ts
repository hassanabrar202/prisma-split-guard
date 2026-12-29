// Stops Prisma 7.4+ queries that go wrong when a long `in` list is split into several statements.
// Issues: prisma/orm#31407 and #31414. Remove this once your Prisma version has the fix.

/** Bound values allowed in one statement. Prisma splits longer lists. */
export const MAX_PARAMS = { postgresql: 32766, cockroachdb: 32766, mysql: 65535, sqlserver: 2098, sqlite: 999, d1: 98 } as const

/** Prisma adds a few values of its own (LIMIT, OFFSET, updatedAt), so it splits a little before the limit. */
const MARGIN = 10

const UNSAFE = new Set(['NOT', 'not', 'OR', 'none', 'every', 'some', 'isNot'])

export class UnsafeSplitError extends Error {
  constructor(readonly model: string | undefined, readonly operation: string, readonly path: string, readonly length: number) {
    super(
      `${model ?? 'query'}.${operation}: the list at ${path} has ${length} values and would be split into several statements. ` +
        `With this filter that can change or delete the wrong rows. Load the ids first and run the write in batches.`,
    )
    this.name = 'UnsafeSplitError'
  }
}

type Found = { path: string[]; length: number }

function walk(value: unknown, path: string[], found: Found[]): number {
  if (value === undefined) return 0
  if (value === null || typeof value !== 'object' || value instanceof Date || ArrayBuffer.isView(value)) return 1
  if (Array.isArray(value)) {
    if (path.at(-1) === 'in') {
      found.push({ path, length: value.length })
      return value.length
    }
    return value.reduce<number>((n, v) => n + walk(v, path, found), 0)
  }
  let n = 0
  for (const [k, v] of Object.entries(value)) n += walk(v, [...path, k], found)
  return n
}

export function assertSafeSplit(q: { model?: string; operation: string; args: unknown }, maxParams: number): void {
  const found: Found[] = []
  if (walk(q.args, [], found) <= maxParams - MARGIN) return
  const limited = (q.args as { limit?: number } | undefined)?.limit !== undefined
  for (const f of found) {
    // A one-value list is never split.
    if (f.length > 1 && (limited || f.path.some((p) => UNSAFE.has(p)))) {
      throw new UnsafeSplitError(q.model, q.operation, f.path.join('.'), f.length)
    }
  }
}

/** `const prisma = new PrismaClient({ adapter }).$extends(splitGuard('postgresql'))` */
export function splitGuard(database: keyof typeof MAX_PARAMS) {
  return {
    name: 'split-guard',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: { model: string; operation: string; args: any; query: (args: any) => Promise<any> }) {
          assertSafeSplit({ model, operation, args }, MAX_PARAMS[database])
          return query(args)
        },
      },
    },
  }
}
