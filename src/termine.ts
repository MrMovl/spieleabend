import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'
import type { TerminInput, SpielInput } from './input.ts'
import type { Person } from './people.ts'
import type { Beliebt } from './sammlung.ts'

export type Vorschlag = SpielInput & Beliebt & {
  id: number
  spielId: number
  terminId: number
  proposedBy: Pick<Person, 'id' | 'name'>
  dafuer: Person[]
  dagegen: Person[]
}
export type Termin = TerminInput & {
  id: number
  createdBy: number
  /** The day it was planned for before it was last moved. */
  verschobenVon: string | null
  /** Set if it belongs to a weekly series. */
  serieId: number | null
  dabei: Person[]
  vielleicht: Person[]
  abgesagt: Person[]
  kaffee: Person[]
  /** Snacks and drinks, one text per person. */
  mitbringsel: (Person & { was: string })[]
  spiele: Vorschlag[]
  /** From the start time on, proposals and votes are fixed. */
  gestartet: boolean
  /** From the next day on, nothing can be changed any more. */
  vorbei: boolean
}

/** What the database stores for each answer. */
const ANTWORT = { nein: 0, ja: 1, vielleicht: 2 }
export type Antwort = keyof typeof ANTWORT
export const isAntwort = (value: unknown): value is Antwort => typeof value === 'string' && Object.hasOwn(ANTWORT, value)

const has = (people: Person[], id: number) => people.some((p) => p.id === id)
export const isIn = has

type Row = TerminInput & { id: number; createdBy: number; verschobenVon: string | null; serieId: number | null }
const COLUMNS = 'id, tag, beginn, notiz, created_by AS createdBy, verschoben_von AS verschobenVon, serie_id AS serieId'

function load(db: DatabaseSync, row: Row, now: string): Termin {
  const answers = db
    .prepare('SELECT p.id, p.name, p.farbe, t.dabei FROM teilnahme t JOIN person p ON p.id = t.person_id WHERE t.termin_id = ? ORDER BY p.name_key')
    .all(row.id) as (Person & { dabei: number })[]
  const kaffee = db
    .prepare('SELECT p.id, p.name, p.farbe FROM kaffee k JOIN person p ON p.id = k.person_id WHERE k.termin_id = ? ORDER BY p.name_key')
    .all(row.id) as Person[]
  const mitbringsel = db
    .prepare('SELECT p.id, p.name, p.farbe, m.was FROM mitbringsel m JOIN person p ON p.id = m.person_id WHERE m.termin_id = ? ORDER BY p.name_key')
    .all(row.id) as (Person & { was: string })[]
  const votes = db
    .prepare(`SELECT p.id, p.name, p.farbe, s.wert, s.vorschlag_id AS spiel
              FROM stimme s JOIN person p ON p.id = s.person_id JOIN vorschlag v ON v.id = s.vorschlag_id
              WHERE v.termin_id = ? ORDER BY p.name_key`)
    .all(row.id) as (Person & { wert: number; spiel: number })[]
  const games = db
    .prepare(`SELECT v.id, v.termin_id AS terminId, v.spiel_id AS spielId, s.name, s.min_players AS minPlayers, s.max_players AS maxPlayers,
                     s.minutes, s.link,
                     (SELECT avg(punkte) FROM wertung WHERE spiel_id = s.id) AS schnitt, (SELECT count(*) FROM wertung WHERE spiel_id = s.id) AS stimmen,
                     p.id AS personId, p.name AS personName
              FROM vorschlag v JOIN spiel s ON s.id = v.spiel_id JOIN person p ON p.id = v.proposed_by WHERE v.termin_id = ? ORDER BY v.id`)
    .all(row.id) as (SpielInput & Beliebt & { id: number; terminId: number; spielId: number; personId: number; personName: string })[]

  const score = (v: Vorschlag) => v.dafuer.length - v.dagegen.length
  const spiele = games
    .map(({ personId, personName, ...game }): Vorschlag => ({
      ...game,
      proposedBy: { id: personId, name: personName },
      dafuer: votes.filter((v) => v.spiel === game.id && v.wert === 1),
      dagegen: votes.filter((v) => v.spiel === game.id && v.wert === -1),
    }))
    .sort((a, b) => score(b) - score(a) || b.dafuer.length - a.dafuer.length || a.id - b.id)

  return {
    ...row,
    dabei: answers.filter((a) => a.dabei === ANTWORT.ja),
    vielleicht: answers.filter((a) => a.dabei === ANTWORT.vielleicht),
    abgesagt: answers.filter((a) => a.dabei === ANTWORT.nein),
    kaffee,
    mitbringsel,
    spiele,
    gestartet: now >= `${row.tag} ${row.beginn}`,
    vorbei: now.slice(0, 10) > row.tag,
  }
}

