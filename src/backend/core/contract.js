/**
 * The "contract": what "done" means for a ticket.
 * Read from the ticket's "Acceptance criteria" (or "Definition of done")
 * section, or from its checklist when there is no such section.
 * Each criterion gets a deterministic check when one can be recognised.
 */
import { topBlocks, nodeText, listItems, docText, itemCount } from './adf.js';

const SECTION_TITLE = /^(acceptance criteria|definition of done|done when)\b/i;

export function readContract(descriptionDoc) {
  const blocks = topBlocks(descriptionDoc);
  let items = itemsUnderSection(blocks);
  let source = 'acceptance-criteria';
  if (items.length === 0) {
    items = blocks.filter((b) => b.type === 'taskList').flatMap(listItems);
    source = items.length ? 'checklist' : 'none';
  }
  const criteria = items.map((item, index) => ({
    id: `c${index + 1}`,
    text: cleanText(item.text),
    raw: item.text,
    check: inferCheck(item.text),
  }));
  return { source, criteria };
}

/** Index range [start, end) of the acceptance-criteria section, or null. */
function sectionRange(blocks) {
  const start = blocks.findIndex(
    (b) => (b.type === 'heading' || b.type === 'paragraph') && SECTION_TITLE.test(nodeText(b).trim()),
  );
  if (start === -1) return null;
  let end = start + 1;
  while (end < blocks.length && blocks[end].type !== 'heading') end += 1;
  return [start, end];
}

function itemsUnderSection(blocks) {
  const range = sectionRange(blocks);
  if (!range) return [];
  return blocks.slice(range[0] + 1, range[1]).flatMap(listItems);
}

/**
 * The description's text without the acceptance criteria themselves, so a
 * criterion such as Mention "rollback" is not satisfied by its own wording.
 */
export function textOutsideCriteria(descriptionDoc) {
  const blocks = topBlocks(descriptionDoc);
  const range = sectionRange(blocks);
  const kept = range
    ? [...blocks.slice(0, range[0]), ...blocks.slice(range[1])]
    : blocks.filter((b) => b.type !== 'taskList');
  return docText({ type: 'doc', version: 1, content: kept });
}

/** List items and table rows in the description, outside the acceptance criteria. */
export function itemsOutsideCriteria(descriptionDoc) {
  const blocks = topBlocks(descriptionDoc);
  const range = sectionRange(blocks);
  const kept = range ? [...blocks.slice(0, range[0]), ...blocks.slice(range[1])] : blocks.filter((b) => b.type !== 'taskList');
  return kept.reduce((n, b) => n + itemCount(b), 0);
}

function cleanText(value) {
  return value.replace(/\[check:[^\]]*\]/gi, '').replace(/\s+/g, ' ').trim();
}

/**
 * Turns one criterion into a machine check.
 * Supports an explicit tag, e.g. [check: label hotfix], and common phrasings.
 * Returns { type: 'unknown' } when no reliable check exists; Claimcheck then
 * reports "Can't verify" instead of guessing.
 */
// Wording that turns a criterion around or makes it conditional. A rule that
// doesn't understand it would read the criterion backwards, so it goes to a person.
const CHANGE_WORDING = /\b(rename[ds]?|renaming|merge[ds]?|merging|replace[ds]?|replacing|move[ds]?|moving|update[ds]?|updating|edit(s|ed|ing)?|revise[ds]?|rewrite|rewritten|shorten|expand|clear(s|ed|ing)? (out )?(the|all|everything|it)|(is|be|left|leave it) empty|empty (the|it|out)|emptied|hide|hidden|take out|strip(s|ped)?|trim(med)?|consolidate[ds]?|split|reorder|correct(ed)?|fix(ed)?)\b/i;
const CONDITION_WORDING = /\b(when|whenever|where|after|only|while)\b/i;
const NEGATION = /\b(not|never|no|none|don'?t|doesn'?t|isn'?t|aren'?t|won'?t|shouldn'?t|mustn'?t|cannot|can'?t|without|unless|except|excluding|exclude[sd]?|avoid(?:s|ed|ing)?|skip(?:s|ped|ping)?|omit(?:s|ted|ting)?|leave out|left out|stop(?:s|ped)? (?:using|adding|applying)|removed?|delete[sd]?|deleting|drop(?:s|ped)?|gone|instead of|only if|provided that|as long as|until|if|otherwise|else|once|whenever|in case|depending on)\b|\bn't\b/i;
const NEGATION_AWARE = new Set(['label_absent', 'unchanged', 'not_mentions', 'section_absent']);

