import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { openDb } from '../src/db.ts'

test('the manifest and its icons are public and do not reveal the invite code', async () => {
  const inviteCode = 'test-code-1234567890'
  const app = createApp({ db: openDb(':memory:'), inviteCode, codeWord: 'Würfelturm', baseUrl: 'https://spiele.example' })
  const res = await app.request('/manifest.webmanifest')
  const body = await res.text()
  assert.equal(res.status, 200)
  assert.ok(!body.includes(inviteCode))
  const manifest = JSON.parse(body)
  assert.equal(manifest.start_url, '/')
  const touchIcon = (await (await app.request('/')).text()).match(/\/apple-touch-icon\.png\?v=\w+/)![0]
  for (const src of [...manifest.icons.map((i: { src: string }) => i.src), touchIcon]) {
    const icon = await app.request(src)
    assert.deepEqual([icon.status, icon.headers.get('content-type')], [200, 'image/png'])
  }
  // Without a session the installed app opens on the code word form.
  assert.match(await (await app.request(manifest.start_url)).text(), /name="codewort"/)
})
