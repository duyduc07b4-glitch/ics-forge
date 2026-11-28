// ics-forge — CSV/JSON event lists -> RFC 5545 iCalendar (.ics), and back.
// Zero dependencies, fully offline. Node >= 18.

import { createHash } from 'node:crypto';

export const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;

// ---------------------------------------------------------------------------
// Text escaping (RFC 5545 section 3.3.11)
// ---------------------------------------------------------------------------

export function escapeText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

export function unescapeText(value) {
  return String(value).replace(/\\(\\|;|,|n|N)/g, (_m, c) =>
    c === 'n' || c === 'N' ? '\n' : c,
  );
}

// ---------------------------------------------------------------------------
// Line folding (RFC 5545 section 3.1): no physical line may exceed 75 octets,
// and a fold must never split a multi-byte UTF-8 character.
// ---------------------------------------------------------------------------

export function foldLine(line) {
  if (Buffer.byteLength(line, 'utf8') <= MAX_LINE_OCTETS) return line;
  const parts = [];
  let current = '';
  let currentOctets = 0;
  let budget = MAX_LINE_OCTETS;
  // for..of iterates by code point, so a multi-byte character is never split.
  for (const ch of line) {
    const octets = Buffer.byteLength(ch, 'utf8');
    if (currentOctets + octets > budget) {
      parts.push(current);
      current = '';
      currentOctets = 0;
      budget = MAX_LINE_OCTETS - 1; // continuation lines spend 1 octet on the leading space
    }
    current += ch;
    currentOctets += octets;
  }
  if (current !== '') parts.push(current);
  return parts.join(CRLF + ' ');
}

export function unfoldText(text) {
  return String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
}

// ---------------------------------------------------------------------------
// Date/time helpers
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');

export function formatUtc(date) {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export function formatFloating(parts) {
  return (
    `${parts.year}${pad(parts.month)}${pad(parts.day)}` +
    `T${pad(parts.hour)}${pad(parts.minute)}${pad(parts.second)}`
  );
}

export function formatDateOnly(parts) {
  return `${parts.year}${pad(parts.month)}${pad(parts.day)}`;
}

// Accepts "2026-04-01", "2026/4/1", "2026-04-01 09:00", "2026-04-01T09:00:00".
const DATETIME_RE =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

export function parseDateTime(value, field = 'start') {
  const text = String(value ?? '').trim();
  const m = DATETIME_RE.exec(text);
  if (!m) {
    throw new Error(
      `Invalid ${field} value ${JSON.stringify(value)}: expected "YYYY-MM-DD", ` +
        '"YYYY/MM/DD", "YYYY-MM-DD HH:MM" or "YYYY-MM-DDTHH:MM:SS"',
    );
  }
  const parts = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: m[4] === undefined ? 0 : Number(m[4]),
    minute: m[5] === undefined ? 0 : Number(m[5]),
    second: m[6] === undefined ? 0 : Number(m[6]),
  };
  const allDay = m[4] === undefined;
  // Reject impossible dates such as 2026-02-31 (Date.UTC would roll over).
  const probe = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second),
  );
  if (
    probe.getUTCFullYear() !== parts.year ||
    probe.getUTCMonth() !== parts.month - 1 ||
    probe.getUTCDate() !== parts.day ||
    probe.getUTCHours() !== parts.hour ||
    probe.getUTCMinutes() !== parts.minute
  ) {
    throw new Error(`Invalid ${field} value ${JSON.stringify(value)}: not a real calendar date/time`);
  }
  return { parts, allDay };
}

function partsToUtcMs(parts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

function addDays(parts, days) {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: 0,
    minute: 0,
    second: 0,
  };
}

// Offset (ms) of an IANA time zone at a given UTC instant, via Intl (built in).
function tzOffsetMs(timeZone, utcDate) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const fields = {};
  for (const part of dtf.formatToParts(utcDate)) fields[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(fields.year),
    Number(fields.month) - 1,
    Number(fields.day),
    Number(fields.hour) % 24,
    Number(fields.minute),
    Number(fields.second),
  );
  return asUtc - Math.floor(utcDate.getTime() / 1000) * 1000;
}

// Convert a wall-clock time in an IANA zone to the corresponding UTC Date.
export function zonedTimeToUtc(parts, timeZone) {
  const guess = partsToUtcMs(parts);
  let utc = guess - tzOffsetMs(timeZone, new Date(guess));
  // Re-check once at the refined instant (handles DST boundaries).
  const refined = guess - tzOffsetMs(timeZone, new Date(utc));
  if (refined !== utc) utc = refined;
  return new Date(utc);
}

