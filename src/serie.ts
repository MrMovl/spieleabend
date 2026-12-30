import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'
import { plan } from './erinnerungen.ts'
import * as termine from './termine.ts'
import { addMinutes } from './time.ts'

/** Weekly dates exist this far ahead, so people can plan and answer early. */
const DAYS_AHEAD = 28

const addDays = (tag: string, days: number) => addMinutes(`${tag} 12:00`, days * 1440).slice(0, 10)

type Serie = { id: number; naechster: string; beginn: string; createdBy: number }

/**
 * Adds the weekly dates that are due. Each week is handled once, so a deleted or moved date does not come back.
 * A day that already has a date is left alone.
 */
export function fill(db: DatabaseSync, now: string): void {
  const today = now.slice(0, 10)
  const due = db.prepare('SELECT id, naechster, beginn, created_by AS createdBy FROM serie WHERE naechster <= ?').all(addDays(today, DAYS_AHEAD)) as Serie[]
  for (const serie of due) {
    transaction(db, () => {
      let tag = serie.naechster
      for (; tag <= addDays(today, DAYS_AHEAD); tag = addDays(tag, 7)) {
        if (tag < today || termine.dayTaken(db, tag)) continue
        const id = termine.create(db, { tag, beginn: serie.beginn, notiz: '' }, serie.createdBy, serie.id)
        plan(db, { id, tag, beginn: serie.beginn }, now)
      }
      db.prepare('UPDATE serie SET naechster = ? WHERE id = ?').run(tag, serie.id)
    })
  }
}

/** Repeats a date every week from its day on. */
export function start(db: DatabaseSync, termin: { id: number; tag: string; beginn: string }, personId: number, now: string): void {
  transaction(db, () => {
    const { id } = db.prepare('INSERT INTO serie (naechster, beginn, created_by) VALUES (?, ?, ?) RETURNING id')
      .get(addDays(termin.tag, 7), termin.beginn, personId) as { id: number }
    db.prepare('UPDATE termin SET serie_id = ? WHERE id = ?').run(id, termin.id)
  })
  fill(db, now)
}

/** Ends the repetition. Later dates go too, unless somebody already did something with them. */
export function end(db: DatabaseSync, serieId: number, after: string): void {
  transaction(db, () => {
    db.prepare(`DELETE FROM termin WHERE serie_id = ? AND tag > ? AND notiz = '' AND verschoben_von IS NULL
      AND ${['teilnahme', 'kaffee', 'mitbringsel', 'vorschlag'].map((t) => `id NOT IN (SELECT termin_id FROM ${t})`).join(' AND ')}`).run(serieId, after)
    db.prepare('DELETE FROM serie WHERE id = ?').run(serieId) // the remaining dates become single ones
  })
}

/** New start time for all later dates of the series, including those still to be added. */
export function setBeginn(db: DatabaseSync, serieId: number, after: string, beginn: string, now: string): void {
  transaction(db, () => {
    db.prepare('UPDATE serie SET beginn = ? WHERE id = ?').run(beginn, serieId)
    const later = db.prepare('UPDATE termin SET beginn = ? WHERE serie_id = ? AND tag > ? RETURNING id, tag, beginn')
      .all(beginn, serieId, after) as { id: number; tag: string; beginn: string }[]
    for (const termin of later) plan(db, termin, now)
  })
}
