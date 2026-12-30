const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })

/** Berlin wall clock as "YYYY-MM-DD HH:MM", which sorts and compares as text. */
export const berlinTime = (date: Date) => berlin.format(date)

/** Adds minutes to a wall clock text. Ignores clock changes, which is fine for reminders. */
export const addMinutes = (wall: string, minutes: number) =>
  new Date(Date.parse(`${wall.replace(' ', 'T')}:00Z`) + minutes * 60_000).toISOString().slice(0, 16).replace('T', ' ')

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...options })
  return (tag: string) => formatter.format(new Date(`${tag}T12:00:00Z`))
}
export const weekday = format({ weekday: 'long' })
export const dayMonth = format({ day: 'numeric', month: 'long' })
export const fullDate = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
