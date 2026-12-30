import { createHash, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { secureHeaders } from 'hono/secure-headers'
import { assets, manifest } from './assets.ts'
import { createCodeWord } from './codeword.ts'
import { transaction } from './db.ts'
import { MAX_SNACK, oneLine, parseTermin, parseSpiel, text, type Form } from './input.ts'
import * as erinnerungen from './erinnerungen.ts'
import * as nachrichten from './nachrichten.ts'
import * as people from './people.ts'
import * as abos from './push.ts'
import * as sammlung from './sammlung.ts'
import * as serie from './serie.ts'
import { shareText, when } from './teilen.ts'
import * as termine from './termine.ts'
import { berlinTime } from './time.ts'
import * as views from './views.ts'
import * as wertung from './wertung.ts'

type Config = { db: DatabaseSync; inviteCode: string; codeWord?: string; push?: abos.Push; baseUrl: string; now?: () => Date }
type Env = { Variables: { person: people.Person } }

const COOKIE = 'sitzung'
const MAX_SENDERS = 20
/** Something in the form is wrong; the message is shown to the person. */
class Rejection extends Error {}
const digest = (s: string) => createHash('sha256').update(s).digest()

const BAD_NAME = `Bitte gib einen Namen mit höchstens ${people.MAX_NAME} Zeichen ein.`

export function createApp({ db, inviteCode, codeWord, push, baseUrl, now = () => new Date() }: Config) {
  const app = new Hono<Env>()
  const origin = new URL(baseUrl).origin
  const secure = origin.startsWith('https:')
  const validCode = (code: string) => timingSafeEqual(digest(code), digest(inviteCode))
  const invitePath = `/einladung/${inviteCode}`
  const clock = () => berlinTime(now())
  const today = () => clock().slice(0, 10)
  const terminOf = (id: string | undefined) => (/^\d{1,15}$/.test(id ?? '') ? termine.find(db, Number(id), clock()) : undefined)
  const checkCodeWord = codeWord ? createCodeWord(codeWord, now) : null

  /** Called on joining and on every visit, so only a year without a visit signs you out. */
  const rememberDevice = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 365 })

  app.use(secureHeaders({
    referrerPolicy: 'same-origin', // keeps the invite link out of other sites' logs
    strictTransportSecurity: secure,
    contentSecurityPolicy: { defaultSrc: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
  }))
  app.use(csrf({ origin }))
  app.use(bodyLimit({ maxSize: 32 * 1024 }))
  app.use(async (c, next) => {
    await next()
    // Pages hold names and the invite link, so shared caches must not keep them.
    if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'private, no-cache')
  })

  for (const { path, type, content } of assets) {
    app.get(path, (c) => c.body(content, 200, { 'Content-Type': type, 'Cache-Control': path === '/sw.js' ? 'no-cache' : 'public, max-age=3600' }))
  }
  app.get('/manifest.webmanifest', (c) => c.body(manifest, 200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' }))
  app.get('/health', (c) => c.text('ok'))

  const invalidInvite = (c: Context) =>
    c.html(views.message('Link ungültig', 'Dieser Einladungslink stimmt nicht. Frag am besten in der Runde nach dem richtigen.'), 404)

  // With a date at the end, the link leads there after joining. That is what gets shared in the group.
  const invitedTo = (c: Context) => terminOf(c.req.param('termin'))
  const nameForm = (c: Context, error?: string) => {
    const termin = invitedTo(c)
    return views.nameForm(c.req.path, { image: `${origin}/icon-512.png`, when: termin && !termin.vorbei ? when(termin) : undefined }, error)
  }
  const afterJoining = (c: Context) => {
    const termin = invitedTo(c)
    return c.redirect(termin ? `/termine/${termin.id}` : '/', 303)
  }

  app.get('/einladung/:code/:termin?', (c) => {
    if (!validCode(c.req.param('code'))) return invalidInvite(c)
    const token = getCookie(c, COOKIE)
    if (token && people.findBySession(db, token)) return afterJoining(c)
    return c.html(nameForm(c))
  })

  app.post('/einladung/:code/:termin?', async (c) => {
    if (!validCode(c.req.param('code'))) return invalidInvite(c)
    const body = await c.req.parseBody()
    const name = people.cleanName(body.name)
    if (!name) return c.html(nameForm(c, BAD_NAME), 422)

    const existing = people.findByName(db, name)
    if (existing && body.confirm !== '1') return c.html(views.confirmName(c.req.path, existing.name))

    const person = existing ?? people.createPerson(db, name)
    rememberDevice(c, people.createSession(db, person.id))
    return afterJoining(c)
  })

  if (checkCodeWord) {
    // The right word leads to the invite link, which then asks for the name.
    app.post('/codewort', async (c) => {
      const { codewort } = await c.req.parseBody()
      // The reverse proxy appends the real address last; anything before it can be made up.
      const ip = c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() ?? ''
      const result = checkCodeWord(text(codewort), ip)
      if (result === 'ok') return c.redirect(invitePath, 303)
      return result === 'wrong'
        ? c.html(views.welcome(true, 'Das ist nicht das Codewort. Frag am besten kurz in der Runde nach.'), 422)
        : c.html(views.welcome(true, 'Zu viele falsche Versuche. Warte eine Viertelstunde oder nimm den Einladungslink.'), 429)
    })
  }

  // Every route below needs a signed-in person.
  app.use(async (c, next) => {
    const token = getCookie(c, COOKIE)
    const person = token && people.findBySession(db, token)
    if (!person) return c.html(views.welcome(!!checkCodeWord), 401)
    if (c.req.method === 'GET') rememberDevice(c, token)
    c.set('person', person)
    await next()
  })

  const formOf = async (c: Context): Promise<Form> => c.req.parseBody()
  const refuse = (c: Context<Env>, status: 403 | 404 | 409, text: string) =>
    c.html(views.message(status === 404 ? 'Nicht gefunden' : 'Das geht nicht', text, c.get('person')), status)
  const missing = (c: Context<Env>) => refuse(c, 404, 'Den Termin oder das Spiel gibt es nicht mehr.')
  const over = (c: Context<Env>) => refuse(c, 409, 'Dieser Termin ist schon vorbei.')
  const closed = (c: Context<Env>) => refuse(c, 409, 'Der Spieleabend hat begonnen, die Abstimmung ist beendet.')
  const shareMessage = (t: termine.Termin) => shareText(t, `${origin}${invitePath}/${t.id}`)
  const DAY_TAKEN = 'Für diesen Tag gibt es schon einen Termin.'

  const spielOf = (id: string) => (/^\d{1,15}$/.test(id) ? sammlung.find(db, Number(id)) : undefined)
  const vorschlagOf = (id: string) => {
    if (!/^\d{1,15}$/.test(id)) return undefined
    const row = db.prepare('SELECT termin_id AS terminId FROM vorschlag WHERE id = ?').get(Number(id)) as { terminId: number } | undefined
    const termin = row && termine.find(db, row.terminId, clock())
    const spiel = termin?.spiele.find((s) => s.id === Number(id))
    return termin && spiel && { termin, spiel }
  }

  app.get('/', (c) => c.html(views.home(c.get('person'), termine.list(db, clock()), today(), shareMessage)))

  app.get('/farbe', (c) => c.redirect('/einstellungen'))

  const settings = (c: Context<Env>, name?: { value: string; error: string }) => {
    const me = c.get('person')
    return views.einstellungen(me, people.colorOwners(db, me.id), origin + invitePath, push && {
      publicKey: push.publicKey, active: abos.hasAbo(db, getCookie(c, COOKIE)!), auswahl: erinnerungen.getAuswahl(db, me.id),
    }, name)
  }

  app.get('/einstellungen', (c) => c.html(settings(c)))

  app.post('/name', async (c) => {
    const value = text((await formOf(c)).name)
    const name = people.cleanName(value)
    const owner = name && people.findByName(db, name)
    const error = !name ? BAD_NAME : owner && owner.id !== c.get('person').id ? `${owner.name} gibt es schon. Bitte nimm einen anderen Namen.` : null
    if (!name || error) return c.html(settings(c, { value, error: error! }), 422)
    people.rename(db, c.get('person').id, name)
    return c.redirect('/einstellungen', 303)
  })

  if (push) {
    app.post('/benachrichtigungen', async (c) => {
      const form = await formOf(c)
      const wahl = Object.fromEntries(erinnerungen.ARTEN.map(({ art }) => [art, form[art] === '1'])) as erinnerungen.Auswahl
      erinnerungen.setAuswahl(db, c.get('person').id, wahl)
      return c.redirect('/einstellungen#benachrichtigungen', 303)
    })

    app.post('/geraet', async (c) => {
      const abo = abos.parseAbo(await formOf(c))
      if (!abo) return c.text('Ungültiges Gerät', 422)
      abos.saveAbo(db, getCookie(c, COOKIE)!, abo)
      const result = await push.send(abo, {
        title: 'Benachrichtigungen sind an', body: 'So meldet sich der Spieleabend bei dir.', url: '/einstellungen', tag: 'willkommen',
      }, 600)
      return result === 'ok' ? c.text('ok') : c.text('Der Dienst nimmt nichts an', 502)
    })

    app.post('/geraet/entfernen', (c) => {
      abos.removeAbo(db, getCookie(c, COOKIE)!)
      return c.text('ok')
    })
  }

  app.post('/farbe', async (c) => {
    const choice = text((await formOf(c)).farbe)
    if (!/^[0-7]$/.test(choice)) return refuse(c, 409, 'Diese Farbe gibt es nicht.')
    people.setColor(db, c.get('person').id, Number(choice))
    return c.redirect('/einstellungen', 303)
  })

  app.post('/termine', async (c) => {
    const values = await formOf(c)
    const input = parseTermin(values, today())
    const error = !input.ok ? input.error : termine.dayTaken(db, input.value.tag) ? DAY_TAKEN : null
    if (!input.ok || error) {
      return c.html(views.home(c.get('person'), termine.list(db, clock()), today(), shareMessage, { values, error: error! }), 422)
    }
    const id = termine.create(db, input.value, c.get('person').id)
    erinnerungen.plan(db, { id, ...input.value }, clock())
    if (values.woche === '1') serie.start(db, { id, ...input.value }, c.get('person').id, clock())
    // Not awaited: adding a date must not wait for push services.
    if (push) erinnerungen.announce(db, push.send, id, c.get('person').id, clock()).catch(console.error)
    return c.redirect(`/termine/${id}?teilen=1`, 303)
  })

  app.get('/termine/:id', (c) => {
    const termin = terminOf(c.req.param('id'))
    return termin ? c.html(views.termin(c.get('person'), termin, sammlung.list(db), today(), shareMessage, {}, c.req.query('teilen') === '1', wertung.list(db, termin.id))) : missing(c)
  })

  app.post('/termine/:id/bearbeiten', async (c) => {
    const values = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    const input = parseTermin(values, today())
    const error = !input.ok ? input.error : termine.dayTaken(db, input.value.tag, termin.id) ? DAY_TAKEN : null
    if (!input.ok || error) {
      return c.html(views.termin(c.get('person'), termin, sammlung.list(db), today(), shareMessage, { termin: { values, error: error! } }, false, wertung.list(db, termin.id)), 422)
    }
    const moved = input.value.tag !== termin.tag
    if (moved) termine.move(db, termin, input.value)
    else termine.update(db, termin.id, input.value)
    erinnerungen.plan(db, { id: termin.id, ...input.value }, clock())
    if (termin.serieId && values.folgende === '1') serie.setBeginn(db, termin.serieId, termin.tag, input.value.beginn, clock())
    if (push && moved) erinnerungen.announce(db, push.send, termin.id, c.get('person').id, clock()).catch(console.error)
    return c.redirect(`/termine/${termin.id}${moved ? '?teilen=1' : ''}`, 303)
  })

  app.post('/termine/:id/wiederholung', async (c) => {
    const { wert } = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    if (wert === 'ja' && !termin.serieId) serie.start(db, termin, c.get('person').id, clock())
    if (wert === 'nein' && termin.serieId) serie.end(db, termin.serieId, termin.tag)
    return c.redirect(`/termine/${termin.id}`, 303)
  })

  app.post('/termine/:id/loeschen', (c) => {
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (termin.createdBy !== c.get('person').id) return refuse(c, 403, 'Nur wer den Termin eingetragen hat, kann ihn löschen.')
    if (termin.vorbei) return over(c)
    termine.remove(db, termin.id)
    return c.redirect('/', 303)
  })

  app.post('/termine/:id/teilnahme', async (c) => {
    const { wert, zurueck } = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    termine.setTeilnahme(db, termin.id, c.get('person').id, termine.isAntwort(wert) ? wert : null)
    return c.redirect(zurueck === 'start' ? '/' : `/termine/${termin.id}`, 303)
  })

  app.post('/termine/:id/kaffee', async (c) => {
    const { wert, zurueck } = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    const me = c.get('person').id
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    if (wert === 'ja' && termine.isIn(termin.abgesagt, me)) return refuse(c, 409, 'Du hast für diesen Termin abgesagt.')
    termine.setKaffee(db, termin.id, me, wert === 'ja')
    return c.redirect(zurueck === 'start' ? '/' : `/termine/${termin.id}`, 303)
  })

  app.post('/termine/:id/mitbringsel', async (c) => {
    const { was, weg, zurueck } = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    const me = c.get('person').id
    const value = weg ? '' : oneLine(was)
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    if (value.length > MAX_SNACK) return refuse(c, 409, `Bitte schreib höchstens ${MAX_SNACK} Zeichen.`)
    if (value && termine.isIn(termin.abgesagt, me)) return refuse(c, 409, 'Du hast für diesen Termin abgesagt.')
    termine.setMitbringsel(db, termin.id, me, value)
    return c.redirect(zurueck === 'start' ? '/' : `/termine/${termin.id}`, 303)
  })

  // Copied or shared chat messages. They are only read to fill in the next form, never stored.
  app.get('/uebernehmen', (c) =>
    c.html(views.uebernehmen(c.get('person'), termine.list(db, clock()).kommend, { text: c.req.query('text') ?? '', termin: c.req.query('termin') })))

  app.post('/uebernehmen', async (c) => {
    const values = await formOf(c)
    const termin = terminOf(text(values.termin))
    if (!termin) return missing(c)
    if (termin.vorbei) return over(c)
    const absender = nachrichten.parse(text(values.text))
    if (!absender.length || absender.length > MAX_SENDERS) {
      const error = absender.length ? `Das sind Nachrichten von mehr als ${MAX_SENDERS} Leuten. Nimm bitte weniger auf einmal.` : 'Füge bitte zuerst eine Nachricht ein.'
      return c.html(views.uebernehmen(c.get('person'), termine.list(db, clock()).kommend, { text: text(values.text), termin: String(termin.id), error }), 422)
    }
    return c.html(views.pruefen(c.get('person'), termin, absender, people.everyone(db)))
  })

  app.post('/termine/:id/uebernehmen', async (c) => {
    const values = await formOf(c)
    const id = terminOf(c.req.param('id'))?.id
    if (!id) return missing(c)
    if (terminOf(String(id))!.vorbei) return over(c)
    try {
      transaction(db, () => {
        for (let i = 0; i < MAX_SENDERS; i++) {
          const wer = text(values[`person_${i}`])
          if (!wer) continue
          const name = wer === 'neu' ? people.cleanName(values[`name_${i}`]) : null
          if (wer === 'neu' && !name) throw new Rejection(BAD_NAME)
          const person = name ? (people.findByName(db, name) ?? people.createPerson(db, name)) : people.everyone(db).find((p) => String(p.id) === wer)
          if (!person) throw new Rejection('Diese Person gibt es nicht.')

          const antwort = values[`antwort_${i}`]
          if (termine.isAntwort(antwort)) termine.setTeilnahme(db, id, person.id, antwort)
          const now = terminOf(String(id))!
          const was = oneLine(values[`was_${i}`])
          const kaffee = values[`kaffee_${i}`] === '1'
          if (!was && !kaffee) continue
          if (termine.isIn(now.abgesagt, person.id)) throw new Rejection(`${person.name} kann nicht kommen. Ändere die Antwort oder lass Kaffee und Mitbringsel weg.`)
          if (kaffee) termine.setKaffee(db, id, person.id, true)
          const already = now.mitbringsel.find((m) => m.id === person.id)?.was
          const known = already && was && already.toLocaleLowerCase('de').includes(was.toLocaleLowerCase('de'))
          const all = already ? `${already}, ${was}` : was
          if (!was || known) continue
          if (all.length > MAX_SNACK) throw new Rejection(`Bei ${person.name} werden die Mitbringsel zu lang, höchstens ${MAX_SNACK} Zeichen passen.`)
          termine.setMitbringsel(db, id, person.id, all)
        }
      })
    } catch (err) {
      if (err instanceof Rejection) return refuse(c, 409, `${err.message} Es wurde nichts gespeichert, geh einfach einen Schritt zurück.`)
      throw err
    }
    return c.redirect(`/termine/${id}`, 303)
  })

  // Either picks a game from the collection (spiel) or adds a new one to it on the way.
  app.post('/termine/:id/spiele', async (c) => {
    const values = await formOf(c)
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (termin.gestartet) return closed(c)
    const refuseSpiel = (error: string) => c.html(views.termin(c.get('person'), termin, sammlung.list(db), today(), shareMessage, { spiel: { values, error } }), 422)

    let spielId: number
    if (values.spiel !== undefined) {
      const spiel = spielOf(text(values.spiel))
      if (!spiel) return refuse(c, 404, 'Dieses Spiel ist nicht mehr in der Sammlung.')
      spielId = spiel.id
    } else {
      const input = parseSpiel(values)
      if (!input.ok) return refuseSpiel(input.error)
      spielId = sammlung.findByName(db, input.value.name)?.id ?? sammlung.add(db, input.value)
    }
    if (!termine.propose(db, termin.id, spielId, c.get('person').id)) return refuseSpiel('Dieses Spiel ist schon vorgeschlagen.')
    return c.redirect(`/termine/${termin.id}#spiele`, 303)
  })

  // Ratings have no closing time: game nights run past midnight, and some votes come in the next day.
  const TOO_EARLY = 'Bewerten könnt ihr, sobald der Spieleabend begonnen hat.'

  app.get('/termine/:id/bewerten', (c) => {
    const termin = terminOf(c.req.param('id'))
    if (!termin) return missing(c)
    if (!termin.gestartet) return refuse(c, 409, TOO_EARLY)
    return c.html(views.bewerten(c.get('person'), termin, sammlung.list(db), wertung.list(db, termin.id)))
  })

  const ratingOf = (termin: termine.Termin | undefined, spielId: string) =>
    termin && /^\d{1,15}$/.test(spielId) ? wertung.find(db, termin.id, Number(spielId)) : undefined

  app.get('/termine/:id/bewerten/:spiel', (c) => {
    const termin = terminOf(c.req.param('id'))
    const rating = ratingOf(termin, c.req.param('spiel'))
    if (!termin || !rating) return missing(c)
    if (!termin.gestartet) return refuse(c, 409, TOO_EARLY)
    return c.html(views.wertung(c.get('person'), termin, rating))
  })

  app.post('/termine/:id/bewerten/:spiel', async (c) => {
    const punkte = text((await formOf(c)).punkte)
    const termin = terminOf(c.req.param('id'))
    const rating = ratingOf(termin, c.req.param('spiel'))
    if (!termin || !rating) return missing(c)
    if (!termin.gestartet) return refuse(c, 409, TOO_EARLY)
    if (punkte === 'zurueck') wertung.undo(db, termin.id, rating.spielId)
    else if (/^([1-9]|10)$/.test(punkte)) wertung.add(db, termin.id, rating.spielId, Number(punkte))
    else return refuse(c, 409, 'Bitte wählt eine Zahl von 1 bis 10.')
    return c.redirect(`/termine/${termin.id}/bewerten/${rating.spielId}`, 303)
  })

  app.get('/sammlung', (c) => c.html(views.sammlung(c.get('person'), sammlung.list(db))))

  app.post('/sammlung', async (c) => {
    const values = await formOf(c)
    const input = parseSpiel(values)
    const error = !input.ok ? input.error : sammlung.findByName(db, input.value.name) ? 'Dieses Spiel ist schon in der Sammlung.' : null
    if (!input.ok || error) return c.html(views.sammlung(c.get('person'), sammlung.list(db), { values, error: error! }), 422)
    return c.redirect(`/sammlung#spiel-${sammlung.add(db, input.value)}`, 303)
  })

  app.post('/sammlung/:id/bearbeiten', async (c) => {
    const values = await formOf(c)
    const spiel = spielOf(c.req.param('id'))
    if (!spiel) return missing(c)
    const input = parseSpiel(values)
    const error = !input.ok ? input.error : sammlung.update(db, spiel.id, input.value) ? null : 'Ein anderes Spiel heißt oder hieß schon so.'
    if (error) return c.html(views.sammlung(c.get('person'), sammlung.list(db), { values, error, id: spiel.id }), 422)
    return c.redirect(`/sammlung#spiel-${spiel.id}`, 303)
  })

  app.post('/sammlung/:id/entfernen', (c) => {
    const spiel = spielOf(c.req.param('id'))
    if (!spiel) return missing(c)
    sammlung.archive(db, spiel.id)
    return c.redirect('/sammlung', 303)
  })

  app.post('/spiele/:id/stimme', async (c) => {
    const { wert } = await formOf(c)
    const found = vorschlagOf(c.req.param('id'))
    if (!found) return missing(c)
    if (found.termin.gestartet) return closed(c)
    termine.vote(db, found.spiel.id, c.get('person').id, wert === 'dafuer' ? 1 : wert === 'dagegen' ? -1 : null)
    return c.redirect(`/termine/${found.termin.id}#spiele`, 303)
  })

  app.post('/spiele/:id/loeschen', (c) => {
    const found = vorschlagOf(c.req.param('id'))
    if (!found) return missing(c)
    if (found.spiel.proposedBy.id !== c.get('person').id) return refuse(c, 403, 'Nur wer das Spiel vorgeschlagen hat, kann es zurückziehen.')
    if (found.termin.gestartet) return closed(c)
    termine.removeVorschlag(db, found.spiel.id)
    return c.redirect(`/termine/${found.termin.id}#spiele`, 303)
  })

  app.post('/abmelden', (c) => {
    people.deleteSession(db, getCookie(c, COOKIE)!)
    deleteCookie(c, COOKIE, { path: '/', secure })
    return c.html(views.message('Abgemeldet', 'Du kommst jederzeit wieder rein: Gib einfach denselben Namen ein.'))
  })

  app.notFound((c) => c.html(views.message('Nicht gefunden', 'Diese Seite gibt es nicht.'), 404))
  app.onError((err, c) => {
    if ('getResponse' in err) return err.getResponse()
    console.error(err)
    return c.html(views.message('Fehler', 'Da ist etwas schiefgelaufen. Versuch es bitte noch einmal.'), 500)
  })
  return app
}
