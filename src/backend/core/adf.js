/**
 * Helpers for Atlassian Document Format (ADF), the JSON format Jira uses
 * for rich text such as descriptions and comments.
 * Pure functions only: no network, no storage.
 */

export const emptyDoc = () => ({ type: 'doc', version: 1, content: [] });

/** Returns a valid ADF doc, even when Jira gives us null or a plain string. */
export function normalizeDoc(value) {
  if (!value) return emptyDoc();
  if (typeof value === 'string') return docFromParagraphs([value]);
  if (value.type === 'doc' && Array.isArray(value.content)) return value;
  return emptyDoc();
}

/** Plain text of any ADF node, with spacing between block nodes. */
export function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'mention') return node.attrs?.text || '';
  if (node.type === 'emoji') return node.attrs?.text || node.attrs?.shortName || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'inlineCard' || node.type === 'blockCard') return node.attrs?.url || '';
  const children = Array.isArray(node.content) ? node.content : [];
  const isBlock = !['text', 'mention', 'emoji', 'hardBreak'].includes(node.type);
  const parts = children.map(nodeText);
  return isBlock ? parts.join(blockJoiner(node.type)).trim() : parts.join('');
}

function blockJoiner(type) {
  return ['paragraph', 'heading'].includes(type) ? '' : '\n';
}

export function docText(doc) {
  return normalizeDoc(doc).content.map(nodeText).join('\n').trim();
}

/** Top-level blocks of a doc (paragraphs, headings, lists, ...). */
export function topBlocks(doc) {
  return normalizeDoc(doc).content.slice();
}

/** Stable JSON string used to compare blocks. Ignores volatile attrs like localId. */
export function blockKey(block) {
  return JSON.stringify(strip(block));
}

function strip(node) {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const key of Object.keys(node).sort()) {
    if (key === 'localId') continue;
    if (key === 'attrs') {
      const attrs = {};
      for (const a of Object.keys(node.attrs || {}).sort()) {
        if (a === 'localId') continue;
        attrs[a] = node.attrs[a];
      }
      out.attrs = attrs;
      continue;
    }
    out[key] = strip(node[key]);
  }
  return out;
}

export function headingTexts(doc) {
  return topBlocks(doc)
    .filter((b) => b.type === 'heading')
    .map((b) => nodeText(b));
}

/** Each heading with the text written under it (up to the next heading). */
export function sectionTexts(doc) {
  const sections = [];
  let current = null;
  for (const block of topBlocks(doc)) {
    if (block.type === 'heading') {
      current = { heading: nodeText(block), text: '', items: 0 };
      sections.push(current);
    } else if (current) {
      current.text = `${current.text} ${nodeText(block)}`.trim();
      current.items += itemCount(block);
    }
  }
  return sections;
}

/** List items and table body rows in one top-level block. */
export function itemCount(block) {
  if (!block) return 0;
  if (block.type === 'table') return Math.max(0, (block.content || []).filter((r) => r.type === 'tableRow').length - 1);
  return listItems(block).length;
}

/** Items of bullet, ordered and task lists inside a block, as plain text. */
export function listItems(block) {
  if (!block || !Array.isArray(block.content)) return [];
  if (!['bulletList', 'orderedList', 'taskList'].includes(block.type)) return [];
  return block.content
    .filter((item) => ['listItem', 'taskItem'].includes(item.type))
    .map((item) => ({
      text: nodeText(item).trim(),
      done: item.type === 'taskItem' ? item.attrs?.state === 'DONE' : null,
    }))
    .filter((item) => item.text.length > 0);
}

export const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value });
export const paragraph = (...inline) => ({ type: 'paragraph', content: inline.map((p) => (typeof p === 'string' ? text(p) : p)) });
export const heading = (level, value) => ({ type: 'heading', attrs: { level }, content: [text(value)] });
export const mention = (accountId, label) => ({ type: 'mention', attrs: { id: accountId, text: `@${label}` } });
export const bulletList = (items) => ({
  type: 'bulletList',
  content: items.map((item) => ({ type: 'listItem', content: [typeof item === 'string' ? paragraph(item) : item] })),
});

/** Every URL linked from the document (link marks, inline/block cards). */
export function linkUrls(doc) {
  const urls = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    for (const mark of node.marks || []) if (mark.type === 'link' && mark.attrs?.href) urls.add(mark.attrs.href);
    if (['inlineCard', 'blockCard', 'embedCard'].includes(node.type) && node.attrs?.url) urls.add(node.attrs.url);
    (node.content || []).forEach(walk);
  };
  walk(doc);
  return [...urls];
}

export function docFromParagraphs(lines) {
  return { type: 'doc', version: 1, content: lines.map((line) => paragraph(line)) };
}

export function docFromBlocks(blocks) {
  return { type: 'doc', version: 1, content: blocks };
}
