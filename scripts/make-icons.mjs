// Renders the home screen icons from src/assets/icon.svg. Needs rsvg-convert. Run: node scripts/make-icons.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = new URL('../src/assets/', import.meta.url)
const figure = readFileSync(new URL('icon.svg', dir), 'utf8').match(/<g transform="[^"]*" (fill="#f4b93a">.*<\/g>)<\/svg>/s)[1]

/** Full-bleed square: phones cut the corners themselves. `scale` is the figure's share of the width. */
function icon(name, size, scale) {
  const offset = (32 - 32 * scale) / 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#17453b"/><g transform="translate(${offset} ${offset}) scale(${scale})" ${figure}</svg>`
  execFileSync('rsvg-convert', ['-w', size, '-h', size, '-o', fileURLToPath(new URL(name, dir))], { input: svg })
}

// Android shows the badge as a one-colour silhouette, so only the transparency counts.
const [body, , face, hat] = figure.match(/<path [^>]*>/g)
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><mask id="m"><rect width="32" height="32" fill="#fff"/>${face.replace(/fill="[^"]*" fill-opacity="[^"]*"/, 'fill="#000"')}</mask><g fill="#fff"><g mask="url(#m)">${body}</g>${hat}</g></svg>`
execFileSync('rsvg-convert', ['-w', 96, '-h', 96, '-o', fileURLToPath(new URL('badge.png', dir))], { input: badge })

icon('icon-192.png', 192, 0.78)
icon('icon-512.png', 512, 0.78)
icon('icon-maskable-512.png', 512, 0.6) // stays inside the circle Android may cut out
icon('apple-touch-icon.png', 180, 0.74)
