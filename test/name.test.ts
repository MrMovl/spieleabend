import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

test('you can change your name, but not to one that is taken', async () => {
  const baseUrl = 'https://spiele.example'
  const db = openDb(':memory:')
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date('2027-01-15T11:00:00Z') })
  const post = (path: string, data: Record<string, string>, Cookie = '') =>
    app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
  const join = async (name: string) =>
    (await post('/einladung/test-code-1234567890', { name, confirm: '1' })).headers.get('set-cookie')!.split(';')[0]!
  const names = () => db.prepare('SELECT name FROM person ORDER BY id').all().map((p) => p.name)
  const anna = await join('Anna')
  await join('Ben')
  await post('/termine', { tag: '2027-01-15', beginn: '19:00' }, anna)
  await post('/termine/1/teilnahme', { wert: 'ja' }, anna)

  assert.equal((await post('/name', { name: '  Änne ' }, anna)).status, 303)
  const termin = await (await app.request('/termine/1', { headers: { Cookie: anna } })).text()
  assert.ok(termin.includes('Änne') && !termin.includes('Anna'))
  assert.equal((await post('/name', { name: 'ÄNNE' }, anna)).status, 303) // only the spelling changes
  await join('änne') // signs in as the same person
  assert.deepEqual(names(), ['ÄNNE', 'Ben'])

  const taken = await post('/name', { name: 'ben' }, anna)
  assert.equal(taken.status, 422)
  assert.match(await taken.text(), /Ben gibt es schon/)
  for (const name of ['', '   ', 'x'.repeat(41)]) assert.equal((await post('/name', { name }, anna)).status, 422)
  const odd = await (await post('/name', { name: '"><b>'.repeat(9) }, anna)).text()
  assert.ok(!odd.includes('"><b>'))
  assert.equal((await post('/name', { name: 'Eve' })).status, 401)
  assert.deepEqual(names(), ['ÄNNE', 'Ben'])
})
