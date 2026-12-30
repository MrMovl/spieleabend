import { html } from 'hono/html'
import { version } from './assets.ts'
import { ARTEN, type Auswahl } from './erinnerungen.ts'
import { MAX_GAME, MAX_NOTE, MAX_SNACK, type Form, type SpielInput } from './input.ts'
import { COLORS, colorOf, MAX_NAME, type Person } from './people.ts'
import { findSender, guess, type Absender } from './nachrichten.ts'
import type { Beliebt, Spiel } from './sammlung.ts'
import { isIn, type Termin, type Vorschlag } from './termine.ts'
import type { Wertung } from './wertung.ts'
import { addMinutes, dayMonth, fullDate, weekday } from './time.ts'

type Html = ReturnType<typeof html>
/** A rejected form: what was typed and what is wrong with it. */
export type Rejected = { values: Form; error: string }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const color = (person: Person) => `p${colorOf(person)}`

/** The player figure. Hat and body take the player colour from the svg's fill. */
const figure = (className: string) => html`<svg class="figure ${className}" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 15h18l1.67 12.5a2.8 2.8 0 0 1-2.8 3.17H8.13a2.8 2.8 0 0 1-2.8-3.17z"/><path fill="#000" fill-opacity=".22" d="M5.44 26.67h21.12l.11.83a2.8 2.8 0 0 1-2.8 3.17H8.13a2.8 2.8 0 0 1-2.8-3.17z"/><path fill="#fff" fill-opacity=".82" d="M9.33 15h13.34v3.67a6.67 6.67 0 0 1-13.34 0z"/><path d="M20.2 1.4c1.5-.5 2.7.8 2 2.2-.7 1.3-.8 2.3-.4 3.6L23.3 12h3.37a2 2 0 0 1 0 4H5.33a2 2 0 0 1 0-4H8C9.5 6.5 13.5 3 20.2 1.4z"/><g fill="#000" fill-opacity=".78"><circle cx="12.67" cy="18.9" r="1.4"/><circle cx="19.33" cy="18.9" r="1.4"/></g><path fill="none" stroke="#000" stroke-opacity=".78" stroke-width="1.2" stroke-linecap="round" d="M14.2 21.8c1 1.1 2.6 1.1 3.6 0"/></svg>`
const cup = html`<svg class="cup" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M13 3v3"/></svg>`
const snack = html`<svg class="cup" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18a9 7.5 0 0 1-6 7.5H9A9 7.5 0 0 1 3 12zM6 12a3 3 0 0 1 5-3 3.2 3.2 0 0 1 5.5 0A2.5 2.5 0 0 1 18.5 12"/></svg>`

/** What chat apps show for a shared link. Everyone who has the link can see it. */
type Preview = { image: string; when?: string }

export const layout = (title: string, body: Html, person?: Person, preview?: Preview) => html`<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    ${preview && html`<meta property="og:title" content="${preview.when ? `Spieleabend am ${preview.when}` : 'Spieleabend'}">
    <meta property="og:description" content="Zusagen, Kaffee bestellen und über Spiele abstimmen">
    <meta property="og:image" content="${preview.image}">`}
    <meta name="theme-color" content="#17453b">
    <title>${title} · Spieleabend</title>
    <link rel="icon" href="/icon.svg?v=${version}" type="image/svg+xml">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${version}">
    <link rel="manifest" href="/manifest.webmanifest">
    <meta name="apple-mobile-web-app-title" content="Spieleabend">
    <link rel="stylesheet" href="/style.css?v=${version}">
    <script src="/app.js?v=${version}" defer></script>
  </head>
  <body>
    <header>
      <a class="brand" href="/">${figure('brand-figure')}Spieleabend</a>
      ${person && html`<form method="post" action="/abmelden"><a class="me" href="/einstellungen" title="Einstellungen">${figure(color(person))}<span>${person.name}</span></a><button class="link">Abmelden</button></form>`}
    </header>
    <main>${body}</main>
  </body>
</html>`

export const message = (title: string, text: string, person?: Person) =>
  layout(title, html`<h1>${title}</h1><p>${text}</p>${person && html`<p><a href="/">Zu den Terminen</a></p>`}`, person)

/** What people without a session see. The code word field is only there if a word is configured. */
export const welcome = (codeWord: boolean, error?: string) =>
  layout('Willkommen', codeWord ? html`
    <h1>Wie lautet das Codewort?</h1>
    <p>Danach fragen wir nur noch nach deinem Namen.</p>
    <form class="stack" method="post" action="/codewort">
      <label>Codewort <input name="codewort" required maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      ${error && html`<p class="error" role="alert">${error}</p>`}
      <button>Weiter</button>
    </form>
    <p>Mit dem Einladungslink aus eurer Gruppe geht es auch ohne Codewort.</p>`
  : html`<h1>Nur mit Einladung</h1><p>Öffne bitte den Einladungslink aus eurer Gruppe, um mitzumachen.</p>`)