export function list(db: DatabaseSync, now: string): { kommend: Termin[]; vorbei: Termin[] } {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM termin ORDER BY tag`).all() as Row[]
  const all = rows.map((row) => load(db, row, now))
  return { kommend: all.filter((t) => !t.vorbei), vorbei: all.filter((t) => t.vorbei).reverse() }
}

export function find(db: DatabaseSync, id: number, now: string): Termin | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM termin WHERE id = ?`).get(id) as Row | undefined
  return row && load(db, row, now)
}

/** There is one host, so there can only be one game night per day. */
export function dayTaken(db: DatabaseSync, tag: string, exceptId = 0): boolean {
  return !!db.prepare('SELECT 1 FROM termin WHERE tag = ? AND id <> ?').get(tag, exceptId)
}

export function create(db: DatabaseSync, input: TerminInput, personId: number, serieId: number | null = null): number {
  const row = db
    .prepare('INSERT INTO termin (tag, beginn, notiz, created_by, serie_id) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(input.tag, input.beginn, input.notiz, personId, serieId) as { id: number }
  return row.id
}

export function update(db: DatabaseSync, id: number, input: TerminInput): void {
  db.prepare('UPDATE termin SET tag = ?, beginn = ?, notiz = ? WHERE id = ?').run(input.tag, input.beginn, input.notiz, id)
}

/**
 * To another day. Answers, coffee and snacks were meant for the old day, so everyone starts over.
 * Proposals and votes are about the games and stay.
 */
export function move(db: DatabaseSync, termin: Termin, input: TerminInput): void {
  transaction(db, () => {
    update(db, termin.id, input)
    db.prepare('UPDATE termin SET verschoben_von = ? WHERE id = ?').run(termin.tag, termin.id)
    for (const table of ['teilnahme', 'kaffee', 'mitbringsel']) db.prepare(`DELETE FROM ${table} WHERE termin_id = ?`).run(termin.id)
  })
}

export function remove(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM termin WHERE id = ?').run(id)
}

export function setTeilnahme(db: DatabaseSync, id: number, personId: number, antwort: Antwort | null): void {
  if (antwort === null) {
    db.prepare('DELETE FROM teilnahme WHERE termin_id = ? AND person_id = ?').run(id, personId)
    return
  }
  db.prepare('INSERT INTO teilnahme VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET dabei = excluded.dabei').run(id, personId, ANTWORT[antwort])
  if (antwort !== 'nein') return
  // Nobody should brew for someone who is not coming, or count on their snacks.
  setKaffee(db, id, personId, false)
  setMitbringsel(db, id, personId, '')
}

/** An empty text removes the entry. */
export function setMitbringsel(db: DatabaseSync, id: number, personId: number, was: string): void {
  if (was) db.prepare('INSERT INTO mitbringsel VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET was = excluded.was').run(id, personId, was)
  else db.prepare('DELETE FROM mitbringsel WHERE termin_id = ? AND person_id = ?').run(id, personId)
}

export function setKaffee(db: DatabaseSync, id: number, personId: number, wanted: boolean): void {
  if (wanted) db.prepare('INSERT INTO kaffee VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, personId)
  else db.prepare('DELETE FROM kaffee WHERE termin_id = ? AND person_id = ?').run(id, personId)
}

/** Returns false if the game has already been proposed for this date. */
export function propose(db: DatabaseSync, terminId: number, spielId: number, personId: number): boolean {
  const { changes } = db
    .prepare('INSERT INTO vorschlag (termin_id, spiel_id, proposed_by) VALUES (?, ?, ?) ON CONFLICT (termin_id, spiel_id) DO NOTHING')
    .run(terminId, spielId, personId)
  return changes === 1
}

export function removeVorschlag(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM vorschlag WHERE id = ?').run(id)
}

export function vote(db: DatabaseSync, vorschlagId: number, personId: number, wert: 1 | -1 | null): void {
  if (wert === null) db.prepare('DELETE FROM stimme WHERE vorschlag_id = ? AND person_id = ?').run(vorschlagId, personId)
  else db.prepare('INSERT INTO stimme VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET wert = excluded.wert').run(vorschlagId, personId, wert)
}
