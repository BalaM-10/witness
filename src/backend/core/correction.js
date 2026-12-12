/**
 * The message Claimcheck posts to an agent when its work is not verified:
 * exactly what is missing, what was restored, and what to do next.
 */
import { RESULT } from './checks.js';
import { paragraph, mention, text, bulletList, docFromBlocks } from './adf.js';

export function buildCorrection(receipt) {
  const missing = receipt.criteria.filter((c) => c.result === RESULT.NOT_DONE);
  const damaged = receipt.damage.filter((d) => d.byAgent);
  const lines = [];
  for (const c of missing) lines.push(`Not done: ${c.text} (${c.evidence})`);
  for (const d of damaged) {
    const what = d.kind === 'attachment_removed' ? `attachment "${d.filename}" was deleted`
      : d.kind === 'label_removed' ? `label "${d.value}" was removed`
        : `text was ${d.kind === 'removed' ? 'removed' : 'overwritten'}: "${truncate(d.beforeText, 80)}"`;
    lines.push(`${d.restored ? 'Restored' : 'Please restore'}: ${what}`);
  }
  return { lines, missingCount: missing.length, damageCount: damaged.length };
}

export function correctionDoc(receipt, agentAccountId, agentName) {
  const { lines } = buildCorrection(receipt);
  const intro = agentAccountId
    ? paragraph(mention(agentAccountId, agentName || 'agent'), text(' Claimcheck checked your work on this ticket. It is not finished yet:'))
    : paragraph(`${agentName || 'Agent'}: Claimcheck checked your work on this ticket. It is not finished yet:`);
  return docFromBlocks([
    intro,
    bulletList(lines),
    paragraph('Please complete the missing items and reply when done. Claimcheck will check again automatically.'),
  ]);
}

function truncate(value, max) {
  const s = (value || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
