/**
 * Any Jira field by name, as plain text, so a criterion such as
 * "Set the due date to Dec 20" or "Story points set to 5" can be checked
 * without a rule per field.
 */

// Fields that are not a single value a criterion would set, or that change on every edit.
const SKIP = new Set([
  'description', 'comment', 'attachment', 'issuelinks', 'worklog', 'watches', 'votes', 'lastViewed',
  'updated', 'created', 'statuscategorychangedate', 'progress', 'aggregateprogress', 'timetracking',
  'subtasks', 'issuerestriction', 'thumbnail', 'project', 'issuetype', 'creator', 'timespent',
  'aggregatetimespent', 'workratio', 'resolutiondate', 'lastviewed', 'statusCategory',
]);

const MAX = 200;

/** The value of one field as text: "" when empty, undefined when it has no plain value. */
export function displayValue(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return String(raw).slice(0, MAX);
  if (Array.isArray(raw)) {
    const parts = raw.map(displayValue).filter((v) => v !== undefined && v !== '');
    return parts.join(', ').slice(0, MAX);
  }
  if (typeof raw === 'object') {
    if (raw.type === 'doc') return undefined;
    const v = raw.displayName ?? raw.name ?? raw.value ?? raw.key;
    if (v !== undefined) return String(v).slice(0, MAX);
  }
  return undefined;
}

/**
 * Field name (lower case) -> value text. Empty fields are left out to keep
 * snapshots small; `names` lists every field the ticket has, empty or not.
 */
export function fieldMap(issue) {
  const labels = issue?.names || {};
  const values = {};
  const names = [];
  for (const [id, raw] of Object.entries(issue?.fields || {})) {
    if (SKIP.has(id)) continue;
    const value = displayValue(raw);
    if (value === undefined) continue;
    const name = String(labels[id] || id).toLowerCase();
    names.push(name);
    if (value !== '') values[name] = value;
  }
  return { values, names };
}

const stem = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/s$/, '');

/** The field name on the ticket that a criterion means: exact, then singular/plural, then "story points" ~ "story point estimate". */
export function findField(names, wanted) {
  const target = stem(wanted);
  if (!target) return null;
  const list = [...new Set(names || [])];
  return list.find((n) => stem(n) === target)
    || list.find((n) => stem(n).startsWith(`${target} `) || stem(n).startsWith(target.replace(/ point$/, ' point ')))
    || null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date written in a criterion ("Dec 20", "20 December 2026", "2026-12-20") as { y?, m, d }. */
export function readDate(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = t.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/);
  if (m && MONTHS.includes(m[1])) return { y: m[3] ? +m[3] : undefined, m: MONTHS.indexOf(m[1]) + 1, d: +m[2] };
  m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?(?:,?\s+(\d{4}))?$/);
  if (m && MONTHS.includes(m[2])) return { y: m[3] ? +m[3] : undefined, m: MONTHS.indexOf(m[2]) + 1, d: +m[1] };
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { y: +m[3], m: +m[1], d: +m[2] };
  return null;
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** True when a field's value matches what the criterion asked for. */
export function valueMatches(actual, expected) {
  const a = norm(actual);
  const e = norm(expected).replace(/^["'`“]|["'`”]$/g, '');
  if (!a) return false;
  if (a === e) return true;
  const wantDate = readDate(e);
  const haveDate = readDate(a);
  if (wantDate && haveDate) {
    return wantDate.m === haveDate.m && wantDate.d === haveDate.d && (!wantDate.y || wantDate.y === haveDate.y);
  }
  if (/^-?\d+(\.\d+)?$/.test(e) && /^-?\d+(\.\d+)?$/.test(a)) return Number(a) === Number(e);
  // Lists (fix versions, components): any one item; names: "Priya" matches "Priya Shah".
  const items = a.split(/\s*,\s*/);
  if (items.includes(e)) return true;
  return items.some((item) => item.split(' ').includes(e) || item.startsWith(`${e} `));
}
