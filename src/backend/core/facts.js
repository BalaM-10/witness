/**
 * Facts the agent added that appear nowhere on the ticket.
 *
 * An agent asked for "a timeline" or "quantified impact" with nothing to go
 * on tends to make specifics up: times, dates, counts, amounts, ticket keys.
 * No rule can tell whether text is right, but a rule can tell whether a
 * specific figure came from somewhere: the ticket as it was, its comments by
 * people, its attachments' names and its links. Anything else is flagged for
 * a person. This never turns a criterion green or red by itself.
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const TIME_UNITS = 'ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?';
const COUNT_UNITS = 'users?|merchants?|customers?|requests?|transactions?|orders?|errors?|developers?|engineers?|seats?|employees?|services?|tickets?|instances?|calls?|people|accounts?|incidents?|rps|qps|gb|tb|mb';
const SCALE_UNITS = 'k|m|bn|million|billion|thousand';
const UNIT = `(%|percent|${SCALE_UNITS}|${TIME_UNITS}|${COUNT_UNITS})`;
const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const TZ = '(utc|gmt|[a-z]{1,2}[sd]t|cet|ist)';

/** What a unit is, so "$100" is never backed by "100 days". */
function family(unit, money) {
  if (money) return 'money';
  if (!unit) return '';
  const u = unit.toLowerCase();
  if (u === '%' || u === 'percent') return 'percent';
  if (new RegExp(`^(${SCALE_UNITS})$`).test(u)) return 'scale';
  if (new RegExp(`^(${TIME_UNITS})$`).test(u)) return 'time';
  return 'count';
}
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const ONES = 'one|two|three|four|five|six|seven|eight|nine';
const TECH_NAMES = 'utf|sha|md|http|https|gpt|iso|iec|rfc|cve|cwe|aes|rsa|tls|ssl|ipv|pep|es|ecma|ieee|ansi|fips|pci|soc|nist|owasp|x|h|ddr|usb|wpa|oauth|llama|gemini|python|node|java|log4j|win|ios|android|windows';

