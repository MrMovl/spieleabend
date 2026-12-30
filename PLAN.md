# Spieleabend-Planer

A small web app for one group of friends to plan their boardgame nights. The UI is in German.

## Decisions
- The host is always the same, so a date has no place field.
- Coffee means "I'd like coffee at this game night", so the host knows how much to brew.
- People say whether they are coming ("Ich bin dabei" / "Vielleicht" / "Ich kann nicht").
  A maybe can order coffee and bring snacks, and is still reminded two days before to decide.
- Anyone can add and edit dates. Only the creator can delete one.
- A date can repeat weekly (`serie`). The app then keeps dates four weeks ahead, checked every minute. They are normal
  dates: moving, editing or deleting one leaves the others alone, and a deleted week does not come back. Notes are not
  repeated. A new start time can be applied to all later dates. Ending the repetition removes later dates nobody has
  touched. Only the first date is announced.
- Access is one shared invite link. You enter a name once, a cookie remembers you, no passwords.
  Entering a known name on a new device asks "Bist du das?" and signs in as that person. Anyone
  with the link could pose as someone else, which is accepted.
- One game night per day.
- Moving a date to another day clears answers, coffee and snacks and tells everyone (same switch as new
  dates). Proposals and votes stay. Changing only the time or note clears nothing and sends nothing.
- Proposals and votes close at the start time. Attendance, coffee and snacks stay open until the end of that day.
- Saying "Ich kann nicht" removes your coffee order and your snacks. Votes of people who cannot come still count.
- Design: a green felt panel for the date, yellow for whatever you picked. Each person keeps one of
  eight player colours for their figure (a peg in a crooked hat) and vote cubes (changeable by tapping your name, like the name itself); names are always written next to them.
  New people get a random colour nobody has. The settings show who has which, sharing one is allowed.
- Code word: instead of the link, people can type a group word on the start page (`CODE_WORD`, optional).
  Case, umlaut spelling, spaces and hyphens don't matter. Wrong guesses are limited to 10 per client
  and 100 in total per 15 minutes; the invite link keeps working meanwhile.
- Anyone signed in can copy the invite link ("Freunde einladen" in the settings). Each visit renews the login for a year.
- Game collection (`/sammlung`): proposing means picking from it, and a newly typed game joins it.
  Anyone can add, edit or take out games. Edits show up on every date. Taking a game out only hides
  it, and adding the same name again brings it back.
- Ratings ("Wie war’s?"): from the start time on, with no end, anyone can pick a played game and enter the votes of the
  whole table, one tap on 1 to 10 per vote. Votes carry no name, and the last one can be taken back. The average over all
  evenings shows next to the game in the collection and when proposing it. The start page offers it until the next day.
- Installable on phones (manifest and icons, `scripts/make-icons.mjs`). The settings explain how, the start page
  nudges phone users until they install it or tap "Nicht jetzt" (remembered per device).
- Notifications (optional, need `VAPID_PRIVATE_KEY`): switched on per device, chosen per person under
  `/einstellungen`. New or moved date (everyone but whoever did it), missing answer (two days before, 18:00), day of
  the game night (12:00, or two hours before an early start), coffee list for the host (two hours before,
  off by default, so the host switches it on). Reminders are up to 3 hours late after an outage, then
  dropped, and never sent twice. Moving a date plans them again.
- The service worker only shows notifications. It caches nothing.
- Group chat, whichever messenger: the app never posts by itself (WhatsApp, for one, offers no way for private groups,
  and unofficial bots risk a ban). A person always taps:
  - Out: "Termin teilen" on every date opens the phone's share menu with a finished message, or copies it elsewhere. The app offers it after adding or
    moving a date, and two days before (18:00) it notifies the date's creator if answers are missing (own switch).
    The link is the invite link plus the date (`/einladung/<code>/<termin>`) and leads to the date after joining.
    Its preview shows only the day and time, never names.
  - In: `/uebernehmen` takes copied messages (on Android also shared text), splits them by sender and guesses answer,
    snacks and coffee with word rules (`src/nachrichten.ts`, nothing leaves the server). A person checks every guess
    before it is saved. Anyone may enter things for others and add new people this way. Messages are not stored,
    but shared text arrives in the URL, so keep `/uebernehmen` out of access logs like `/einladung/`.

## Tech
Node (runs TypeScript directly, no build step), Hono with server-rendered HTML, built-in SQLite, Docker.

## Data
| Table | Fields | Step |
|---|---|---|
| `person` | name, colour | 1 |
| `session` | token hash, person (one per device) | 1 |
| `termin` | date, time, note, created by, day before it was moved | 2 |
| `serie` | next day to add, time, started by | later |
| `teilnahme` | termin, person (unique pair), yes, maybe or no | 2 |
| `kaffee` | termin, person (unique pair) | 2 |
| `mitbringsel` | termin, person (unique pair), free text for snacks and drinks | later |
| `spiel` | name, players, duration, link, taken out or not | later |
| `vorschlag` | termin, spiel (unique pair), proposed by | 3 |
| `stimme` | vorschlag, person (unique pair), +1 or -1 | 3 |
| `wertung` | termin, spiel, 1 to 10, one row per vote | later |

## Steps
- [x] 1. Skeleton, database, invite link, name entry
- [x] 2. Dates, attendance, coffee
- [x] 3. Game proposals and voting ("Dafür" / "Dagegen", changeable until the evening, sorted by score, both counts shown)
- [x] 4. Design, mobile layout, Docker image, backup script
- [x] 5. Deployment: domain, server, nightly backup (live since 2026-12-29)

## Not in version 1
BoardGameGeek lookup, calendar export.

## Development
Copy `.env.example` to `.env`, set `INVITE_CODE`, then `npm install` and `npm run dev`.
Open `/einladung/<INVITE_CODE>`. Tests: `npm test`, types: `npm run check`.