export const nameForm = (action: string, preview: Preview, error?: string) =>
  layout('Willkommen', html`
    <h1>Willkommen in der Runde!</h1>
    ${preview.when && html`<p>Es geht um den Spieleabend am <strong>${preview.when}</strong>.</p>`}
    <p>Wie heißt du? Unter diesem Namen sehen dich die anderen.</p>
    <form class="stack" method="post" action="${action}">
      <label>Dein Name <input name="name" required maxlength="${MAX_NAME}" autocomplete="given-name"></label>
      ${error && html`<p class="error" role="alert">${error}</p>`}
      <button>Los geht’s</button>
    </form>`, undefined, preview)

export const confirmName = (action: string, name: string) =>
  layout('Bist du das?', html`
    <h1>Bist du das?</h1>
    <p>${name} ist schon dabei. Wenn du das bist, melden wir dich auf diesem Gerät an.</p>
    <form class="stack" method="post" action="${action}">
      <input type="hidden" name="name" value="${name}">
      <input type="hidden" name="confirm" value="1">
      <button>Ja, das bin ich</button>
    </form>
    <p><a href="${action}">Nein, anderen Namen wählen</a></p>`)

export type PushView = { publicKey: string; active: boolean; auswahl: Auswahl }

export const einstellungen = (me: Person, owners: string[][], inviteUrl: string, push?: PushView, name?: { value: string; error: string }) =>
  layout('Einstellungen', html`
    <p class="back"><a href="/">Alle Termine</a></p>
    <h1>Einstellungen</h1>
    <h2>Dein Name</h2>
    <form class="stack" method="post" action="/name">
      <label>Name <input name="name" required maxlength="${MAX_NAME}" autocomplete="given-name" value="${name?.value ?? me.name}"></label>
      ${name && html`<p class="error" role="alert">${name.error}</p>`}
      <p class="hint">Auf einem neuen Gerät meldest du dich mit diesem Namen an.</p>
      <button>Name speichern</button>
    </form>
    <h2>Deine Farbe</h2>
    <form class="colors" method="post" action="/farbe">
      ${COLORS.map((name, i) => html`<button class="toggle" name="farbe" value="${i}" aria-pressed="${String(i === colorOf(me))}">${figure(`p${i}`)}<span>${name}${owners[i]!.length > 0 && html`<span class="owner">${owners[i]!.join(', ')}</span>`}</span></button>`)}
    </form>
    <section id="app" data-install hidden>
      <h2>Als App aufs Handy</h2>
      <div class="stack">
        <p>Dann hast du den Spieleabend als Symbol auf deinem Startbildschirm.</p>
        <p>Am besten klappt das auf Android mit Chrome und auf dem iPhone mit Safari.</p>
        <button type="button" data-install-button hidden>App installieren</button>
        <ol class="steps" data-install-ios hidden>
          <li>Öffne diese Seite in Safari und tippe auf „Teilen“ (Quadrat mit Pfeil nach oben, manchmal hinter „…“).</li>
          <li>Wähle „Zum Home-Bildschirm“ und dann „Hinzufügen“.</li>
          <li>Beim ersten Öffnen musst du dich eventuell noch einmal anmelden. Nimm dafür denselben Namen wie hier.</li>
        </ol>
      </div>
    </section>
    ${push && html`
    <section id="benachrichtigungen">
      <h2>Benachrichtigungen</h2>
      <div class="stack" data-push="${push.publicKey}" data-active="${String(push.active)}">
        <p data-push-text role="status">Dafür muss JavaScript eingeschaltet sein.</p>
        <button type="button" data-push-button hidden></button>
      </div>
      <h3 class="choice-title">Was möchtest du wissen?</h3>
      <p>Das gilt für alle deine Geräte, auf denen Benachrichtigungen an sind.</p>
      <form method="post" action="/benachrichtigungen" data-autosave>
        ${ARTEN.map(({ art, label, text }) => html`<label class="switch"><span><strong>${label}</strong><span class="facts">${text}</span></span><input type="checkbox" role="switch" name="${art}" value="1" ${push.auswahl[art] ? 'checked' : ''}></label>`)}
        <button>Speichern</button>
        <p class="hint" role="status"></p>
      </form>
    </section>`}
    <section>
      <h2>Freunde einladen</h2>
      <div class="stack">
        <label>Einladungslink für alle in der Runde <input id="einladungslink" readonly value="${inviteUrl}"></label>
        <button type="button" data-copy="einladungslink" hidden>Link kopieren</button>
        <p class="hint" role="status"></p>
      </div>
    </section>`, me)

