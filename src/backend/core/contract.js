/**
 * The "contract": what "done" means for a ticket.
 * Read from the ticket's "Acceptance criteria" (or "Definition of done")
 * section, or from its checklist when there is no such section.
 * Each criterion gets a deterministic check when one can be recognised.
 */
import { topBlocks, nodeText, listItems } from './adf.js';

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
    check: inferCheck(item.text),
  }));
  return { source, criteria };
}

function itemsUnderSection(blocks) {
  const start = blocks.findIndex(
    (b) => (b.type === 'heading' || b.type === 'paragraph') && SECTION_TITLE.test(nodeText(b).trim()),
  );
  if (start === -1) return [];
  const items = [];
  for (let i = start + 1; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.type === 'heading') break;
    items.push(...listItems(block));
  }
  return items;
}

function cleanText(value) {
  return value.replace(/\[check:[^\]]*\]/gi, '').replace(/\s+/g, ' ').trim();
}

/**
 * Turns one criterion into a machine check.
 * Supports an explicit tag, e.g. [check: label hotfix], and common phrasings.
 * Returns { type: 'unknown' } when no reliable check exists; Witness then
 * reports "Can't verify" instead of guessing.
 */
export function inferCheck(raw) {
  const value = raw.trim();
  const tag = value.match(/\[check:\s*([^\]]+)\]/i);
  if (tag) return parseTag(tag[1].trim());

  let m = value.match(/\blabel(?:led)?(?: it)?(?: with)?\s+["'`“]?([\w.-]+)["'`”]?/i);
  if (m && /\b(add|apply|set|tag|label)/i.test(value)) return { type: 'label', value: m[1] };

  m = value.match(/\bpriority\s+(?:to|as|=)\s+["'`“]?(\w+)["'`”]?/i);
  if (m) return { type: 'priority', value: m[1] };

  m = value.match(/["'`“]([^"'`”]{2,80})["'`”]\s+section\b/i)
    || value.match(/\bsection\s+(?:called|named|titled)\s+["'`“]([^"'`”]{2,80})["'`”]/i)
    || value.match(/\bheading\s+["'`“]([^"'`”]{2,80})["'`”]/i);
  if (m) return { type: 'section', value: m[1].trim() };

  m = value.match(/\b(?:mention|include|state|document|note|list|explain)s?\b[^"'`“]*["'`“]([^"'`”]{2,120})["'`”]/i);
  if (m) return { type: 'mentions', value: m[1].trim() };

  if (/\b(pull request|pr)s?\b.*\bmerged\b|\bmerged?\b.*\b(pull request|pr)\b/i.test(value)) return { type: 'pr_merged' };
  if (/\b(build|ci|pipeline)s?\b.*\b(pass(es|ing|ed)?|green|succeed(s|ed)?)\b/i.test(value)) return { type: 'build_passing' };
  if (/\b(link|linked)\b.*\b(pull request|pr|issue|ticket|page|doc)\b/i.test(value)) return { type: 'link' };
  if (/\battach(ment|ed)?\b/i.test(value)) return { type: 'attachment' };
  if (/\bcomment\b/i.test(value) && /\b(add|post|leave|reply)\b/i.test(value)) return { type: 'comment' };

  return { type: 'unknown' };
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
    case 'attachment': return { type: 'attachment' };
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
