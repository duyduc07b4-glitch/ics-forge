import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eventsToIcs,
  parseCsv,
  parseJsonEvents,
  parseIcs,
  escapeText,
  unescapeText,
  foldLine,
  unfoldText,
} from '../src/ics.js';

const NOW = new Date(Date.UTC(2026, 0, 15, 0, 0, 0)); // fixed DTSTAMP: 20260115T000000Z

const SAMPLE_CSV = [
  'title,start,end,location,description,timezone',
  'Team lunch,2026-04-01 12:00,2026-04-01 13:00,Cafeteria,Monthly sync,Asia/Tokyo',
  '',
].join('\n');

const SAMPLE_JSON = JSON.stringify([
  {
    title: 'Team lunch',
    start: '2026-04-01 12:00',
    end: '2026-04-01 13:00',
    location: 'Cafeteria',
    description: 'Monthly sync',
    timezone: 'Asia/Tokyo',
  },
]);

test('CSV and JSON inputs produce identical .ics output', () => {
  const fromCsv = eventsToIcs(parseCsv(SAMPLE_CSV), { now: NOW });
  const fromJson = eventsToIcs(parseJsonEvents(SAMPLE_JSON), { now: NOW });
  assert.equal(fromCsv, fromJson);
  assert.ok(fromCsv.includes('BEGIN:VCALENDAR'));
  assert.ok(fromCsv.includes('SUMMARY:Team lunch'));
  assert.ok(fromCsv.includes('DTSTAMP:20260115T000000Z'));
});

test('output uses CRLF line endings throughout', () => {
  const ics = eventsToIcs(parseJsonEvents(SAMPLE_JSON), { now: NOW });
  assert.ok(ics.endsWith('\r\n'));
  const withoutCrlf = ics.replace(/\r\n/g, '');
  assert.ok(!withoutCrlf.includes('\n'), 'found a bare LF');
  assert.ok(!withoutCrlf.includes('\r'), 'found a bare CR');
});

test('time-zoned event is converted to UTC (Asia/Tokyo 12:00 -> 03:00Z)', () => {
  const ics = eventsToIcs(parseJsonEvents(SAMPLE_JSON), { now: NOW });
  assert.ok(ics.includes('DTSTART:20260401T030000Z'));
  assert.ok(ics.includes('DTEND:20260401T040000Z'));
});

test('floating event (no time zone) keeps local wall time without Z', () => {
  const ics = eventsToIcs([{ title: 'Dentist', start: '2026-05-10 09:30' }], { now: NOW });
  assert.ok(ics.includes('DTSTART:20260510T093000'));
  assert.ok(!ics.includes('DTSTART:20260510T093000Z'));
  // Missing end defaults to +1 hour.
  assert.ok(ics.includes('DTEND:20260510T103000'));
});

test('line folding: long Japanese title folds at <=75 octets without breaking UTF-8', () => {
  const title =
    '来週の月曜日に開催される全社キックオフ会議の準備ミーティング（持ち物と資料の確認を含む）';
  const ics = eventsToIcs([{ title, start: '2026-04-06 10:00' }], { now: NOW });
  const physical = ics.split('\r\n');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const line of physical) {
    const bytes = Buffer.from(line, 'utf8');
    assert.ok(bytes.length <= 75, `line too long (${bytes.length} octets): ${line}`);
    // A split multi-byte character would make the line fail strict decoding
    // after a byte-level round trip or show a replacement character.
    assert.equal(decoder.decode(bytes), line);
    assert.ok(!line.includes('\uFFFD'), 'replacement character found — a character was split');
  }
  // The SUMMARY was actually folded (more than one physical line) ...
  const summaryStart = physical.findIndex((l) => l.startsWith('SUMMARY:'));
  assert.ok(physical[summaryStart + 1].startsWith(' '), 'expected a folded continuation line');
  // ... and unfolding restores the exact original title.
  const events = parseIcs(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, title);
});

test('foldLine never splits a multi-byte character at the boundary', () => {
  // 24 ASCII chars + many 3-byte chars: the 75-octet cut lands mid-character
  // for a naive byte slice.
  const line = 'X'.repeat(24) + 'あ'.repeat(40);
  const folded = foldLine(line);
  const physical = folded.split('\r\n');
  assert.ok(physical.length >= 2);
  for (const p of physical) assert.ok(Buffer.byteLength(p, 'utf8') <= 75);
  assert.equal(unfoldText(folded), line);
});

test('escaping: commas, semicolons, backslashes and newlines follow RFC 5545', () => {
  const description = 'Bring: pens, paper; note\\draft\nSecond line';
  const ics = eventsToIcs(
    [{ title: 'Plan, review; Q1', start: '2026-04-02 09:00', description, location: 'Room A, 3F' }],
    { now: NOW },
  );
  assert.ok(ics.includes('SUMMARY:Plan\\, review\\; Q1'));
  assert.ok(ics.includes('LOCATION:Room A\\, 3F'));
  assert.ok(ics.includes('pens\\, paper\\; note\\\\draft\\nSecond line'));
  // Round trip: parsing restores the exact original strings.
  const [ev] = parseIcs(ics);
  assert.equal(ev.summary, 'Plan, review; Q1');
  assert.equal(ev.location, 'Room A, 3F');
  assert.equal(ev.description, description);
});

