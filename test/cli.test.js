import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

function tmpFile(name, content) {
  const dir = mkdtempSync(join(tmpdir(), 'ics-forge-'));
  const path = join(dir, name);
  writeFileSync(path, content, 'utf8');
  return { dir, path };
}

const CSV = [
  'title,start,end,location',
  'Dentist,2026-05-10 09:30,2026-05-10 10:00,Clinic',
  'Founding day,2026-05-01,,',
  '',
].join('\n');

test('CLI build: CSV file -> .ics file on disk', () => {
  const { dir, path } = tmpFile('events.csv', CSV);
  const out = join(dir, 'out.ics');
  const res = run(['build', path, '-o', out]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(existsSync(out));
  const ics = readFileSync(out, 'utf8');
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('SUMMARY:Dentist'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20260501'));
  assert.ok(ics.includes('UID:'));
  assert.ok(ics.includes('DTSTAMP:'));
});

test('CLI build: JSON input to stdout matches CSV build', () => {
  const json = JSON.stringify([
    { title: 'Dentist', start: '2026-05-10 09:30', end: '2026-05-10 10:00', location: 'Clinic' },
    { title: 'Founding day', start: '2026-05-01' },
  ]);
  const { path: jsonPath } = tmpFile('events.json', json);
  const { path: csvPath } = tmpFile('events.csv', CSV);
  const fromJson = run(['build', jsonPath]);
  const fromCsv = run(['build', csvPath]);
  assert.equal(fromJson.status, 0, fromJson.stderr);
  assert.equal(fromCsv.status, 0, fromCsv.stderr);
  // DTSTAMP may differ by a second between the two runs; compare the rest.
  const strip = (s) => s.replace(/DTSTAMP:.*\r\n/g, '');
  assert.equal(strip(fromJson.stdout), strip(fromCsv.stdout));
});

test('CLI build: --tz applies a default time zone', () => {
  const { path } = tmpFile('events.csv', 'title,start\nCall,2026-04-01 12:00\n');
  const res = run(['build', path, '--tz', 'Asia/Tokyo']);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('DTSTART:20260401T030000Z'));
});

test('CLI build: invalid data exits non-zero with a clear error', () => {
  const { path } = tmpFile('bad.csv', 'title,start,end\nBroken,2026-04-01 13:00,2026-04-01 12:00\n');
  const res = run(['build', path]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /end is before start/);
  const { path: path2 } = tmpFile('bad2.csv', 'title,start\nNoStart,\n');
  const res2 = run(['build', path2]);
  assert.equal(res2.status, 1);
  assert.match(res2.stderr, /missing start/);
});

test('CLI list: prints a summary of every event', () => {
  const { dir, path } = tmpFile('events.csv', CSV);
  const out = join(dir, 'out.ics');
  assert.equal(run(['build', path, '-o', out]).status, 0);
  const res = run(['list', out]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Dentist/);
  assert.match(res.stdout, /2026-05-10 09:30/);
  assert.match(res.stdout, /Founding day/);
  assert.match(res.stdout, /all day/);
  assert.match(res.stderr, /2 event\(s\)/);
});

test('CLI: --help prints usage; unknown command fails', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /ics-forge build/);
  const bad = run(['frobnicate']);
  assert.equal(bad.status, 1);
});
