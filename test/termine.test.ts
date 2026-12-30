import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import * as termine from '../src/termine.ts'

const baseUrl = 'https://spiele.example'
const noon = '2027-01-15 12:00'

async function setup() {
  const db = openDb(':memory:')
  let time = new Date('2027-01-15T11:00:00Z') // 12:00 in Berlin
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl, now: () => time })
  const join = async (name: string) => {
    let Cookie = ''
    const post = (path: string, data: Record<string, string> = {}) =>
      app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
    const res = await post('/einladung/test-code-1234567890', { name })
    Cookie = res.headers.get('set-cookie')!.split(';')[0]!
    return { post, get: async (path: string) => app.request(path, { headers: { Cookie } }) }
  }
  const anna = await join('Anna')
  const ben = await join('Ben')
  const created = await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00', notiz: 'Es gibt Pizza' })
  assert.equal(created.headers.get('location'), '/termine/1?teilen=1')
  return { anna, ben, setTime: (iso: string) => { time = new Date(iso) }, load: () => termine.find(db, 1, noon)! }
}
const names = (people: { name: string }[]) => people.map((p) => p.name)

test('anyone can add a date, one per day, not in the past, only valid ones', async () => {
  const { ben } = await setup()
  const add = async (tag: string, beginn = '19:00') => (await ben.post('/termine', { tag, beginn })).status
  assert.equal(await add('2027-01-22'), 303)
  assert.equal(await add('2027-01-22'), 422)
  assert.equal(await add('2027-01-14'), 422)
  assert.equal(await add('2027-02-30'), 422)
  assert.equal(await add('2027-02-20', '25:00'), 422)
})

test('only the creator can edit or delete a date', async () => {
  const { anna, ben, load } = await setup()
  const change = { tag: '2027-01-16', beginn: '20:00', notiz: '' }
  assert.equal((await ben.post('/termine/1/bearbeiten', change)).status, 403)
  assert.equal((await ben.post('/termine/1/loeschen')).status, 403)
  assert.equal((await anna.post('/termine/1/bearbeiten', change)).status, 303)
  assert.equal(load().tag, '2027-01-16')
  await ben.post('/termine/1/teilnahme', { wert: 'ja' })
  await ben.post('/termine/1/spiele', { name: 'Azul' })
  await ben.post('/spiele/1/stimme', { wert: 'dafuer' })
  assert.equal((await anna.post('/termine/1/loeschen')).status, 303)
  assert.equal(load(), undefined)
})

test('attendance and coffee can be set and cleared, cancelling drops the coffee', async () => {
  const { ben, load } = await setup()
  await ben.post('/termine/1/teilnahme', { wert: 'ja' })
  await ben.post('/termine/1/kaffee', { wert: 'ja' })
  await ben.post('/termine/1/kaffee', { wert: 'ja' })
  assert.deepEqual([names(load().dabei), names(load().kaffee)], [['Ben'], ['Ben']])
  await ben.post('/termine/1/teilnahme', { wert: 'nein' })
  assert.deepEqual([names(load().dabei), names(load().abgesagt), names(load().kaffee)], [[], ['Ben'], []])
  assert.equal((await ben.post('/termine/1/kaffee', { wert: 'ja' })).status, 409)
  await ben.post('/termine/1/teilnahme', { wert: 'keine' })
  assert.deepEqual(names(load().abgesagt), [])
})

test('one changeable vote per person, best score first', async () => {
  const { anna, ben, load } = await setup()
  await anna.post('/termine/1/spiele', { name: 'Catan' })
  await ben.post('/termine/1/spiele', { name: 'Azul', von: '2', bis: '4', minuten: '45', link: 'https://example.org/azul' })
  await anna.post('/spiele/2/stimme', { wert: 'dafuer' })
  await ben.post('/spiele/1/stimme', { wert: 'dafuer' })
  await ben.post('/spiele/1/stimme', { wert: 'dagegen' })
  const [first, second] = load().spiele
  assert.deepEqual([first!.name, names(first!.dafuer)], ['Azul', ['Anna']])
  assert.deepEqual([second!.name, names(second!.dafuer), names(second!.dagegen)], ['Catan', [], ['Ben']])
  await ben.post('/spiele/1/stimme', { wert: 'keine' })
  assert.equal(load().spiele[1]!.dagegen.length, 0)
  const page = await (await ben.get('/termine/1')).text()
  assert.match(page, /2–4 Personen · 45 Min\. · Vorschlag von Ben/)
})

test('bad proposals are rejected and keep what was typed', async () => {
  const { anna, load } = await setup()
  const propose = (data: Record<string, string>) => anna.post('/termine/1/spiele', data)
  assert.equal((await propose({ name: ' ' })).status, 422)
  assert.equal((await propose({ name: 'Azul', von: '5', bis: '2' })).status, 422)
  assert.equal((await propose({ name: 'Azul', minuten: '-3' })).status, 422)
  const bad = await propose({ name: 'Azul', link: 'javascript:alert(1)' })
  assert.equal(bad.status, 422)
  assert.match(await bad.text(), /value="Azul"/)
  assert.equal((await propose({ name: 'Azul' })).status, 303)
  assert.equal((await propose({ name: 'AZUL' })).status, 422)
  assert.equal(load().spiele.length, 1)
})

