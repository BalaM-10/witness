/**
 * The verdict as a Jira issue property, so it can be searched with JQL:
 *   claimcheckVerdict = "not-verified" AND status = Done
 * Only counts and short codes go here: no ticket text, no names.
 */
import { VERDICT } from './receipt.js';

export const PROPERTY_KEY = 'claimcheck';

const NAMES = {
  [VERDICT.VERIFIED]: 'verified',
  [VERDICT.FAILED]: 'not-verified',
  [VERDICT.NEEDS_REVIEW]: 'needs-person',
  [VERDICT.NO_CONTRACT]: 'no-criteria',
  working: 'working',
};

const yesNo = (v) => (v ? 'yes' : 'no');

export function verdictProperty(receipt) {
  if (!receipt) return null;
  const counts = receipt.counts || {};
  return {
    verdict: receipt.override ? 'allowed-by-person' : (NAMES[receipt.verdict] || 'working'),
    notDone: counts.notDone || 0,
    needsPerson: counts.cantVerify || 0,
    damage: counts.damage || 0,
    outOfDate: yesNo(receipt.stale),
    figures: (receipt.unsupported || []).length,
    fakeCheck: yesNo(receipt.unbackedSelfCheck),
    closedUnverified: yesNo(receipt.closedUnverified),
    checkedAt: receipt.checkedAt || null,
  };
}
