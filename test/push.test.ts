import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'
import { remind } from '../src/erinnerungen.ts'
import { createPush, newPrivateKey, parseAbo, type Abo, type Nachricht, type Send } from '../src/push.ts'
import { addMinutes, berlinTime } from '../src/time.ts'

const baseUrl = 'https://spiele.example'
const ALL = { push_teilen: '1', push_neu: '1', push_antwort: '1', push_tag: '1', push_kaffee: '1' }

function device(name: string) {
  const ecdh = createECDH('prime256v1')
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: ecdh.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') }
}

/** Anna creates the dates. Times are UTC, in January Berlin is one hour ahead. */
async function setup() {
  const db = openDb(':memory:')
  let time = '2027-01-10T09:00:00Z'
  let sent: { to: string; nachricht: Nachricht }[] = []
  const answers = new Map<string, 'gone' | 'failed'>()
  const send: Send = async (abo: Abo, nachricht) => {
    const to = abo.endpoint.split('/').at(-1)!
    sent.push({ to, nachricht })
    return answers.get(to) ?? 'ok'
  }
  const now = () => new Date(time)
  const app = createApp({ db, inviteCode: 'test-code-1234567890', baseUrl, push: { publicKey: 'KEY', send }, now })
  const join = async (name: string) => {
    let Cookie = ''
    const post = (path: string, data: Record<string, string> = {}) =>
      app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
    Cookie = (await post('/einladung/test-code-1234567890', { name, confirm: '1' })).headers.get('set-cookie')!.split(';')[0]!
    return { post, page: async (path: string) => (await app.request(path, { headers: { Cookie } })).text() }
  }
  const people = { anna: await join('Anna'), ben: await join('Ben'), kim: await join('Kim') }
  for (const [name, p] of Object.entries(people)) assert.equal((await p.post('/geraet', device(name))).status, 200)
  sent = []
  /** Messages since the last call, as "receiver: title". */
  const take = () => {
    const result = sent.map((s) => `${s.to}: ${s.nachricht.title}`).sort()
    const bodies = sent.map((s) => s.nachricht.body)
    sent = []
    return { result, bodies }
  }
  const at = async (iso: string) => { time = iso; await remind(db, send, berlinTime(now())); return take() }
  const add = (tag: string, beginn = '19:00') => people.anna.post('/termine', { tag, beginn })
  return { db, app, join, ...people, add, at, take, answers, setTime: (iso: string) => { time = iso } }
}

test('a new date is announced to everyone but its creator', async () => {
  const { add, take, ben } = await setup()
  await add('2027-01-20')
  const { result, bodies } = take()
  assert.deepEqual(result, ['ben: Neuer Spieleabend', 'kim: Neuer Spieleabend'])
  assert.equal(bodies[0], 'Mittwoch, 20. Januar, 19:00 Uhr. Bist du dabei?')
  await ben.post('/benachrichtigungen', { push_tag: '1' })
  await add('2027-01-21')
  assert.deepEqual(take().result, ['kim: Neuer Spieleabend'])
})

test('two days before at 18:00, only people without an answer are reminded, once', async () => {
  const { add, take, at, anna, ben } = await setup()
  await add('2027-01-20')
  await anna.post('/termine/1/teilnahme', { wert: 'ja' })
  await ben.post('/termine/1/teilnahme', { wert: 'nein' })
  take()
  assert.deepEqual((await at('2027-01-18T16:59:00Z')).result, [])
  assert.deepEqual((await at('2027-01-18T17:00:00Z')).result, ['anna: Eine Antwort fehlt noch', 'kim: Bist du dabei?'])
  assert.deepEqual((await at('2027-01-18T17:01:00Z')).result, [])
})

