#!/usr/bin/env node
// Lists Prisma calls that could hit prisma/orm#31407 or #31414. Usage: node scan.mjs <folder>
// It reads text, not types, so treat each line as "look here", not as a proven bug.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.argv[2] ?? '.'
const SKIP = new Set(['node_modules', 'dist', 'build', 'generated', '.git', '.next', 'coverage'])
const CALL = /\.(deleteMany|updateMany|updateManyAndReturn|findMany|count|update|upsert)\s*\(/g

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* files(join(dir, e.name)) }
    else if (/\.(c|m)?[jt]sx?$/.test(e.name) && !/\.(test|spec|d)\./.test(e.name)) yield join(dir, e.name)
  }
}
/** Text from the bracket at `open` to the one that closes it. */
function block(s, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' }
  const close = pairs[s[open]]
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === s[open]) depth++
    else if (s[i] === close && --depth === 0) return s.slice(open, i + 1)
  }
  return ''
}
// `in:` followed by something that isn't a list written out by hand.
const LIST = /\bin:(?!\s*\[\s*(['"`A-Z\d]|\]))/
const inside = (args, key) => {
  for (const m of args.matchAll(new RegExp(`\\b${key}:\\s*([[{])`, 'g'))) if (LIST.test(block(args, m.index + m[0].length - 1))) return true
  return false
}

let hits = 0
for (const file of files(root)) {
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(CALL)) {
    const args = block(text, m.index + m[0].length - 1)
    const bulk = args.includes('deleteMany') || args.includes('updateMany') || /Many/.test(m[1])
    const why = ['NOT', 'OR', 'none', 'every', 'some'].filter((k) => inside(args, k))
    if (/^(delete|update)Many/.test(m[1]) && /\blimit:/.test(args) && LIST.test(args)) why.push('limit')
    if (!why.length || !(bulk || m[1] === 'count')) continue
    hits++
    const write = /delete|update/i.test(m[1]) ? 'WRITE' : 'read '
    console.log(`${write} ${relative(root, file)}:${text.slice(0, m.index).split('\n').length}  ${m[1]} with a list inside ${why.join(', ')}`)
  }
}
console.log(hits ? `\n${hits} to check. A list that can never grow long is fine.` : 'Nothing found.')
