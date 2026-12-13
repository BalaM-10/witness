/**
 * Suggested rules for criteria Claimcheck can't check from their wording.
 *
 * A suggestion is only a proposal: nothing changes until a person accepts it.
 * Suggestions check structure (a heading is there, each named item is
 * mentioned, a list has N items), never whether the content is right, so the
 * text shown with each one says exactly what it would check.
 */
import { tagCheck } from './contract.js';

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (w) => (/^\d+$/.test(w) ? Number(w) : WORD_NUMBERS[String(w).toLowerCase()]);
const NUMBER = `(\\d+|${Object.keys(WORD_NUMBERS).join('|')})`;

// Words that start the part of a criterion saying how, not what ("stated in plain language", "based on ...").
const TAIL = /\s+(?:is|are|was|were|stated|listed|included?|includes|contains?|exists|added|written|explained|described|based|with|that|which|so|for|from|covering|covers|in|on|to|explaining|showing|summari[sz]ing|at|of|already|plus|must|should|can|follows|we|still|needed)\b.*$/i;
// Leading words that name where, not what ("Description contains a ...", "List of ...").
const LEAD = /^(?:(?:the\s+)?description\s+(?:contains|includes|has|is updated with)\s+|there(?:'|’)?s\s+|(?:a\s+)?(?:list|table|checklist|summary)\s+of\s+)/i;
// Names too vague to be a heading anyone would write.
const VAGUE = /^(?:note|space|list|table|checklist|items?|steps?|section|text|summary|details?|info(?:rmation)?|description|work|it|this|that)$/i;
// Adjectives that say how good, not what ("clear", "short"): dropped from heading names.
const FILLER = /^(?:a|an|the|clear|short|brief|concise|rough|final|detailed|simple|clean|plain|quick|specific|any|our)\s+/i;

// Wording that says what must not be there, or only sometimes: a structural rule would read it backwards.
const NEGATIVE = /\b(?:no|not|never|none|nothing|without|don't|doesn't|unless|only if|except|rather than)\b/i;

const MAX_CRITERION = 600;

// Criteria about how the product behaves ("User can reset password via email", "API returns 404 for
// unknown ids"). A heading in the ticket proves nothing about them: a merged PR, a passing build or a
// person does. Claimcheck suggests no structure rule for these.
const BEHAVIOUR_VERB = /\b(?:can(?:not)?|returns?|responds?|redirects?|loads?|renders?|accepts?|rejects?|sends?|receives?|logs? (?:in|out)|signs? (?:in|up|out)|is able to|are able to|works?|validates?|throws?|handles?|supports?|displays?|shows?|saves?|persists?|retries|times? out|fails?|succeeds?|completes? in|under \d+\s?ms|is (?:shown|displayed|disabled|enabled|hidden|visible|blocked|stored|encrypted|cached))\b/i;
const BEHAVIOUR_SUBJECT = /\b(?:users?|customers?|admins?|visitors?|api|apis|endpoints?|requests?|responses?|pages?|screens?|buttons?|forms?|apps?|application|service|system|server|client|ui|login|checkout|search|database|db|job|queue|webhook|email|emails|notifications?|errors?)\b|\b[1-5]\d\d\b/i;

/** True when a criterion describes product behaviour rather than something written on the ticket. */
export function isBehaviour(text) {
  const t = String(text || '').slice(0, MAX_CRITERION);
  return BEHAVIOUR_VERB.test(t) && BEHAVIOUR_SUBJECT.test(t);
}

// Rule values too weak to mean anything: "mentions the", a one-letter heading.
const WEAK_WORD = /^(?:the|a|an|and|or|of|to|in|on|it|is|this|that|yes|no|done|ok|item|items|text|section|note)$/i;

/** Why a rule is too weak to suggest, or null when it is fine. */
export function weakRule(check) {
  if (!check) return 'no rule';
  if (check.type === 'all') return (check.parts || []).map(weakRule).find(Boolean) || null;
  const v = String(check.value ?? '').trim();
  if (['mentions', 'section', 'label'].includes(check.type) && (v.replace(/[^A-Za-z0-9]/g, '').length < 3 || WEAK_WORD.test(v))) return `"${v}" is too short or too common to check`;
  if (check.type === 'mentions_all' && (check.values || []).some((x) => String(x).replace(/[^A-Za-z0-9]/g, '').length < 3 || WEAK_WORD.test(String(x).trim()))) return 'one of the items is too short or too common to check';
  if (check.type === 'count' && !(Number(check.min) >= 1)) return 'a count must be at least 1';
  return null;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s) => String(s).replace(/[“”"'`]/g, '').replace(/\s+/g, ' ').trim();

/** "A, B, and C" / "A, B and C" / "A / B / C" → ["A", "B", "C"]. */
function listItems(text) {
  return clean(text)
    .split(/\s*,\s*(?:and\s+|or\s+)?|\s+and\s+|\s*\/\s*/i)
    .map((x) => x
      .replace(/^(?:(?:the|a|an|usual)\s+)+/i, '')
      .replace(/\s*\(.*$/, '')
      .replace(/\s+(?:we|that|which|so|in|for|per)\b.*$/i, '')
      .replace(/\s+steps?$/i, '')
      .replace(/[.;:!]+$/, '')
      .trim())
    .filter((x) => x && x.split(' ').length <= 4);
}

/** A heading name from the start of a criterion ("Root cause stated plainly" → "Root cause"). */
function headingName(text) {
  let name = clean(text).replace(/\(.*?\)/g, '').replace(/[.;:!].*$/, '');
  while (LEAD.test(name) || FILLER.test(name)) name = name.replace(LEAD, '').replace(FILLER, '');
  name = name.replace(TAIL, '');
  name = name.replace(/\s+section$/i, '').trim();
  const words = name.split(' ');
  if (!name || words.length > 4 || VAGUE.test(name) || /^(?:each|every|all|no|nothing|anything|at least|description|ticket|labels?|priority|status|comments?|there)\b/i.test(name)) return null;
  return cap(name);
}

/** The suggested rule for one criterion, or null when nothing sensible fits. */
export function suggestRule(text) {
  // Criteria are a line or two; a cap keeps a pasted wall of text from slowing the patterns down.
  text = String(text || '').slice(0, MAX_CRITERION);
  const t = clean(text);
  if (!t) return null;
  if (isBehaviour(t)) return null;

  // Named sections: 'sections for Timeline, Root Cause, and Impact', 'split into Day 1, Week 1, and Month 1 sections',
  // 'distinct categories for A, B, and C', 'grouped by phase (pre-merge, pre-prod, post-deploy)'.
  const sectionList = t.match(/\bsections?\s+(?:for|called|named|on)\s+(.+?)(?:\.|$)/i)
    || t.match(/\bsplit into\s+(.+?)\s+sections?\b/i)
    || t.match(/\bcategor(?:y|ies)\s+(?:for|called|named)\s+(.+?)(?:\.|$)/i)
    || t.match(/\bgrouped by \w+\s*\((.+?)\)/i);
  const template = !sectionList && t.match(/\btemplate\s*:\s*(.+?)(?:\.|$)/i);
  if (template) {
    const names = listItems(template[1]);
    if (names.length >= 2) return make(names.map((n) => `section ${cap(n)}`).join('; '), `the description has a heading for each of: ${names.join(', ')}`);
  }
  if (sectionList) {
    const names = listItems(sectionList[1]);
    if (names.length >= 2) {
      return make(names.map((n) => `section ${cap(n)}`).join('; '), `the description has a heading for each of: ${names.join(', ')}`);
    }
  }

  // One named section: '"Next steps" heading', 'a "still open" section', 'A final "Recommendation" section'.
  const quoted = t.match(/[“"]([^”"]{2,40})[”"]\s+(?:section|heading)\b/i) || text.match(/[“"]([^”"]{2,40})[”"]\s+(?:section|heading)\b/i);
  const minCount = t.match(new RegExp(`\\b(?:at least|top|with(?: the)?(?: top)?)\\s+${NUMBER}\\b`, 'i'));

  if (quoted) {
    const name = cap(clean(quoted[1]));
    const count = minCount ? num(minCount[1]) : null;
    return count
      ? make(`section ${name}; count ${count} in ${name}`, `the description has a "${name}" heading with at least ${count} items under it`)
      : make(`section ${name}`, `the description has a "${name}" heading with real text under it`);
  }

  // '"who to ask about what" table': the quoted words appear.
  const quotedThing = (t.match(/[“"]([^”"]{2,40})[”"]\s+(?:table|list|checklist)\b/i) || text.match(/[“"]([^”"]{2,40})[”"]\s+(?:table|list|checklist)\b/i));
  if (quotedThing) return make(`mentions ${clean(quotedThing[1])}`, `the description contains the words "${clean(quotedThing[1])}"`);

  // An unquoted named section: 'A rollback section exists', 'Customer impact section includes ...'.
  const namedSection = t.match(/^(?:an?\s+|the\s+)?([a-z][\w -]{1,30}?)\s+section\b/i);
  if (namedSection && !/^(?:each|every|all|no|any|vendor)\b/i.test(namedSection[1])) {
    let n = namedSection[1];
    while (FILLER.test(n)) n = n.replace(FILLER, '');
    if (n && !VAGUE.test(n)) return make(`section ${cap(n)}`, `the description has a "${cap(n)}" heading with real text under it`);
  }

  // Each named item mentioned: 'covering pricing model, SDKs, targeting rules, and audit logs',
  // 'Quantified impact (duration, error rate, approx merchants affected)', 'covers backups, disk space, and app config'.
  const covering = t.match(/\b(?:covering|covers|cover|including|includes|include)\s+(.+?)(?:\s+(?:for|in|so|that|across)\b.*)?$/i)
    || t.match(/\b(?:with|for)\s+(.+?)(?:\s+(?:for|in|so|that|across)\b.*)?$/i);
  const paren = t.match(/\(([^)]+,[^)]+)\)/);
  for (const m of [covering, paren]) {
    if (!m) continue;
    const items = listItems(m[1]).filter((x) => !/^(?:all|each|every|our|the usual)\b/i.test(x));
    if (items.length >= 3) return make(`each ${items.join(', ')}`, `the description mentions each of: ${items.join(', ')}`);
  }

  // Pros and cons.
  if (/\bpros and cons\b/i.test(t)) return make('mentions pros; mentions cons', 'the description uses the words "pros" and "cons"');

  // A heading named by the criterion, with a count if one is given: 'Clear recommendation with the top two reasons'.
  const name = headingName(t);
  if (name) {
    const count = minCount ? num(minCount[1]) : null;
    return count
      ? make(`section ${name}; count ${count} in ${name}`, `the description has a "${name}" heading with at least ${count} items under it`)
      : make(`section ${name}`, `the description has a "${name}" heading with real text under it`);
  }

  // At least N items anywhere.
  const atLeast = t.match(new RegExp(`\\bat least ${NUMBER}\\b`, 'i'));
  if (atLeast) return make(`count ${num(atLeast[1])}`, `the description has at least ${num(atLeast[1])} list items`);
  return null;
}

function make(tag, checks) {
  const check = tagCheck(tag);
  if (!check || check.type === 'unknown' || (check.type === 'all' && check.parts.some((p) => p.type === 'unknown'))) return null;
  if (weakRule(check)) return null;
  return { tag, checks: `Checks only that ${checks}. It does not judge whether the content is right.` };
}

/** True when a criterion is worth suggesting a rule for: no rule yet, and not wording Claimcheck refuses to guess. */
export function wantsSuggestion(criterion, { rule } = {}) {
  const check = criterion?.check;
  if (!check || criterion.ruleBy) return false;
  if (check.type !== 'unknown') return false;
  // Negations, conditions and "a person decides" tags stay with a person.
  if (check.person || ['negation', 'priority'].includes(check.about)) return false;
  const text = String(criterion.raw || criterion.text || '');
  // A behaviour criterion may only get a PR or build rule.
  const devRule = Boolean(rule && ['pr_merged', 'build_passing'].includes(rule.type));
  return !NEGATIVE.test(text) && (!isBehaviour(text) || devRule);
}

/** What to tell a person about a behaviour criterion instead of a suggestion. */
export const BEHAVIOUR_HINT = 'This describes how the product behaves, which the ticket text can\'t prove. Add a rule for a merged PR or a passing build, or leave it to a person.';