/** A button that sets a state, or clears it if it is already set. app.js submits it without a reload. */
const toggle = (o: { action: string; id: string; value: string; on: boolean; label: Html | string; className?: string; home?: boolean }) => html`
  <form method="post" action="${o.action}" data-live>
    ${o.home && html`<input type="hidden" name="zurueck" value="start">`}
    <button id="${o.id}" class="toggle ${o.className ?? ''}" name="wert" value="${o.on ? 'keine' : o.value}" aria-pressed="${String(o.on)}">${o.label}</button>
  </form>`

/** Opens a small form for snacks and drinks. app.js submits it without a reload. */
const bring = (t: Termin, me: Person, home: boolean) => {
  const mine = t.mitbringsel.find((m) => m.id === me.id)?.was
  return html`
  <details class="bring">
    <summary id="mitbringsel-${t.id}" class="button toggle${mine ? ' on' : ''}">${snack}Ich bringe was mit</summary>
    <form class="stack" method="post" action="/termine/${t.id}/mitbringsel" data-live>
      ${home && html`<input type="hidden" name="zurueck" value="start">`}
      <label>Was bringst du mit? <input name="was" required maxlength="${MAX_SNACK}" placeholder="z. B. Chips und Cola" autocomplete="off" value="${mine ?? ''}"></label>
      <div class="actions">
        <button class="toggle on" data-focus="mitbringsel-${t.id}">Speichern</button>
        ${mine && html`<button class="toggle" name="weg" value="1" formnovalidate data-focus="mitbringsel-${t.id}">Doch nichts</button>`}
      </div>
    </form>
  </details>`
}

/** Builds the message about a date that people send to their group chat. */
type Share = (t: Termin) => string

/** The felt panel: when it is, who is coming, who wants coffee, who brings snacks. */
const tisch = (t: Termin, me: Person, home: boolean, share: Share) => {
  const absent = isIn(t.abgesagt, me.id)
  const answered = [t.dabei, t.vielleicht, t.abgesagt].some((people) => isIn(people, me.id))
  const wantsCoffee = isIn(t.kaffee, me.id)
  const heading = html`<span class="weekday">${weekday(t.tag)}, ${t.beginn} Uhr${t.serieId && !t.verschobenVon && ' · jede Woche'}</span> <span class="day">${dayMonth(t.tag)}</span>`
  return html`
  <section class="felt">
    ${home ? html`<h2><a href="/termine/${t.id}">${heading}</a></h2>` : html`<h1>${heading}</h1>`}
    ${t.verschobenVon && !t.vorbei && html`<p class="moved"><strong>Verschoben</strong>, vorher ${weekday(t.verschobenVon)}, ${dayMonth(t.verschobenVon).replace(' ', '\u00a0')}.${!answered && ' Bitte sag noch einmal, ob du kannst.'}</p>`}
    ${t.notiz && html`<p class="note">${t.notiz}</p>`}
    ${!t.vorbei && html`
    <div class="actions">
      ${toggle({ action: `/termine/${t.id}/teilnahme`, id: `ja-${t.id}`, value: 'ja', on: isIn(t.dabei, me.id), label: 'Ich bin dabei', home })}
      ${toggle({ action: `/termine/${t.id}/teilnahme`, id: `vielleicht-${t.id}`, value: 'vielleicht', on: isIn(t.vielleicht, me.id), label: 'Vielleicht', home })}
      ${toggle({ action: `/termine/${t.id}/teilnahme`, id: `nein-${t.id}`, value: 'nein', on: absent, label: 'Ich kann nicht', home })}
      ${!absent && toggle({ action: `/termine/${t.id}/kaffee`, id: `kaffee-${t.id}`, value: 'ja', on: wantsCoffee, label: html`${cup}Ich will Kaffee`, home })}
      ${!absent && bring(t, me, home)}
    </div>`}
    <h3>${t.dabei.length ? plural(t.dabei.length, 'Person ist dabei', 'Leute sind dabei') : t.vorbei ? 'Niemand hatte zugesagt' : 'Noch hat niemand zugesagt'}</h3>
    ${t.dabei.length > 0 && html`<ul class="players">${t.dabei.map((p) => html`<li>${figure(color(p))}${p.name}</li>`)}</ul>`}
    ${t.vielleicht.length > 0 && html`<p class="absent">Vielleicht: ${t.vielleicht.map((p) => p.name).join(', ')}</p>`}
    ${t.abgesagt.length > 0 && html`<p class="absent">Kann nicht: ${t.abgesagt.map((p) => p.name).join(', ')}</p>`}
    <p class="coffee">${cup}<span>${t.kaffee.length ? html`<strong>${t.kaffee.length} × Kaffee</strong> für ${t.kaffee.map((p) => p.name).join(', ')}` : 'Bisher kein Kaffee bestellt'}</span></p>
    <div class="coffee">${snack}${t.mitbringsel.length
      ? html`<ul class="snacks">${t.mitbringsel.map((m) => html`<li><strong>${m.name}:</strong> ${m.was}</li>`)}</ul>`
      : html`<span>Bisher keine Snacks oder Getränke eingetragen</span>`}</div>
    ${!t.vorbei && html`<div class="actions share-only"><button type="button" class="toggle" data-share="${share(t)}">Termin teilen</button><span role="status"></span></div>`}
  </section>`
}