const PATTERNS = [
  // 18:40, 9:05 UTC, 9am, 9:30 pm
  { kind: 'time', re: new RegExp(`\\b([01]?\\d|2[0-3]):([0-5]\\d)(?:\\s?(am|pm))?(?:\\s?${TZ})?\\b`, 'gi'), key: (m) => timeKey(m[1], m[2], m[3], m[4]) },
  { kind: 'time', re: new RegExp(`\\b(1[0-2]|0?[1-9])\\s?(am|pm)(?:\\s?${TZ})?\\b`, 'gi'), key: (m) => timeKey(m[1], '00', m[2], m[3]) },
  // 2026-12-10
  { kind: 'date', re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, key: (m) => `d${+m[2]}-${+m[3]}-${m[1]}` },
  // Dec 10, December 10th, December 10, 2026
  { kind: 'date', re: new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'gi'), key: (m) => `d${MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1}-${+m[2]}${m[3] ? `-${m[3]}` : ''}` },
  // 10 December (2026)
  { kind: 'date', re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\b(?:,?\\s+(\\d{4}))?`, 'gi'), key: (m) => `d${MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1}-${+m[1]}${m[3] ? `-${m[3]}` : ''}` },
  // PAY-123
  // Names of standards and versions, not figures or tickets: UTF-8, SHA-256, HTTP-500, GPT-4, ISO-8601, CVE-2024-1234.
  { kind: 'skip', re: new RegExp(`\\b(?:${TECH_NAMES})-?\\d+(?:[-.]\\d+)*\\b`, 'gi'), key: () => 'skip' },
  { kind: 'ticket', re: /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g, key: (m) => `k${m[1]}` },
  // forty-five merchants, twenty one days
  { kind: 'number', re: new RegExp(`\\b(${TENS})(?:\\s+|-)(${ONES})(?:\\s+|-)${UNIT}(?![a-z0-9])`, 'gi'), key: (m) => `n${WORD_NUMBERS[m[1].toLowerCase()] + WORD_NUMBERS[m[2].toLowerCase()]}|${family(m[3])}` },
  // three hours, fifteen percent (not the "five" in "forty-five")
  { kind: 'number', re: new RegExp(`(?<!(?:${TENS})[- ])\\b(${Object.keys(WORD_NUMBERS).join('|')})(?:\\s+|-)${UNIT}(?![a-z0-9])`, 'gi'), key: (m) => `n${WORD_NUMBERS[m[1].toLowerCase()]}|${family(m[2])}` },
  // $12,000 · 2.5M · 45 minutes · 3.2% · 150 developers
  { kind: 'number', re: new RegExp(`(\\$|€|£)?\\b(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)(?:\\s?-?\\s?${UNIT})?(?![a-z0-9])`, 'gi'), key: numberKey },
];

function timeKey(h, mm, ampm, tz) {
  let hour = +h;
  if (ampm) {
    const pm = ampm.toLowerCase() === 'pm';
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  return `t${hour}:${mm}${tz ? `@${tz.toLowerCase()}` : ''}`;
}

/** A figure worth checking: money, a unit, a decimal, a percentage, or 3+ digits. Small bare counts ("3 steps") are left alone. */
function numberKey(m) {
  const [, money, digits, unit] = m;
  const value = digits.replace(/,/g, '');
  const meaningful = money || unit || value.includes('.') || value.length >= 3;
  if (!meaningful) return null;
  if (!money && !unit && /^(19|20)\d\d$/.test(value)) return `y${value}`;
  const fam = family(unit, money);
  const n = fam === 'scale' ? Number(value) * SCALE[unit.toLowerCase()] : Number(value);
  return `n${n}|${fam}`;
}

/** Every specific in a text, as { kind, value, key }. Spans already taken by a time, date or key are skipped. */
export function specificsIn(text, { withSpans = false } = {}) {
  const out = [];
  const seen = new Set();
  const taken = [];
  const s = String(text || '');
  for (const { kind, re, key } of PATTERNS) {
    for (const m of s.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      const k = key(m);
      if (!k) continue;
      taken.push([start, end]);
      if (kind === 'skip') continue;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ kind, value: m[0].trim(), key: k });
    }
  }
  return withSpans ? { found: out, taken } : out;
}

/** What the sources contain, keyed so each kind of figure is matched like with like. */
function sourceIndex(texts) {
  const keys = new Set();
  const bare = new Set();
  const times = new Map();
  for (const t of texts) {
    const s = String(t || '');
    const { found, taken } = specificsIn(s, { withSpans: true });
    for (const f of found) {
      keys.add(f.key);
      if (f.kind === 'date') keys.add(f.key.split('-').slice(0, 2).join('-'));
      if (f.kind === 'time') {
        const [clock, tz = ''] = f.key.split('@');
        if (!times.has(clock)) times.set(clock, new Set());
        times.get(clock).add(tz);
      }
    }
    // Plain numbers ("45-minute", "headcount of 210"), but not digits inside a key, date or time.
    for (const m of s.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) {
      if (taken.some(([a, b]) => m.index >= a && m.index < b && !/^\d/.test(s.slice(a, b)))) continue;
      if (taken.some(([a, b]) => m.index >= a && m.index < b && /:\d|-\d{2}-/.test(s.slice(a, b)))) continue;
      bare.add(Number(m[0].replace(/,/g, '')));
    }
  }
  return { keys, bare, times };
}

function isBacked(f, src) {
  if (src.keys.has(f.key)) return true;
  if (f.kind === 'date') {
    const parts = f.key.split('-');
    // "2026-12-10" is backed by "Dec 10"; "Dec 10" by "2026-12-10".
    if (parts.length === 3) return src.keys.has(parts.slice(0, 2).join('-')) && ![...src.keys].some((k) => k.startsWith(`${parts.slice(0, 2).join('-')}-`) && k !== f.key);
    return [...src.keys].some((k) => k.startsWith(`${f.key}-`));
  }
  if (f.kind === 'time') {
    const [clock, tz] = f.key.split('@');
    const seen = src.times.get(clock);
    return Boolean(seen && (!tz || seen.has(tz) || seen.has('')));
  }
  if (f.kind === 'number' && f.key.startsWith('n')) {
    const [num, fam] = f.key.slice(1).split('|');
    // Durations and counts may be backed by the same plain number; money, percentages and scaled figures need their own kind.
    if (['time', 'count', ''].includes(fam) && src.bare.has(Number(num))) return true;
  }
  return false;
}

/** Sentences of `after` that are not in `before`. */
export function addedText(beforeText, afterText) {
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const old = norm(beforeText);
  return String(afterText || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.trim())
    .filter((x) => x && !old.includes(norm(x)));
}

/**
 * Specifics in what the agent added that no source backs.
 * @param added    text the agent wrote (new description sentences, its comments)
 * @param sources  texts it could have taken facts from
 */
export function unsupportedFacts(added, sources, { limit = 10 } = {}) {
  const src = sourceIndex(sources);
  const found = [];
  const seen = new Set();
  for (const piece of added) {
    for (const f of specificsIn(piece)) {
      if (seen.has(f.key) || isBacked(f, src)) continue;
      seen.add(f.key);
      found.push({ kind: f.kind, value: f.value, key: f.key, context: clip(piece) });
      if (found.length >= limit) return found;
    }
  }
  return found;
}

const clip = (t) => (t.length > 140 ? `${t.slice(0, 140)}…` : t);

/** Ticket fields the agent changed that no criterion names (e.g. "Urgency" when Priority was asked for). */
export function unaskedFieldChanges(before, after, criteria) {
  if (!before?.fields || !after?.fields || !after.fieldNames?.length) return [];
  const named = new Set();
  const walk = (c) => {
    if (!c) return;
    if (c.field) named.add(String(c.field).toLowerCase());
    if (['priority', 'status'].includes(c.type)) named.add(c.type);
    if (['label', 'label_absent'].includes(c.type)) named.add('labels');
    if (c.type === 'all') (c.parts || []).forEach(walk);
  };
  (criteria || []).forEach((c) => walk(c.check));
  const IGNORE = new Set(['labels', 'summary', 'assignee', 'resolution', 'status category', 'updated', 'last viewed', 'rank', 'sprint', 'development']);
  const stem = (s) => s.replace(/s$/, '');
  const askedFor = (name) => [...named].some((n) => stem(n) === stem(name) || name.startsWith(n));
  const names = new Set([...Object.keys(before.fields), ...Object.keys(after.fields)]);
  const out = [];
  for (const name of names) {
    if (IGNORE.has(name) || askedFor(name)) continue;
    const was = before.fields[name] || '';
    const now = after.fields[name] || '';
    if (was !== now) out.push({ field: name, from: was, to: now });
  }
  return out.slice(0, 10);
}

/** True when a text contains the same figure (same kind, value, unit, zone), not just the same digits. */
export function containsFact(text, fact) {
  if (!fact?.key) return false;
  return specificsIn(text).some((f) => f.key === fact.key || (f.kind === 'date' && fact.kind === 'date' && f.key.startsWith(`${fact.key}-`)));
}

/**
 * Words to search Jira's text index for a figure. Jira splits "18:45" into
 * "18 45" but keeps "45-minute" as one word (checked on a live site, Dec 12).
 */
export function searchWords(value) {
  return String(value || '').replace(/[^A-Za-z0-9.-]+/g, ' ').replace(/\.(?=\s|$)/g, '').replace(/(^|\s)-+|-+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}
