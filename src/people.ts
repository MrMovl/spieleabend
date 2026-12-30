import { createHash, randomBytes, randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { oneLine } from './input.ts'

export type Person = { id: number; name: string; farbe: number | null }

export const MAX_NAME = 40

/** Player colours. The position is what the database stores and the CSS class (p0 to p7). */
export const COLORS = ['Rot', 'Blau', 'Gelb', 'Grün', 'Orange', 'Lila', 'Türkis', 'Rosa']

export const colorOf = (person: Pick<Person, 'id' | 'farbe'>) => person.farbe ?? person.id % COLORS.length

/** A random colour nobody has. With more people than colours, one of the least used. */
export function freeColor(used: number[]): number {
  const counts = COLORS.map((_, i) => used.filter((u) => u === i).length)
  const least = Math.min(...counts)
  const free = counts.flatMap((n, i) => (n === least ? [i] : []))
  return free[randomInt(free.length)]!
}

/** Whoever picked a colour keeps it, then whoever was here first. Everyone else in a clash gets a free one. */
export function resolveClashes(db: DatabaseSync): void {
  const all = db.prepare('SELECT id, farbe FROM person ORDER BY farbe IS NULL, id').all() as Pick<Person, 'id' | 'farbe'>[]
  const kept = new Map<number, number>()
  const clashing: number[] = []
  for (const person of all) {
    if ([...kept.values()].includes(colorOf(person))) clashing.push(person.id)
    else kept.set(person.id, colorOf(person))
  }
  for (const id of clashing) kept.set(id, freeColor([...kept.values()]))
  for (const [id, farbe] of kept) setColor(db, id, farbe)
}

export const everyone = (db: DatabaseSync) => db.prepare('SELECT id, name, farbe FROM person ORDER BY name_key').all() as Person[]

/** For each colour, the names of the other people who have it. */
export function colorOwners(db: DatabaseSync, exceptId: number): string[][] {
  const others = everyone(db).filter((p) => p.id !== exceptId)
  return COLORS.map((_, i) => others.filter((p) => colorOf(p) === i).map((p) => p.name))
}

export const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex')
const nameKey = (name: string) => name.toLocaleLowerCase('de')

/** Returns the tidied name, or null if it is empty or too long. */
export function cleanName(input: unknown): string | null {
  const name = oneLine(input)
  return name && name.length <= MAX_NAME ? name : null
}

export function findByName(db: DatabaseSync, name: string): Person | undefined {
  return db.prepare('SELECT id, name, farbe FROM person WHERE name_key = ?').get(nameKey(name)) as Person | undefined
}

export function createPerson(db: DatabaseSync, name: string): Person {
  return db
    .prepare('INSERT INTO person (name, name_key, farbe) VALUES (?, ?, ?) RETURNING id, name, farbe')
    .get(name, nameKey(name), freeColor(everyone(db).map(colorOf))) as Person
}

/** The name must be free, or already belong to this person. */
export function rename(db: DatabaseSync, personId: number, name: string): void {
  db.prepare('UPDATE person SET name = ?, name_key = ? WHERE id = ?').run(name, nameKey(name), personId)
}

export function setColor(db: DatabaseSync, personId: number, farbe: number): void {
  db.prepare('UPDATE person SET farbe = ? WHERE id = ?').run(farbe, personId)
}

/** One session per device. Only the hash of the token is stored. */
export function createSession(db: DatabaseSync, personId: number): string {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO session (token_hash, person_id) VALUES (?, ?)').run(sessionKey(token), personId)
  return token
}

export function findBySession(db: DatabaseSync, token: string): Person | undefined {
  return db
    .prepare('SELECT p.id, p.name, p.farbe FROM session s JOIN person p ON p.id = s.person_id WHERE s.token_hash = ?')
    .get(sessionKey(token)) as Person | undefined
}

export function deleteSession(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM session WHERE token_hash = ?').run(sessionKey(token))
}
