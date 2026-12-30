import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

test('people enter, change and remove what they bring', async () => {
  const baseUrl = 'https://spiele.example'
  let time = '2027-01-10T11:00:00Z'
  const app = createApp({ db: openDb(':memory:'), inviteCode: 'test-code-1234567890', baseUrl, now: () => new Date(time) })
  const join = async (name: string) => {
    let Cookie = ''
    const post = (path: string, data: Record<string, string>) =>
      app.request(path, { method: 'POST', body: new URLSearchParams(data), headers: { Origin: baseUrl, Cookie } })
    Cookie = (await post('/einladung/test-code-1234567890', { name })).headers.get('set-cookie')!.split(';')[0]!
    return { post, page: async (path = '/termine/1') => (await app.request(path, { headers: { Cookie } })).text() }
  }
  const anna = await join('Anna')
  const ben = await join('Ben')
  const url = '/termine/1/mitbringsel'
  await anna.post('/termine', { tag: '2027-01-15', beginn: '19:00' })

  assert.equal((await anna.post(url, { was: ' Chips  und Cola ' })).headers.get('location'), '/termine/1')
  assert.equal((await ben.post(url, { was: '<b>Bier</b>', zurueck: 'start' })).headers.get('location'), '/')
  for (const path of ['/', '/termine/1']) {
    const page = await ben.page(path)
    assert.ok(page.includes('<strong>Anna:</strong> Chips und Cola</li>'))
    assert.ok(page.includes('&lt;b&gt;Bier') && !page.includes('<b>Bier'))
  }
  await anna.post(url, { was: 'Kekse' })
  assert.ok(!(await ben.page()).includes('Chips und Cola</li>'))
  assert.equal((await anna.post(url, { was: 'x'.repeat(101) })).status, 409)
  assert.ok((await ben.page()).includes('Kekse'))

  // Taking it back, also with text still in the field.
  await ben.post(url, { was: 'Bier', weg: '1' })
  assert.ok(!(await anna.page()).includes('<strong>Ben:'))
  // Not coming means no snacks either.
  await anna.post('/termine/1/teilnahme', { wert: 'nein' })
  assert.match(await ben.page(), /Bisher keine Snacks/)
  assert.equal((await anna.post(url, { was: 'Kekse' })).status, 409)

  assert.equal((await ben.post('/termine/99/mitbringsel', { was: 'Bier' })).status, 404)
  time = '2027-01-16T11:00:00Z'
  assert.equal((await ben.post(url, { was: 'Bier' })).status, 409)
})