// ---------------------------------------------------------------------------
// Event normalisation + validation
// ---------------------------------------------------------------------------

const pick = (obj, names) => {
  for (const name of names) {
    if (obj[name] !== undefined && obj[name] !== null && String(obj[name]).trim() !== '') {
      return obj[name];
    }
  }
  return undefined;
};

function parseReminderMinutes(value) {
  if (value === undefined) return undefined;
  const text = String(value).trim().toLowerCase();
  const m = /^(\d+)\s*(m|min|h|hour|hours|d|day|days)?$/.exec(text);
  if (!m) throw new Error(`Invalid reminder value ${JSON.stringify(value)}: use minutes, e.g. 30, "30m", "1h"`);
  const n = Number(m[1]);
  const unit = m[2] ?? 'm';
  if (unit === 'h' || unit === 'hour' || unit === 'hours') return n * 60;
  if (unit === 'd' || unit === 'day' || unit === 'days') return n * 60 * 24;
  return n;
}

// Normalise one raw event object (from CSV or JSON) into a validated,
// render-ready shape. Throws Error with a precise message on bad data.
export function normalizeEvent(raw, index = 0) {
  const label = `Event #${index + 1}`;
  if (raw === null || typeof raw !== 'object') {
    throw new Error(`${label}: event must be an object`);
  }
  const title = pick(raw, ['title', 'summary', 'subject', 'event', 'name']);
  if (title === undefined) throw new Error(`${label}: missing title`);
  const startRaw = pick(raw, ['start', 'dtstart', 'begin', 'from']);
  if (startRaw === undefined) throw new Error(`${label} (${title}): missing start`);

  const start = parseDateTime(startRaw, 'start');
  const endRaw = pick(raw, ['end', 'dtend', 'to']);
  const end = endRaw === undefined ? undefined : parseDateTime(endRaw, 'end');

  const explicitAllDay = pick(raw, ['allDay', 'all_day', 'allday']);
  const allDay =
    explicitAllDay !== undefined
      ? /^(true|1|yes)$/i.test(String(explicitAllDay).trim())
      : start.allDay;

  const timezone =
    pick(raw, ['timezone', 'tz', 'time_zone', 'timeZone']) ?? undefined;

  // Work out the effective start/end instants and validate ordering.
  let startParts = start.parts;
  let endParts;
  if (allDay) {
    // For DATE values the given end is the *last day* (inclusive); DTEND in
    // iCalendar is exclusive, so the rendered end is one day later.
    const lastDay = end ? end.parts : startParts;
    if (partsToUtcMs(lastDay) < partsToUtcMs(startParts)) {
      throw new Error(`${label} (${title}): end is before start`);
    }
    endParts = addDays(lastDay, 1);
  } else {
    if (end && end.allDay) {
      throw new Error(`${label} (${title}): end must include a time for a timed event`);
    }
    endParts = end ? end.parts : null;
    if (endParts === null) {
      const d = new Date(partsToUtcMs(startParts) + 60 * 60 * 1000);
      endParts = {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
      };
    }
    if (partsToUtcMs(endParts) <= partsToUtcMs(startParts)) {
      throw new Error(`${label} (${title}): end is before start`);
    }
  }

  return {
    title: String(title),
    location: String(pick(raw, ['location', 'place', 'where']) ?? ''),
    description: String(pick(raw, ['description', 'desc', 'notes', 'details']) ?? ''),
    timezone,
    allDay,
    startParts,
    endParts,
    reminderMinutes: parseReminderMinutes(pick(raw, ['reminder', 'alarm'])),
  };
}

// Render the DTSTART/DTEND property lines for a normalised event.
function renderStartEnd(ev) {
  if (ev.allDay) {
    return [
      `DTSTART;VALUE=DATE:${formatDateOnly(ev.startParts)}`,
      `DTEND;VALUE=DATE:${formatDateOnly(ev.endParts)}`,
    ];
  }
  if (ev.timezone) {
    return [
      `DTSTART:${formatUtc(zonedTimeToUtc(ev.startParts, ev.timezone))}`,
      `DTEND:${formatUtc(zonedTimeToUtc(ev.endParts, ev.timezone))}`,
    ];
  }
  return [
    `DTSTART:${formatFloating(ev.startParts)}`,
    `DTEND:${formatFloating(ev.endParts)}`,
  ];
}