test('the creator is asked to share the date only while answers are missing', async () => {
  const { add, take, at, anna, ben, kim } = await setup()
  await add('2027-01-20')
  await add('2027-01-22')
  await add('2027-01-24')
  for (const p of [ben, kim]) await p.post('/termine/1/teilnahme', { wert: 'ja' })
  take()
  assert.deepEqual((await at('2027-01-18T17:00:00Z')).result, ['anna: Bist du dabei?'])
  assert.ok((await at('2027-01-20T17:00:00Z')).result.includes('anna: 2 Antworten fehlen noch'))
  await anna.post('/benachrichtigungen', { push_neu: '1' })
  assert.ok(!(await at('2027-01-22T17:00:00Z')).result.some((m) => m.startsWith('anna')))
})

test('a maybe is reminded to decide, but not on the day', async () => {
  const { add, take, at, anna, ben, kim } = await setup()
  await add('2027-01-20')
  await anna.post('/termine/1/teilnahme', { wert: 'ja' })
  await ben.post('/termine/1/teilnahme', { wert: 'vielleicht' })
  await kim.post('/termine/1/teilnahme', { wert: 'nein' })
  take()
  assert.deepEqual((await at('2027-01-18T17:00:00Z')).result, ['anna: Eine Antwort fehlt noch', 'ben: Bist du dabei?'])
  assert.deepEqual((await at('2027-01-20T11:00:00Z')).result, ['anna: Heute ist Spieleabend'])
})

test('on the day, those who are coming get the time and the favourite', async () => {
  const { add, take, at, ben } = await setup()
  await add('2027-01-20')
  await ben.post('/termine/1/teilnahme', { wert: 'ja' })
  await ben.post('/termine/1/spiele', { name: 'Azul' })
  await ben.post('/spiele/1/stimme', { wert: 'dafuer' })
  take()
  assert.deepEqual((await at('2027-01-20T10:59:00Z')).result, [])
  const { result, bodies } = await at('2027-01-20T11:00:00Z')
  assert.deepEqual(result, ['ben: Heute ist Spieleabend'])
  assert.equal(bodies[0], 'Los geht’s um 19:00 Uhr. Vorne liegt gerade Azul.')
})

test('the coffee list goes out two hours before, only to those who switched it on', async () => {
  const { add, take, at, ben, kim } = await setup()
  await kim.post('/benachrichtigungen', ALL)
  await add('2027-01-20')
  await add('2027-01-21')
  await ben.post('/termine/1/kaffee', { wert: 'ja' })
  take()
  assert.deepEqual((await at('2027-01-20T15:59:00Z')).result, [])
  const { result, bodies } = await at('2027-01-20T16:00:00Z')
  assert.deepEqual(result, ['kim: 1 × Kaffee heute'])
  assert.equal(bodies[0], 'Für Ben. Beginn um 19:00 Uhr.')
  assert.deepEqual((await at('2027-01-21T16:00:00Z')).result, []) // nobody wants coffee
})

test('late reminders are dropped, moving a date plans them again', async () => {
  const { add, take, at, anna, setTime } = await setup()
  await add('2027-01-20')
  take()
  assert.deepEqual((await at('2027-01-18T20:00:00Z')).result, []) // three hours late
  await anna.post('/termine/1/bearbeiten', { tag: '2027-01-25', beginn: '19:00' })
  take() // the message about the move
  assert.equal((await at('2027-01-23T17:00:00Z')).result.length, 4)
  // A date added at short notice is announced, but not followed by an instant reminder.
  setTime('2027-01-26T18:00:00Z')
  await add('2027-01-28')
  assert.equal(take().result.length, 2)
  assert.deepEqual((await at('2027-01-26T18:01:00Z')).result, [])
})

test('moving a date tells everyone but the one who moved it, changing the time does not', async () => {
  const { add, take, anna, kim } = await setup()
  await add('2027-01-20')
  await kim.post('/benachrichtigungen', { push_tag: '1' })
  take()
  await anna.post('/termine/1/bearbeiten', { tag: '2027-01-20', beginn: '18:00' })
  assert.deepEqual(take().result, [])
  await anna.post('/termine/1/bearbeiten', { tag: '2027-01-22', beginn: '18:00' })
  const { result, bodies } = take()
  assert.deepEqual(result, ['ben: Spieleabend verschoben'])
  assert.equal(bodies[0], 'Neu: Freitag, 22. Januar, 18:00 Uhr, statt Mittwoch, 20. Januar. Kannst du da auch?')
  await kim.post('/termine/1/bearbeiten', { tag: '2027-01-23', beginn: '18:00' })
  assert.deepEqual(take().result, ['anna: Spieleabend verschoben', 'ben: Spieleabend verschoben'])
})

