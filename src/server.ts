import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { MIN_CODE_WORD, normalize } from './codeword.ts'
import { openDb } from './db.ts'
import { remind } from './erinnerungen.ts'
import { createPush } from './push.ts'
import * as serie from './serie.ts'
import { berlinTime } from './time.ts'

const { INVITE_CODE = '', CODE_WORD = '', VAPID_PRIVATE_KEY = '', BASE_URL = 'http://localhost:3000', PORT = '3000', DB_PATH = 'data/spieleabend.db' } = process.env
if (INVITE_CODE.length < 16) {
  console.error('INVITE_CODE must be set and have at least 16 characters.')
  process.exit(1)
}
if (CODE_WORD && normalize(CODE_WORD).length < MIN_CODE_WORD) {
  console.error(`CODE_WORD must have at least ${MIN_CODE_WORD} letters or digits. Leave it empty to turn it off.`)
  process.exit(1)
}
// Without a key the app runs without notifications. A broken key stops it here.
const push = VAPID_PRIVATE_KEY ? createPush(VAPID_PRIVATE_KEY, BASE_URL) : undefined

const db = openDb(DB_PATH)
const clock = () => berlinTime(new Date())
serie.fill(db, clock())
const server = serve({ fetch: createApp({ db, inviteCode: INVITE_CODE, codeWord: CODE_WORD, push, baseUrl: BASE_URL }).fetch, port: Number(PORT) }, (info) =>
  console.log(`Listening on port ${info.port}`))

const timer = setInterval(() => {
  try {
    serie.fill(db, clock())
  } catch (err) {
    console.error(err)
  }
  if (push) remind(db, push.send, clock()).catch(console.error)
}, 60_000)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => { clearInterval(timer); server.close(() => { db.close(); process.exit(0) }) })
}
