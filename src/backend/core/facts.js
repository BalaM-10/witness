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
const UNIT = '(%|percent|k|m|bn|million|billion|thousand|ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|users?|merchants?|customers?|requests?|transactions?|orders?|errors?|developers?|engineers?|seats?|employees?|services?|tickets?|instances?|calls?|rps|qps|gb|tb|mb)';

const PATTERNS = [
  // 18:40, 9:05 UTC
  { kind: 'time', re: /\b([01]?\d|2[0-3]):([0-5]\d)\b/g, key: (m) => `t${+m[1]}:${m[2]}` },
  // 2026-12-10
  { kind: 'date', re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, key: (m) => `d${+m[2]}-${+m[3]}` },
  // Dec 10, December 10th
  { kind: 'date', re: new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'), key: (m) => `d${MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1}-${+m[2]}` },
  // 10 December
  { kind: 'date', re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\b`, 'gi'), key: (m) => `d${MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1}-${+m[1]}` },
  // PAY-123
  { kind: 'ticket', re: /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g, key: (m) => `k${m[1]}` },
  // $12,000 · 2.5M · 45 minutes · 3.2% · 150 developers
  { kind: 'number', re: new RegExp(`(\\$|€|£)?\\b(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s?${UNIT}?\\b`, 'gi'), key: numberKey },
];

/** A figure worth checking: money, a unit, a decimal, a percentage, or 3+ digits. Small bare counts ("3 steps") are left alone. */
function numberKey(m) {
  const [, money, digits, unit] = m;
  const value = digits.replace(/,/g, '');
  const meaningful = money || unit || value.includes('.') || value.length >= 3;
  if (!meaningful) return null;
  if (!money && !unit && /^(19|20)\d\d$/.test(value)) return `y${value}`;
  return `n${Number(value)}`;
}

/** Every specific in a text, as { kind, value, key }. */
export function specificsIn(text) {
  const out = [];
  const seen = new Set();
  const taken = [];
  const s = String(text || '');
  for (const { kind, re, key } of PATTERNS) {
    for (const m of s.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      // A number that is part of a time, date or key already found is not a separate fact.
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      const k = key(m);
      if (!k) continue;
      taken.push([start, end]);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ kind, value: m[0].trim(), key: k });
    }
  }
  return out;
}

/** The keys of every specific in the source texts, plus bare numbers so "45 minutes" is backed by "45 min". */
function sourceKeys(texts) {
  const keys = new Set();
  for (const t of texts) {
    for (const f of specificsIn(t)) keys.add(f.key);
    for (const m of String(t || '').matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) keys.add(`n${Number(m[0].replace(/,/g, ''))}`);
    for (const m of String(t || '').matchAll(/\b(19|20)\d\d\b/g)) keys.add(`y${m[0]}`);
  }
  return keys;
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
  const known = sourceKeys(sources);
  const found = [];
  const seen = new Set();
  for (const piece of added) {
    for (const f of specificsIn(piece)) {
      if (known.has(f.key) || seen.has(f.key)) continue;
      seen.add(f.key);
      found.push({ kind: f.kind, value: f.value, context: clip(piece) });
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