const terminFields = (values: Form, today: string) => html`
  <div class="row">
    <label>Datum <input type="date" name="tag" required min="${today}" value="${String(values.tag ?? '')}"></label>
    <label>Beginn <input type="time" name="beginn" required value="${String(values.beginn ?? '19:00')}"></label>
  </div>
  <label>Notiz (optional) <textarea name="notiz" rows="2" maxlength="${MAX_NOTE}">${String(values.notiz ?? '')}</textarea></label>`

const problem = (rejected?: Rejected) => rejected && html`<p class="error" role="alert">${rejected.error}</p>`

const terminLink = (t: Termin, me: Person) => {
  const status = isIn(t.dabei, me.id) ? 'Du bist dabei' : isIn(t.vielleicht, me.id) ? 'Du kommst vielleicht' : isIn(t.abgesagt, me.id) ? 'Du kannst nicht' : t.vorbei ? '' : 'Antwort fehlt noch'
  return html`<li><a class="termin" href="/termine/${t.id}">
    <span class="termin-date">${weekday(t.tag)}, ${dayMonth(t.tag)}</span>
    <span class="termin-meta">${t.beginn} Uhr · ${t.dabei.length} dabei${t.vielleicht.length > 0 && ` · ${t.vielleicht.length} vielleicht`} · ${plural(t.spiele.length, 'Spiel', 'Spiele')}</span>
    ${status && html`<span class="termin-status">${status}</span>`}
  </a></li>`
}

export function home(me: Person, termine: { kommend: Termin[]; vorbei: Termin[] }, today: string, share: Share, rejected?: Rejected) {
  const [next, ...later] = termine.kommend
  // Until the end of the next day, because game nights run past midnight.
  const last = termine.vorbei[0]
  const played = next?.gestartet ? next : last && addMinutes(`${last.tag} 12:00`, 1440).slice(0, 10) === today ? last : undefined
  return layout('Termine', html`
    <section class="nudge" data-nudge hidden>
      <h2>Hol dir die App aufs Handy</h2>
      <p>Mit eigenem Symbol auf dem Startbildschirm. Und wenn du magst, erinnert sie dich an den Spieleabend.</p>
      <div class="actions">
        <button type="button" data-install-button hidden>App installieren</button>
        <a class="button" href="/einstellungen#app" data-install-help>So geht’s</a>
        <button type="button" class="quiet" data-nudge-close>Nicht jetzt</button>
      </div>
    </section>
    ${played && html`<section class="nudge">
      <h2>Schon gespielt?</h2>
      <p>Haltet kurz fest, wie es euch gefallen hat. Eine Person tippt für alle.</p>
      <div class="actions"><a class="button" href="/termine/${played.id}/bewerten">Spiel bewerten</a></div>
    </section>`}
    <h1>${next ? 'Nächster Spieleabend' : 'Noch kein Spieleabend geplant'}</h1>
    ${next
      ? html`${tisch(next, me, true, share)}
        <section>
          <h2>Das könnte auf den Tisch kommen</h2>
          ${next.spiele.length
            ? html`<ol class="top">${next.spiele.slice(0, 3).map((s) => html`<li><span>${s.name}</span><span class="tally">${s.dafuer.length} dafür, ${s.dagegen.length} dagegen</span></li>`)}</ol>`
            : html`<p>Noch keine Vorschläge.</p>`}
          <p><a class="button" href="/termine/${next.id}#spiele">${next.gestartet ? 'Ergebnis ansehen' : 'Vorschlagen und abstimmen'}</a></p>
        </section>`
      : html`<p>Trag den ersten Termin ein, dann können alle zusagen, Kaffee bestellen und Spiele vorschlagen.</p>`}
    ${later.length > 0 && html`<section><h2>Weitere Termine</h2><ul class="list">${later.map((t) => terminLink(t, me))}</ul></section>`}
    <details class="panel" ${rejected || !next ? 'open' : ''}>
      <summary>Neuer Termin</summary>
      <form class="stack" method="post" action="/termine">
        ${terminFields(rejected?.values ?? {}, today)}
        <label class="check"><input type="checkbox" name="woche" value="1" ${rejected?.values.woche === '1' ? 'checked' : ''}> Jede Woche wiederholen</label>
        ${problem(rejected)}
        <button>Termin eintragen</button>
      </form>
    </details>
    <p><a class="button quiet" href="/sammlung">Zur Spielesammlung</a></p>
    ${termine.vorbei.length > 0 && html`<details class="panel"><summary>Vergangene Termine</summary><ul class="list">${termine.vorbei.map((t) => terminLink(t, me))}</ul></details>`}
  `, me)
}

