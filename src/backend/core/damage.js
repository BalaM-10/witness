/**
 * Finds what was lost while the agent worked: overwritten or removed text
 * in the description, deleted attachments and removed labels.
 * Additions are not damage. Changes made by people during the job are
 * reported separately so the agent is not blamed for them.
 */
import { topBlocks, blockKey, nodeText } from './adf.js';

export function diffBlocks(beforeDoc, afterDoc) {
  const a = topBlocks(beforeDoc);
  const b = topBlocks(afterDoc);
  const ak = a.map(blockKey);
  const bk = b.map(blockKey);
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = ak[i] === bk[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (ak[i] === bk[j]) { ops.push({ op: 'equal', i, j }); i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ op: 'delete', i }); i += 1; }
    else { ops.push({ op: 'insert', j }); j += 1; }
  }
  while (i < a.length) { ops.push({ op: 'delete', i }); i += 1; }
  while (j < b.length) { ops.push({ op: 'insert', j }); j += 1; }
  return { a, b, ops };
}

/**
 * @param before  snapshot state { description, attachments[], labels[] }
 * @param after   current state  { description, attachments[], labels[] }
 * @param authorship { descriptionAuthors: string[], agentIds: string[] }
 */
export function findDamage(before, after, authorship = {}) {
  const items = [];
  const { a, b, ops } = diffBlocks(before.description, after.description);
  let n = 0;
  for (let k = 0; k < ops.length; k += 1) {
    const op = ops[k];
    if (op.op !== 'delete') continue;
    const beforeBlock = a[op.i];
    const beforeText = nodeText(beforeBlock);
    if (!beforeText.trim()) continue;
    const next = ops[k + 1];
    if (next && next.op === 'insert') {
      const afterBlock = b[next.j];
      items.push({
        id: `d${(n += 1)}`,
        kind: 'overwritten',
        index: op.i,
        beforeBlock,
        afterBlock,
        beforeText,
        afterText: nodeText(afterBlock),
      });
      k += 1;
    } else {
      items.push({ id: `d${(n += 1)}`, kind: 'removed', index: op.i, beforeBlock, beforeText });
    }
  }

  const afterAttachmentIds = new Set(after.attachments.map((x) => String(x.id)));
  for (const att of before.attachments) {
    if (!afterAttachmentIds.has(String(att.id))) {
      items.push({ id: `d${(n += 1)}`, kind: 'attachment_removed', filename: att.filename, beforeText: att.filename });
    }
  }

  const afterLabels = new Set(after.labels.map((l) => l.toLowerCase()));
  for (const label of before.labels) {
    if (!afterLabels.has(label.toLowerCase())) {
      items.push({ id: `d${(n += 1)}`, kind: 'label_removed', value: label, beforeText: label });
    }
  }

  const byPersonOnly = descriptionChangedOnlyByPeople(authorship);
  return items.map((item) => ({
    ...item,
    byAgent: isDescriptionItem(item) ? !byPersonOnly : true,
    restorable: isDescriptionItem(item) || item.kind === 'label_removed',
    restored: false,
  }));
}

function isDescriptionItem(item) {
  return item.kind === 'overwritten' || item.kind === 'removed';
}

function descriptionChangedOnlyByPeople({ descriptionAuthors, agentIds }) {
  if (!descriptionAuthors || descriptionAuthors.length === 0 || !agentIds) return false;
  return descriptionAuthors.every((id) => !agentIds.includes(id));
}
