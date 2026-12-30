import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

const baseUrl = 'https://spiele.example'
const invite = '/einladung/test-code-1234567890'

function setup() {
  const db = openDb(':memory:')
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl })
  const post = (path: string, data: Record<string, string> = {}, headers: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, ...headers } })
  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
  return { app, post, count }
}
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!

test('without a session there is no access', async () => {
  const { app } = setup()
  assert.equal((await app.request('/')).status, 401)
  assert.equal((await app.request('/', { headers: { Cookie: 'sitzung=falsch' } })).status, 401)
})

test('a wrong invite code neither shows the form nor creates a person', async () => {
  const { app, post, count } = setup()
  assert.equal((await app.request('/einladung/falsch')).status, 404)
  assert.equal((await post('/einladung/falsch', { name: 'Anna' })).status, 404)
  assert.equal(count('person'), 0)
})

test('joining signs you in, signing out ends the session', async () => {
  const { app, post } = setup()
  const joined = await post(invite, { name: '  Anna  ' })
  assert.equal(joined.status, 303)
  assert.match(joined.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Lax/)
  const Cookie = cookieOf(joined)
  assert.match(await (await app.request('/', { headers: { Cookie } })).text(), /<span>Anna</)
  assert.equal((await post('/abmelden', {}, { Cookie })).status, 200)
  assert.equal((await app.request('/', { headers: { Cookie } })).status, 401)
})

test('a known name asks first, then signs in as the same person', async () => {
  const { post, count } = setup()
  await post(invite, { name: 'Jörg' })
  const asked = await post(invite, { name: 'JÖRG' })
  assert.equal(asked.headers.get('set-cookie'), null)
  assert.match(await asked.text(), /Bist du das\?/)
  assert.equal((await post(invite, { name: 'JÖRG', confirm: '1' })).status, 303)
  assert.equal(count('person'), 1)
  assert.equal(count('session'), 2)
})

test('empty and overlong names are rejected', async () => {
  const { post, count } = setup()
  assert.equal((await post(invite, { name: '   ' })).status, 422)
  assert.equal((await post(invite, { name: 'x'.repeat(41) })).status, 422)
  assert.equal(count('person'), 0)
})

test('names are escaped', async () => {
  const { app, post } = setup()
  const Cookie = cookieOf(await post(invite, { name: '<b>Eve</b>' }))
  const page = await (await app.request('/', { headers: { Cookie } })).text()
  assert.ok(!page.includes('<b>Eve'))
})

test('form posts from other sites are blocked', async () => {
  const { post, count } = setup()
  assert.equal((await post(invite, { name: 'Anna' }, { Origin: 'https://evil.example' })).status, 403)
  assert.equal(count('person'), 0)
})

test('pages link assets with a version, so updates are not hidden by the browser cache', async () => {
  const { app } = setup()
  const page = await (await app.request('/')).text()
  const url = page.match(/\/style\.css\?v=[0-9a-f]{10}/)![0]
  assert.equal((await app.request(url)).status, 200)
})