/** Rules that read "do not", "never", "remove" correctly. */
function negativeRule(value) {
  const q = '["\'`“‘]';
  const nq = '[^"\'`”’]';
  let m = value.match(new RegExp(`\\b(?:do not|don'?t|never|must not|mustn'?t|should not|shouldn'?t)\\s+(?:add|apply|set|use|put)\\s+(?:the\\s+|a\\s+|any\\s+)?(?:labels?\\s+)?${q}?([\\w.-]+)${q}?(?:\\s+labels?)?\\b`, 'i'));
  if (m && /\blabels?\b/i.test(value)) return { type: 'label_absent', value: m[1] };
  m = value.match(new RegExp(`\\b(?:do not|don'?t|never|must not|mustn'?t|should not|shouldn'?t|avoid)\\s+(?:mention(?:ing)?|includ(?:e|ing)|us(?:e|ing)|referenc(?:e|ing))\\b[^"'\`“]*${q}(${nq}{2,80})${q}`, 'i'));
  if (m) return { type: 'not_mentions', value: m[1].trim() };
  m = value.match(new RegExp(`\\b(?:remove|delete|drop|get rid of)\\s+(?:the\\s+)?${q}(${nq}{2,80})${q}\\s+(?:section|heading)\\b`, 'i'))
    || value.match(new RegExp(`\\bno\\s+${q}(${nq}{2,80})${q}\\s+(?:section|heading)\\s+(?:remains|is left|left)\\b`, 'i'));
  if (m) return { type: 'section_absent', value: m[1].trim() };
  return null;
}

const isNegationAware = (check) => NEGATION_AWARE.has(check?.type) || (check?.type === 'all' && (check.parts || []).some(isNegationAware));

