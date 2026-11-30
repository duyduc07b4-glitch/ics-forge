---
name: ics-forge
description: Convert CSV or JSON event lists into standards-compliant iCalendar (.ics) files, fully offline, with RFC 5545 line folding and escaping, stable content-hash UIDs, time-zone conversion to UTC and all-day events, and read .ics files back as plain-language summaries. Use when a spreadsheet or JSON list of events must become a calendar file for Google Calendar, Apple Calendar or Outlook without uploading schedule data to a web converter. Never use it for recurring events, since RRULE data is not expanded and each input row becomes exactly one event.
---

# ics-forge

`ics-forge` converts CSV or JSON event lists into
standards-compliant iCalendar (`.ics`) files — fully
offline, so schedule data never leaves the machine, unlike
web converters that ask for an upload. It also reads `.ics`
files back and prints a one-line summary of every event,
which is handy for checking a generated file before
importing it.

Compliance details that matter in practice: content lines
are folded at 75 *octets* without ever splitting a
multi-byte UTF-8 character, so long Japanese (or emoji)
titles survive intact; commas, semicolons, backslashes and
newlines are escaped exactly as RFC 5545 requires; UIDs are
a hash of the event content, so rebuilding the same list
produces the same UIDs and calendar apps update events
instead of duplicating them; zoned events are converted to
UTC using the platform's IANA database, so no bulky
VTIMEZONE blocks are embedded.

Requires Node.js ≥ 18. Zero dependencies, fully offline.
Not on npm — run it in place from a clone of the repository
(the `npm install -g ics-forge` form in the README only
works once the package is published; from a clone use the
`node src/cli.js` form below).

## When to use

- Turning a spreadsheet of events (CSV) or a JSON list into
  a calendar file importable by Google Calendar, Apple
  Calendar or Outlook.
- Checking a generated `.ics` before importing it, with
  `list`.
- Any conversion where the schedule must not be uploaded
  to a third-party converter.

## When NOT to use

- Recurring events — there is no RRULE support; each input
  row becomes exactly one event.
- Multi-day events whose end is given as a bare date
  rather than a date-time — not supported.
- When embedded VTIMEZONE blocks are required — zoned
  events are converted to UTC instead (every calendar app
  reads them correctly, but the original zone is not kept).

## Commands

Run from the repository clone:

```bash
node src/cli.js build events.csv -o calendar.ics     # CSV or JSON -> .ics file
node src/cli.js build events.json                    # no -o: the .ics goes to stdout
node src/cli.js build events.csv --tz Asia/Tokyo -o calendar.ics
node src/cli.js list calendar.ics                    # summarise an existing .ics
node src/cli.js --help                               # help
```

Input is a CSV with a header row, or JSON (an array of
objects, or `{ "events": [...] }`). Field aliases are
accepted, so existing spreadsheets usually work as-is:

| Field | Aliases | Notes |
| --- | --- | --- |
| `title` | `summary`, `subject`, `event`, `name` | Required |
| `start` | `dtstart`, `begin`, `from` | Required |
| `end` | `dtend`, `to` | Optional; timed events default to 1 hour; for all-day events this is the **last day** (inclusive) |
| `location` | `place`, `where` | |
| `description` | `desc`, `notes`, `details` | |
| `timezone` | `tz`, `time_zone` | IANA name, e.g. `Asia/Tokyo` |
| `reminder` | `alarm` | Minutes before the event: `30`, `30m`, `1h`, `1d` → adds a `VALARM` |
| `allDay` | `all_day` | `true`/`false`; inferred when `start` has no time |

Date formats: `2026-04-01`, `2026/4/1` (Japanese style),
`2026-04-01 09:00`, `2026-04-01T09:00:00`. A date with no
time is an all-day event.

Exit codes, verified below: `0` success; `1` invalid data
(missing title or start, end before start, impossible
dates such as `2026-02-31`) or usage error, with the
reason on stderr. The README does not document exit codes;
these are the observed ones.

## Verified behavior (smoke-tested 30/11/2026, fictional data)

- Building a fictional 3-event CSV exited 0: a team lunch
  at `2026-04-01 12:00` in `Asia/Tokyo` became
  `DTSTART:20260401T030000Z`, its `15` reminder became a
  `VALARM` with `TRIGGER:-PT15M`, and a `1h` reminder on
  another event became `-PT60M`.
- An all-day holiday on `2026-04-29` with no end was
  written as `DTSTART;VALUE=DATE:20260429` with the
  exclusive `DTEND;VALUE=DATE:20260430` the RFC expects.
- A long title was folded at 75 octets with the
  continuation line starting with a space, unsplit.
- `list` on the generated file printed one summary line
  per event (times shown in UTC, all-day events marked)
  and exited 0.
- Rebuilding the same CSV produced identical UIDs —
  rebuilds update events instead of duplicating them.
- A JSON event with a start and time zone but no end got
  the default 1-hour duration (09:00–10:00 Tokyo became
  00:00–01:00 UTC).
- The impossible date `2026-02-31` was rejected with exit
  1 and the message `Invalid start value "2026-02-31": not
  a real calendar date/time`; no file was produced.
- Running with no arguments printed the help text and
  exited 1.
- Library calls verified: `eventsToIcs` generated a file
  and `parseIcs` read it back into summary objects with
  the expected summary and start.

## Library use

```js
import { eventsToIcs, parseCsv, parseIcs } from './src/ics.js';

const ics = eventsToIcs([
  { title: 'Standup', start: '2026-04-01 09:00', timezone: 'Asia/Tokyo' },
]);

const events = parseIcs(ics); // summary objects: uid, summary, start, end, ...
```

## Limitations

Honest list:

- No recurrence: RRULE in source data is not expanded;
  each row is one event.
- No embedded VTIMEZONE blocks — zoned events are
  converted to UTC (DST-aware via the built-in `Intl`).
- Multi-day events whose end is given as a bare date
  (rather than a date-time) are not supported.
