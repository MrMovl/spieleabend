import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Safe while the app is running. Keeps the newest 14 copies.
const path = process.env.DB_PATH ?? 'data/spieleabend.db'
const dir = join(dirname(path), 'backups')
mkdirSync(dir, { recursive: true })
const target = join(dir, `spieleabend-${new Date().toISOString().replace(/[:.]/g, '-')}.db`)
const db = new DatabaseSync(path, { readOnly: true })
db.prepare('VACUUM INTO ?').run(target)
db.close()
const copies = readdirSync(dir).filter((f) => /^spieleabend-.*\.db$/.test(f)).sort()
for (const old of copies.slice(0, -14)) rmSync(join(dir, old))
console.log(target)
