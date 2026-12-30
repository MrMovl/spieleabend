import type { DatabaseSync } from 'node:sqlite'

/** How a game was liked on one evening. Votes carry no name, one person enters them for the whole table. */
export type Wertung = { spielId: number; name: string; punkte: number[] }

/** Nobody has a table this big, but a stuck button could. */
export const MAX_STIMMEN = 50

/** All games rated on a date, first rated first. Votes are in the order they were entered. */
export function list(db: DatabaseSync, terminId: number): Wertung[] {
  const rows = db
    .prepare('SELECT s.id AS spielId, s.name, w.punkte FROM wertung w JOIN spiel s ON s.id = w.spiel_id WHERE w.termin_id = ? ORDER BY w.id')
    .all(terminId) as { spielId: number; name: string; punkte: number }[]
  const games = new Map<number, Wertung>()
  for (const { punkte, ...spiel } of rows) {
    const known = games.get(spiel.spielId)
    if (known) known.punkte.push(punkte)
    else games.set(spiel.spielId, { ...spiel, punkte: [punkte] })
  }
  return [...games.values()]
}

/** For one game, also if it has no votes yet or was taken out of the collection. */
export function find(db: DatabaseSync, terminId: number, spielId: number): Wertung | undefined {
  const spiel = db.prepare('SELECT id AS spielId, name FROM spiel WHERE id = ?').get(spielId) as Omit<Wertung, 'punkte'> | undefined
  return spiel && { ...spiel, punkte: list(db, terminId).find((w) => w.spielId === spielId)?.punkte ?? [] }
}

export function add(db: DatabaseSync, terminId: number, spielId: number, punkte: number): void {
  db.prepare('INSERT INTO wertung (termin_id, spiel_id, punkte) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM wertung WHERE termin_id = ?1 AND spiel_id = ?2) < ?4')
    .run(terminId, spielId, punkte, MAX_STIMMEN)
}

export function undo(db: DatabaseSync, terminId: number, spielId: number): void {
  db.prepare('DELETE FROM wertung WHERE id = (SELECT max(id) FROM wertung WHERE termin_id = ? AND spiel_id = ?)').run(terminId, spielId)
}
