import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import { findSender, guess, parse } from '../src/nachrichten.ts'

const baseUrl = 'https://spiele.example'
const code = 'test-code-1234567890'

function setup() {
  const db = openDb(':memory:')
  const app = createApp({ db, inviteCode: code, baseUrl, now: () => new Date('2027-01-10T11:00:00Z') })
  const join = async (name: string) => {
    let Cookie = ''
    const post = (path: string, data: Record<string, string>) =>
      app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
    Cookie = (await post(`/einladung/${code}`, { name })).headers.get('set-cookie')!.split(';')[0]!
    const get = (path: string) => app.request(path, { headers: { Cookie } })
    return { post, get, page: async (path = '/termine/1') => (await get(path)).text() }
  }
  return { app, db, join }
}

test('messages are split by sender in the formats of common messengers', () => {
  const expected = [{ von: 'Anna Müller', texte: ['Bin dabei\nund bringe Chips mit', 'Und Kaffee: gern'] }, { von: 'Ben', texte: ['Kann nicht'] }]
  assert.deepEqual(parse('[30.12., 09:15] Anna Müller: Bin dabei\nund bringe Chips mit\n[30.12., 09:16] Ben: Kann nicht\n[30.12., 09:17] Anna Müller: Und Kaffee: gern'), expected)
  assert.deepEqual(parse('30.12.26, 09:15 - Anna Müller: Bin dabei\r\nund bringe Chips mit\r\n30.12.26, 09:16 - Ben: Kann nicht\r\n30.12.26, 09:17 - Anna Müller: Und Kaffee: gern'), expected)
  assert.deepEqual(parse('\u200e[30.12.26, 09:15:02] ~\u202fAnna Müller: Bin dabei\nund bringe Chips mit\n[30.12.26, 09:16:00] Ben: Kann nicht\n[30.12.26, 09:17:44] ~ Anna Müller: Und Kaffee: gern'), expected)
  assert.deepEqual(parse('Anna Müller, [30.12.26 09:15]\nBin dabei\nund bringe Chips mit\n\nBen, [30.12.26 09:16]\nKann nicht\n\nAnna Müller, [30.12.2026 09:17]\nUnd Kaffee: gern'), expected)
  assert.deepEqual(parse('Ich komme um 19:30: passt?'), [{ von: null, texte: ['Ich komme um 19:30: passt?'] }])
  assert.deepEqual(parse(' \n '), [])
})

