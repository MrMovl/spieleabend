import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

const baseUrl = 'https://spiele.example'

async function setup() {
  let time = '2027-01-15T11:00:00Z'
  const app = createApp({ db: openDb(':memory:'), inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date(time) })
  let Cookie = ''
  const post = (path: string, data: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
  const get = (path: string) => app.request(path, { headers: { Cookie } })
  Cookie = (await post('/einladung/test-code-1234567890', { name: 'Anna' })).headers.get('set-cookie')!.split(';')[0]!
  await post('/termine', { tag: '2027-01-15', beginn: '19:00' })
  await post('/sammlung', { name: 'Catan' })
  await post('/termine/1/spiele', { name: 'Wingspan' })
  return { post, get, page: async (path: string) => (await get(path)).text(), at: (iso: string) => { time = iso } }
}
const rate = '/termine/1/bewerten/2'

test('ratings open with the start and stay open after the date', async () => {
  const { post, get, page, at } = await setup()
  assert.equal((await get('/termine/1/bewerten')).status, 409)
  assert.equal((await post(rate, { punkte: '8' })).status, 409)
  assert.doesNotMatch(await page('/'), /Schon gespielt/)

  at('2027-01-15T20:00:00Z')
  assert.match(await page('/'), /Schon gespielt/)
  assert.match(await page('/termine/1'), /Spiel bewerten/)
  const choice = await page('/termine/1/bewerten')
  assert.ok(choice.indexOf('Wingspan') < choice.indexOf('Catan')) // proposals first

  at('2027-01-16T00:30:00Z') // half past one in Berlin, the date is over
  assert.match(await page('/'), /Schon gespielt/)
  assert.equal((await post(rate, { punkte: '8' })).headers.get('location'), rate)
  at('2027-01-17T11:00:00Z')
  assert.doesNotMatch(await page('/'), /Schon gespielt/)
  assert.equal((await post(rate, { punkte: '9' })).status, 303)
})

test('every tap adds a vote, the last one can be taken back', async () => {
  const { post, get, page, at } = await setup()
  at('2027-01-15T20:00:00Z')
  for (const punkte of ['8', '8', '10', '1']) await post(rate, { punkte })
  let view = await page(rate)
  assert.match(view, /value="8" aria-label="8 von 10, 2 Stimmen">8<small data-count>2×/)
  assert.match(view, /Ø 6,8 · 4 Stimmen/)
  assert.match(view, /zurücknehmen \(1\)/)
  await post(rate, { punkte: 'zurueck' })
  view = await page(rate)
  assert.match(view, /Ø 8,7 · 3 Stimmen/)
  for (const path of ['/sammlung', '/termine/1']) assert.match(await page(path), /Ø 8,7 \(3 Stimmen\)/)

  for (const punkte of ['0', '11', '5.5', '', 'x']) assert.equal((await post(rate, { punkte })).status, 409)
  assert.equal((await get('/termine/1/bewerten/99')).status, 404)
  assert.equal((await post('/termine/9/bewerten/2', { punkte: '5' })).status, 404)
  for (let i = 0; i < 60; i++) await post(rate, { punkte: '5' })
  assert.match(await page(rate), /50 Stimmen/)
  for (let i = 0; i < 51; i++) await post(rate, { punkte: 'zurueck' })
  assert.match(await page(rate), /Noch keine Stimmen/)

  // A game taken out of the collection can still be corrected.
  await post('/sammlung/2/entfernen')
  assert.equal((await post(rate, { punkte: '7' })).status, 303)
})
