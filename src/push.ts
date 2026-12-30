import { createECDH } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import * as webpush from 'web-push'
import { text, type Form } from './input.ts'
import { sessionKey } from './people.ts'

export type Abo = { endpoint: string; p256dh: string; auth: string }
export type Nachricht = { title: string; body: string; url: string; tag: string }
export type Send = (abo: Abo, nachricht: Nachricht, ttlSeconds: number) => Promise<'ok' | 'gone' | 'failed'>
export type Push = { publicKey: string; send: Send }

/** The server sends requests to these addresses, so only the browsers' own push services are allowed. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/]

export function parseAbo(form: Form): Abo | null {
  const url = URL.parse(text(form.endpoint))
  const p256dh = text(form.p256dh)
  const auth = text(form.auth)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 2000) return null
  if (!HOSTS.some((host) => host.test(url.hostname))) return null
  if (!/^[\w-]+$/.test(p256dh) || !/^[\w-]+$/.test(auth)) return null
  const key = Buffer.from(p256dh, 'base64url')
  if (key.length !== 65 || key[0] !== 4 || Buffer.from(auth, 'base64url').length !== 16) return null
  return { endpoint: url.href, p256dh, auth }
}

/** One subscription per signed-in device. Signing out deletes the session and with it the subscription. */
export function saveAbo(db: DatabaseSync, token: string, abo: Abo): void {
  removeAbo(db, token)
  db.prepare(`INSERT INTO push_abo (endpoint, token_hash, p256dh, auth) VALUES (?, ?, ?, ?)
              ON CONFLICT (endpoint) DO UPDATE SET token_hash = excluded.token_hash, p256dh = excluded.p256dh, auth = excluded.auth`)
    .run(abo.endpoint, sessionKey(token), abo.p256dh, abo.auth)
}

export function removeAbo(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM push_abo WHERE token_hash = ?').run(sessionKey(token))
}

export function hasAbo(db: DatabaseSync, token: string): boolean {
  return !!db.prepare('SELECT 1 FROM push_abo WHERE token_hash = ?').get(sessionKey(token))
}

/** Sends to all given devices and forgets those that no longer exist. */
export async function deliver(db: DatabaseSync, send: Send, abos: Abo[], nachricht: Nachricht, ttlSeconds: number): Promise<void> {
  await Promise.all(abos.map(async (abo) => {
    if ((await send(abo, nachricht, ttlSeconds)) === 'gone') db.prepare('DELETE FROM push_abo WHERE endpoint = ?').run(abo.endpoint)
  }))
}

export const newPrivateKey = () => webpush.generateVAPIDKeys().privateKey

/** Throws if the key is not a valid VAPID private key. */
export function createPush(privateKey: string, baseUrl: string): Push {
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'))
  const publicKey = ecdh.getPublicKey().toString('base64url')
  // The push services see this contact. Use the site, never a person's address.
  const subject = baseUrl.startsWith('https:') ? baseUrl : 'https://localhost.invalid'
  webpush.getVapidHeaders('https://fcm.googleapis.com', subject, publicKey, privateKey, 'aes128gcm')

  return {
    publicKey,
    send: async ({ endpoint, p256dh, auth }, nachricht, ttlSeconds) => {
      // The full address would allow sending to that device, so log only the service.
      const { host } = new URL(endpoint)
      try {
        await webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(nachricht), {
          vapidDetails: { subject, publicKey, privateKey }, TTL: ttlSeconds, timeout: 10_000,
        })
        console.log(`Push ok: ${host}`)
        return 'ok'
      } catch (err) {
        const status = err instanceof webpush.WebPushError ? err.statusCode : 0
        console.error(`Push failed: ${host}, status ${status}`)
        return status === 404 || status === 410 ? 'gone' : 'failed'
      }
    },
  }
}
