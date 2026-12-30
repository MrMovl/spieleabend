import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const FONT = '../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2'

export const assets = ([
  ['/style.css', 'text/css; charset=utf-8', './assets/style.css'],
  ['/app.js', 'text/javascript; charset=utf-8', './assets/app.js'],
  ['/sw.js', 'text/javascript; charset=utf-8', './assets/sw.js'],
  ['/badge.png', 'image/png', './assets/badge.png'],
  ['/icon.svg', 'image/svg+xml', './assets/icon.svg'],
  ['/icon-192.png', 'image/png', './assets/icon-192.png'],
  ['/icon-512.png', 'image/png', './assets/icon-512.png'],
  ['/icon-maskable-512.png', 'image/png', './assets/icon-maskable-512.png'],
  ['/apple-touch-icon.png', 'image/png', './assets/apple-touch-icon.png'],
  ['/schrift.woff2', 'font/woff2', FONT],
] as const).map(([path, type, file]) => ({ path, type, content: readFileSync(new URL(file, import.meta.url)) }))

/** Changes with any asset. In the URL it makes browsers fetch new files right after an update. */
export const version = assets
  .reduce((hash, { content }) => hash.update(content), createHash('sha256'))
  .digest('hex').slice(0, 10)

/** Makes the site installable. Public, so it must never contain the invite code. */
export const manifest = JSON.stringify({
  id: '/',
  name: 'Spieleabend',
  short_name: 'Spieleabend',
  description: 'Termine, Kaffee und Spiele für unsere Runde',
  lang: 'de',
  start_url: '/',
  scope: '/',
  // Lets Android offer the installed app when sharing text, for example WhatsApp messages.
  share_target: { action: '/uebernehmen', method: 'GET', params: { text: 'text' } },
  display: 'standalone',
  background_color: '#17453b',
  theme_color: '#17453b',
  icons: [
    { src: `/icon-192.png?v=${version}`, sizes: '192x192', type: 'image/png' },
    { src: `/icon-512.png?v=${version}`, sizes: '512x512', type: 'image/png' },
    { src: `/icon-maskable-512.png?v=${version}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
})