const average = (value: number) => `Ø ${value.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`

function facts(s: SpielInput & Beliebt, ...more: string[]): string {
  const { minPlayers: min, maxPlayers: max } = s
  const players = min && max ? (min === max ? plural(min, 'Person', 'Personen') : `${min}–${max} Personen`)
    : min ? `ab ${plural(min, 'Person', 'Personen')}` : max ? `bis ${plural(max, 'Person', 'Personen')}` : ''
  return [players, s.minutes && `${s.minutes} Min.`, s.schnitt && `${average(s.schnitt)} (${plural(s.stimmen, 'Stimme', 'Stimmen')})`, ...more].filter(Boolean).join(' · ')
}

const gameName = (s: SpielInput) => (s.link ? html`<a href="${s.link}" target="_blank" rel="noopener noreferrer">${s.name}</a>` : s.name)

const spielFields = (values: Form) => {
  const val = (name: string) => String(values[name] ?? '')
  return html`
  <label>Name des Spiels <input name="name" required maxlength="${MAX_GAME}" value="${val('name')}" autocomplete="off"></label>
  <div class="row">
    <label>Personen von <input type="number" name="von" min="1" max="99" inputmode="numeric" value="${val('von')}"></label>
    <label>bis <input type="number" name="bis" min="1" max="99" inputmode="numeric" value="${val('bis')}"></label>
    <label>Minuten <input type="number" name="minuten" min="1" max="1440" inputmode="numeric" value="${val('minuten')}"></label>
  </div>
  <label>Link (optional) <input type="url" name="link" placeholder="https://" value="${val('link')}"></label>`
}

/** Shown by app.js once a list is long enough to need it. */
const filter = (listId: string) => html`<label class="filter" data-filter="${listId}" hidden>Suchen <input type="search" autocomplete="off"></label>`

/** Everything in the collection that is not proposed for this date yet, one tap each. */
const picker = (t: Termin, spiele: Spiel[]) => {
  const open = spiele.filter((s) => !t.spiele.some((v) => v.spielId === s.id))
  if (!open.length) return spiele.length ? html`<p>Alle Spiele aus der Sammlung sind schon vorgeschlagen.</p>` : ''
  return html`
  ${filter('auswahl')}
  <ul id="auswahl" class="shelf">${open.map((s) => html`<li data-name="${s.name}">
    <div><strong>${s.name}</strong><span class="facts">${facts(s)}</span></div>
    <form method="post" action="/termine/${t.id}/spiele"><button name="spiel" value="${s.id}" aria-label="${s.name} vorschlagen">Vorschlagen</button></form>
  </li>`)}</ul>`
}

export function sammlung(me: Person, spiele: Spiel[], rejected?: Rejected & { id?: number }) {
  const adding = rejected && rejected.id === undefined ? rejected : undefined
  return layout('Sammlung', html`
    <p class="back"><a href="/">Alle Termine</a></p>
    <h1>Spielesammlung</h1>
    <p>Was hier steht, könnt ihr mit einem Tipp vorschlagen. Alle dürfen Spiele ergänzen und ändern.</p>
    <details class="panel" ${adding || !spiele.length ? 'open' : ''}>
      <summary>Spiel hinzufügen</summary>
      <form class="stack" method="post" action="/sammlung">${spielFields(adding?.values ?? {})}${problem(adding)}<button>Hinzufügen</button></form>
    </details>
    ${filter('sammlung')}
    <ul id="sammlung" class="games">${spiele.map((s) => {
      const editing = rejected?.id === s.id ? rejected : undefined
      return html`<li class="game" id="spiel-${s.id}" data-name="${s.name}">
      <h2>${gameName(s)}</h2>
      <p class="facts">${facts(s) || 'Noch keine Angaben'}</p>
      <details class="remove" ${editing ? 'open' : ''}><summary>Bearbeiten</summary>
        <form class="stack" method="post" action="/sammlung/${s.id}/bearbeiten">
          ${spielFields(editing?.values ?? { name: s.name, von: s.minPlayers, bis: s.maxPlayers, minuten: s.minutes, link: s.link })}
          ${problem(editing)}
          <button>Speichern</button>
        </form>
        <form method="post" action="/sammlung/${s.id}/entfernen"><button class="link">Aus der Sammlung nehmen</button></form>
      </details>
    </li>`
    })}</ul>`, me)
}

