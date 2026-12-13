/**
 * Platform hooks.
 *   contextStatus  the badge on the Claimcheck item in the ticket's side panel
 *   privacyReport  weekly personal data report to Atlassian; removes data of closed accounts
 *   sessionSweep   every five minutes: checks agent sessions that ended without any edit event
 */
import { privacy } from '@forge/api';
import { store } from '../services/store.js';
import { sweepSessions } from '../services/sessions.js';
import { maybeSendBack } from './triggers.js';
import { VERDICT } from '../core/receipt.js';

const BADGE = {
  [VERDICT.VERIFIED]: { label: 'Verified', type: 'success' },
  [VERDICT.FAILED]: { label: 'Not verified', type: 'removed' },
  [VERDICT.NEEDS_REVIEW]: { label: 'Needs a person', type: 'moved' },
  working: { label: 'Agent working', type: 'inprogress' },
};

/** What the badge says for a receipt; null when there is nothing to show. */
export function badgeFor(receipt) {
  if (!receipt) return null;
  if (receipt.stale) return { label: 'Changed since verified', type: 'moved' };
  if (receipt.override) return { label: receipt.override.kind === 'confirmed' ? 'Confirmed by a person' : 'Accepted by a person', type: 'default' };
  const badge = BADGE[receipt.verdict];
  if (!badge) return null;
  const { verified = 0, total = 0 } = receipt.counts || {};
  return total && receipt.verdict !== 'working' ? { ...badge, label: `${badge.label} ${verified}/${total}` } : badge;
}

export async function contextStatus(payload = {}) {
  const issueKey = payload.extension?.issue?.key || payload.context?.extension?.issue?.key;
  if (!issueKey) return {};
  try {
    const badge = badgeFor(await store.getReceipt(issueKey));
    return badge ? { status: { type: 'lozenge', value: badge } } : {};
  } catch (error) {
    console.warn('[claimcheck] badge unavailable', error.message);
    return {};
  }
}

/** Replaces a closed account's id wherever Claimcheck stored it. */
function scrub(value, accountId) {
  const text = JSON.stringify(value);
  return text.includes(accountId) ? JSON.parse(text.split(accountId).join('closed-account')) : null;
}

export async function privacyReport() {
  const accounts = await store.getAccounts();
  const ids = Object.keys(accounts);
  const closed = [];
  for (let i = 0; i < ids.length; i += 90) {
    const batch = ids.slice(i, i + 90).map((accountId) => ({ accountId, updatedAt: accounts[accountId] }));
    const updates = (await privacy.reportPersonalData(batch)) || [];
    closed.push(...updates.filter((u) => u.status === 'closed').map((u) => u.accountId));
  }
  if (!closed.length) return { reported: ids.length, closed: 0 };

  const records = [...(await store.listByPrefix('job:')), ...(await store.listByPrefix('receipt:'))];
  for (const accountId of closed) {
    await store.deleteKey(`tally:${accountId}`);
    for (const record of records) {
      const cleaned = scrub(record.value, accountId);
      if (cleaned) {
        record.value = cleaned;
        await (record.key.startsWith('job:') ? store.saveJob(cleaned) : store.saveReceipt(cleaned));
      }
    }
    delete accounts[accountId];
  }
  await store.saveAccounts(accounts);
  console.log(`[claimcheck] privacy report: ${ids.length} accounts, ${closed.length} closed and removed`);
  return { reported: ids.length, closed: closed.length };
}

export async function sessionSweep() {
  const result = await sweepSessions({ onFailed: maybeSendBack });
  if (result.checked) console.log(`[claimcheck] session sweep: ${result.checked} ended session(s) checked across ${result.tickets} tickets`);
  return result;
}