test('answers, snacks and coffee are guessed from typical messages', () => {
  const cases: [string, string | null, string, boolean?][] = [
    ['Bin dabei!', 'ja', ''],
    ['👍', 'ja', ''],
    ['Ich komme und bringe Chips mit', 'ja', 'Chips'],
    ['Ich bringe noch Bier und Cola mit.', null, 'Bier und Cola'],
    ['Bring Kekse mit 🍪', null, 'Kekse'],
    ['Ich kann Salat mitbringen', null, 'Salat'],
    ['Bin dabei, ich backe einen Kuchen', 'ja', 'einen Kuchen'],
    ['Kann leider nicht', 'nein', ''],
    ['Ich kann am Freitag nicht', 'nein', ''],
    ['Ich bin leider raus', 'nein', ''],
    ['Vielleicht, muss mal schauen', 'vielleicht', ''],
    ['Weiß noch nicht ob ich dabei bin', 'vielleicht', ''],
    ['Bin dabei und hätte gern Kaffee', 'ja', '', true],
    ['Dabei, für mich keinen Kaffee', 'ja', ''],
    ['Soll ich was mitbringen?', null, ''],
    ['Ich bringe nichts mit', null, ''],
    ['Wer bringt Chips mit?', null, ''],
    ['Haha', null, ''],
  ]
  for (const [message, antwort, was, kaffee = false] of cases) {
    assert.deepEqual(guess([message]), { antwort, was, kaffee }, message)
  }
  assert.equal(guess([`Ich bringe ${'x'.repeat(200)} mit`]).was.length, 100)
  // Hostile input must not freeze the server.
  const start = performance.now()
  for (const part of ['kann ', 'bringe a ', 'habe ', 'klappt ', 'weiß x ', 'sag ', ' ']) guess([part.repeat(8000 / part.length)])
  assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`)
})

test('senders are matched to players by name or first name', () => {
  const people = ['Anna', 'Ben K', 'Ben S'].map((name, id) => ({ id, name, farbe: 0 }))
  assert.equal(findSender('anna müller', people)?.id, 0)
  assert.equal(findSender('Ben S', people)?.id, 2)
  assert.equal(findSender('Ben', people), undefined)
})

test('pasted messages are checked and then entered for others', async () => {
  const { join, db } = setup()
  const anna = await join('Anna')
  await join('Ben')
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00' })
  const chat = '[10.1., 09:15] Ben Kurz: Bin dabei, ich bringe <b>Chips</b> mit\n[10.1., 09:16] Clara: Kann leider nicht'
  const check = await (await anna.post('/uebernehmen', { termin: '1', text: chat })).text()
  assert.ok(check.includes('&lt;b&gt;Chips') && !check.includes('<b>Chips'))
  assert.match(check, /<option value="2" selected>Ben</)
  assert.match(check, /<option value="neu" selected>/)
  assert.match(check, /name="name_1"[^>]*value="Clara"/)
  assert.ok(!(await anna.page()).includes('Clara')) // nothing saved yet

  const save = (data: Record<string, string>) => anna.post('/termine/1/uebernehmen', data)
  assert.equal((await save({ person_0: '2', antwort_0: 'ja', was_0: 'Chips', kaffee_0: '1', person_1: 'neu', name_1: 'Clara', antwort_1: 'nein' })).headers.get('location'), '/termine/1')
  let page = await anna.page()
  assert.ok(page.includes('<strong>Ben:</strong> Chips</li>') && page.includes('Clara') && page.includes('1 × Kaffee'))

  // Added to what is there, not entered twice, and an unchanged answer stays.
  await save({ person_0: '2', antwort_0: '', was_0: 'Cola' })
  await save({ person_0: '2', antwort_0: '', was_0: 'cola' })
  page = await anna.page()
  assert.ok(page.includes('<strong>Ben:</strong> Chips, Cola</li>'))

  // One bad entry means nothing is saved.
  for (const bad of [{ person_1: '99' }, { person_1: 'neu', name_1: ' ' }, { person_1: '3', was_1: 'Brot' }, { person_1: '2', was_1: 'x'.repeat(100) }] as Record<string, string>[]) {
    assert.equal((await save({ person_0: 'neu', name_0: 'Dora', antwort_0: 'ja', ...bad })).status, 409)
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM person WHERE name = 'Dora'").get()!.n, 0)
  assert.equal((await anna.post('/termine/9/uebernehmen', {})).status, 404)
  assert.equal((await anna.post('/uebernehmen', { termin: '1', text: ' ' })).status, 422)
  assert.ok((await anna.page('/uebernehmen?text=%3Cb%3EHallo')).includes('&lt;b&gt;Hallo</textarea>'))
})

test('a date can be shared, and the link leads there after joining', async () => {
  const { app, join } = setup()
  const anna = await join('Anna')
  assert.equal((await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00' })).headers.get('location'), '/termine/1?teilen=1')
  await anna.post('/termine/1/teilnahme', { wert: 'ja' })
  await anna.post('/termine/1/mitbringsel', { was: 'Chips & Dip' })
  const page = await anna.page('/termine/1?teilen=1')
  assert.match(page, /Sag der Gruppe Bescheid/)
  assert.ok(!(await anna.page()).includes('Sag der Gruppe Bescheid'))
  const message = /data-share="([^"]+)"/.exec(page)![1]!.replaceAll('&amp;', '&')
  const url = `${baseUrl}/einladung/${code}/1`
  assert.equal(message,
    `Spieleabend am Freitag, 15. Januar, 19:00 Uhr\nDabei: Anna\nMitgebracht wird: Chips & Dip (Anna)\nSag hier zu oder ab: ${url}`)

  const invite = await (await app.request(url)).text()
  assert.match(invite, /og:title" content="Spieleabend am Freitag, 15. Januar, 19:00 Uhr"/)
  assert.ok(!invite.includes('Anna')) // the preview names nobody
  const joined = await app.request(url, { method: 'POST', body: new URLSearchParams({ name: 'Ben' }), headers: { Origin: baseUrl } })
  assert.equal(joined.headers.get('location'), '/termine/1')
  assert.equal((await anna.get(url)).headers.get('location'), '/termine/1')
  assert.equal((await anna.get(`/einladung/${code}/99`)).headers.get('location'), '/')
  assert.equal((await app.request('/einladung/falsch/1')).status, 404)
})
