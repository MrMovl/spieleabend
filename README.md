# Spieleabend

A small web app for one group of friends to plan their boardgame nights. The interface is in German.

- Say whether you are coming, order coffee and enter which snacks you bring
- Add single dates or let one repeat every week
- Propose games from a shared collection and vote for or against them
- Rate the games you played: one person taps a number from 1 to 10 for everyone at the table
- Optional push notifications, installable on phones
- Share a date in your group chat, whichever messenger you use, and enter answers from copied chat messages
- No accounts: one invite link for the group, then only a name

It is built for people who trust each other. Anyone with the invite link can join, and can also sign in under a
name that already exists. Keep the link inside your group.

## Development
Needs Node 24 or newer. There is no build step.

```sh
npm install
cp .env.example .env   # then set INVITE_CODE
npm run dev
```

Open `http://localhost:3000/einladung/<INVITE_CODE>`. Tests: `npm test`, types: `npm run check`.
[PLAN.md](PLAN.md) explains the decisions behind it.

## Running it
1. Next to `docker-compose.prod.yml`, create `.env` (mode 600) with `INVITE_CODE` and `BASE_URL`, the exact public
   address. With a wrong `BASE_URL` all forms are rejected. `.env.example` lists the optional settings.
2. `docker compose -f docker-compose.prod.yml up -d --build`. The app listens on `127.0.0.1:4010`.
3. Put a reverse proxy with HTTPS in front of it. Keep `/einladung/` (invite code) and `/uebernehmen` (shared chat
   messages) out of its access log.
4. Back up nightly: `docker compose -f docker-compose.prod.yml exec -T web node src/backup.ts` keeps 14 copies in the
   data volume.

## License
[MIT](LICENSE)