// Stable UID: same event content always yields the same UID, across runs.
export function stableUid(ev, startEndLines) {
  const hash = createHash('sha256')
    .update([ev.title, ...startEndLines, ev.location, ev.description].join('\n'))
    .digest('hex');
  return `${hash.slice(0, 32)}@ics-forge`;
}

export function eventToLines(ev, dtstamp) {
  const startEnd = renderStartEnd(ev);
  const lines = [
    'BEGIN:VEVENT',
    `UID:${stableUid(ev, startEnd)}`,
    `DTSTAMP:${dtstamp}`,
    ...startEnd,
    `SUMMARY:${escapeText(ev.title)}`,
  ];
  if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
  if (ev.reminderMinutes !== undefined) {
    lines.push(
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(ev.title)}`,
      `TRIGGER:-PT${ev.reminderMinutes}M`,
      'END:VALARM',
    );
  }
  lines.push('END:VEVENT');
  return lines;
}

// Convert an array of raw event objects to a complete .ics document string.
// options: { now?: Date, prodid?: string, defaultTimezone?: string }
export function eventsToIcs(rawEvents, options = {}) {
  if (!Array.isArray(rawEvents)) throw new Error('Events input must be an array');
  if (rawEvents.length === 0) throw new Error('No events to convert');
  const now = options.now ?? new Date();
  const dtstamp = formatUtc(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${options.prodid ?? '-//Nguyen Duy Duc//ics-forge 0.1.0//EN'}`,
    'CALSCALE:GREGORIAN',
  ];
  rawEvents.forEach((raw, i) => {
    const withTz =
      options.defaultTimezone && raw && typeof raw === 'object' && !pick(raw, ['timezone', 'tz'])
        ? { ...raw, timezone: options.defaultTimezone }
        : raw;
    lines.push(...eventToLines(normalizeEvent(withTz, i), dtstamp));
  });
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

// ---------------------------------------------------------------------------
// CSV input (zero-dependency parser: quotes, embedded commas/newlines, CRLF)
// ---------------------------------------------------------------------------

export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      pushField();
      i += 1;
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1;
      pushRow();
      i += 1;
    } else if (ch === '\n') {
      pushRow();
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field !== '' || row.length > 0) pushRow();
  const data = rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  if (data.length < 1) throw new Error('CSV input is empty');
  const headers = data[0].map((h) => String(h).trim());
  return data.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? '';
    });
    return obj;
  });
}

export function parseJsonEvents(text) {
  const data = JSON.parse(text);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.events)) return data.events;
  throw new Error('JSON input must be an array of events or an object with an "events" array');
}

// ---------------------------------------------------------------------------
// .ics parsing (summary direction)
// ---------------------------------------------------------------------------

function parseProperty(line) {
  const colon = line.indexOf(':');
  if (colon === -1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const [name, ...paramParts] = head.split(';');
  const params = {};
  for (const p of paramParts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
  }
  return { name: name.toUpperCase(), params, value };
}

export function parseIcs(text) {
  const lines = unfoldText(text).split(/\r\n|\n/);
  const events = [];
  let current = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (current) events.push(current);
      current = null;
      continue;
    }
    if (!current) continue;
    const prop = parseProperty(line);
    if (!prop) continue;
    switch (prop.name) {
      case 'UID':
        current.uid = prop.value;
        break;
      case 'SUMMARY':
        current.summary = unescapeText(prop.value);
        break;
      case 'LOCATION':
        current.location = unescapeText(prop.value);
        break;
      case 'DESCRIPTION':
        current.description = unescapeText(prop.value);
        break;
      case 'DTSTART':
        current.start = prop.value;
        current.startType = prop.params.VALUE === 'DATE' ? 'date' : 'datetime';
        if (prop.params.TZID) current.timezone = prop.params.TZID;
        break;
      case 'DTEND':
        current.end = prop.value;
        current.endType = prop.params.VALUE === 'DATE' ? 'date' : 'datetime';
        break;
      case 'DTSTAMP':
        current.dtstamp = prop.value;
        break;
      default:
        break;
    }
  }
  return events;
}

// Human-readable one-line summary of a parsed event (for the `list` command).
export function summarizeEvent(ev) {
  const fmt = (value, type) => {
    if (!value) return '?';
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
    if (!m) return value;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    if (type === 'date' || m[4] === undefined) return `${date} (all day)`;
    return `${date} ${m[4]}:${m[5]}${m[7] ? ' UTC' : ''}`;
  };
  const where = ev.location ? ` @ ${ev.location}` : '';
  return `${fmt(ev.start, ev.startType)} -> ${fmt(ev.end, ev.endType)}  ${ev.summary ?? '(no title)'}${where}`;
}
