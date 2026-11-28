# ics-forge

Convert CSV or JSON event lists into standards-compliant iCalendar (`.ics`)
files — **fully offline, zero dependencies**. Your schedule data never leaves
your machine, unlike web converters that ask you to upload it to a third-party
server.

Also reads `.ics` files back and prints a plain-language summary of every
event, which is handy for checking a generated file before importing it.

## Install

```sh
npm install -g ics-forge   # or run in place: node src/cli.js ...
```

Requires Node.js >= 18. No dependencies.

## Usage

```sh
# CSV or JSON -> calendar.ics
ics-forge build events.csv -o calendar.ics

# Print the .ics to stdout instead
ics-forge build events.json

# Give floating events a default time zone
ics-forge build events.csv --tz Asia/Tokyo -o calendar.ics

# Summarise an existing .ics file
ics-forge list calendar.ics
```

Import the resulting `.ics` into Google Calendar, Apple Calendar, Outlook or
any RFC 5545 client.

## Input format

CSV with a header row, or JSON (an array of objects, or `{ "events": [...] }`).
Field aliases are accepted, so existing spreadsheets usually work as-is.

| Field | Aliases | Notes |
| --- | --- | --- |
| `title` | `summary`, `subject`, `event`, `name` | Required |
| `start` | `dtstart`, `begin`, `from` | Required, see date formats below |
| `end` | `dtend`, `to` | Optional. Timed events default to 1 hour; for all-day events this is the **last day** (inclusive) |
| `location` | `place`, `where` | |
| `description` | `desc`, `notes`, `details` | |
| `timezone` | `tz`, `time_zone` | IANA name, e.g. `Asia/Tokyo`, `America/New_York` |
| `reminder` | `alarm` | Minutes before the event: `30`, `30m`, `1h`, `1d` → adds a `VALARM` |
| `allDay` | `all_day` | `true`/`false`; inferred automatically when `start` has no time |

Date formats: `2026-04-01`, `2026/4/1` (Japanese style), `2026-04-01 09:00`,
`2026-04-01T09:00:00`. A date with no time is an all-day event.

Example CSV:

```csv
title,start,end,location,description,timezone,reminder
Team lunch,2026-04-01 12:00,2026-04-01 13:00,Cafeteria,Monthly sync,Asia/Tokyo,15
Company holiday,2026-04-29,,,Golden Week,,
```

## What "standards-compliant" means here

- **RFC 5545 line folding** — content lines are folded at 75 *octets*, and the
  fold never splits a multi-byte UTF-8 character, so long Japanese (or emoji)
  titles survive intact.
- **Correct escaping** — commas, semicolons, backslashes and newlines in text
  fields are escaped exactly as the RFC requires.
- **Stable UIDs** — the UID is a hash of the event content, so rebuilding the
  same list produces the same UIDs and calendar apps update events instead of
  duplicating them.
- **DTSTAMP** on every event, CRLF line endings everywhere.
- **Time zones** — events with a `timezone` are converted to UTC (`...Z`)
  using the platform's IANA database, so they display at the right local time
  in every calendar app, with no bulky `VTIMEZONE` blocks.
- **All-day events** use `VALUE=DATE` with the exclusive end date the RFC
  expects (you give the inclusive last day; the conversion is done for you).

Invalid data is rejected with a precise message instead of producing a broken
file: missing title or start, an end before the start, impossible dates such
as `2026-02-31`, or malformed values.

## Library API

```js
import { eventsToIcs, parseCsv, parseIcs } from 'ics-forge';

const ics = eventsToIcs([
  { title: 'Standup', start: '2026-04-01 09:00', timezone: 'Asia/Tokyo' },
]);

const events = parseIcs(ics); // summary objects: uid, summary, start, end, ...
```

## Development

```sh
npm test   # node:test suite, no dependencies
```

## Limitations

- No recurrence: RRULE in source data is not expanded; each row is one event.
- No embedded VTIMEZONE blocks — zoned events are converted to UTC (DST-aware
  via the built-in `Intl`), which every calendar app reads correctly.
- Multi-day events whose end is given as a bare date (rather than a date-time)
  are not supported.

## License

MIT © 2026 Nguyen Duy Duc
