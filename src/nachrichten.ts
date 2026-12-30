import { MAX_SNACK, oneLine } from './input.ts'
import type { Person } from './people.ts'
import type { Antwort } from './termine.ts'

/** Everything one sender wrote. The sender is null if the text has no names, as when copying a single message. */
export type Absender = { von: string | null; texte: string[] }
export type Vermutung = { antwort: Antwort | null; was: string; kaffee: boolean }

/** WhatsApp: "[30.12., 09:15] Anna: text" when copying several messages, "30.12.26, 09:15 - Anna: text" in an export. */
const HEADER = /^\[?\d{1,2}[./]\d{1,2}[./]?(?:\d{2,4})?,? \d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?\]?(?: -)? ([^:]{1,60}): (.*)$/i
/** Telegram: "Anna, [30.12.26 09:15]" with the text on the following lines. */
const HEADER_ABOVE = /^([^\[\]]{1,60}), \[\d{1,2}[./]\d{1,2}[./]\d{2,4},? \d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?\]:?()$/i

export function parse(input: string): Absender[] {
  const senders = new Map<string | null, string[]>()
  let current: string[] | undefined
  // Phones add invisible direction marks and narrow spaces.
  for (const line of input.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/[\u00a0\u202f]/g, ' ').split(/\r?\n/)) {
    const header = HEADER.exec(line.trim()) ?? HEADER_ABOVE.exec(line.trim())
    if (!header && !line.trim()) continue
    const von = header ? header[1]!.replace(/^~ ?/, '').trim() : null
    if (header || !current) {
      current = senders.get(von) ?? []
      senders.set(von, current)
      current.push((header ? header[2]! : line).trim())
    } else current.push(`${current.pop()}\n${line.trim()}`.trim())
  }
  return [...senders].map(([von, texte]) => ({ von, texte }))
}

const SNACK = [
  /(?<!\p{L})(?:bring(?:en?)?|nehm(?:en?)?)\s+(.+?)\s+mit(?=\s*(?:[.,!;:)]|und |aber |dann |$|\P{L}*$))/iu,
  /(?<!\p{L})(?:kann|könnten?|können|werden?|würden?|will|wollen)\s+(.+?)\s+(?:mitbringen|mitnehmen|beisteuern|besorgen)/iu,
  /(?<!\p{L})habe?\s+(.+?)\s+dabei/iu,
  /(?<!\p{L})(?:bringe?|besorge?|backe?)\s+(.+?)\s*[.!,]*$/iu,
]
const FILLER = /^(?:ich|wir|euch|uns|noch|auch|dann|wieder|gerne?|mal|einfach|natürlich|vielleicht|eventuell|evtl\.?|ja|halt|heute|morgen|für alle)\s+/iu
const NO = /(?:kann|können|schaffe?n?)(?: (?:es|das|da|leider|heute|echt|wohl|doch|am \p{L}+))* nicht|nicht dabei|(?:bin|leider) raus|(?<!\p{L})sage?(?: \S+)? ab(?!\p{L})|absagen|ohne mich|keine zeit|(?:klappt|passt|komme?)(?: \S+){0,2} nicht/iu
const MAYBE = /vielleicht|eventuell|evtl|weiß(?: \S+){0,2} nicht|mal (?:schauen|sehen)|unsicher/iu
const YES = /(?<!\p{L})(?:dabei|komme|kommen|bin da|passt|klar|sage? zu|ja|jo|jep|gerne?)(?!\p{L})|👍|✅/iu

/** Simple word rules. A person checks every guess before anything is saved. */
export function guess(texte: string[]): Vermutung {
  const snacks: string[] = []
  const rest: string[] = []
  for (const sentence of texte.join('\n').split(/(?<=[.!?])\s+|\n/)) {
    if (!sentence.trim() || sentence.trim().endsWith('?')) continue
    const match = SNACK.map((rule) => rule.exec(sentence)).find(Boolean)
    let was = oneLine(match?.[1] ?? '')
    while (FILLER.test(was)) was = was.replace(FILLER, '')
    if (match && !/(?<!\p{L})(?:nichts|nicht|kein\p{L}*)(?!\p{L})|^(?:et)?was$/iu.test(was)) snacks.push(was)
    rest.push(match ? sentence.replace(match[0], ' ') : sentence)
  }
  const text = rest.join('\n')
  return {
    antwort: NO.test(text) ? 'nein' : MAYBE.test(text) ? 'vielleicht' : YES.test(text) ? 'ja' : null,
    was: snacks.join(', ').slice(0, MAX_SNACK),
    kaffee: /kaffee/i.test(text) && !/(?:kein\p{L}*|ohne|nicht) kaffee/iu.test(text),
  }
}

/** Messengers show names from the address book, so "Anna Müller" may be the player "Anna". */
export function findSender(von: string, people: Person[]): Person | undefined {
  const lower = (name: string) => name.toLocaleLowerCase('de')
  const first = (name: string) => lower(name).split(' ')[0]
  const exact = people.find((p) => lower(p.name) === lower(von))
  const similar = people.filter((p) => first(p.name) === first(von))
  return exact ?? (similar.length === 1 ? similar[0] : undefined)
}
