import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

const baseUrl = 'https://spiele.example'
const inviteCode = 'test-code-1234567890'

function setup(codeWord = 'Würfelturm') {
  let time = Date.parse('2027-01-15T11:00:00Z')
  const app = createApp({ db: openDb(':memory:'), inviteCode, codeWord, baseUrl, now: () => new Date(time) })
  const guess = (codewort: string, ip = '203.0.113.1') =>
    app.request('/codewort', { method: 'POST', body: new URLSearchParams({ codewort }), headers: { Origin: baseUrl, 'X-Forwarded-For': ip } })
  return { app, guess, wait: (minutes: number) => { time += minutes * 60_000 } }
}

test('the code word leads to the invite link, however it is spelled', async () => {
  const { app, guess } = setup()
  assert.match(await (await app.request('/')).text(), /name="codewort"/)
  for (const word of ['Würfelturm', ' wuerfelturm ', 'WÜRFEL-TURM', 'Wu\u0308rfel turm']) {
    const res = await guess(word)
    assert.deepEqual([res.status, res.headers.get('location')], [303, `/einladung/${inviteCode}`])
  }
})

test('a wrong word does not reveal the invite code', async () => {
  const { guess } = setup()
  for (const word of ['Kartenhaus', '']) {
    const res = await guess(word)
    assert.equal(res.status, 422)
    assert.ok(!(await res.text()).includes(inviteCode))
  }
})

test('ten wrong guesses block only that client, for 15 minutes', async () => {
  const { app, guess, wait } = setup()
  // A made-up first address must not help: only the last one comes from the proxy.
  for (let i = 0; i < 10; i++) assert.equal((await guess('falsch', `10.0.0.${i}, 203.0.113.1`)).status, 422)
  assert.equal((await guess('Würfelturm')).status, 429)
  assert.equal((await guess('Würfelturm', '203.0.113.2')).status, 303)
  assert.equal((await app.request(`/einladung/${inviteCode}`)).status, 200)
  wait(15)
  assert.equal((await guess('Würfelturm')).status, 303)
})

test('addresses from one IPv6 network count together', async () => {
  const { guess } = setup()
  for (let i = 1; i <= 10; i++) await guess('falsch', `2001:db8:0:1::${i}`)
  assert.equal((await guess('Würfelturm', '2001:db8:0:1:a:b:c:d')).status, 429)
  assert.equal((await guess('Würfelturm', '2001:db8:0:2::1')).status, 303)
})

test('many clients together run into the total limit', async () => {
  const { guess } = setup()
  for (let i = 0; i < 100; i++) await guess('falsch', `198.51.100.${i}`)
  assert.equal((await guess('Würfelturm', '203.0.113.9')).status, 429)
})

test('without a configured word there is no code word login', async () => {
  const { app, guess } = setup('')
  assert.ok(!(await (await app.request('/')).text()).includes('codewort'))
  assert.equal((await guess('')).status, 401)
})

test('signed in, you see the invite link and each visit renews the login', async () => {
  const { app } = setup()
  const joined = await app.request(`/einladung/${inviteCode}`, { method: 'POST', body: new URLSearchParams({ name: 'Anna' }), headers: { Origin: baseUrl } })
  const Cookie = joined.headers.get('set-cookie')!.split(';')[0]!
  const res = await app.request('/einstellungen', { headers: { Cookie } })
  assert.ok((await res.text()).includes(`${baseUrl}/einladung/${inviteCode}`))
  assert.ok(res.headers.get('set-cookie')!.startsWith(`${Cookie}; Max-Age=31536000`))
  assert.equal(res.headers.get('cache-control'), 'private, no-cache')
  const out = await app.request('/abmelden', { method: 'POST', headers: { Origin: baseUrl, Cookie } })
  assert.match(out.headers.get('set-cookie')!, /^sitzung=; Max-Age=0/)
})
