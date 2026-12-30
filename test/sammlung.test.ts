import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { migrations, openDb } from '../src/db.ts'
import * as sammlung from '../src/sammlung.ts'
import * as termine from '../src/termine.ts'

const baseUrl = 'https://spiele.example'
const noon = '2027-01-15 12:00'

async function setup() {
  const db = openDb(':memory:')
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date('2027-01-15T11:00:00Z') })
  let Cookie = ''
  const post = (path: string, data: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
  const page = async (path: string) => (await app.request(path, { headers: { Cookie } })).text()
  Cookie = (await post('/einladung/test-code-1234567890', { name: 'Anna' })).headers.get('set-cookie')!.split(';')[0]!
  for (const tag of ['2027-01-15', '2027-01-22']) await post('/termine', { tag, beginn: '19:00' })
  return { db, post, page, spiele: (id: number) => termine.find(db, id, noon)!.spiele }
}

test('a game typed in once can be picked for the next date', async () => {
  const { db, post, page, spiele } = await setup()
  await post('/termine/1/spiele', { name: 'Azul', von: '2', bis: '4', minuten: '45' })
  assert.match(await page('/termine/2'), /name="spiel" value="1"/)
  assert.equal((await post('/termine/2/spiele', { spiel: '1' })).status, 303)
  assert.deepEqual([spiele(2)[0]!.name, spiele(2)[0]!.minutes], ['Azul', 45])
  assert.ok(!(await page('/termine/2')).includes('name="spiel" value="1"'))
  assert.equal((await post('/termine/2/spiele', { spiel: '1' })).status, 422)
  assert.equal((await post('/termine/2/spiele', { spiel: '99' })).status, 404)
  // Typing a known name again uses the known game.
  await post('/spiele/2/loeschen')
  await post('/termine/2/spiele', { name: 'AZUL' })
  assert.equal(spiele(2)[0]!.minutes, 45)
  assert.equal(sammlung.list(db).length, 1)
})

test('games can be added and edited, edits reach existing proposals', async () => {
  const { post, spiele } = await setup()
  assert.equal((await post('/sammlung', { name: 'Azul' })).status, 303)
  assert.equal((await post('/sammlung', { name: 'azul' })).status, 422)
  assert.equal((await post('/sammlung', { name: 'Catan', link: 'javascript:alert(1)' })).status, 422)
  await post('/sammlung', { name: 'Catan' })
  await post('/termine/1/spiele', { spiel: '1' })
  assert.equal((await post('/sammlung/1/bearbeiten', { name: 'Azul Mini', minuten: '30' })).status, 303)
  assert.deepEqual([spiele(1)[0]!.name, spiele(1)[0]!.minutes], ['Azul Mini', 30])
  assert.equal((await post('/sammlung/1/bearbeiten', { name: 'CATAN' })).status, 422)
  assert.equal((await post('/sammlung/99/bearbeiten', { name: 'X' })).status, 404)
})

test('a game taken out stays on old dates and comes back when added again', async () => {
  const { db, post, page, spiele } = await setup()
  await post('/termine/1/spiele', { name: 'Azul' })
  assert.equal((await post('/sammlung/1/entfernen')).status, 303)
  assert.equal(spiele(1).length, 1)
  assert.ok(!(await page('/termine/2')).includes('name="spiel"'))
  assert.equal((await post('/termine/2/spiele', { spiel: '1' })).status, 404)
  await post('/sammlung', { name: 'Azul', minuten: '45' })
  assert.deepEqual(sammlung.list(db).map((s) => [s.id, s.minutes]), [[1, 45]])
})

test('the migration keeps every proposal and vote', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spieleabend-'))
  try {
    const path = join(dir, 'alt.db')
    const old = new DatabaseSync(path)
    for (const step of migrations.slice(0, 3)) old.exec(step as string)
    old.exec(`PRAGMA user_version = 3;
      INSERT INTO person (id, name, name_key) VALUES (1, 'Anna', 'anna'), (2, 'Ben', 'ben');
      INSERT INTO termin VALUES (1, '2027-01-15', '19:00', '', 1), (2, '2027-01-22', '19:00', '', 1);
      INSERT INTO vorschlag VALUES (4, 1, 'Azul', 'azul', 2, 4, 45, NULL, 1), (5, 1, 'Catan', 'catan', NULL, NULL, NULL, NULL, 2), (6, 2, 'AZUL', 'azul', NULL, NULL, NULL, NULL, 2);
      INSERT INTO stimme VALUES (4, 1, 1), (4, 2, -1), (5, 2, 1), (6, 1, 1);`)
    old.close()
    for (let i = 0; i < 2; i++) openDb(path).close() // the second start must change nothing
    const db = openDb(path)
    assert.deepEqual(sammlung.list(db).map((s) => [s.name, s.minutes]), [['Azul', 45], ['Catan', null]])
    const votes = (id: number) => termine.find(db, id, noon)!.spiele.map((s) => [s.id, s.name, s.dafuer.length, s.dagegen.length, s.proposedBy.name])
    assert.deepEqual(votes(1), [[5, 'Catan', 1, 0, 'Ben'], [4, 'Azul', 1, 1, 'Anna']])
    assert.deepEqual(votes(2), [[6, 'Azul', 1, 0, 'Ben']])
    // Deleting still cascades, so foreign keys are back on and point at the new table.
    termine.remove(db, 1)
    assert.equal((db.prepare('SELECT count(*) AS n FROM stimme').get() as { n: number }).n, 1)
    db.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