const spiel = (s: Vorschlag, t: Termin, me: Person) => {
  const side = (label: string, value: string, voters: Person[]) => html`
    <div>
      ${t.gestartet
        ? html`<p class="result">${label} <b>${voters.length}</b></p>`
        : toggle({ action: `/spiele/${s.id}/stimme`, id: `${value}-${s.id}`, value, on: isIn(voters, me.id), label: html`${label} <b>${voters.length}</b>`, className: value })}
      ${voters.length > 0 && html`<ul class="cubes">${voters.map((p) => html`<li><i class="cube ${color(p)}"></i>${p.name}</li>`)}</ul>`}
    </div>`
  return html`<li class="game">
    <h3>${gameName(s)}</h3>
    <p class="facts">${facts(s, `Vorschlag von ${s.proposedBy.name}`)}</p>
    <div class="votes">${side('Dafür', 'dafuer', s.dafuer)}${side('Dagegen', 'dagegen', s.dagegen)}</div>
    ${!t.gestartet && s.proposedBy.id === me.id && html`
    <details class="remove"><summary>Vorschlag zurückziehen</summary>
      <form method="post" action="/spiele/${s.id}/loeschen"><p>Damit verschwinden auch alle Stimmen für dieses Spiel.</p><button class="danger">Zurückziehen</button></form>
    </details>`}
  </li>`
}

const mean = (punkte: number[]) => punkte.reduce((sum, p) => sum + p, 0) / punkte.length
const summary = (punkte: number[]) => (punkte.length ? `${average(mean(punkte))} · ${plural(punkte.length, 'Stimme', 'Stimmen')}` : 'Noch keine Stimmen')

/** On the date's page once it has started: what was rated, and the way to rate more. */
const rated = (t: Termin, wertungen: Wertung[]) => html`
  <section>
    <h2>Wie war’s?</h2>
    ${wertungen.length > 0 && html`<ul class="top">${wertungen.map((w) => html`<li><a href="/termine/${t.id}/bewerten/${w.spielId}">${w.name}</a><span class="tally">${summary(w.punkte)}</span></li>`)}</ul>`}
    <p><a class="button" href="/termine/${t.id}/bewerten">Spiel bewerten</a></p>
  </section>`

/** Step one: which game? Proposals of this date come first, one of them is usually what was played. */
export function bewerten(me: Person, t: Termin, spiele: Spiel[], wertungen: Wertung[]) {
  const proposed = t.spiele.map((v) => ({ id: v.spielId, name: v.name }))
  const all = [...proposed, ...spiele.filter((s) => !proposed.some((p) => p.id === s.id))]
  return layout('Spiel bewerten', html`
    <p class="back"><a href="/termine/${t.id}">${weekday(t.tag)}, ${dayMonth(t.tag)}</a></p>
    <h1>Was habt ihr gespielt?</h1>
    ${filter('gespielt')}
    <ul id="gespielt" class="list">${all.map((s) => {
      const punkte = wertungen.find((w) => w.spielId === s.id)?.punkte
      return html`<li data-name="${s.name}"><a class="termin" href="/termine/${t.id}/bewerten/${s.id}"><span class="termin-date">${s.name}</span>${punkte && html`<span class="termin-meta">${summary(punkte)}</span>`}</a></li>`
    })}</ul>
    <p class="hint">Fehlt das Spiel? Trag es zuerst in die <a href="/sammlung">Sammlung</a> ein.</p>`, me)
}

