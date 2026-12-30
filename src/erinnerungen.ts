import type { DatabaseSync } from 'node:sqlite'
import { deliver, type Abo, type Nachricht, type Send } from './push.ts'
import { everyone } from './people.ts'
import { favourite, when } from './teilen.ts'
import * as termine from './termine.ts'
import { addMinutes, dayMonth, weekday } from './time.ts'

/** What people can switch on and off. The key is the column in `person`. */
export const ARTEN = [
  { art: 'push_neu', label: 'Neuer Termin', text: 'Wenn jemand einen Spieleabend einträgt oder verschiebt.' },
  { art: 'push_antwort', label: 'Antwort fehlt noch', text: 'Zwei Tage vorher um 18 Uhr, falls du noch nicht fest zu- oder abgesagt hast.' },
  { art: 'push_tag', label: 'Heute ist Spieleabend', text: 'Am selben Tag um 12 Uhr, wenn du dabei bist.' },
  { art: 'push_teilen', label: 'Gruppe erinnern', text: 'Zwei Tage vorher um 18 Uhr, wenn bei deinem eigenen Termin noch Antworten fehlen.' },
  { art: 'push_kaffee', label: 'Kaffeeliste für den Host', text: 'Zwei Stunden vor Beginn: wie viele Kaffee und für wen.' },
] as const
export type Art = (typeof ARTEN)[number]['art']
export type Auswahl = Record<Art, boolean>

export function getAuswahl(db: DatabaseSync, personId: number): Auswahl {
  const row = db.prepare('SELECT * FROM person WHERE id = ?').get(personId)!
  return Object.fromEntries(ARTEN.map(({ art }) => [art, row[art] === 1])) as Auswahl
}

export function setAuswahl(db: DatabaseSync, personId: number, wahl: Auswahl): void {
  db.prepare(`UPDATE person SET ${ARTEN.map(({ art }) => `${art} = ?`).join(', ')} WHERE id = ?`)
    .run(...ARTEN.map(({ art }) => Number(wahl[art])), personId)
}

type Reminder = Exclude<Art, 'push_neu'>
const REMINDERS: Reminder[] = ['push_antwort', 'push_teilen', 'push_tag', 'push_kaffee']
/** After an outage, a reminder is still sent this long after its time, then it is dropped. */
const GRACE_MINUTES = 180

/** All times are Berlin wall clock text, see berlinTime. */
function dueAt(art: Reminder, t: { tag: string; beginn: string }): string {
  const twoHoursBefore = addMinutes(`${t.tag} ${t.beginn}`, -120)
  if (art === 'push_antwort' || art === 'push_teilen') return `${addMinutes(`${t.tag} 12:00`, -2 * 1440).slice(0, 10)} 18:00`
  if (art === 'push_kaffee') return twoHoursBefore
  return twoHoursBefore < `${t.tag} 12:00` ? twoHoursBefore : `${t.tag} 12:00`
}

const mark = (db: DatabaseSync, terminId: number, art: Reminder): boolean =>
  db.prepare('INSERT INTO versand (termin_id, art) VALUES (?, ?) ON CONFLICT DO NOTHING').run(terminId, art).changes === 1

/** Call after a date is added or changed. Reminders whose time has already passed are skipped. */
export function plan(db: DatabaseSync, termin: { id: number; tag: string; beginn: string }, now: string): void {
  db.prepare('DELETE FROM versand WHERE termin_id = ?').run(termin.id)
  for (const art of REMINDERS) if (dueAt(art, termin) <= now) mark(db, termin.id, art)
}

/** Devices of everyone who wants this kind of message. */
const devices = (db: DatabaseSync, art: Art) =>
  db.prepare(`SELECT p.id AS personId, a.endpoint, a.p256dh, a.auth
              FROM push_abo a JOIN session s ON s.token_hash = a.token_hash JOIN person p ON p.id = s.person_id
              WHERE p.${art} = 1`).all() as (Abo & { personId: number })[]

/** Tells everyone about a new or moved date, except the person who added or moved it. */
export async function announce(db: DatabaseSync, send: Send, terminId: number, actorId: number, now: string): Promise<void> {
  const t = termine.find(db, terminId, now)
  if (!t) return
  await deliver(db, send, devices(db, 'push_neu').filter((d) => d.personId !== actorId), {
    ...(t.verschobenVon
      ? { title: 'Spieleabend verschoben', body: `Neu: ${when(t)}, statt ${weekday(t.verschobenVon)}, ${dayMonth(t.verschobenVon)}. Kannst du da auch?` }
      : { title: 'Neuer Spieleabend', body: `${when(t)}${t.serieId ? ', ab dann jede Woche' : ''}. Bist du dabei?` }),
    // With the day in the tag, a move makes the phone buzz again instead of silently replacing the first message.
    url: `/termine/${t.id}`, tag: `termin-${t.id}-${t.tag}`,
  }, 86_400)
}

function reminder(art: Reminder, t: termine.Termin, missing: number): Nachricht | null {
  const base = { url: `/termine/${t.id}`, tag: `termin-${t.id}-${art}` }
  if (art === 'push_antwort') return { ...base, title: 'Bist du dabei?', body: `Spieleabend am ${when(t)}. Sag bitte kurz fest zu oder ab.` }
  if (art === 'push_teilen') {
    if (!missing) return null
    return {
      ...base, url: `/termine/${t.id}?teilen=1`, title: missing === 1 ? 'Eine Antwort fehlt noch' : `${missing} Antworten fehlen noch`,
      body: `Schick den Spieleabend am ${when(t)} noch einmal in die Gruppe.`,
    }
  }
  if (art === 'push_kaffee') {
    if (!t.kaffee.length) return null
    return { ...base, title: `${t.kaffee.length} × Kaffee heute`, body: `Für ${t.kaffee.map((p) => p.name).join(', ')}. Beginn um ${t.beginn} Uhr.` }
  }
  const top = favourite(t)
  return { ...base, title: 'Heute ist Spieleabend', body: `Los geht’s um ${t.beginn} Uhr.${top ? ` Vorne liegt gerade ${top}.` : ''}` }
}

/** Sends what is due. Each reminder is marked before sending, so a restart cannot send it twice. */
export async function remind(db: DatabaseSync, send: Send, now: string): Promise<void> {
  const jobs: Promise<void>[] = []
  for (const t of termine.list(db, now).kommend) {
    if (t.gestartet) continue
    for (const art of REMINDERS) {
      const due = dueAt(art, t)
      if (now < due || now >= addMinutes(due, GRACE_MINUTES) || !mark(db, t.id, art)) continue
      // A maybe is not an answer yet.
      const answered = (id: number) => termine.isIn(t.dabei, id) || termine.isIn(t.abgesagt, id)
      const missing = everyone(db).filter((p) => p.id !== t.createdBy && !answered(p.id)).length
      const nachricht = reminder(art, t, missing)
      if (!nachricht) continue
      const wants: Record<Reminder, (id: number) => boolean> = {
        push_antwort: (id) => !answered(id),
        push_teilen: (id) => id === t.createdBy,
        push_tag: (id) => termine.isIn(t.dabei, id),
        push_kaffee: () => true,
      }
      const wanted = devices(db, art).filter(({ personId }) => wants[art](personId))
      jobs.push(deliver(db, send, wanted, nachricht, art === 'push_antwort' || art === 'push_teilen' ? 43_200 : 7_200))
    }
  }
  await Promise.all(jobs)
}
