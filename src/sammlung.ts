import type { DatabaseSync } from 'node:sqlite'
import type { SpielInput } from './input.ts'

/** The average over all evenings, null if nobody has rated the game yet. */
export type Beliebt = { schnitt: number | null; stimmen: number }
export type Spiel = SpielInput & Beliebt & { id: number }

const key = (name: string) => name.toLocaleLowerCase('de')
const COLUMNS = `id, name, min_players AS minPlayers, max_players AS maxPlayers, minutes, link,
  (SELECT avg(punkte) FROM wertung WHERE spiel_id = spiel.id) AS schnitt, (SELECT count(*) FROM wertung WHERE spiel_id = spiel.id) AS stimmen`

export function list(db: DatabaseSync): Spiel[] {
  const spiele = db.prepare(`SELECT ${COLUMNS} FROM spiel WHERE archiviert = 0`).all() as Spiel[]
  return spiele.sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

export function find(db: DatabaseSync, id: number): Spiel | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM spiel WHERE id = ? AND archiviert = 0`).get(id) as Spiel | undefined
}

export function findByName(db: DatabaseSync, name: string): Spiel | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM spiel WHERE name_key = ? AND archiviert = 0`).get(key(name)) as Spiel | undefined
}

/** Adds a game, or brings back one that was taken out. The name must not be in the collection. */
export function add(db: DatabaseSync, input: SpielInput): number {
  const row = db
    .prepare(`INSERT INTO spiel (name, name_key, min_players, max_players, minutes, link) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (name_key) DO UPDATE SET name = excluded.name, min_players = excluded.min_players,
                max_players = excluded.max_players, minutes = excluded.minutes, link = excluded.link, archiviert = 0
              RETURNING id`)
    .get(input.name, key(input.name), input.minPlayers, input.maxPlayers, input.minutes, input.link) as { id: number }
  return row.id
}

/** Returns false if another game, even one that was taken out, already has this name. */
export function update(db: DatabaseSync, id: number, input: SpielInput): boolean {
  if (db.prepare('SELECT 1 FROM spiel WHERE name_key = ? AND id <> ?').get(key(input.name), id)) return false
  db.prepare('UPDATE spiel SET name = ?, name_key = ?, min_players = ?, max_players = ?, minutes = ?, link = ? WHERE id = ?')
    .run(input.name, key(input.name), input.minPlayers, input.maxPlayers, input.minutes, input.link, id)
  return true
}

/** Only hides the game: earlier dates still refer to it. */
export function archive(db: DatabaseSync, id: number): void {
  db.prepare('UPDATE spiel SET archiviert = 1 WHERE id = ?').run(id)
}
