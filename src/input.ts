export type Form = Record<string, unknown>
export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export type TerminInput = { tag: string; beginn: string; notiz: string }
export type SpielInput = {
  name: string
  minPlayers: number | null
  maxPlayers: number | null
  minutes: number | null
  link: string | null
}

export const MAX_NOTE = 300
export const MAX_GAME = 80
export const MAX_SNACK = 100
const MAX_LINK = 500

const fail = (error: string) => ({ ok: false, error }) as const

export const text = (value: unknown) => (typeof value === 'string' ? value.normalize('NFC').trim() : '')
export const oneLine = (value: unknown) => text(value).replace(/[\p{C}\s]+/gu, ' ').trim()

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

export function parseTermin(form: Form, today: string): Result<TerminInput> {
  const tag = text(form.tag)
  const beginn = text(form.beginn)
  const notiz = text(form.notiz).replace(/\r\n/g, '\n')
  if (!isDate(tag)) return fail('Bitte wähle ein gültiges Datum.')
  if (tag < today) return fail('Das Datum liegt in der Vergangenheit.')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(beginn)) return fail('Bitte gib eine gültige Uhrzeit an.')
  if (notiz.length > MAX_NOTE) return fail(`Die Notiz darf höchstens ${MAX_NOTE} Zeichen haben.`)
  return { ok: true, value: { tag, beginn, notiz } }
}

/** Empty means "not given" (null); anything but a whole number in range is undefined. */
function optionalInt(value: unknown, max: number): number | null | undefined {
  const raw = text(value)
  if (!raw) return null
  const n = /^\d+$/.test(raw) ? Number(raw) : 0
  return n >= 1 && n <= max ? n : undefined
}

export function parseSpiel(form: Form): Result<SpielInput> {
  const name = oneLine(form.name)
  if (!name || name.length > MAX_GAME) return fail(`Bitte gib einen Namen mit höchstens ${MAX_GAME} Zeichen an.`)
  const minPlayers = optionalInt(form.von, 99)
  const maxPlayers = optionalInt(form.bis, 99)
  if (minPlayers === undefined || maxPlayers === undefined) return fail('Die Spielerzahl muss zwischen 1 und 99 liegen.')
  if (minPlayers && maxPlayers && minPlayers > maxPlayers) return fail('Bei der Spielerzahl ist „von“ größer als „bis“.')
  const minutes = optionalInt(form.minuten, 1440)
  if (minutes === undefined) return fail('Die Dauer muss zwischen 1 und 1440 Minuten liegen.')

  const rawLink = text(form.link)
  let link: string | null = null
  if (rawLink) {
    const url = URL.parse(rawLink)
    // Only web links: anything else (javascript:, data:) must never reach an href.
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.href.length > MAX_LINK) {
      return fail('Der Link muss mit http:// oder https:// beginnen.')
    }
    link = url.href
  }
  return { ok: true, value: { name, minPlayers, maxPlayers, minutes, link } }
}
