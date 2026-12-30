import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import { colorOf, colorOwners, createPerson, resolveClashes, setColor, type Person } from '../src/people.ts'

test('you can pick your own colour, and it shows up everywhere', async () => {
  const baseUrl = 'https://spiele.example'
  const app = createApp({ db: openDb(':memory:'), inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date('2027-01-15T11:00:00Z') })
  let Cookie = ''
  const post = (path: string, data: Record<string, string>) =>
    app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
  const page = async (path: string) => (await app.request(path, { headers: { Cookie } })).text()
  Cookie = (await post('/einladung/test-code-1234567890', { name: 'Anna' })).headers.get('set-cookie')!.split(';')[0]!
  await post('/farbe', { farbe: '1' })
  await post('/termine', { tag: '2027-01-15', beginn: '19:00' })
  await post('/termine/1/teilnahme', { wert: 'ja' })
  await post('/termine/1/kaffee', { wert: 'ja' })
  await post('/termine/1/spiele', { name: 'Azul' })
  await post('/spiele/1/stimme', { wert: 'dafuer' })
  assert.match(await page('/termine/1'), /cube p1"/)

  assert.equal((await post('/farbe', { farbe: '3' })).status, 303)
  assert.match(await page('/einstellungen'), /value="3" aria-pressed="true"/)
  const termin = await page('/termine/1')
  assert.equal(termin.match(/(figure|cube) p3"/g)?.length, 3) // header, attendance, vote
  assert.ok(!/(figure|cube) p1"/.test(termin))

  for (const farbe of ['8', '-1', '', 'rot']) assert.equal((await post('/farbe', { farbe })).status, 409)
  assert.match(await page('/einstellungen'), /value="3" aria-pressed="true"/)
})

test('new people get a colour nobody has, until all eight are taken', () => {
  const db = openDb(':memory:')
  setColor(db, createPerson(db, 'Erste').id, 3)
  const colors = [3, ...Array.from({ length: 7 }, (_, i) => createPerson(db, `Person ${i}`).farbe!)]
  assert.deepEqual(colors.sort(), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.ok(createPerson(db, 'Neunte').farbe! in colors)
})

test('existing clashes are resolved: a picked colour stays, then the earlier person', () => {
  for (let run = 0; run < 50; run++) {
    const db = openDb(':memory:')
    // Person 3 has green only by default, person 1 picked it. 4 and 5 both picked purple.
    const picks = [3, null, null, 5, 5]
    picks.forEach((farbe, i) => db.prepare('INSERT INTO person (name, name_key, farbe) VALUES (?, ?, ?)').run(`P${i + 1}`, `p${i + 1}`, farbe))
    resolveClashes(db)
    const after = (db.prepare('SELECT id, farbe FROM person ORDER BY id').all() as Pick<Person, 'id' | 'farbe'>[]).map(colorOf)
    assert.deepEqual([after[0], after[1], after[3]], [3, 2, 5])
    assert.equal(new Set(after).size, 5)
  }
})

test('the settings show who else has a colour', () => {
  const db = openDb(':memory:')
  const [anna, ben, kim] = ['Anna', 'Ben', 'Kim'].map((name) => createPerson(db, name).id) as [number, number, number]
  for (const id of [anna, ben, kim]) setColor(db, id, 3)
  assert.deepEqual(colorOwners(db, anna)[3], ['Ben', 'Kim'])
  assert.deepEqual(colorOwners(db, anna)[0], [])
})
