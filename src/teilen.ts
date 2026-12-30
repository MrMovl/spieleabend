import type { Termin } from './termine.ts'
import { dayMonth, weekday } from './time.ts'

export const when = (t: Pick<Termin, 'tag' | 'beginn'>) => `${weekday(t.tag)}, ${dayMonth(t.tag)}, ${t.beginn} Uhr`

/** The game with the most votes, if more people are for it than against it. */
export const favourite = (t: Termin): string | undefined => {
  const top = t.spiele[0]
  return top && top.dafuer.length > top.dagegen.length ? top.name : undefined
}

/** The finished message for the group chat, in whatever messenger people use. */
export function shareText(t: Termin, url: string): string {
  const names = (people: { name: string }[]) => people.map((p) => p.name).join(', ')
  const top = favourite(t)
  const lines = [
    `Spieleabend am ${when(t)}`,
    t.verschobenVon && `(verschoben, vorher ${weekday(t.verschobenVon)}, ${dayMonth(t.verschobenVon)})`,
    t.dabei.length && `Dabei: ${names(t.dabei)}`,
    t.vielleicht.length && `Vielleicht: ${names(t.vielleicht)}`,
    t.mitbringsel.length && `Mitgebracht wird: ${t.mitbringsel.map((m) => `${m.was} (${m.name})`).join(', ')}`,
    top && `Vorne liegt: ${top}`,
    `Sag hier zu oder ab: ${url}`,
  ]
  return lines.filter(Boolean).join('\n')
}
