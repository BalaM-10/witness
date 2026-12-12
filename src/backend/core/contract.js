/**
 * The "contract": what "done" means for a ticket.
 * Read from the ticket's "Acceptance criteria" (or "Definition of done")
 * section, or from its checklist when there is no such section.
 * Each criterion gets a deterministic check when one can be recognised.
 */
import { topBlocks, nodeText, listItems, docText } from './adf.js';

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

function cleanText(value) {
  return value.replace(/\[check:[^\]]*\]/gi, '').replace(/\s+/g, ' ').trim();
}

/**
 * Turns one criterion into a machine check.
 * Supports an explicit tag, e.g. [check: label hotfix], and common phrasings.
 * Returns { type: 'unknown' } when no reliable check exists; Claimcheck then
 * reports "Can't verify" instead of guessing.
 */
export function inferCheck(raw) {
  const value = raw.trim();
  const tag = value.match(/\[check:\s*([^\]]+)\]/i);
  if (tag) return parseTag(tag[1].trim());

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

  m = value.match(/\bpriority\s+(?:to|as|=)\s+["'`“]?(\w+)["'`”]?/i);
  if (m) return { type: 'priority', value: m[1] };

  m = value.match(/["'`“]([^"'`”]{2,80})["'`”]\s+section\b/i)
    || value.match(/\bsection\s+(?:called|named|titled)\s+["'`“]([^"'`”]{2,80})["'`”]/i)
    || value.match(/\bheading\s+["'`“]([^"'`”]{2,80})["'`”]/i);
  if (m) return { type: 'section', value: m[1].trim() };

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
export function fieldChecks(value) {
  const parts = [];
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
  return parts;
}

/** A file name or type the attachment must match: a quoted name, or an extension such as .pdf. */
function attachmentTarget(value) {
  const quoted = value.match(/["'`“]([^"'`”]{2,80})["'`”]/);
  if (quoted) return quoted[1].trim();
  const ext = value.match(/(?:^|\s)\.?(pdf|png|jpe?g|csv|xlsx?|docx?|txt|log|zip|json|html)\b/i);
  return ext ? `.${ext[1].toLowerCase()}` : null;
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
    case 'link': return { type: 'link' };
    case 'attachment': return { type: 'attachment', value: arg || null };
    case 'comment': return { type: 'comment', value: arg || null };
    case 'pr': return { type: 'pr_merged' };
    case 'build': return { type: 'build_passing' };
    default: return { type: 'unknown' };
  }
}

/** True when any criterion needs Jira's development information (pull requests, builds). */
export function needsDevInfo(contract) {
  return (contract?.criteria || []).some((c) => ['pr_merged', 'build_passing'].includes(c.check.type));
}