test('escapeText/unescapeText are exact inverses', () => {
  const original = 'a,b;c\\d\ne';
  assert.equal(unescapeText(escapeText(original)), original);
});

test('all-day event renders VALUE=DATE with exclusive next-day DTEND', () => {
  const ics = eventsToIcs([{ title: 'Company holiday', start: '2026-04-29' }], { now: NOW });
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20260429'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20260430'));
  const [ev] = parseIcs(ics);
  assert.equal(ev.startType, 'date');
  assert.equal(ev.start, '20260429');
});

test('multi-day all-day event: end date is the inclusive last day', () => {
  const ics = eventsToIcs(
    [{ title: 'Trip', start: '2026-04-29', end: '2026-05-01' }],
    { now: NOW },
  );
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20260429'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20260502'));
});

test('Japanese-style date format (2026/4/1) is accepted', () => {
  const ics = eventsToIcs([{ title: '入学式', start: '2026/4/1 10:00' }], { now: NOW });
  assert.ok(ics.includes('DTSTART:20260401T100000'));
});

test('UID is stable: identical input yields identical UID across runs', () => {
  const a = eventsToIcs(parseJsonEvents(SAMPLE_JSON), { now: NOW });
  const later = new Date(Date.UTC(2027, 5, 1));
  const b = eventsToIcs(parseJsonEvents(SAMPLE_JSON), { now: later });
  const uidOf = (ics) => /UID:(\S+)/.exec(ics)[1];
  assert.equal(uidOf(a), uidOf(b));
  assert.ok(uidOf(a).endsWith('@ics-forge'));
  // Different content -> different UID.
  const c = eventsToIcs([{ title: 'Other', start: '2026-04-01 12:00' }], { now: NOW });
  assert.notEqual(uidOf(a), uidOf(c));
});

test('reminder column produces a VALARM with -PT trigger', () => {
  const ics = eventsToIcs(
    [{ title: 'Standup', start: '2026-04-01 09:00', reminder: '15' }],
    { now: NOW },
  );
  assert.ok(ics.includes('BEGIN:VALARM'));
  assert.ok(ics.includes('TRIGGER:-PT15M'));
  const ics2 = eventsToIcs(
    [{ title: 'Standup', start: '2026-04-01 09:00', reminder: '1h' }],
    { now: NOW },
  );
  assert.ok(ics2.includes('TRIGGER:-PT60M'));
});

test('invalid data is rejected: missing start', () => {
  assert.throws(() => eventsToIcs([{ title: 'No start' }], { now: NOW }), /missing start/);
  assert.throws(
    () => eventsToIcs([{ title: 'Empty', start: '  ' }], { now: NOW }),
    /missing start/,
  );
});

test('invalid data is rejected: end before start', () => {
  assert.throws(
    () =>
      eventsToIcs(
        [{ title: 'Backwards', start: '2026-04-01 13:00', end: '2026-04-01 12:00' }],
        { now: NOW },
      ),
    /end is before start/,
  );
  assert.throws(
    () => eventsToIcs([{ title: 'Backwards', start: '2026-04-02', end: '2026-04-01' }], { now: NOW }),
    /end is before start/,
  );
});

test('invalid data is rejected: garbage and impossible dates', () => {
  assert.throws(() => eventsToIcs([{ title: 'X', start: 'next Friday' }], { now: NOW }), /Invalid start/);
  assert.throws(() => eventsToIcs([{ title: 'X', start: '2026-02-31' }], { now: NOW }), /Invalid start/);
  assert.throws(() => eventsToIcs([{ title: 'X', start: '2026-04-01 09:00' }, { start: '2026-04-01' }], { now: NOW }), /missing title/);
  assert.throws(() => eventsToIcs([], { now: NOW }), /No events/);
});

test('CSV parser handles quoted fields with commas and newlines', () => {
  const csv = 'title,start,description\n"Meet, greet",2026-04-01 09:00,"line one\nline two"\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Meet, greet');
  assert.equal(rows[0].description, 'line one\nline two');
  const ics = eventsToIcs(rows, { now: NOW });
  assert.ok(ics.includes('SUMMARY:Meet\\, greet'));
});

test('parseIcs lists events back with times and location (round trip)', () => {
  const ics = eventsToIcs(
    [
      { title: 'Alpha', start: '2026-04-01 09:00', end: '2026-04-01 10:00', location: 'HQ' },
      { title: 'Beta', start: '2026-04-03' },
    ],
    { now: NOW },
  );
  const events = parseIcs(ics);
  assert.equal(events.length, 2);
  assert.equal(events[0].summary, 'Alpha');
  assert.equal(events[0].start, '20260401T090000');
  assert.equal(events[0].end, '20260401T100000');
  assert.equal(events[0].location, 'HQ');
  assert.equal(events[1].summary, 'Beta');
  assert.equal(events[1].startType, 'date');
});
