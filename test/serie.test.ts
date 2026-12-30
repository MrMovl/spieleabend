import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import { fill } from '../src/serie.ts'
import { berlinTime } from '../src/time.ts'

const baseUrl = 'https://spiele.example'

/** It is Sunday, 10 January 2027. Dates are Fridays from the 15th on. */
async function setup() {
  const db = openDb(':memory:')
  let time = '2027-01-10T11:00:00Z'
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date(time) })
  const join = async (name: string) => {
    let Cookie = ''
    const post = (path: string, data: Record<string, string> = {}) =>
      app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
    Cookie = (await post('/einladung/test-code-1234567890', { name })).headers.get('set-cookie')!.split(';')[0]!
    return { post, page: async (path: string) => (await app.request(path, { headers: { Cookie } })).text() }
  }
  const dates = () => (db.prepare("SELECT tag || ' ' || beginn AS t FROM termin ORDER BY tag").all() as { t: string }[]).map((r) => r.t.slice(5))
  const at = (iso: string) => { time = iso; fill(db, berlinTime(new Date(iso))); return dates() }
  return { db, anna: await join('Anna'), ben: await join('Ben'), dates, at }
}

test('a weekly date fills the next four weeks and keeps going', async () => {
  const { anna, dates, at, db } = await setup()
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00', notiz: 'Geburtstag', woche: '1' })
  assert.deepEqual(dates(), ['01-15 19:00', '01-22 19:00', '01-29 19:00', '02-05 19:00'])
  assert.equal(db.prepare("SELECT count(*) AS n FROM termin WHERE notiz <> ''").get()!.n, 1)
  assert.match(await anna.page('/termine/2'), /jede Woche/)
  assert.equal(at('2027-01-14T11:00:00Z').length, 4)
  assert.equal(at('2027-01-15T11:00:00Z').at(-1), '02-12 19:00')
  assert.equal(at('2027-01-15T11:01:00Z').length, 5)
  // After a long outage, missed weeks are not added. The clock change does not shift the day.
  assert.deepEqual(at('2027-03-20T11:00:00Z').slice(5), ['03-26 19:00', '04-02 19:00', '04-09 19:00', '04-16 19:00'])
})

test('single dates of a series can be moved or deleted without coming back', async () => {
  const { anna, ben, dates, at } = await setup()
  await anna.post('/termine', { tag: '2027-01-30', beginn: '18:00' })
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00', woche: '1' })
  await ben.post('/termine/3/bearbeiten', { tag: '2027-01-23', beginn: '19:00' }) // from the 22nd
  assert.doesNotMatch(await ben.page('/termine/3'), /· jede Woche/)
  await anna.post('/termine/4/loeschen') // the 29th
  assert.deepEqual(dates(), ['01-15 19:00', '01-23 19:00', '01-30 18:00', '02-05 19:00'])
  assert.deepEqual(at('2027-01-11T11:00:00Z').length, 4)
  // A day that is already taken is skipped.
  await anna.post('/termine', { tag: '2027-02-12', beginn: '20:00' })
  assert.deepEqual(at('2027-01-22T11:00:00Z').slice(-2), ['02-12 20:00', '02-19 19:00'])
})

test('anyone can repeat an existing date and change the time of all later ones', async () => {
  const { anna, ben, dates, at } = await setup()
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00' })
  assert.equal((await ben.post('/termine/1/wiederholung', { wert: 'ja' })).status, 303)
  await ben.post('/termine/1/wiederholung', { wert: 'ja' }) // twice changes nothing
  assert.equal(dates().length, 4)
  await ben.post('/termine/2/bearbeiten', { tag: '2027-01-22', beginn: '18:00' })
  assert.deepEqual(dates(), ['01-15 19:00', '01-22 18:00', '01-29 19:00', '02-05 19:00'])
  await ben.post('/termine/2/bearbeiten', { tag: '2027-01-22', beginn: '18:30', folgende: '1' })
  assert.deepEqual(at('2027-01-15T11:00:00Z'), ['01-15 19:00', '01-22 18:30', '01-29 18:30', '02-05 18:30', '02-12 18:30'])
  assert.equal((await ben.post('/termine/99/wiederholung', { wert: 'ja' })).status, 404)
})

test('ending a series keeps this date and later ones people already used', async () => {
  const { anna, ben, dates, at } = await setup()
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00', woche: '1' })
  await ben.post('/termine/3/teilnahme', { wert: 'nein' })
  await ben.post('/termine/1/wiederholung', { wert: 'nein' })
  assert.deepEqual(dates(), ['01-15 19:00', '01-29 19:00'])
  assert.doesNotMatch(await anna.page('/termine/3'), /· jede Woche/)
  assert.equal(at('2027-01-28T11:00:00Z').length, 2)
})