test('a weekly series is announced once, but every date has its reminders', async () => {
  const { anna, take, at } = await setup()
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00', woche: '1' })
  const { result, bodies } = take()
  assert.deepEqual(result, ['ben: Neuer Spieleabend', 'kim: Neuer Spieleabend'])
  assert.equal(bodies[0], 'Freitag, 15. Januar, 19:00 Uhr, ab dann jede Woche. Bist du dabei?')
  assert.equal((await at('2027-01-20T17:00:00Z')).result.filter((m) => m.endsWith('Bist du dabei?')).length, 3)
})

test('signing out, switching off and vanished devices stop messages', async () => {
  const { add, take, ben, kim, join, answers, db } = await setup()
  const count = () => (db.prepare('SELECT count(*) AS n FROM push_abo').get() as { n: number }).n
  const second = await join('Ben')
  await second.post('/geraet', device('ben2'))
  assert.equal(count(), 4)
  await ben.post('/abmelden')
  await kim.post('/geraet/entfernen')
  take()
  answers.set('ben2', 'gone')
  await add('2027-01-20')
  assert.deepEqual(take().result, ['ben2: Neuer Spieleabend'])
  assert.equal(count(), 1)
  answers.set('anna', 'failed')
  await second.post('/termine', { tag: '2027-01-21', beginn: '19:00' })
  assert.equal(count(), 1) // a temporary failure keeps the device
})

test('only real push services with valid keys are accepted', async () => {
  const good = device('x')
  assert.ok(parseAbo(good))
  assert.ok(parseAbo({ ...good, endpoint: 'https://web.push.apple.com/abc' }))
  assert.ok(parseAbo({ ...good, endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc' }))
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a:b@fcm.googleapis.com/x', '']) {
    assert.equal(parseAbo({ ...good, endpoint }), null, endpoint)
  }
  assert.equal(parseAbo({ ...good, p256dh: 'abc' }), null)
  assert.equal(parseAbo({ ...good, auth: 'abc' }), null)
  const { ben } = await setup()
  assert.equal((await ben.post('/geraet', { ...good, endpoint: 'https://localhost/x' })).status, 422)
})

test('settings show the saved switches, coffee is off by default', async () => {
  const { ben } = await setup()
  const checked = async () => [...(await ben.page('/einstellungen')).matchAll(/name="(push_\w+)" value="1" checked/g)].map((m) => m[1])
  assert.deepEqual(await checked(), ['push_neu', 'push_antwort', 'push_tag', 'push_teilen'])
  await ben.post('/benachrichtigungen', { push_kaffee: '1' })
  assert.deepEqual(await checked(), ['push_kaffee'])
})

test('without a key there are no notification settings, a broken key is refused', async () => {
  const app = createApp({ db: openDb(':memory:'), inviteCode: 'test-code-1234567890', baseUrl })
  const joined = await app.request('/einladung/test-code-1234567890', { method: 'POST', body: new URLSearchParams({ name: 'Anna' }), headers: { Origin: baseUrl } })
  const Cookie = joined.headers.get('set-cookie')!.split(';')[0]!
  const page = await (await app.request('/einstellungen', { headers: { Cookie } })).text()
  assert.match(page, /Deine Farbe/)
  assert.ok(!page.includes('Benachrichtigungen'))
  assert.equal(createPush(newPrivateKey(), baseUrl).publicKey.length, 87)
  assert.throws(() => createPush('kaputt', baseUrl))
})

test('minutes are added across days', () => {
  assert.equal(addMinutes('2027-01-01 01:00', -120), '2026-12-31 23:00')
})
