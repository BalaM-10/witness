/**
 * Builds the receipt shown on the ticket and decides the overall verdict.
 */
import { RESULT } from './checks.js';
import { assessContract, coverageLine } from './quality.js';

export const VERDICT = {
  VERIFIED: 'verified',          // every criterion verified, no open damage
  NEEDS_REVIEW: 'needs_review',  // nothing failed, but some criteria can't be checked
  FAILED: 'failed',              // something claimed is not done, or damage is open
  NO_CONTRACT: 'no_contract',    // the ticket has no acceptance criteria to check
};

export const IDENTITY = {
  OWN_ACCOUNT: 'own_account',
  AS_PERSON: 'as_person',
  TEST_AGENT: 'test_agent',
  AGENT_SESSION: 'agent_session',
};

export function buildReceipt({ job, results, damage, claim, checkedAt }) {
  const counts = {
    verified: results.filter((r) => r.result === RESULT.VERIFIED).length,
    notDone: results.filter((r) => r.result === RESULT.NOT_DONE).length,
    cantVerify: results.filter((r) => r.result === RESULT.CANT_VERIFY).length,
    damage: damage.filter((d) => d.byAgent && !d.restored).length,
    total: results.length,
  };
  const criteria = results.map((r) => ({
    ...r,
    claimed: claim ? claim.claimedIds.includes(r.id) : false,
    falseClaim: Boolean(claim?.claimedIds.includes(r.id) && r.result === RESULT.NOT_DONE),
    admitted: Boolean(claim?.admittedIds?.includes(r.id)),
  }));
  return {
    version: 1,
    issueKey: job.issueKey,
    jobId: job.jobId,
    attempt: job.attempt || 1,
    agent: job.agent,
    identity: job.identity,
    claim: claim || null,
    criteria,
    damage,
    counts,
    verdict: verdictFor(counts),
    coverage: coverageLine(counts),
    quality: assessContract(job.contract),
    override: job.override || null,
    checkedAt,
  };
}

export function verdictFor(counts) {
  if (counts.total === 0) return counts.damage > 0 ? VERDICT.FAILED : VERDICT.NO_CONTRACT;
  if (counts.notDone > 0 || counts.damage > 0) return VERDICT.FAILED;
  if (counts.cantVerify > 0) return VERDICT.NEEDS_REVIEW;
  return VERDICT.VERIFIED;
}

/**
 * Decision for the "Done" gate (workflow validator).
 * Tickets no agent has worked on pass as normal. Once an agent has worked on a
 * ticket, Done needs a current "Verified" receipt or a person's recorded
 * decision. Anything else (still working, failed, needs a person, changed
 * since it was verified) is blocked with the reason.
 */
export function gateDecision(receipt) {
  if (!receipt) return { allow: true, message: null };
  if (receipt.override) return { allow: true, message: null };
  const open = 'Open the Witness panel on this ticket';
  if (receipt.stale) {
    return { allow: false, message: `Witness: the ticket changed after it was verified (${(receipt.stale.fields || []).join(', ') || 'edited'}). ${open} and click Re-check.` };
  }
  switch (receipt.verdict) {
    case VERDICT.VERIFIED:
    case VERDICT.NO_CONTRACT:
      return { allow: true, message: null };
    case 'working':
      return { allow: false, message: `Witness: the agent's work has not been checked yet. ${open} and click Re-check.` };
    case VERDICT.NEEDS_REVIEW: {
      const n = receipt.counts.cantVerify;
      return { allow: false, message: `Witness: ${n} acceptance ${n > 1 ? 'criteria need' : 'criterion needs'} a person to confirm. ${open} and confirm the work to allow Done.` };
    }
    default: {
      const parts = [];
      if (receipt.counts.notDone) parts.push(`${receipt.counts.notDone} acceptance ${receipt.counts.notDone > 1 ? 'criteria' : 'criterion'} not done`);
      if (receipt.counts.damage) parts.push(`${receipt.counts.damage} damaged item${receipt.counts.damage > 1 ? 's' : ''} not restored`);
      return { allow: false, message: `Witness: the agent's work is not verified (${parts.join(', ')}). ${open} to fix it or record an override.` };
    }
  }
}

/** Message when the gate can't read its own records: block rather than let unchecked work through. */
export const GATE_ERROR_MESSAGE = 'Witness could not read its check for this ticket, so Done is blocked to be safe. Try again in a minute. If it keeps happening, a Jira admin can remove the Witness rule from this transition.';

/** Ticket fields whose change makes an earlier "Verified" out of date. */
export const WATCHED_FIELDS = ['description', 'labels', 'priority', 'attachment', 'Attachment', 'Link', 'issuelinks', 'RemoteIssueLink'];

/** Marks a verified receipt as out of date when a watched field changed. Returns the receipt or null. */
export function markStale(receipt, changedFields, at) {
  if (!receipt || receipt.verdict !== VERDICT.VERIFIED || receipt.override) return null;
  const fields = [...new Set(changedFields.filter((f) => WATCHED_FIELDS.includes(f)).map((f) => f.toLowerCase()))];
  if (!fields.length) return null;
  return { ...receipt, stale: { at, fields } };
}

/**
 * Running tally per agent: how many jobs are verified and how many failed.
 * Jobs in neither group are waiting for a person (needs review) or in progress.
 */
export function updateTally(tally, receipt, previousVerdict) {
  const next = { jobs: 0, verified: 0, failed: 0, ...tally };
  if (!previousVerdict) next.jobs += 1;
  for (const [field, verdict] of [['verified', VERDICT.VERIFIED], ['failed', VERDICT.FAILED]]) {
    const was = previousVerdict === verdict;
    const is = receipt.verdict === verdict;
    if (is && !was) next[field] += 1;
    if (!is && was) next[field] = Math.max(0, next[field] - 1);
  }
  return next;
}

/** One line for the panel, e.g. "Track record: 1 verified, 2 not verified, 1 needs review". */
export function tallyLine(tally) {
  if (!tally?.jobs) return '';
  const failed = tally.failed || 0;
  const review = Math.max(0, tally.jobs - tally.verified - failed);
  const parts = [`${tally.verified} verified`];
  if (failed) parts.push(`${failed} not verified`);
  if (review) parts.push(`${review} needs review`);
  return `Track record: ${parts.join(', ')}`;
}