/** Step two: one person asks around and taps a number for every vote. */
export function wertung(me: Person, t: Termin, { spielId, name, punkte }: Wertung) {
  return layout(`${name} bewerten`, html`
    <p class="back"><a href="/termine/${t.id}">${weekday(t.tag)}, ${dayMonth(t.tag)}</a></p>
    <h1>Wie war ${name}?</h1>
    <p>Fragt in die Runde und tippt für jede Stimme auf die Zahl.</p>
    <form class="rating" data-rating method="post" action="/termine/${t.id}/bewerten/${spielId}">
      <div class="numbers">${Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
        const count = punkte.filter((p) => p === n).length
        return html`<button class="toggle${count ? ' on' : ''}" id="punkte-${n}" name="punkte" value="${n}" aria-label="${n} von 10, ${plural(count, 'Stimme', 'Stimmen')}">${n}<small data-count>${count ? `${count}×` : ''}</small></button>`
      })}</div>
      <p class="scale"><span>1 = nie wieder</span><span>10 = sofort nochmal</span></p>
      <p class="score" role="status">${summary(punkte)}</p>
      ${punkte.length > 0 && html`<button class="link" id="zurueck" name="punkte" value="zurueck">Letzte Stimme zurücknehmen (${punkte.at(-1)})</button>`}
    </form>
    <div class="actions"><a class="button" href="/termine/${t.id}">Fertig</a><a class="button quiet" href="/termine/${t.id}/bewerten">Noch ein Spiel</a></div>`, me)
}

export function termin(me: Person, t: Termin, spiele: Spiel[], today: string, share: Share, rejected: { termin?: Rejected; spiel?: Rejected } = {}, tellGroup = false, wertungen: Wertung[] = []) {
  return layout(fullDate(t.tag), html`
    <p class="back"><a href="/">Alle Termine</a></p>
    ${tellGroup && !t.vorbei && html`<section class="nudge share-only">
      <h2>Sag der Gruppe Bescheid</h2>
      <p>Die Nachricht ist schon fertig, du musst sie nur noch in euren Chat schicken.</p>
      <div class="actions"><button type="button" data-share="${share(t)}">Termin teilen</button><span role="status"></span></div>
    </section>`}
    ${tisch(t, me, false, share)}
    ${!t.vorbei && html`<p><a class="button quiet" href="/uebernehmen?termin=${t.id}">Nachrichten aus dem Chat eintragen</a></p>`}
    ${t.gestartet && rated(t, wertungen)}
    <section id="spiele">
      <h2>Spiele</h2>
      ${t.gestartet && html`<p>Die Abstimmung ist beendet.</p>`}
      ${t.spiele.length ? html`<ol class="games">${t.spiele.map((s) => spiel(s, t, me))}</ol>` : html`<p>${t.gestartet ? 'Es wurde nichts vorgeschlagen.' : 'Noch keine Vorschläge. Worauf hast du Lust?'}</p>`}
      ${!t.gestartet && html`
      <details class="panel" ${rejected.spiel || !t.spiele.length ? 'open' : ''}>
        <summary>Spiel vorschlagen</summary>
        ${picker(t, spiele)}
        <details class="remove" ${rejected.spiel || !spiele.length ? 'open' : ''}>
          <summary>Neues Spiel eintragen</summary>
          <form class="stack" method="post" action="/termine/${t.id}/spiele">
            ${spielFields(rejected.spiel?.values ?? {})}
            ${problem(rejected.spiel)}
            <button>Vorschlagen</button>
            <p class="hint">Das Spiel kommt auch in die <a href="/sammlung">Sammlung</a>.</p>
          </form>
        </details>
      </details>`}
    </section>
    ${!t.vorbei && html`
    <details class="panel" ${rejected.termin ? 'open' : ''}>
      <summary>Termin bearbeiten</summary>
      <form class="stack" method="post" action="/termine/${t.id}/bearbeiten">
        ${terminFields(rejected.termin?.values ?? t, today)}
        ${t.serieId && html`<label class="check"><input type="checkbox" name="folgende" value="1" ${rejected.termin?.values.folgende === '1' ? 'checked' : ''}> Beginn auch für alle späteren Termine ändern</label>`}
        <p class="hint">Wenn du den Tag änderst, müssen alle neu zu- oder absagen, auch du. Kaffee und Mitbringsel werden gelöscht, Spielvorschläge und Stimmen bleiben. Wer Benachrichtigungen für neue Termine an hat, bekommt Bescheid.</p>
        ${problem(rejected.termin)}
        <button>Änderungen speichern</button>
      </form>
      <details class="remove"><summary>${t.serieId ? 'Wiederholung beenden' : 'Jede Woche wiederholen'}</summary>
        <form method="post" action="/termine/${t.id}/wiederholung">${t.serieId
          ? html`<p>Dieser Termin bleibt. Spätere Termine verschwinden, wenn dort noch niemand etwas eingetragen hat.</p><button name="wert" value="nein">Wiederholung beenden</button>`
          : html`<p>Ab jetzt steht jeden ${weekday(t.tag)} um ${t.beginn} Uhr ein Termin drin, immer vier Wochen im Voraus.</p><button name="wert" value="ja">Jede Woche wiederholen</button>`}</form>
      </details>
      ${t.createdBy === me.id && html`<details class="remove"><summary>Termin löschen</summary>
        <form method="post" action="/termine/${t.id}/loeschen"><p>Alle Zusagen, Vorschläge und Stimmen gehen dabei verloren.${t.serieId && ' Die anderen Termine der Wiederholung bleiben.'}</p><button class="danger">Endgültig löschen</button></form>
      </details>`}
    </details>`}
  `, me)
}

