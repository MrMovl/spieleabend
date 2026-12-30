import { createHash, timingSafeEqual } from 'node:crypto'

export const MIN_CODE_WORD = 6

const WINDOW = 15 * 60 * 1000
const MAX_PER_CLIENT = 10
const MAX_TOTAL = 100

/** Forgiving about case, spaces, hyphens and umlauts: "Würfel-Turm" equals "wuerfelturm". */
export const normalize = (word: string) =>
  word.normalize('NFC').toLocaleLowerCase('de')
    .replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss')
    .replace(/[^\p{L}\p{N}]/gu, '')

const digest = (word: string) => createHash('sha256').update(normalize(word)).digest()

/** An IPv6 user controls a whole /64, so those addresses count as one client. */
function clientKey(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip
  const [head = '', tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)
  return [...left, ...Array<string>(gap).fill('0'), ...right].slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')
}

/**
 * Checks the code word and limits wrong guesses, per client and in total. The total limit stops
 * guessing from many addresses; while it applies, the invite link still works.
 */
export function createCodeWord(word: string, now: () => Date) {
  const expected = digest(word)
  let failures: { client: string; at: number }[] = []

  return (guess: string, ip: string): 'ok' | 'wrong' | 'blocked' => {
    const time = now().getTime()
    const client = clientKey(ip)
    failures = failures.filter((f) => time - f.at < WINDOW)
    if (failures.length >= MAX_TOTAL || failures.filter((f) => f.client === client).length >= MAX_PER_CLIENT) return 'blocked'
    if (timingSafeEqual(digest(guess), expected)) return 'ok'
    failures.push({ client, at: time })
    return 'wrong'
  }
}
