import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveClashes } from './people.ts'

// Append only: each entry runs once, tracked in PRAGMA user_version.
export const migrations: (string | ((db: DatabaseSync) => void))[] = [
  `CREATE TABLE person (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL UNIQUE,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   ) STRICT;
   CREATE TABLE session (
     token_hash TEXT PRIMARY KEY,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   ) STRICT;`,
  `CREATE TABLE termin (
     id INTEGER PRIMARY KEY,
     tag TEXT NOT NULL UNIQUE,
     beginn TEXT NOT NULL,
     notiz TEXT NOT NULL DEFAULT '',
     created_by INTEGER NOT NULL REFERENCES person(id)
   ) STRICT;
   CREATE TABLE teilnahme (
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     dabei INTEGER NOT NULL CHECK (dabei IN (0, 1)),
     PRIMARY KEY (termin_id, person_id)
   ) STRICT;
   CREATE TABLE kaffee (
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     PRIMARY KEY (termin_id, person_id)
   ) STRICT;
   CREATE TABLE vorschlag (
     id INTEGER PRIMARY KEY,
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL,
     min_players INTEGER,
     max_players INTEGER,
     minutes INTEGER,
     link TEXT,
     proposed_by INTEGER NOT NULL REFERENCES person(id),
     UNIQUE (termin_id, name_key)
   ) STRICT;
   CREATE TABLE stimme (
     vorschlag_id INTEGER NOT NULL REFERENCES vorschlag(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     wert INTEGER NOT NULL CHECK (wert IN (-1, 1)),
     PRIMARY KEY (vorschlag_id, person_id)
   ) STRICT;`,
  // NULL means nobody picked one yet, then the colour follows from the id.
  'ALTER TABLE person ADD COLUMN farbe INTEGER CHECK (farbe BETWEEN 0 AND 7);',
  // Game details move from each proposal into a shared collection. For a game proposed several
  // times, the entry with the most details wins, then the newest.
  `CREATE TABLE spiel (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     name_key TEXT NOT NULL UNIQUE,
     min_players INTEGER,
     max_players INTEGER,
     minutes INTEGER,
     link TEXT,
     archiviert INTEGER NOT NULL DEFAULT 0 CHECK (archiviert IN (0, 1))
   ) STRICT;
   INSERT INTO spiel (name, name_key, min_players, max_players, minutes, link)
     SELECT name, name_key, min_players, max_players, minutes, link FROM (
       SELECT *, row_number() OVER (PARTITION BY name_key ORDER BY
         (min_players IS NOT NULL) + (max_players IS NOT NULL) + (minutes IS NOT NULL) + (link IS NOT NULL) DESC, id DESC) AS rang
       FROM vorschlag) WHERE rang = 1;
   CREATE TABLE vorschlag_neu (
     id INTEGER PRIMARY KEY,
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     spiel_id INTEGER NOT NULL REFERENCES spiel(id),
     proposed_by INTEGER NOT NULL REFERENCES person(id),
     UNIQUE (termin_id, spiel_id)
   ) STRICT;
   INSERT INTO vorschlag_neu SELECT v.id, v.termin_id, s.id, v.proposed_by FROM vorschlag v JOIN spiel s USING (name_key);
   DROP TABLE vorschlag;
   ALTER TABLE vorschlag_neu RENAME TO vorschlag;`,
  `ALTER TABLE person ADD COLUMN push_neu INTEGER NOT NULL DEFAULT 1 CHECK (push_neu IN (0, 1));
   ALTER TABLE person ADD COLUMN push_antwort INTEGER NOT NULL DEFAULT 1 CHECK (push_antwort IN (0, 1));
   ALTER TABLE person ADD COLUMN push_tag INTEGER NOT NULL DEFAULT 1 CHECK (push_tag IN (0, 1));
   ALTER TABLE person ADD COLUMN push_kaffee INTEGER NOT NULL DEFAULT 0 CHECK (push_kaffee IN (0, 1));
   CREATE TABLE push_abo (
     endpoint TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL UNIQUE REFERENCES session(token_hash) ON DELETE CASCADE,
     p256dh TEXT NOT NULL,
     auth TEXT NOT NULL
   ) STRICT;
   CREATE TABLE versand (
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     art TEXT NOT NULL,
     PRIMARY KEY (termin_id, art)
   ) STRICT;`,
  `CREATE TABLE mitbringsel (
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     was TEXT NOT NULL,
     PRIMARY KEY (termin_id, person_id)
   ) STRICT;`,
  resolveClashes,
  // 2 means maybe. Older versions show those people as not having answered.
  `CREATE TABLE teilnahme_neu (
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     person_id INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
     dabei INTEGER NOT NULL CHECK (dabei IN (0, 1, 2)),
     PRIMARY KEY (termin_id, person_id)
   ) STRICT;
   INSERT INTO teilnahme_neu SELECT termin_id, person_id, dabei FROM teilnahme;
   DROP TABLE teilnahme;
   ALTER TABLE teilnahme_neu RENAME TO teilnahme;`,
  'ALTER TABLE termin ADD COLUMN verschoben_von TEXT;',
  'ALTER TABLE person ADD COLUMN push_teilen INTEGER NOT NULL DEFAULT 1 CHECK (push_teilen IN (0, 1));',
  `CREATE TABLE serie (
     id INTEGER PRIMARY KEY,
     naechster TEXT NOT NULL,
     beginn TEXT NOT NULL,
     created_by INTEGER NOT NULL REFERENCES person(id)
   ) STRICT;
   ALTER TABLE termin ADD COLUMN serie_id INTEGER REFERENCES serie(id) ON DELETE SET NULL;`,
  `CREATE TABLE wertung (
     id INTEGER PRIMARY KEY,
     termin_id INTEGER NOT NULL REFERENCES termin(id) ON DELETE CASCADE,
     spiel_id INTEGER NOT NULL REFERENCES spiel(id),
     punkte INTEGER NOT NULL CHECK (punkte BETWEEN 1 AND 10)
   ) STRICT;
   CREATE INDEX wertung_termin ON wertung (termin_id, spiel_id);
   CREATE INDEX wertung_spiel ON wertung (spiel_id);`,
]

/** All or nothing: if the function throws, nothing is saved. */
export function transaction(db: DatabaseSync, run: () => void): void {
  db.exec('BEGIN')
  try {
    run()
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL;')
  // Off while migrating: replacing a table would otherwise cascade and delete the rows that refer to it.
  db.exec('PRAGMA foreign_keys = OFF')
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let i = user_version; i < migrations.length; i++) {
    const step = migrations[i]!
    db.exec('BEGIN')
    if (typeof step === 'string') db.exec(step)
    else step(db)
    db.exec(`PRAGMA user_version = ${i + 1}; COMMIT;`)
  }
  if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Migration left broken references')
  db.exec('PRAGMA foreign_keys = ON')
  return db
}