/** Step one: paste chat messages, or arrive here with text shared from another app. */
export const uebernehmen = (me: Person, kommend: Termin[], o: { text: string; termin?: string | undefined; error?: string }) =>
  layout('Nachrichten eintragen', html`
    <p class="back"><a href="/">Alle Termine</a></p>
    <h1>Nachrichten aus dem Chat eintragen</h1>
    ${kommend.length ? html`
    <p>Kopiere eine oder mehrere Nachrichten aus eurem Chat und füge sie hier ein. In den meisten Messengern hältst du dafür eine Nachricht gedrückt. Im nächsten Schritt prüfst du, was eingetragen wird.</p>
    <form class="stack" method="post" action="/uebernehmen">
      <label>Termin <select name="termin">${kommend.map((t) => html`<option value="${t.id}" ${String(t.id) === o.termin ? 'selected' : ''}>${weekday(t.tag)}, ${dayMonth(t.tag)}</option>`)}</select></label>
      <label>Nachrichten <textarea name="text" rows="8" required maxlength="8000" placeholder="Ich bin dabei und bringe Chips mit!">${o.text}</textarea></label>
      ${o.error && html`<p class="error" role="alert">${o.error}</p>`}
      <button>Weiter</button>
      <p class="hint">Die Nachrichten selbst werden nicht gespeichert.</p>
    </form>` : html`<p>Gerade ist kein Spieleabend geplant. Trag zuerst einen Termin ein.</p>`}`, me)

/** Step two: one card per sender with our guesses, all of them editable. */
export const pruefen = (me: Person, t: Termin, absender: Absender[], people: Person[]) =>
  layout('Stimmt das so?', html`
    <p class="back"><a href="/termine/${t.id}">${weekday(t.tag)}, ${dayMonth(t.tag)}</a></p>
    <h1>Stimmt das so?</h1>
    <p>Das haben wir aus den Nachrichten gelesen. Ändere, was nicht passt.</p>
    <form class="stack" method="post" action="/termine/${t.id}/uebernehmen">
      ${absender.map(({ von, texte }, i) => {
        const { antwort, was, kaffee } = guess(texte)
        const person = von ? findSender(von, people) : undefined
        const useful = antwort || was || kaffee
        const chosen = useful ? (person ? String(person.id) : von ? 'neu' : '') : ''
        const option = (value: string, label: string, on: boolean) => html`<option value="${value}" ${on ? 'selected' : ''}>${label}</option>`
        return html`<fieldset class="game entry">
        <legend>${von ?? 'Nachricht'}</legend>
        ${texte.map((text) => html`<blockquote>${text}</blockquote>`)}
        <label>Von <select name="person_${i}" ${absender.length === 1 ? 'required' : ''}>
          ${option('', absender.length === 1 ? 'Bitte wählen' : 'Nicht eintragen', chosen === '')}
          ${people.map((p) => option(String(p.id), p.name, chosen === String(p.id)))}
          ${option('neu', 'Neue Person', chosen === 'neu')}
        </select></label>
        <label class="new-name">Name der neuen Person <input name="name_${i}" maxlength="${MAX_NAME}" autocomplete="off" value="${(von && /\p{L}/u.test(von) ? von.split(' ')[0]! : '').slice(0, MAX_NAME)}"></label>
        <label>Antwort <select name="antwort_${i}">
          ${option('', 'Nicht ändern', !antwort)}${option('ja', 'Ist dabei', antwort === 'ja')}${option('vielleicht', 'Vielleicht', antwort === 'vielleicht')}${option('nein', 'Kann nicht', antwort === 'nein')}
        </select></label>
        <label>Bringt mit <input name="was_${i}" maxlength="${MAX_SNACK}" autocomplete="off" value="${antwort === 'nein' ? '' : was}"></label>
        <label class="check"><input type="checkbox" name="kaffee_${i}" value="1" ${kaffee && antwort !== 'nein' ? 'checked' : ''}> Will Kaffee</label>
      </fieldset>`
      })}
      <button>Eintragen</button>
      <p class="hint">Mitbringsel kommen zu dem dazu, was die Person schon eingetragen hat.</p>
    </form>`, me)
