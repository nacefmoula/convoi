# Convoi

Software for running a trucking company: the office plans transports, follows trucks, invoices and tracks costs, and drivers use an Android app on the road.

I built it for a real company. This public version has no company name, logo or address, and every person, client and amount in it is made up. The interface is in French.

![List of transports, with the driver, the goods and the status of each one](docs/images/missions.png)

| Invoices | Estimated result |
|---|---|
| ![Invoices with their due date and payment status](docs/images/invoices.png) | ![Revenue, estimated costs and result for the month](docs/images/result.png) |

## What it does

- **Transports**: planning, assignment of a driver, a truck and a trailer, grouped loads, live map.
- **Drivers**: licences and medical visits with expiry alerts, leave, expenses, private notes.
- **On the road**: start of duty, vehicle inspection with photos, scanned delivery notes, breakdowns, emergency call.
- **Money**: quotes, invoices, credit notes, payments, reminders, cost per trip and estimated monthly result.

## Choices worth a look

- **Drivers are followed only while on duty**, from the phone that started it. Positions are deleted after 60 days.
- **An emergency call is never lost.** The app keeps it and retries until the office has really received it.
- **Nothing is counted twice.** Each important request carries an identifier, so a retry after a network cut creates no duplicate.
- **Invoices cannot be edited once issued.** Numbers follow each other without a gap, and corrections go through a credit note.
- **Rights are checked by the API** on every route, for six roles, and each change is written to an audit log.
- **Updates can be undone.** The database is backed up first, and the previous version comes back if the new one does not start.

The reasons behind these choices are in [docs/DECISIONS.md](docs/DECISIONS.md) (in French).

## Parts

| Folder | Role | Built with |
|---|---|---|
| `server` | API and database, the only source of truth | NestJS, Prisma, PostgreSQL |
| `backoffice` | Website for the office | React, Vite, Ant Design |
| `mobile` | App for drivers | Flutter |
| `deploiement` | Production: HTTPS, backups, updates | Docker, Caddy, restic |

## Try it

You need Docker, Node.js 20 or later, and a Linux or macOS terminal.

```bash
./demarrer.sh
```

Then open http://localhost:5173 and sign in as `admin@convoi.example` with `Demo1234!`. The other accounts are listed in [GUIDE_DE_TEST.md](GUIDE_DE_TEST.md).

Tests for the API, with throwaway databases in Docker:

```bash
./outils/tests-api.sh
```

## Rights

Shown for reading. No licence is granted to reuse the code.