test('only the proposer can withdraw a game', async () => {
  const { anna, ben, load } = await setup()
  await anna.post('/termine/1/spiele', { name: 'Catan' })
  assert.equal((await ben.post('/spiele/1/loeschen')).status, 403)
  assert.equal((await anna.post('/spiele/1/loeschen')).status, 303)
  assert.equal(load().spiele.length, 0)
})

test('voting ends at the start time, everything else the day after (Berlin time)', async () => {
  const { anna, setTime } = await setup()
  await anna.post('/termine/1/spiele', { name: 'Catan' })
  setTime('2027-01-15T17:59:00Z')
  assert.equal((await anna.post('/spiele/1/stimme', { wert: 'dafuer' })).status, 303)
  setTime('2027-01-15T18:00:00Z')
  assert.equal((await anna.post('/spiele/1/stimme', { wert: 'dagegen' })).status, 409)
  assert.equal((await anna.post('/termine/1/spiele', { name: 'Azul' })).status, 409)
  assert.equal((await anna.post('/termine/1/kaffee', { wert: 'ja' })).status, 303)
  setTime('2027-01-15T23:00:00Z')
  assert.equal((await anna.post('/termine/1/kaffee', { wert: 'keine' })).status, 409)
  assert.equal((await anna.post('/termine/1/loeschen')).status, 409)
  assert.match(await (await anna.get('/')).text(), /Vergangene Termine/)
})

test('unknown ids give a 404', async () => {
  const { anna } = await setup()
  for (const path of ['/termine/99', '/termine/abc']) assert.equal((await anna.get(path)).status, 404)
  assert.equal((await anna.post('/spiele/99/stimme', { wert: 'dafuer' })).status, 404)
})

test('maybe is an answer of its own and keeps coffee and snacks', async () => {
  const { ben, load } = await setup()
  const answer = (wert: string) => ben.post('/termine/1/teilnahme', { wert })
  await answer('ja')
  await ben.post('/termine/1/kaffee', { wert: 'ja' })
  await ben.post('/termine/1/mitbringsel', { was: 'Chips' })
  await answer('vielleicht')
  let t = load()
  assert.deepEqual([names(t.dabei), names(t.vielleicht), names(t.abgesagt)], [[], ['Ben'], []])
  assert.deepEqual([names(t.kaffee), names(t.mitbringsel)], [['Ben'], ['Ben']])
  assert.match(await (await ben.get('/')).text(), /Vielleicht: Ben/)
  await answer('nein')
  t = load()
  assert.deepEqual([names(t.vielleicht), names(t.abgesagt), names(t.kaffee), names(t.mitbringsel)], [[], ['Ben'], [], []])
  await answer('vielleicht')
  await answer('toString') // anything unknown clears the answer
  t = load()
  assert.deepEqual([names(t.dabei), names(t.vielleicht), names(t.abgesagt)], [[], [], []])
})

test('moving to another day asks everyone again, but keeps games and votes', async () => {
  const { anna, ben, load } = await setup()
  const fill = async () => {
    await anna.post('/termine/1/teilnahme', { wert: 'nein' })
    await ben.post('/termine/1/teilnahme', { wert: 'ja' })
    await ben.post('/termine/1/kaffee', { wert: 'ja' })
    await ben.post('/termine/1/mitbringsel', { was: 'Chips' })
  }
  await fill()
  await ben.post('/termine/1/spiele', { name: 'Azul' })
  await ben.post('/spiele/1/stimme', { wert: 'dafuer' })
  const page = async () => (await ben.get('/termine/1')).text()

  await anna.post('/termine/1/bearbeiten', { tag: '2027-01-15', beginn: '20:00' })
  let t = load()
  assert.deepEqual([names(t.dabei), names(t.abgesagt), names(t.kaffee), t.verschobenVon], [['Ben'], ['Anna'], ['Ben'], null])

  // A day that is taken changes nothing.
  await anna.post('/termine', { tag: '2027-01-16', beginn: '19:00' })
  assert.equal((await anna.post('/termine/1/bearbeiten', { tag: '2027-01-16', beginn: '20:00' })).status, 422)
  assert.deepEqual(names(load().dabei), ['Ben'])

  await anna.post('/termine/1/bearbeiten', { tag: '2027-01-18', beginn: '20:00' })
  t = load()
  assert.deepEqual([t.tag, t.verschobenVon], ['2027-01-18', '2027-01-15'])
  assert.deepEqual([t.dabei, t.vielleicht, t.abgesagt, t.kaffee, t.mitbringsel], [[], [], [], [], []])
  assert.deepEqual(t.spiele.map((s) => [s.name, names(s.dafuer)]), [['Azul', ['Ben']]])
  assert.match(await page(), /vorher Freitag, 15\. Januar\. Bitte sag noch einmal/)
  await fill()
  assert.match(await page(), /vorher Freitag, 15\. Januar\.<\/p>/)
})