export function inferCheck(raw) {
  // Criteria are a line or two; a cap keeps a pasted wall of text from slowing the patterns down.
  const value = String(raw || '').slice(0, 1000).trim();
  const tag = value.match(/\[check:\s*([^\]]+)\]/i);
  if (tag) return tagCheck(tag[1].trim());
  if (/\bpriority\b.*\b(at least|at most|or higher|or lower|or above|or below)\b/i.test(value)) return { type: 'unknown', about: 'priority' };
  const negative = negativeRule(value);
  if (negative) return negative;
  const check = readRule(value);
  if (check.type !== 'unknown' && NEGATION.test(value) && !isNegationAware(check)) {
    return { type: 'unknown', about: 'negation' };
  }
  // "High or Critical", "In Review or Done": either answer may be right, so a person decides.
  // Wording that asks to change an existing section ("Rename the Risks section", "Clear the Draft
  // section", "Update the Rollback plan section with …", "The Open questions section is empty") is not
  // the same as "the section exists": a person decides.
  const TEXT_TYPES = ['section', 'section_absent', 'mentions', 'mentions_all', 'count'];
  const aboutText = TEXT_TYPES.includes(check.type) || (check.type === 'all' && check.parts.some((p) => TEXT_TYPES.includes(p.type)));
  if (aboutText && CHANGE_WORDING.test(value)) return { type: 'unknown', about: 'change' };
  const FIELD_TYPES = ['priority', 'status', 'field', 'label'];
  const setsAField = FIELD_TYPES.includes(check.type) || (check.type === 'all' && check.parts.some((p) => FIELD_TYPES.includes(p.type)));
  // "Set priority to High when the customer is enterprise": the condition can't be checked.
  if (setsAField && CONDITION_WORDING.test(value)) return { type: 'unknown', about: 'negation' };
  if (setsAField && /\bor\b/i.test(value.replace(/["'`“‘][^"'`”’]*["'`”’]/g, ' '))) {
    return { type: 'unknown', about: 'alternatives' };
  }
  return check;
}

function readRule(value) {

  // Jira fields, often several in one criterion ("Labels include X and Y,
  // priority raised to High, and status moved to In Progress"). Every part
  // must pass; a part that can't be read stays "can't verify".
  const fields = fieldChecks(value);
  if (fields.length === 1) return fields[0];
  if (fields.length > 1) return { type: 'all', parts: fields };

  // A rule that only applies "if" something happened can't be checked by a rule.
  if (/^\s*(anything|if|where|when|whenever)\b/i.test(value)) return { type: 'unknown' };

  let m = value.match(/\blabel(?:led)?(?: it)?(?: with)?\s+["'`“]?([\w.-]+)["'`”]?/i);
  if (m && !STOPWORDS.has(m[1].toLowerCase()) && /\b(add|apply|set|tag|label)/i.test(value)) return { type: 'label', value: m[1] };

  if (/\bpriority\b.*\b(at least|at most|or higher|or lower|or above|or below)\b/i.test(value)) return { type: 'unknown', about: 'priority' };
  m = value.match(/\bpriority\s+(?:to|as|=)\s+["'`“]?(\w+)["'`”]?/i);
  if (m) return { type: 'priority', value: m[1] };

  m = value.match(/["'`“]([^"'`”]{2,80})["'`”]\s+section\b/i)
    || value.match(/\bsection\s+(?:called|named|titled)\s+["'`“]([^"'`”]{2,80})["'`”]/i)
    || value.match(/\bheading\s+["'`“]([^"'`”]{2,80})["'`”]/i);
  if (m) {
    const section = { type: 'section', value: m[1].trim() };
    // "a Rollback section with at least 3 steps": the section and the count both count.
    const counted = countCheck(value);
    return counted ? { type: 'all', parts: [section, { ...counted, section: section.value }] } : section;
  }

  const counted = countCheck(value);
  if (counted) return counted;
  const each = eachOfCheck(value);
  if (each) return each;

  m = value.match(/\b(?:mention|include|state|document|note|list|explain)s?\b[^"'`“]*["'`“]([^"'`”]{2,120})["'`”]/i);
  if (m) return { type: 'mentions', value: m[1].trim() };

  m = value.match(/\b(?:move|transition)(?: it| the (?:ticket|issue|work item))? (?:in)?to\s+["'`“]?([A-Za-z][\w -]{1,30}?)["'`”]?\s*(?:status)?\s*\.?$/i)
    || value.match(/\bset (?:the )?status to\s+["'`“]?([A-Za-z][\w -]{1,30}?)["'`”]?\s*\.?$/i);
  if (m) return { type: 'status', value: m[1].trim() };

  if (/\b(pull request|pr)s?\b.*\bmerged\b|\bmerged?\b.*\b(pull request|pr)\b/i.test(value)) return { type: 'pr_merged' };
  if (/\b(build|ci|pipeline)s?\b.*\b(pass(es|ing|ed)?|green|succeed(s|ed)?)\b/i.test(value)) return { type: 'build_passing' };
  if (/\b(link|linked)\b.*\b(pull request|pr|issue|ticket|page|doc)\b/i.test(value)) return { type: 'link' };
  // "Attach the report" asks for a file; "traces back to a comment or attachment" does not.
  if (/\b(attach|attached|upload|uploaded)\b/i.test(value) && !/\b(comment|attachment)s? or (an? )?(comment|attachment)\b/i.test(value)) {
    return { type: 'attachment', value: attachmentTarget(value) };
  }
  if (/\bcomments?\b/i.test(value) && /\b(add(ed)?|post(ed)?|leave|left|repl(y|ied)|tag(ged|ging)?)\b/i.test(value)) {
    // A comment that must say something specific: Claimcheck can see it was posted, a person judges what it says.
    const asksContent = /\b(summari[sz]\w*|tagg\w*|ask\w*|list\w*|with|that|explain\w*|call\w* out|about|mention\w*)\b/i.test(value);
    return asksContent ? { type: 'comment', needsPerson: true } : { type: 'comment' };
  }

  return { type: 'unknown' };
}

const STOPWORDS = new Set(['and', 'or', 'to', 'for', 'the', 'a', 'an', 'so', 'with', 'of', 'in', 'on', 'is', 'are']);
const QUOTED = /["'`“‘]([^"'`”’]{1,60})["'`”’]/g;
const FIELD_END = '(?=,?\\s+(?:and\\s+)?(?:set|raise[sd]?|move[sd]?|transition(?:ed)?|change[sd]?|the\\s+)?\\s*(?:priority|status|ticket|link)\\b|[.;]|\\s+so\\b|\\s+when\\b|\\s+once\\b|\\s+before\\b|$)';

/** Label names in a list such as `"a" and "b"`, `x, y, and z`; null when the list isn't a plain list of names. */
function labelNames(list) {
  const quoted = [...list.matchAll(QUOTED)].map((m) => m[1].trim());
  if (quoted.length) return quoted;
  const words = list.replace(/^\s*(the|these|both)\s+/i, '').split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map((w) => w.trim()).filter(Boolean);
  return words.length && words.every((w) => /^[\w.-]+$/.test(w) && !STOPWORDS.has(w.toLowerCase())) ? words : null;
}

/** The Jira field requirements in one criterion: labels, priority, status, a link to a named issue. */
export function fieldChecks(input) {
  const parts = [];
  // "Remove the label stale": the label must be gone. Read the removal clause first,
  // then read the rest of the criterion as usual.
  const { removed, rest } = labelRemovals(input);
  parts.push(...removed);
  const value = rest;
  // A name right after the word: Add the label "payments", label it hotfix.
  const named = value.match(/\blabel(?:s|led)?(?: it)?(?: with)?\s+((?:["'`“‘][^"'`”’]{1,60}["'`”’](?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*))+)/i)
    || value.match(/\b(?:add|apply)\w*\s+(?:the\s+)?label(?:s)?\s+([\w.-]+)\b/i);
  if (named && labelNames(named[1])) {
    labelNames(named[1]).forEach((name) => parts.push({ type: 'label', value: name }));
  }
  let m = parts.length ? null : value.match(new RegExp(`\\blabels?\\s+(?:are\\s+|is\\s+)?(?:updated\\s+|changed\\s+|set\\s+)?(?:to\\s+)?(?:include|includes|including|carry|carries|:|to)\\s+(.+?)${FIELD_END}`, 'i'))
    || value.match(/\b(?:add|apply|carr(?:y|ies)|has|have|with)\s+(?:the\s+)?(.+?)\s+labels?\b/i);
  if (m) {
    const names = labelNames(m[1]);
    if (names) names.forEach((name) => parts.push({ type: 'label', value: name }));
    else parts.push({ type: 'unknown', about: 'labels' });
  } else if (!parts.length && /\b(add|apply|update)\w*\s+(?:the\s+)?labels?\b/i.test(value)) {
    parts.push({ type: 'unknown', about: 'labels' });
  }
  m = value.match(/\bpriority\s+(?:is\s+|was\s+)?(?:set|raised|changed|bumped|moved|updated|lowered)\s+(?:to|as)\s+["'`“]?(\w+)/i)
    || value.match(/\b(?:set|raise|change|bump|lower|update)\s+(?:the\s+)?priority\s+(?:to|as)\s+["'`“]?(\w+)/i);
  if (m) parts.push({ type: 'priority', value: m[1] });
  m = value.match(/\bstatus\s+(?:is\s+|was\s+)?(?:moved|transitioned|set|changed|updated)\s+to\s+["'`“]?([A-Za-z][\w -]{1,30}?)["'`”]?(?=\s*(?:[.,;]|\bso\b|\bwhen\b|\bonce\b|\bbefore\b|\band\b|$))/i)
    || value.match(/\b(?:move|set|transition|change)\s+(?:the\s+)?(?:ticket(?:'s)?\s+|its\s+)?status\s+to\s+["'`“]?([A-Za-z][\w -]{1,30}?)["'`”]?(?=\s*(?:[.,;]|\bso\b|\bwhen\b|\bonce\b|\bbefore\b|\band\b|$))/i);
  if (m) parts.push({ type: 'status', value: m[1].trim() });
  m = value.match(/\blinked?\s+(?:this\s+(?:ticket|issue)\s+)?(?:to|with)\s+(?:the\s+)?(?:epic|issue|ticket|story)?\s*([A-Z][A-Z0-9]+-\d+)\b/);
  if (m) parts.push({ type: 'issue_link', value: m[1] });
  parts.push(...unchangedChecks(value), ...namedFieldChecks(value));
  return parts;
}

// Jira fields a criterion may name without quotes. Priority, status and labels have their own rules.
const FIELD_NAMES = ['assignee', 'due date', 'story points', 'story point estimate', 'fix versions?', 'components?', 'sprint', 'reporter',
  'severity', 'team', 'resolution', 'start date', 'target start', 'target end', 'urgency', 'impact', 'affects versions?', 'original estimate', 'environment', 'summary', 'title'];
const FIELD = `(${FIELD_NAMES.join('|')}|["“][^"”]{2,40}["”])`;
const VALUE_END = '(?=\\s*[.;](?:\\s|$)|\\s*;|,\\s|\\s+and\\s+(?:then\\s+)?(?:set|add|move|link|change|update|raise|lower|assign|remove)\\b|\\s+(?:so|when|once|before)\\b|$)';
const SET_FIELD = new RegExp(`\\b(?:set|change|update|raise|lower|move|put)\\s+(?:the\\s+|its\\s+)?${FIELD}\\s+(?:field\\s+)?(?:to|as)\\s+["“]?(.+?)["”]?${VALUE_END}`, 'i');
const FIELD_IS = new RegExp(`\\b${FIELD}\\s+(?:field\\s+)?(?:is|are|should be|must be|is set to|set to|changed to|updated to|equals?)\\s+["“]?(.+?)["”]?${VALUE_END}`, 'i');
const ASSIGN = /\b[Aa]ssign(?:ed)?\s+(?:it\s+|this\s+|the\s+(?:ticket|issue|work item|story|bug)\s+)?to\s+["“]?([A-Z][\w.'-]*(?:\s[A-Z][\w.'-]*)?)["”]?(?=\s*[.,;]|\s+and\b|\s+for\b|$)/;
const unquote = (s) => s.replace(/^["“]|["”]$/g, '').trim();
const fieldName = (s) => { const f = unquote(s).toLowerCase(); return f === 'title' ? 'summary' : f; };

/** "Set the due date to Dec 20", "Story points set to 5", "Assign it to Priya". */
function namedFieldChecks(value) {
  const parts = [];
  const m = value.match(SET_FIELD) || value.match(FIELD_IS);
  if (m && !/\bnot\b/i.test(m[0])) parts.push({ type: 'field', field: fieldName(m[1]), value: unquote(m[2]) });
  const a = !parts.some((p) => p.field === 'assignee') && value.match(ASSIGN);
  if (a && !/^(the|a|an|me|you|it|this|that|agent|ai)$/i.test(a[1])) parts.push({ type: 'field', field: 'assignee', value: a[1] });
  return parts;
}

const KEEP_FIELDS = `(priority|status|labels?|description|${FIELD_NAMES.join('|')}|["“][^"”]{2,40}["”])`;
const DONT_CHANGE = new RegExp(`\\b(?:do not|don't|must not|should not|shouldn't|never|without)\\s+(?:change|changing|modify|modifying|touch|touching|edit|editing|alter|altering|update|updating|remove|removing)\\s+(?:the\\s+|its\\s+|any\\s+|existing\\s+)*${KEEP_FIELDS}`, 'gi');
const KEEP = new RegExp(`\\b(?:keep|leave)\\s+(?:the\\s+|its\\s+|existing\\s+)*${KEEP_FIELDS}\\s+(?:unchanged|as (?:it is|they are|is)|the same|alone|untouched)`, 'gi');
const STAYS = new RegExp(`\\b${KEEP_FIELDS}\\s+(?:stays|remains|is left|must stay|must remain|should stay|should remain)\\s+(?:unchanged|the same|as (?:it is|is)|untouched)`, 'gi');

/** "Do not change the priority", "keep the labels as they are": the field must be as it was before. */
function unchangedChecks(value) {
  const found = [];
  for (const re of [DONT_CHANGE, KEEP, STAYS]) {
    for (const m of value.matchAll(re)) found.push(fieldName(m[1]).replace(/^label$/, 'labels'));
  }
  return [...new Set(found)].map((field) => ({ type: 'unchanged', field }));
}

const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const AT_LEAST = /\b(?:at least|a minimum of|minimum of|no fewer than)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+([a-z][a-z -]{1,30}?)(?:\s+(?:in|under|to)\s+(?:the\s+)?["“]?([^"”,.;]{2,50}?)["”]?(?:\s+section)?)?(?=\s*[.,;]|\s+(?:and|with|that|each|for|so)\b|$)/i;

/** "List at least 3 risks", "at least two steps under Rollback": a count of list items or table rows. */
export function countCheck(value) {
  const m = value.match(AT_LEAST);
  if (!m) return null;
  const min = /^\d+$/.test(m[1]) ? +m[1] : NUMBER_WORDS[m[1].toLowerCase()];
  return { type: 'count', min, noun: m[2].trim(), section: m[3] ? m[3].trim() : null };
}

/** "Covers each of Jest, Vitest and Mocha", "compare Jest, Vitest and Mocha": every name must appear. */
export function eachOfCheck(value) {
  const m = value.match(/\b(?:each of|every one of|all of|[Cc]ompar(?:e|es|ing)|[Cc]overing|[Cc]overs?)\s+((?:["“]?[A-Z0-9][\w.+#-]*(?:\s[A-Z0-9][\w.+#-]*)?["”]?)(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+(?:vs\.?|versus|or)\s+)(?:["“]?[A-Z0-9][\w.+#-]*(?:\s[A-Z0-9][\w.+#-]*)?["”]?(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+(?:vs\.?|versus|or)\s+)?)+)/);
  if (!m) return null;
  const names = m[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s+(?:vs\.?|versus|or)\s+/).map(unquote).filter(Boolean);
  return names.length >= 2 ? { type: 'mentions_all', values: names } : null;
}

const REMOVE_VERB = '(?:remove[sd]?|removing|delete[sd]?|deleting|drop(?:s|ped|ping)?|clear(?:s|ed|ing)?|strip(?:s|ped|ping)?|untag(?:s|ged|ging)?|take off|takes off|taken off|get rid of)';
const REMOVAL_CLAUSE = new RegExp(`\\b${REMOVE_VERB}\\s+(?:the\\s+|any\\s+|both\\s+)?(?:labels?\\s+)?(.+?)(?:\\s+labels?)?(?:\\s+(?:from|on|off)\\s+(?:the|this)\\s+(?:ticket|issue|work item))?(?=\\s*[,;.]|\\s+and\\s+(?:then\\s+)?(?:add|apply|set|raise|change|move|link|update)\\b|$)`, 'i');
const PASSIVE_REMOVAL = /["'`“‘]?([\w.-]+)["'`”’]?\s+labels?\s+(?:is|are|has been|have been|was|were)\s+(?:removed|deleted|dropped|cleared|taken off)/i;

/** "Remove the label stale", "the 'wip' label is removed": labels that must be gone, and the criterion without that clause. */
function labelRemovals(value) {
  if (!/\blabels?\b/i.test(value)) return { removed: [], rest: value };
  const passive = value.match(PASSIVE_REMOVAL);
  if (passive) {
    return { removed: [{ type: 'label_absent', value: passive[1] }], rest: value.replace(passive[0], ' ') };
  }
  const m = value.match(REMOVAL_CLAUSE);
  if (!m || !/\blabels?\b/i.test(m[0])) return { removed: [], rest: value };
  const names = labelNames(m[1].replace(/\blabels?\b/gi, ' ').trim());
  const removed = names ? names.map((name) => ({ type: 'label_absent', value: name })) : [{ type: 'unknown', about: 'labels' }];
  return { removed, rest: value.replace(m[0], ' ') };
}

/** Labels a criterion asks to remove, so their removal is not reported as damage. */
export function labelsToRemove(criteria) {
  const out = [];
  const walk = (check) => {
    if (!check) return;
    if (check.type === 'label_absent') out.push(check.value.toLowerCase());
    if (check.type === 'all') (check.parts || []).forEach(walk);
  };
  (criteria || []).forEach((c) => walk(c.check));
  return out;
}

/** A file name or type the attachment must match: a quoted name, or an extension such as .pdf. */
function attachmentTarget(value) {
  const quoted = value.match(/["'`“]([^"'`”]{2,80})["'`”]/);
  if (quoted) return quoted[1].trim();
  const ext = value.match(/(?:^|\s)\.?(pdf|png|jpe?g|csv|xlsx?|docx?|txt|log|zip|json|html)\b/i);
  return ext ? `.${ext[1].toLowerCase()}` : null;
}

/** A rule written as tag text, "label payments" or several joined with ";" (all must pass). */
export function tagCheck(body) {
  const parts = String(body || '').split(/\s*;\s*/).filter(Boolean).map((p) => parseTag(p.trim()));
  if (!parts.length) return { type: 'unknown', person: true };
  return parts.length === 1 ? parts[0] : { type: 'all', parts };
}

/** Stable key for a criterion's wording, so a person's rule stays with it. */
export function criterionKey(criterion) {
  const text = String(criterion.raw || criterion.text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** Applies rules a person set on this ticket ({ key: tag text }) over the rules Claimcheck read. */
export function applyRuleEdits(contract, edits) {
  if (!contract || !edits || !Object.keys(edits).length) return contract;
  return {
    ...contract,
    criteria: contract.criteria.map((c) => {
      const edit = edits[criterionKey(c)];
      if (edit === undefined || edit === null) return c;
      const tag = typeof edit === 'string' ? edit : edit.tag;
      return { ...c, check: tagCheck(tag), ruleBy: typeof edit === 'string' ? 'person' : (edit.by || 'person'), ruleAt: edit.at || null, suggestedBy: edit.suggestedBy || undefined };
    }),
  };
}

function parseTag(body) {
  const [kind, ...rest] = body.split(/\s+/);
  const arg = rest.join(' ').replace(/^["'`“]|["'`”]$/g, '').trim();
  switch (kind.toLowerCase()) {
    case 'label': return { type: 'label', value: arg };
    case 'priority': return { type: 'priority', value: arg };
    case 'section': return { type: 'section', value: arg };
    case 'mentions': return { type: 'mentions', value: arg };
    case 'status': return { type: 'status', value: arg };
    case 'link': return /^[A-Z][A-Z0-9]+-\d+$/.test(arg) ? { type: 'issue_link', value: arg } : { type: 'link' };
    case 'attachment': return { type: 'attachment', value: arg || null };
    case 'comment': return { type: 'comment', value: arg || null };
    case 'no-label': case 'nolabel': return { type: 'label_absent', value: arg };
    case 'no-mention': return arg ? { type: 'not_mentions', value: arg.replace(/^["“]|["”]$/g, '') } : { type: 'unknown' };
    case 'no-section': return arg ? { type: 'section_absent', value: arg.replace(/^["“]|["”]$/g, '') } : { type: 'unknown' };
    case 'field': {
      const f = arg.match(/^["“]?([^"”=]+?)["”]?\s*(?:=|\bto\b)\s*["“]?(.+?)["”]?$/i);
      return f ? { type: 'field', field: f[1].trim().toLowerCase(), value: f[2].trim() } : { type: 'unknown' };
    }
    case 'unchanged': return arg ? { type: 'unchanged', field: arg.toLowerCase() } : { type: 'unknown' };
    case 'count': {
      const c = arg.match(/^(\d+)(?:\s+(?:in|under)\s+["“]?(.+?)["”]?)?$/i);
      return c ? { type: 'count', min: +c[1], noun: 'items', section: c[2] || null, tagged: true } : { type: 'unknown' };
    }
    case 'each': {
      const names = arg.split(/\s*,\s*/).map((x) => x.replace(/^["“]|["”]$/g, '').trim()).filter(Boolean);
      return names.length ? { type: 'mentions_all', values: names, tagged: true } : { type: 'unknown' };
    }
    case 'person': return { type: 'unknown', person: true };
    case 'pr': return { type: 'pr_merged' };
    case 'build': return { type: 'build_passing' };
    default: return { type: 'unknown' };
  }
}

/** True when any criterion needs Jira's development information (pull requests, builds). */
export function needsDevInfo(contract) {
  return (contract?.criteria || []).some((c) => ['pr_merged', 'build_passing'].includes(c.check.type));
}
