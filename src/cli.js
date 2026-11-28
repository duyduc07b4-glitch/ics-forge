#!/usr/bin/env node
// ics-forge CLI: build .ics from CSV/JSON, list events in an .ics file.
import { readFileSync, writeFileSync } from 'node:fs';
import { eventsToIcs, parseCsv, parseJsonEvents, parseIcs, summarizeEvent } from './ics.js';

const USAGE = `ics-forge — CSV/JSON -> iCalendar (.ics), fully offline

Usage:
  ics-forge build <input.csv|input.json> [-o output.ics] [--tz <IANA zone>]
  ics-forge list  <input.ics>

Commands:
  build   Convert a CSV or JSON event list to a standards-compliant .ics file.
          Writes to stdout when -o is omitted.
          --tz sets a default time zone for events that do not specify one.
  list    Print a one-line summary of every event in an .ics file.

Input columns/fields (aliases accepted):
  title (summary), start, end, location, description, timezone, reminder,
  allDay. Dates: "2026-04-01", "2026/4/1", "2026-04-01 09:00",
  "2026-04-01T09:00:00". A date without a time is an all-day event; for
  all-day events "end" is the last day (inclusive). "reminder" is minutes
  before the event (30, "30m", "1h").
`;

function fail(message) {
  process.stderr.write(`ics-forge: ${message}\n`);
  process.exit(1);
}

function readInput(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    fail(`cannot read ${path}: ${err.message}`);
  }
  return '';
}

function cmdBuild(args) {
  let input = null;
  let output = null;
  let tz = undefined;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-o' || a === '--output') {
      output = args[i + 1];
      i += 1;
    } else if (a === '--tz') {
      tz = args[i + 1];
      i += 1;
    } else if (!a.startsWith('-') && input === null) {
      input = a;
    } else {
      fail(`unknown argument: ${a}`);
    }
  }
  if (!input) fail('build needs an input file (.csv or .json)');
  const text = readInput(input);
  let events;
  try {
    if (/\.json$/i.test(input)) {
      events = parseJsonEvents(text);
    } else if (/\.csv$/i.test(input)) {
      events = parseCsv(text);
    } else {
      // Sniff: JSON starts with [ or {, otherwise treat as CSV.
      events = /^\s*[[{]/.test(text) ? parseJsonEvents(text) : parseCsv(text);
    }
  } catch (err) {
    fail(err.message);
  }
  let ics;
  try {
    ics = eventsToIcs(events, { defaultTimezone: tz });
  } catch (err) {
    fail(err.message);
  }
  if (output) {
    writeFileSync(output, ics, 'utf8');
    process.stderr.write(`ics-forge: wrote ${output}\n`);
  } else {
    process.stdout.write(ics);
  }
}

function cmdList(args) {
  const input = args.find((a) => !a.startsWith('-'));
  if (!input) fail('list needs an input .ics file');
  const text = readInput(input);
  const events = parseIcs(text);
  if (events.length === 0) {
    process.stdout.write('No events found.\n');
    return;
  }
  for (const ev of events) process.stdout.write(`${summarizeEvent(ev)}\n`);
  process.stderr.write(`ics-forge: ${events.length} event(s)\n`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'build') cmdBuild(rest);
else if (command === 'list') cmdList(rest);
else if (command === '--help' || command === '-h' || command === 'help' || command === undefined) {
  process.stdout.write(USAGE);
  if (command === undefined) process.exit(1);
} else {
  fail(`unknown command: ${command} (try --help)`);
}
