/**
 * Plain-text version of a receipt, returned to Rovo agents and MCP clients.
 * Written so an agent knows exactly what to fix before saying "done".
 */
import { RESULT } from './checks.js';
import { VERDICT } from './receipt.js';
import { coverageLine, QUALITY } from './quality.js';

const ICON = { [RESULT.VERIFIED]: '✓', [RESULT.NOT_DONE]: '✗', [RESULT.CANT_VERIFY]: '?' };

export function receiptSummary(receipt) {
  if (!receipt) return 'Claimcheck has no record of agent work on this ticket yet.';
  const lines = [];
  lines.push(`Claimcheck receipt for ${receipt.issueKey}: ${headline(receipt)}`);
  if (receipt.counts?.total) lines.push(coverageLine(receipt.counts));
  if (receipt.note) lines.push(`Note: ${receipt.note}`);
  if (receipt.quality?.level === QUALITY.WEAK) lines.push(`Warning: ${receipt.quality.message}`);
  for (const c of receipt.criteria) {
    lines.push(`${ICON[c.result] || '•'} ${c.text}: ${c.evidence}`);
  }
  for (const d of receipt.damage.filter((x) => x.byAgent)) {
    lines.push(`${d.restored ? 'Restored' : '⚠ Damage'}: ${describeDamage(d)}`);
  }
  for (const f of (receipt.unsupported || []).slice(0, 5)) {
    lines.push(`⚠ Figure not on the ticket: ${f.value}${f.foundOn?.length ? ` (also appears on ${f.foundOn.join(', ')})` : ''}`);
  }
  if (receipt.reviewReason === 'already_true') {
    lines.push('⚠ Every criterion was already met before the agent started, so passing them says nothing about the agent\'s work.');
  }
  if (receipt.unbackedSelfCheck) {
    lines.push(`⚠ The agent said it checked its work ("${receipt.unbackedSelfCheck.quote}"), but no Verify work call was made while it worked.`);
  }
  if (receipt.override) {
    lines.push(receipt.override.kind === 'confirmed'
      ? `Confirmed by a person: ${receipt.override.reason}`
      : `Accepted by a person without full verification: ${receipt.override.reason}`);
  }
  if (receipt.verdict === VERDICT.FAILED) {
    lines.push('Do not report this ticket as done until every ✗ item is fixed and damage is restored.');
  } else if (receipt.verdict === VERDICT.NEEDS_REVIEW) {
    lines.push('Do not report this ticket as done yet: a person has to confirm the ? items.');
  }
  if (receipt.stale) lines.push('The ticket changed after this receipt was made. Ask for a fresh check.');
  if (receipt.readOnly) lines.push('(This check changed nothing on the ticket or in Claimcheck.)');
  return lines.join('\n');
}

function headline(receipt) {
  const { counts } = receipt;
  switch (receipt.verdict) {
    case VERDICT.VERIFIED: return `verified (${counts.verified} of ${counts.total} criteria).`;
    case VERDICT.NEEDS_REVIEW: return `nothing failed, but ${counts.cantVerify} criterion(s) need a person to confirm.`;
    case VERDICT.FAILED: return `NOT verified: ${counts.notDone} not done, ${counts.damage} damaged item(s).`;
    case VERDICT.NO_CONTRACT: return 'the ticket has no acceptance criteria, so nothing can be verified.';
    default: return 'the agent is still working.';
  }
}

export function describeDamage(d) {
  if (d.kind === 'attachment_removed') return `attachment "${d.filename}" deleted`;
  if (d.kind === 'label_removed') return `label "${d.value}" removed`;
  const verb = d.kind === 'removed' ? 'removed' : 'overwritten';
  const snippet = (d.beforeText || '').replace(/\s+/g, ' ').slice(0, 100);
  return `text ${verb}: "${snippet}"`;
}
